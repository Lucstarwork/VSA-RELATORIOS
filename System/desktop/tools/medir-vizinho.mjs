// Mede a banda VIZINHO do pré-flop. Para cada chave EXATA estudada (CHIP / EV, sem Unopened), tira a chave do
// banco, e as linhas dela das médias, e pergunta ao casar o que o app serviria no lugar:
//   com VIZINHO: a cascata da tela (irmão de tamanho, mesmo spot até 1,6x de stack, outro vilão, PRE_STACK,
//                mesmo spot até 2,5x, AUXILIAR, GENÉRICA);
//   sem VIZINHO: a mesma lista sem os vizinhos (PRE_STACK, AUXILIAR, GENÉRICA), como a mão sem estudo era
//                servida até 30/10/2026.
// Erro = distância entre os mixes (TVD de fold / call / agressão, 0 a 100). Grave = um folda (mais de 50%) e o
// outro continua. Regra do projeto: a VIZINHO só fica se errar menos que a cascata sem ela nos mesmos spots.
// Uso: node tools/medir-vizinho.mjs     planilha online + acervo (o banco do app)
// Referência (30/10/2026, 147.522 chaves): sem VIZINHO erro 8,6 e grave 4,9%; com VIZINHO 4,4 e 2,3%.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const Identidade = require('../public/identidade.js');
const CategoriaPre = require('../public/categoria-pre.js');
const { construirDB } = require('../server/transform.js');

// Cópias de index.html (rota pré-flop): a grade de stacks, a mesa e a escada de tamanhos.
const BUCKETS_PRE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20, 22, 25, 26, 28, 30, 32, 35, 38, 40, 45, 50, 55, 60, 70, 80, 100, 130, 160, 200];
const MESA = ['UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
function ladderBetRaise(action, villainPos, cat) {
  if (action === 'vs_Raise' || action === 'Squeeze_Opp' || action === 'vs_SB_Raise') {
    if (villainPos === 'BB') return ['Min-Iso', 'Iso - Padrão', 'Iso - Médio', 'Iso - Alto', 'Iso - Overbet'];
    if (villainPos === 'SB') return ['SB - Min', 'SB - Curto', 'SB - Longo'];
    return ['Min-Open', 'Open - Padrão', 'Open - Alto', 'Open - Muito Alto'];
  }
  if (CategoriaPre.ehReRaise(action)) return CategoriaPre.escada(action, cat);
  if (['vs_5Bet', 'vs_Raise_and_5Bet'].includes(action)) return ['Baixo', 'Médio', 'Alto'];
  return null;
}

// Candidatos da chave EXATA PREFLOP_<stack>_<pos>_<mão>_<ação>_<vilão>_<qtd>_<categoria>, montados como na tela.
function candidatos(k) {
  const p = k.split('_');
  const stack = +p[1], pos = p[2], mao = p[3], acao = p.slice(4, p.length - 3).join('_');
  const vil = p[p.length - 3], qtd = p[p.length - 2], cat = p[p.length - 1];
  const chave = (s, v, c) => `PREFLOP_${s}_${pos}_${mao}_${acao}_${v}_${qtd}_${c}`;
  const escada = cat === 'N/A' || cat === 'All-in Total' ? null : ladderBetRaise(acao === 'vs_Squeeze' ? 'Squeeze_Opp' : acao, vil, cat);
  const i0 = escada ? escada.indexOf(cat) : -1;
  const keyIrmaosAposta = i0 < 0 ? [] : escada.map((c, i) => ({ c, i })).filter(x => x.i !== i0)
    .sort((a, b) => (Math.abs(a.i - i0) - Math.abs(b.i - i0)) || b.i - a.i).map(x => chave(stack, vil, x.c));
  const vizinhosStack = [], vizinhosVilao = [];
  if (MESA.includes(vil)) {
    for (const s of BUCKETS_PRE) {
      const ln = Math.log(s / stack);
      if (s !== stack) vizinhosStack.push({ key: chave(s, vil, cat), ln, stack: s });
      for (const v of MESA) {
        if (v !== vil && v !== pos) vizinhosVilao.push({ key: chave(s, v, cat), ln, stack: s, vilao: v, cadeira: Math.abs(MESA.indexOf(v) - MESA.indexOf(vil)) });
      }
    }
  }
  return {
    acao,
    lista: Identidade.gerarCandidatosPreflop({
      keyAbsurda: k, keyPreStack: `PREFLOP_${stack}_${pos}_${mao}_${acao}_${cat}`, keyAuxiliar: `PREFLOP_${pos}_${mao}_${acao}_${cat}`,
      keyGen: acao === 'vs_Limp' ? null : `PREFLOP_${mao}_${acao}`, keyIrmaosAposta, vizinhosStack, vizinhosVilao
    })
  };
}

const ehVizinho = c => c.betSizeSibling || c.stackSibling || c.vilaoSibling;
const familia = t => (t === 'FOLD' ? 0 : t === 'CALL' || t === 'LIMP' || t === 'CHECK' ? 1 : 2);
function mix(acoes) {
  const m = [0, 0, 0];
  for (const a of acoes) m[familia(String(a.type).toUpperCase())] += a.freq;
  const s = m[0] + m[1] + m[2];
  return s > 0 ? m.map(x => x / s) : null;
}
const erro = (p, q) => 50 * (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]));
const grave = (p, q) => (p[0] > 0.5) !== (q[0] > 0.5);

// { chaves, grupos: { TOTAL|<ação>: { n, com: { n, erro, grave }, sem: { ... } } }, bandas: { <origem da resposta>: n } }
export function medir(dados) {
  const DB = construirDB(dados, 'PRE');
  const grupos = {}, bandas = {};
  const conta = (g, lado, solver, r) => {
    const m = r.actionsList.length ? mix(r.actionsList) : null;
    if (!m) return;
    const x = g[lado];
    x.n++; x.erro += erro(solver, m); x.grave += grave(solver, m) ? 1 : 0;
  };
  let chaves = 0;
  for (const k of Object.keys(DB.ABSURDA)) {
    if (!k.startsWith('PREFLOP_') || k.includes('_Unopened_')) continue;
    const linhas = DB.ABSURDA[k];
    if (linhas.some(a => a.fmt)) continue;
    const solver = mix(linhas);
    if (!solver) continue;
    const { acao, lista } = candidatos(k);
    // A chave sai do banco, e as linhas dela das médias (o mesmo objeto vive em todas as bandas).
    const dela = new Set(linhas), guardadas = [];
    for (const c of lista) {
      if (c.dict === 'ABSURDA' || !DB[c.dict] || !DB[c.dict][c.key]) continue;
      guardadas.push([c.dict, c.key, DB[c.dict][c.key]]);
      const resto = DB[c.dict][c.key].filter(a => !dela.has(a));
      if (resto.length) DB[c.dict][c.key] = resto; else delete DB[c.dict][c.key];
    }
    delete DB.ABSURDA[k];
    const com = Identidade.casar(lista, DB, 'CHIP / EV', '', null);
    const sem = Identidade.casar(lista.filter(c => !ehVizinho(c)), DB, 'CHIP / EV', '', null);
    DB.ABSURDA[k] = linhas;
    for (const [d, kk, l] of guardadas) DB[d][kk] = l;

    chaves++;
    const banda = com.matchType === 'VIZINHO' ? 'VIZINHO: ' + com.origem.replace(/ \(.*\)$/, '').replace(/ a \d+bb$| entre .*$/, '') : (com.matchType || 'nada');
    bandas[banda] = (bandas[banda] || 0) + 1;
    for (const nome of ['TOTAL', acao]) {
      const g = grupos[nome] || (grupos[nome] = { n: 0, com: { n: 0, erro: 0, grave: 0 }, sem: { n: 0, erro: 0, grave: 0 } });
      g.n++;
      conta(g, 'com', solver, com);
      conta(g, 'sem', solver, sem);
    }
  }
  return { chaves, grupos, bandas };
}

async function lerOnline() {
  require('dotenv').config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
  const { lerAbas } = require('../server/sheets.js');
  const acervo = require('../server/acervo.js');
  const abas = ['vs_Limp', 'vs_Open', 'vs_Squeeze', 'vs_RR', 'vs_RRR'];
  const [planilha, doAcervo] = await Promise.all([lerAbas(abas), acervo.lerAcervo(acervo.caminhoAcervo())]);
  return acervo.unir(planilha, doAcervo).dados;
}

async function main() {
  const r = medir(await lerOnline());
  const f = (x, c = 1) => x.toFixed(c).replace('.', ',');
  const lado = (x, n) => `${f(100 * x.n / n).padStart(6)}%  ${f(x.erro / (x.n || 1)).padStart(5)}  ${(f(100 * x.grave / (x.n || 1)) + '%').padStart(6)}`;
  console.log(`\n${r.chaves} chaves estudadas, uma por vez fora do banco\n`);
  console.log(''.padEnd(20), 'chaves'.padStart(7), '  sem VIZINHO: resp.  erro  grave', '  com VIZINHO: resp.  erro  grave');
  for (const [nome, g] of Object.entries(r.grupos).sort((a, b) => b[1].n - a[1].n)) {
    console.log(nome.padEnd(20), String(g.n).padStart(7), '  ', lado(g.sem, g.n), '      ', lado(g.com, g.n));
  }
  console.log('\nDe onde a cascata com VIZINHO tirou a resposta:');
  for (const [b, n] of Object.entries(r.bandas).sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(8), b);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error('ERRO', e.message); process.exit(1); });
