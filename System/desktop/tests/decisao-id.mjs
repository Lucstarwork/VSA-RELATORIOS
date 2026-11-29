// Id de decisão (dec) nas linhas pós-flop: o processarAcoesGTO conta quantas opções de tamanho
// cada decisão estudada usa (K). Decisão = a chave EXATA (combo no contexto completo).
// Roda: node tests/decisao-id.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { construirDB, DB_SCHEMA } = require('../server/transform.js');

let falhas = 0;
const eq = (msg, a, b) => { if (a !== b) { falhas++; console.error(`FALHOU: ${msg}\n  esperado: ${b}\n  obtido:   ${a}`); } };

const HDR_F = ['Stack_Bucket','Position_vs_Agg','Agg_Def','Board_Texture','Mao_Exata','My_Hand_Strength','Villain','Flop_Action_Seq','Bet_Raise_Category','Recommended_Action','Frequency','Sizing'];
const l = (mao, action, freq, sz) => [35, 'IP', 'AGRESSOR', 'A-High Rainbow Dry', mao, 'TPTK', 'BB', 'PFR_Bet', 'N/A', action, freq, sz];

console.log('TESTE: schema subiu (linha ganhou campo novo)');
eq('DB_SCHEMA >= 22 (o dec chegou na v22)', DB_SCHEMA >= 22, true);
eq('DB_SCHEMA >= 24 (dec no pré-flop de vários tamanhos chegou na v24)', DB_SCHEMA >= 24, true);

console.log('TESTE: linhas da mesma decisão compartilham dec; decisões diferentes não');
{
  const DB = construirDB({ F_SRP: [HDR_F,
    l('AhKh', 'Bet', 0.3, 0.33), l('AhKh', 'Bet', 0.2, 0.75), l('AhKh', 'Check', 0.5, '-'),
    l('AdKd', 'Bet', 0.6, 0.33), l('AdKd', 'Check', 0.4, '-')
  ] }, 'POST');
  const forte = Object.values(DB.PERFEITA)[0];
  eq('FORTE junta as 5 linhas das 2 decisões', forte.length, 5);
  const ids = forte.map(a => a.dec);
  eq('3 linhas do AhKh com o mesmo dec', new Set(ids.slice(0, 3)).size, 1);
  eq('2 linhas do AdKd com o mesmo dec', new Set(ids.slice(3)).size, 1);
  eq('as duas decisões têm dec diferente', ids[0] !== ids[3], true);
  eq('dec é número', typeof ids[0], 'number');
}

console.log('TESTE: pré-flop de um tamanho só não carrega dec (payload do /api/db intacto)');
{
  const HDR_PRE = ['My_Position','My_Hand','Stack_Bucket','Action_Type','PFR_Position','Num_Players_In_Pot','Bet_Raise_Category','Recommended_Action','Frequency','Sizing','Inferido?'];
  const DB = construirDB({ vs_Open: [HDR_PRE, ['CO','K9s',11,'vs_3Bet','BB',1,'Alto','Call',1,'-','']] }, 'PRE');
  const linha = Object.values(DB.ABSURDA)[0][0];
  eq('linha pré sem a chave dec', 'dec' in linha, false);
}

console.log('TESTE: pré-flop com vários tamanhos de raise (iso do BB vs limp) ganha dec na decisão inteira');
{
  // Cabeçalho real da aba vs_Limp (sem Action_Type: vem do TAB_META).
  const HDR_LIMP = ['My_Position','My_Hand','Stack_Bucket','PFR_Position','Num_Players_In_Pot','Recommended_Action','Frequency','Sizing','Bet_Raise_Category','Inferido?'];
  const DB = construirDB({ vs_Limp: [HDR_LIMP,
    ['BB','QJo',25,'BTN',1,'Limp',0.55,'-','N/A',''],
    ['BB','QJo',25,'BTN',1,'Raise',0.01,'3,00x','N/A',''],
    ['BB','QJo',25,'BTN',1,'Raise',0.44,'4,50x','N/A',''],
    ['BB','JJ',25,'BTN',1,'Raise',0.05,'3,00x','N/A',''],
    ['BB','JJ',25,'BTN',1,'Raise',0.598,'4,50x','N/A',''],
    ['BB','JJ',25,'BTN',1,'Raise',0.352,'7,00x','N/A',''],
    ['BB','72o',25,'BTN',1,'Limp',1,'-','N/A','']
  ] }, 'PRE');
  const qjo = DB.ABSURDA['PREFLOP_25_BB_QJo_vs_Limp_BTN_1_N/A'];
  const jj = DB.ABSURDA['PREFLOP_25_BB_JJ_vs_Limp_BTN_1_N/A'];
  const l72 = DB.ABSURDA['PREFLOP_25_BB_72o_vs_Limp_BTN_1_N/A'];
  eq('QJo: as 3 linhas (o LIMP também, pro total da decisão) com o mesmo dec', new Set(qjo.map(a => a.dec)).size, 1);
  eq('QJo: dec é número', typeof qjo[0].dec, 'number');
  eq('JJ: as 3 linhas com o mesmo dec', new Set(jj.map(a => a.dec)).size, 1);
  eq('QJo e JJ são decisões diferentes', qjo[0].dec !== jj[0].dec, true);
  eq('72o (um tamanho só) segue sem dec', 'dec' in l72[0], false);
  const forte = DB.PRE_STACK['PREFLOP_25_BB_JJ_vs_Limp_N/A'];
  eq('banda FORTE (PRE_STACK) recebe o mesmo dec (mesmo objeto)', forte && forte.every(a => a.dec === jj[0].dec), true);
}

console.log('\n' + (falhas === 0 ? 'TODOS PASSARAM' : `${falhas} FALHA(S)`));
process.exit(falhas === 0 ? 0 : 1);
