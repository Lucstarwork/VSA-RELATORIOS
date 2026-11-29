// Action_Type é digitado à mão na planilha: 'vs_4bet' (b minúsculo) tem que virar o 'vs_4Bet' que o
// app monta na chave, senão o spot estudado nunca casa e a mão cai na REDE. Caso real (05/10/2026):
// SB Q8s 22bb vs 4bet all-in do UTG1 estudado como Fold e o app respondendo CALL pela REDE.
// Roda: node tests/action-type-canon.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { construirDB, DB_SCHEMA } = require('../server/transform.js');

let falhas = 0;
const eq = (msg, a, b) => { if (a !== b) { falhas++; console.error(`FALHOU: ${msg}\n  esperado: ${b}\n  obtido:   ${a}`); } };

// Cabeçalho real da aba vs_RR.
const HDR = ['My_Position', 'My_Hand', 'Stack_Real', 'Action_Type', 'PFR_Position', 'Num_Players_In_Pot', 'Bet_Raise_Size_BB', 'Recommended_Action', 'Frequency', 'Sizing', 'Bet_Raise_Category'];

console.log('TESTE: vs_4bet minúsculo vira vs_4Bet em todas as bandas');
{
  const DB = construirDB({ vs_RR: [HDR, ['SB', 'Q8s', 22, 'vs_4bet', 'UTG1', 1, 22, 'Fold', 1, '-', 'All-in Total']] }, 'PRE');
  const linha = (DB.ABSURDA['PREFLOP_22_SB_Q8s_vs_4Bet_UTG1_1_All-in Total'] || [])[0];
  eq('EXATO casa com a chave do app', linha && linha.type, 'FOLD');
  eq('FORTE (PRE_STACK) canônico', !!DB.PRE_STACK['PREFLOP_22_SB_Q8s_vs_4Bet_All-in Total'], true);
  eq('AUXILIAR canônica', !!DB.AUXILIAR['PREFLOP_SB_Q8s_vs_4Bet_All-in Total'], true);
  eq('GENÉRICA canônica', !!DB.GENERICA['PREFLOP_Q8s_vs_4Bet'], true);
  eq('nenhuma chave sobra com vs_4bet', Object.keys(DB.ABSURDA).some(k => k.includes('vs_4bet')), false);
}

console.log('TESTE: qualquer caixa e espaço nas pontas casam com o vocabulário do app');
{
  const DB = construirDB({
    vs_Open: [HDR,
      ['BTN', 'AKs', 30, 'VS_3BET', 'CO', 1, 7, 'Call', 1, '-', 'Médio'],
      ['BB', 'A5s', 30, ' vs_all-in ', 'BTN', 1, 30, 'Call', 1, '-', 'All-in Total'],
      // Categoria do re-raise sai do tamanho (categoria-pre.js): 6,5 sobre open de 2 = 3,25x, Médio.
      ['CO', 'KQs', 30, 'vs_raise_and_3bet', 'UTG', 2, 6.5, 'Fold', 1, '-', 'Médio']
    ]
  }, 'PRE');
  eq('VS_3BET -> vs_3Bet', !!DB.ABSURDA['PREFLOP_30_BTN_AKs_vs_3Bet_CO_1_Médio'], true);
  eq('vs_all-in -> vs_All-in', !!DB.ABSURDA['PREFLOP_30_BB_A5s_vs_All-in_BTN_1_All-in Total'], true);
  eq('vs_raise_and_3bet -> vs_Raise_and_3Bet', !!DB.ABSURDA['PREFLOP_30_CO_KQs_vs_Raise_and_3Bet_UTG_2_Médio'], true);
}

console.log('TESTE: ação fora do vocabulário passa intacta (não inventa token)');
{
  const DB = construirDB({ vs_RR: [HDR, ['SB', 'Q8s', 22, 'vs_6bet', 'UTG1', 1, 22, 'Fold', 1, '-', 'All-in Total']] }, 'PRE');
  eq('vs_6bet preservado', !!DB.ABSURDA['PREFLOP_22_SB_Q8s_vs_6bet_UTG1_1_All-in Total'], true);
}

console.log('TESTE: schema subiu (o hash da versão só muda com ele; sem isso o app guarda o DB velho)');
eq('DB_SCHEMA >= 25', DB_SCHEMA >= 25, true);

console.log('\n' + (falhas === 0 ? 'TODOS PASSARAM' : `${falhas} FALHA(S)`));
process.exit(falhas === 0 ? 0 : 1);
