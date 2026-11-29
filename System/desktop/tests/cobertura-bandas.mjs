// Cobertura GTO (modal do tracker): uma barra por NOME TÉCNICO de banda.
// FORTE tem dois matchType internos — EXATO (pós-flop) e PRE_STACK (pré-flop) — e aparecia duas vezes.
// Extrai BANDA_INFO, _bandaLabel e _barrasPorBanda do index.html real.
// Roda: node tests/cobertura-bandas.mjs
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

function bloco(inicio) {
  const i = html.indexOf(inicio);
  if (i === -1) throw new Error('não achei: ' + inicio);
  let prof = 0, j = html.indexOf('{', i);
  for (; j < html.length; j++) { if (html[j] === '{') prof++; else if (html[j] === '}' && --prof === 0) break; }
  return html.slice(i, j + 1);
}
const src = [bloco('const BANDA_INFO = {') + ';', bloco('function _bandaLabel('), bloco('function _barrasPorBanda(')].join('\n');
const { _barrasPorBanda } = new Function(src + '\nreturn { _barrasPorBanda };')();

let falhas = 0;
const eq = (msg, a, b) => { if (a !== b) { falhas++; console.error(`FALHOU: ${msg}\n  esperado: ${b}\n  obtido:   ${a}`); } };

const NIVEIS = ['ABSURDA', 'EXATO', 'PRE_STACK', 'VILAO_STACK', 'STACK', 'VILAO', 'AUXILIAR', 'NO_MATCH'];
const CORES = { ABSURDA: '#a', EXATO: '#e', PRE_STACK: '#p', VILAO_STACK: '#1', STACK: '#2', VILAO: '#3', AUXILIAR: '#x', NO_MATCH: '#n' };
const contadores = { ABSURDA: 1, EXATO: 3, PRE_STACK: 4, STACK: 2 };
const barras = _barrasPorBanda(NIVEIS, contadores, CORES);
const rot = barras.map(b => b.label);

eq('FORTE aparece uma vez só', rot.filter(l => l === 'FORTE').length, 1);
eq('FORTE soma pós-flop (EXATO) + pré-flop (PRE_STACK)', barras.find(b => b.label === 'FORTE').c, 7);
eq('FORTE usa a cor do primeiro nível do grupo', barras.find(b => b.label === 'FORTE').cor, '#e');
eq('ordem da escada preservada, com os nomes técnicos',
  rot.join('>'), 'EXATO>FORTE>ÁRVORE>PROFUNDIDADE>CONFRONTO>PRÓXIMO>NO_MATCH');
eq('banda sem hit continua com 0', barras.find(b => b.label === 'ÁRVORE').c, 0);
eq('contadores internos seguem separados (a baixa de lacuna usa o matchType)',
  JSON.stringify(contadores), JSON.stringify({ ABSURDA: 1, EXATO: 3, PRE_STACK: 4, STACK: 2 }));

// INFERIDA aparece como NÓ na cor dela (pedido do Lucas, 01/11/2026): na Cobertura fica numa barra própria,
// com o rótulo do NÓ, e não soma no NÓ estudado.
const barrasNo = _barrasPorBanda(['NO', 'ABSURDA', 'INFERIDA', 'VIZINHO'], { NO: 5, INFERIDA: 2, VIZINHO: 1 }, { NO: '#rosa', ABSURDA: '#a', INFERIDA: '#ciano', VIZINHO: '#v' });
eq('INFERIDA sai com o rótulo NÓ', barrasNo.map(b => b.label).join('>'), 'NÓ>EXATO>NÓ>VIZINHO');
eq('NÓ estudado não soma a INFERIDA', barrasNo[0].c, 5);
eq('NÓ inferido na barra dele, com a cor dele', [barrasNo[2].c, barrasNo[2].cor].join(' '), '2 #ciano');
eq('tooltip da barra diz que é inferido', /Inferido\? = SIM/.test(barrasNo[2].sub), true);

// BB + Unopened: o BB nunca abre, a consulta sempre cai na REDE — não conta na cobertura,
// nem daqui pra frente (_foraDaCobertura) nem no histórico já gravado (_expurgarForaDaCobertura).
const nivLacuna = html.match(/const _NIVEIS_LACUNA = \[[^\]]*\];/);
if (!nivLacuna) throw new Error('não achei: const _NIVEIS_LACUNA');
const srcFora = ['let _tracker;', nivLacuna[0], bloco('function _foraDaCobertura('),
  bloco('function _baixarLacuna('), bloco('function _expurgarForaDaCobertura(')].join('\n');
const T = new Function(srcFora + '\nreturn { set: t => { _tracker = t; }, _foraDaCobertura, _expurgarForaDaCobertura };')();

eq('BB Unopened 100bb fica fora', T._foraDaCobertura('PREFLOP_100_BB_AKs_Unopened_-_0'), true);
eq('BB Unopened 7bb fica fora', T._foraDaCobertura('PREFLOP_7_BB_72o_Unopened_-_0'), true);
eq('SB Unopened conta (é RFI de verdade)', T._foraDaCobertura('PREFLOP_25_SB_AKs_Unopened_-_0'), false);
eq('BB vs_Open conta', T._foraDaCobertura('PREFLOP_25_BB_AKs_vs_Open_BTN_1_Open-Padrão'), false);
eq('chave vazia conta (NO_MATCH sem chave segue no total)', T._foraDaCobertura(''), false);
eq('chave ausente conta', T._foraDaCobertura(undefined), false);

const trk = {
  counters: { ABSURDA: 3, NO_MATCH: 5, AUXILIAR: 1 },
  gaps: {
    'PREFLOP_100_BB_72o_Unopened_-_0': { count: 3, breakdown: { NO_MATCH: 3 } },
    'PREFLOP_40_BB_AKs_Unopened_-_0':  { count: 1 },   // gap legado sem breakdown
    'PREFLOP_25_CO_72o_vs_Open_UTG_1_Open-Padrão': { count: 2, breakdown: { NO_MATCH: 1, AUXILIAR: 1 } }
  }
};
T.set(trk);
eq('expurgo devolve quantas lacunas tirou', T._expurgarForaDaCobertura(), 2);
eq('expurgo desconta os hits do BB Unopened (3 com breakdown + 1 legado)', trk.counters.NO_MATCH, 1);
eq('expurgo não mexe no que é sólido', trk.counters.ABSURDA, 3);
eq('expurgo não mexe em lacuna de outro spot', trk.counters.AUXILIAR, 1);
eq('lacunas do BB Unopened somem do ranking', Object.keys(trk.gaps).join('|'), 'PREFLOP_25_CO_72o_vs_Open_UTG_1_Open-Padrão');

console.log('\n' + (falhas === 0 ? 'TODOS PASSARAM' : `${falhas} FALHA(S)`));
process.exit(falhas === 0 ? 0 : 1);
