// Mede o modelo do range do vilão (RangePostflop.probAcoes: o que cada mão faz em cada contexto) contra o solver, com o
// nó inteiro fora do banco, como num spot novo: para cada nó estudado, monta o DB sem ele pelo próprio construirDB (a
// tabela ESTRATEGIA_POS e o modelo aprendido MODELO_RANGE saem dali, como no app) e prevê o mix de cada mão do nó.
// Mesmo espaço que o radar observa: iniciativa CHECK | aposta até 55% | aposta maior ou all-in; resposta CALL |
// RAISE ou all-in | FOLD.
// Linha de base (21/10/2026, 919 decisões em 135 nós): tabela banco + base 0,765 e 68,1%; modelo aprendido 0,722 e
// 73,1%. Rodar de novo quando o banco crescer: o modelo treina sozinho a cada carga, mas LAMBDA e o peso da base
// (range-modelo.js) se reavaliam por este número; se "modelo sem base" passar o "modelo", a base já não acrescenta.
// Uso: node tools/medir-range.mjs              planilha online + acervo (o banco do app), nó fora
//      node tools/medir-range.mjs --board      o board inteiro fora (todos os nós do mesmo board): mais duro
//      node tools/medir-range.mjs --xlsx ARQ   um .xlsx com as abas pós-flop
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const RangeBase = require('../public/range-base.js');
const RP = require('../public/range-postflop.js');
const RangeModelo = require('../public/range-modelo.js');
const MaoBoard = require('../public/mao-board.js');
const { eval7Fast } = require('../public/showdown.js');
const { construirDB, boardDoNo } = require('../server/transform.js');

const ABAS = ['F_LIMP', 'F_SRP', 'F_RR', 'T_CHECK', 'T_SRP', 'T_RR', 'R_CHECK', 'R_SRP', 'R_RR'];
const EPS = 1e-3;
const NAIPES = ['♠', '♥', '♣', '♦'];

// A mão como o radar manda ao modelo: classe, percentil da mão feita no board (eval7Fast) e o draw inteiro.
const _percentis = new Map();
function maoDoRadar(hole, board, classe) {
  if (!hole || !board || board.length < 3) return classe;
  const app = cs => cs.map(c => ({ val: c.r, suit: NAIPES[c.s] }));
  const b = app(board), kb = b.map(c => c.val + c.suit).join(',');
  if (!_percentis.has(kb)) _percentis.set(kb, RangeModelo.tabelaPercentil(b, eval7Fast));
  return { classe, pct: RangeModelo.percentil(_percentis.get(kb), eval7Fast([...app(hole), ...b])), draws: MaoBoard.forca(hole, board).draws };
}

// Uma decisão por mão de cada nó, com o mix do solver no espaço do radar e as linhas de onde saiu.
function decisoes(dados) {
  const out = new Map();
  for (const aba of ABAS) {
    const rows = dados[aba];
    if (!rows || rows.length < 2) continue;
    const h = Object.fromEntries(rows[0].map((c, i) => [String(c).trim(), i]));
    const seqCol = ['Flop_Action_Seq', 'Turn_Action_Seq', 'River_Action_Seq'].find(c => c in h);
    rows.forEach((r, i) => {
      if (i === 0) return;
      const g = n => (h[n] == null ? '' : String(r[h[n]] ?? '').trim());
      const fmt = g('Format').toUpperCase().replace(/[^A-Z]/g, '');
      const freq = parseFloat(g('Frequency').replace('%', '').replace(',', '.'));
      const seq = RP.seqDoDB(g(seqCol)), acao = RP.acaoDoDB(g('Recommended_Action'), g('Sizing'));
      if ((fmt && fmt !== 'CHIPEV') || !(freq > 0) || !seq || !acao) return;
      const board = MaoBoard.parseCartas(g('Board')), hole = MaoBoard.parseCartas(g('Mao_Exata'));
      const temCartas = board && board.length >= 3 && hole && hole.length === 2;
      const forca = temCartas ? MaoBoard.forca(hole, board).rotulo : g('My_Hand_Strength');
      const boardNo = boardDoNo(g('Board')) || g('Board_Texture');
      const no = [aba, g('Stack_Bucket'), g('Pot_Type'), g('Position_vs_Agg'), g('Agg_Def'), g('PFR'), boardNo, g('Villain'), g('Villains'), g(seqCol), g('Bet_Raise_Category')].join('|');
      const id = no + '|' + g('Mao_Exata');
      let d = out.get(id);
      if (!d) {
        const classe = RP.classeDaForca(forca);
        out.set(id, d = { no, board: aba[0] + '|' + boardNo, linhas: [], classe, mao: temCartas ? maoDoRadar(hole, board, classe) : classe, cat: g('Bet_Raise_Category'), freqs: {},
          ctx: { rua: { F: 'FLOP', T: 'TURN', R: 'RIVER' }[aba[0]], papel: g('Agg_Def') || 'NEUTRO', pos: g('Position_vs_Agg'), seq, mw: g('Villain') === 'MW' } });
      }
      d.linhas.push(aba + '#' + i);
      d.freqs[acao] = (d.freqs[acao] || 0) + freq;
    });
  }
  return [...out.values()];
}

const ehIni = (seq) => seq === 'PRIMEIRO' || seq === 'CHECK';
const espaco = (f, ini) => (ini ? { CHECK: f.CHECK || 0, P: f.BET_P || 0, G: (f.BET_G || 0) + (f.ALLIN || 0) }
  : { CALL: f.CALL || 0, RAISE: (f.RAISE || 0) + (f.ALLIN || 0), FOLD: f.FOLD || 0 });
const normal = (o) => { const t = Object.values(o).reduce((s, x) => s + x, 0); return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, t ? v / t : 0])); };
const principal = (o) => Object.entries(o).sort((a, b) => b[1] - a[1])[0][0];

// grupo: 'no' (o nó fora) ou 'board' (todos os nós do mesmo board fora).
export function medir(dados, grupo = 'no') {
  const ds = decisoes(dados);
  const porGrupo = new Map();
  for (const d of ds) { const k = grupo === 'board' ? d.board : d.no; (porGrupo.get(k) || porGrupo.set(k, []).get(k)).push(d); }
  const variantes = {
    'referência fixa': { tabela: false, base: false },
    'tabela, só o banco': { tabela: true, base: false },
    'tabela, banco + base': { tabela: true, base: true },
    'modelo sem base': { modelo: 'semBase' },
    'modelo (o do app)': { modelo: 'app' }
  };
  const res = Object.fromEntries(Object.keys(variantes).map(k => [k, { h: 0, certo: 0, n: 0 }]));
  for (const doGrupo of porGrupo.values()) {
    const fora = new Set(doGrupo.flatMap(d => d.linhas));
    const sem = {};
    for (const [aba, rows] of Object.entries(dados)) sem[aba] = rows && ABAS.includes(aba) ? rows.filter((r, i) => !fora.has(aba + '#' + i)) : rows;
    const db = construirDB(sem, 'POST');
    let semBase = null;
    for (const [nome, v] of Object.entries(variantes)) {
      if (v.modelo === 'semBase') {
        // O mesmo treino do transform sem a tabela-base: as decisões do DB sem o grupo, no tamanho de referência.
        if (!semBase) {
          const restantes = ds.filter(d => !doGrupo.includes(d)).map(d => {
            const ctx = d.ctx, enf = ctx.seq === 'BET' ? RP.TAMANHO_CATEGORIA[d.cat] : undefined;
            const mix = RP.mixNoTamanhoRef(d.freqs, ctx, enf);
            return { no: d.no, ctx, classe: d.classe, mao: d.mao, freqs: Object.fromEntries(RP.ACOES.map((a, i) => [a, mix ? mix[i] : 0])) };
          });
          semBase = RangeModelo.montar(restantes, null);
        }
        RP.carregarCalibracao(null, null);
        RP.carregarModelo(semBase);
      } else if (v.modelo) {
        RP.carregarCalibracao(null, null);
        RP.carregarModelo(db.MODELO_RANGE);
      } else {
        RP.carregarModelo(null);
        RP.carregarCalibracao(v.tabela ? db.ESTRATEGIA_POS : null, v.base ? RangeBase : null);
      }
      for (const d of doGrupo) {
        const ini = ehIni(d.ctx.seq);
        const q = normal(espaco(d.freqs, ini));
        const p = normal(espaco(RP.probAcoes(d.mao, d.ctx, d.ctx.seq === 'BET' ? RP.TAMANHO_CATEGORIA[d.cat] : undefined), ini));
        const r = res[nome];
        for (const k of Object.keys(q)) if (q[k] > 0) r.h -= q[k] * Math.log(Math.max(EPS, p[k]));
        if (principal(p) === principal(q)) r.certo++;
        r.n++;
      }
    }
  }
  RP.carregarModelo(null);
  return { decisoes: ds.length, nos: new Set(ds.map(d => d.no)).size, grupos: porGrupo.size, res };
}

async function lerOnline() {
  require('dotenv').config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
  const { lerAbas } = require('../server/sheets.js');
  const acervo = require('../server/acervo.js');
  const [planilha, doAcervo] = await Promise.all([lerAbas(ABAS), acervo.lerAcervo(acervo.caminhoAcervo())]);
  return acervo.unir(planilha, doAcervo).dados;
}

async function lerXlsx(arquivo) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(arquivo);
  const dados = {};
  for (const ws of wb.worksheets) {
    const rows = [];
    ws.eachRow({ includeEmpty: false }, r => rows.push(r.values.slice(1).map(v => (v && typeof v === 'object' && 'result' in v ? v.result : v))));
    dados[ws.name] = rows;
  }
  return dados;
}

async function main() {
  const i = process.argv.indexOf('--xlsx');
  const grupo = process.argv.includes('--board') ? 'board' : 'no';
  const r = medir(i > 0 ? await lerXlsx(process.argv[i + 1]) : await lerOnline(), grupo);
  console.log(`${r.decisoes} decisões em ${r.nos} nós. Cada ${grupo === 'board' ? 'board' : 'nó'} previsto sem ele no banco (spot novo; ${r.grupos} grupos).`);
  console.log(`Tabela: K=${RP.K_ENCOLHE}, GAMA=${RP.GAMA_TAMANHO}. Modelo: LAMBDA=${RangeModelo.LAMBDA}, peso da base ${RangeModelo.PESO_BASE}.`);
  for (const [nome, x] of Object.entries(r.res)) {
    console.log(`  ${nome.padEnd(22)} entropia cruzada ${(x.h / x.n).toFixed(3)}   ação principal certa ${(100 * x.certo / x.n).toFixed(1)}%`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error('ERRO', e.message); process.exit(1); });
