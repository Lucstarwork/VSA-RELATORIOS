// Mede as bandas pós-flop no estudo de verdade. Para cada decisão estudada, tira do banco o nó inteiro (todas as mãos
// do mesmo spot: pote, papel, posição, board, linha, vilão, stack, aposta) e pergunta ao app o que ele responderia: a
// mesma escada da tela (gerarCandidatosPostflop + casar). Compara a ação principal (FOLD / CHECK / CALL / AGRESSÃO)
// com a do solver e a distância entre os mixes. Regra do projeto: banda que não acerta mais que a de baixo nos mesmos
// spots é banda morta e sai (a TRANSIÇÃO entrou em 13/10/2026 com esse critério contra a ÁRVORE).
// Uso: node tools/medir-bandas.mjs             planilha online + acervo (o banco do app)
//      node tools/medir-bandas.mjs --xlsx ARQ  um .xlsx com as abas pós-flop (ex.: OneDrive/POKER/backup)
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const Identidade = require('../public/identidade.js');
const MaoBoard = require('../public/mao-board.js');
const { construirDB, _villains } = require('../server/transform.js');

const POT = { F_LIMP: 'LIMP', F_SRP: 'SRP', T_CHECK: 'CHECK', T_SRP: 'SRP', R_CHECK: 'CHECK', R_SRP: 'SRP' };
const RUA = { F: 'FLOP', T: 'TURN', R: 'RIVER' };
const ANTERIOR = { T: 'Board_Flop', R: 'Board_Turn' };
const CARTAS = { F: 3, T: 4, R: 5 };
const familia = t => (t.includes('FOLD') ? 'FOLD' : t.includes('CHECK') ? 'CHECK' : t.includes('CALL') ? 'CALL' : 'AGRO');

function mix(acoes) {
  const m = { FOLD: 0, CHECK: 0, CALL: 0, AGRO: 0 };
  let s = 0;
  for (const a of acoes) { m[familia(a.type)] += a.freq; s += a.freq; }
  for (const k in m) m[k] = s ? m[k] / s : 0;
  return m;
}

// Cada decisão vale o seu peso, como no painel.
function media(lista) {
  const porDec = new Map();
  for (const a of lista) {
    const k = a.dec ?? `${a.aba}#${a.linha}`;
    (porDec.get(k) || porDec.set(k, []).get(k)).push(a);
  }
  const m = { FOLD: 0, CHECK: 0, CALL: 0, AGRO: 0 };
  for (const acoes of porDec.values()) { const x = mix(acoes); for (const k in m) m[k] += x[k] / porDec.size; }
  return m;
}
const principal = m => Object.entries(m).sort((a, b) => b[1] - a[1])[0][0];
const distancia = (a, b) => Object.keys(a).reduce((s, k) => s + Math.abs(a[k] - b[k]), 0) / 2;

// A mão como o app a monta a partir da linha. Com a coluna Board, os rótulos saem das cartas (como no transform.js).
function entrada(aba, campo) {
  const rua = RUA[aba[0]], pot = POT[aba] || campo('Pot_Type'), vil = campo('Villain');
  let textura = campo('Board_Texture'), anterior = ANTERIOR[aba[0]] ? campo(ANTERIOR[aba[0]]) : '', forca = campo('My_Hand_Strength');
  const board = MaoBoard.parseCartas(campo('Board')), hole = MaoBoard.parseCartas(campo('Mao_Exata'));
  if (board && hole && board.length === CARTAS[aba[0]]) {
    textura = MaoBoard.textura(board).rotulo;
    forca = MaoBoard.forca(hole, board).rotulo;
    if (board.length > 3) anterior = MaoBoard.textura(board.slice(0, -1)).rotulo;
  }
  return {
    street: rua, macroState: rua === 'FLOP' ? pot : `${pot}_${campo('PFR')}`,
    heroRole: (aba === 'F_LIMP' || aba.endsWith('_CHECK')) ? 'NEUTRO' : campo('Agg_Def'), heroPos: campo('Position_vs_Agg'),
    texture: textura, texturaAnterior: anterior, strength: forca, exactHand: Identidade.canonizarMaoExata(campo('Mao_Exata')),
    action: campo('Flop_Action_Seq') || campo('Turn_Action_Seq') || campo('River_Action_Seq'),
    villain: vil, stack: campo('Stack_Real') || campo('Stack_Bucket'), betcat: campo('Bet_Raise_Category') || 'N/A', multiway: vil === 'MW'
  };
}

// O banco sem as decisões do nó: as listas das bandas filtradas na leitura (o casar não percebe a diferença).
function semNo(DB, fora) {
  return new Proxy(DB, {
    get(t, dict) {
      const v = t[dict];
      if (!v || typeof v !== 'object' || dict === 'COBERTURA' || dict === '_META') return v;
      return new Proxy(v, { get: (d, key) => (Array.isArray(d[key]) ? d[key].filter(a => !fora.has(a.dec)) : d[key]) });
    }
  });
}

export function medir(dados) {
  const DB = construirDB(dados, 'POST');
  const hdrs = {};
  for (const [aba, rows] of Object.entries(dados)) if (rows && rows.length) hdrs[aba] = Object.fromEntries(rows[0].map((h, i) => [String(h).trim(), i]));
  const decisoes = new Map();
  for (const lista of Object.values(DB.ABSURDA)) for (const a of lista) {
    if (a.dec == null) continue;
    const d = decisoes.get(a.dec) || decisoes.set(a.dec, { dec: a.dec, aba: a.aba, linha: a.linha, acoes: [] }).get(a.dec);
    d.acoes.push(a);
  }
  const porNo = new Map();
  for (const d of decisoes.values()) {
    const row = dados[d.aba][d.linha - 1], h = hdrs[d.aba];
    const campo = nome => (h[nome] == null ? '' : String(row[h[nome]] ?? '').trim());
    d.e = entrada(d.aba, campo);
    const vs = _villains(campo('Villains'));
    d.villains = d.e.multiway && vs.lista && vs.lista.length ? vs.lista.join(' / ') : null;
    d.no = [d.aba, d.e.macroState, d.e.heroRole, d.e.heroPos, d.e.texturaAnterior, d.e.texture, d.e.action, d.e.villain, d.e.stack, d.e.betcat].join('|');
    (porNo.get(d.no) || porNo.set(d.no, new Set()).get(d.no)).add(d.dec);
  }

  const grupos = {}, transicaoVsArvore = { n: 0, transicao: 0, arvore: 0 };
  for (const d of decisoes.values()) {
    const DBv = semNo(DB, porNo.get(d.no));
    const nome = (d.e.multiway ? 'MW ' : 'HU ') + d.e.street;
    const g = grupos[nome] || (grupos[nome] = { n: 0, responde: 0, acerta: 0, dist: 0, bandas: {} });
    g.n++;
    const verdade = mix(d.acoes);
    const cands = Identidade.gerarCandidatosPostflop(d.e);
    const r = Identidade.casar(cands, DBv, 'CHIP / EV', d.villains, null);
    if (r.actionsList && r.actionsList.length) {
      const m = media(r.actionsList);
      g.responde++;
      g.dist += distancia(m, verdade);
      if (principal(m) === principal(verdade)) g.acerta++;
      g.bandas[r.dict] = (g.bandas[r.dict] || 0) + 1;
    }
    const ct = cands.find(c => c.dict === 'TRANSICAO'), ca = cands.find(c => c.dict === 'VILAO_STACK');
    const lt = ct && DBv.TRANSICAO[ct.key], la = ca && DBv.VILAO_STACK[ca.key];
    if (lt && lt.length && la && la.length) {
      transicaoVsArvore.n++;
      if (principal(media(lt)) === principal(verdade)) transicaoVsArvore.transicao++;
      if (principal(media(la)) === principal(verdade)) transicaoVsArvore.arvore++;
    }
  }
  return { decisoes: decisoes.size, grupos, transicaoVsArvore };
}

async function lerOnline() {
  require('dotenv').config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
  const { lerAbas } = require('../server/sheets.js');
  const acervo = require('../server/acervo.js');
  const abas = Object.keys(POT).concat(['F_RR', 'T_RR', 'R_RR']);
  const [planilha, doAcervo] = await Promise.all([lerAbas(abas), acervo.lerAcervo(acervo.caminhoAcervo())]);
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
  const dados = i > 0 ? await lerXlsx(process.argv[i + 1]) : await lerOnline();
  const r = medir(dados);
  const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '-').padStart(6);
  console.log(`${r.decisoes} decisões pós-flop estudadas. Spot novo = o nó inteiro fora do banco.`);
  for (const [nome, g] of Object.entries(r.grupos).sort()) {
    const bandas = Object.entries(g.bandas).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
    console.log(`  ${nome.padEnd(9)} n=${String(g.n).padStart(5)}  responde ${pct(g.responde, g.n)}  acerta ${pct(g.acerta, g.responde)}  dist ${g.responde ? (g.dist / g.responde).toFixed(3) : '-'}  | ${bandas}`);
  }
  const h = r.transicaoVsArvore;
  console.log(`TRANSIÇÃO x ÁRVORE nos mesmos spots (turn/river HU): n=${h.n}  acerto ${pct(h.transicao, h.n)} x ${pct(h.arvore, h.n)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error('ERRO', e.message); process.exit(1); });
