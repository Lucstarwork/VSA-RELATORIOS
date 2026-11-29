// Stack estudado (stk) nas linhas pós-flop: a trava de all-in compara o regime de stack de cada
// linha com o stack real da mão (bandas que soltam o stack misturam 14bb com 100bb).
// Roda: node tests/stack-estudado.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { construirDB, DB_SCHEMA } = require('../server/transform.js');

let falhas = 0;
const eq = (msg, a, b) => { if (a !== b) { falhas++; console.error(`FALHOU: ${msg}\n  esperado: ${b}\n  obtido:   ${a}`); } };

const HDR_F = ['Stack_Bucket','Position_vs_Agg','Agg_Def','Board_Texture','Mao_Exata','My_Hand_Strength','Villain','Flop_Action_Seq','Bet_Raise_Category','Recommended_Action','Frequency','Sizing'];

console.log('TESTE: schema subiu (linha pós-flop ganhou o stk)');
eq('DB_SCHEMA >= 23 (o stk chegou na v23)', DB_SCHEMA >= 23, true);

console.log('TESTE: linha pós-flop carrega o stack estudado como número');
{
  const DB = construirDB({ F_SRP: [HDR_F,
    [14, 'IP', 'AGRESSOR', 'A-High Rainbow Dry', 'AhKh', 'TPTK', 'BB', 'PFR_Bet', 'N/A', 'All-in', 0.4, 'All-in'],
    [100, 'IP', 'AGRESSOR', 'A-High Rainbow Dry', 'AhKh', 'TPTK', 'BB', 'PFR_Bet', 'N/A', 'Call', 1, '-'],
    [130, 'IP', 'AGRESSOR', 'A-High Rainbow Dry', 'AhKh', 'TPTK', 'MW', 'PFR_Bet', 'N/A', 'Call', 1, '-']
  ] }, 'POST');
  const todas = Object.values(DB.ABSURDA).flat();
  eq('3 linhas no ABSURDA', todas.length, 3);
  eq('linha de 14bb', todas.find(a => a.type === 'ALL-IN').stk, 14);
  eq('linha de 100bb', todas.find(a => a.type === 'CALL' && !a.mw).stk, 100);
  eq('linha multiway na grade do pré (130bb)', todas.find(a => a.mw).stk, 130);
  eq('stk é número', typeof todas[0].stk, 'number');
  // A banda que solta o stack guarda o MESMO objeto: o stk viaja junto pra média.
  const semStack = Object.values(DB.PISO).flat();
  eq('PISO mistura as linhas e cada uma sabe o próprio stack', semStack.map(a => a.stk).sort((x, y) => x - y).join(','), '14,100,130');
}

console.log('TESTE: célula de stack vazia não vira "estudo de 0bb"');
{
  const DB = construirDB({ F_SRP: [HDR_F,
    ['', 'IP', 'AGRESSOR', 'A-High Rainbow Dry', 'AhKh', 'TPTK', 'BB', 'PFR_Bet', 'N/A', 'All-in', 1, 'All-in']
  ] }, 'POST');
  const linha = Object.values(DB.ABSURDA)[0][0];
  eq('sem stk quando a célula está vazia', 'stk' in linha, false);
}

console.log('TESTE: pré-flop não carrega stk (payload do /api/db intacto)');
{
  const HDR_PRE = ['My_Position','My_Hand','Stack_Bucket','Action_Type','PFR_Position','Num_Players_In_Pot','Bet_Raise_Category','Recommended_Action','Frequency','Sizing','Inferido?'];
  const DB = construirDB({ vs_Open: [HDR_PRE, ['CO','K9s',11,'vs_3Bet','BB',1,'Alto','Call',1,'-','']] }, 'PRE');
  const linha = Object.values(DB.ABSURDA)[0][0];
  eq('linha pré sem a chave stk', 'stk' in linha, false);
}

console.log('\n' + (falhas === 0 ? 'TODOS PASSARAM' : `${falhas} FALHA(S)`));
process.exit(falhas === 0 ? 0 : 1);
