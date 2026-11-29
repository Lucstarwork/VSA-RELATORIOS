// Categoria do re-raise do pré-flop (public/categoria-pre.js): 3-bet, squeeze e 4-bet em vezes o raise que o agressor
// enfrentou, o squeeze em família própria, e o mesmo resultado no app, no transform (estudo re-derivado) e no pote.
// Roda: node tests/categoria-pre.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ViloesMao = require('../public/viloes-mao.js');
const AP = require('../public/aposta-padrao.js');
const CP = require('../public/categoria-pre.js');
require('../public/pot-engine.js'); // só main-thread: sem ponte CommonJS, fica no globalThis
const PotEngine = globalThis.PotEngine;
const { construirDB } = require('../server/transform.js');

let pass = 0, fail = 0;
function check(nome, got, esperado) {
  if (JSON.stringify(got) === JSON.stringify(esperado)) pass++;
  else { fail++; console.error(`FALHOU: ${nome} → ${JSON.stringify(got)} (esperado ${JSON.stringify(esperado)})`); }
}

// Árvore mínima: open de 2 em todas as cadeiras até 55bb, 2,1 do BTN a 40bb, o 3-bet do LJ contra o CO a 100bb.
AP.carregar({
  PRE: [['vs_3Bet', 'LJ', 'CO', 1, 100, 8.4, 169], ['vs_3Bet', 'UTG1', 'BB', 2, 30, 8, 53]],
  OPEN: ['UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN'].flatMap(p => [[p, 30, 2], [p, 55, 2]]).concat([['BTN', 40, 2.1], ['LJ', 100, 2.1], ['SB', 30, 3]])
});
const cat = (o) => CP.categoria(Object.assign({ qtd: 1, callers: [] }, o));

// ---- 1. O caso do print (30bb): 3-bet sempre usa degraus normais (Baixo/Médio/Alto), sem família Squeeze
check('BB 3-beta o open do CO para 7,5 (3,75x): Médio', cat({ acao: 'vs_3Bet', aposta: 7.5, stack: 30, heroPos: 'CO', vilaoPos: 'BB' }), 'Médio');
check('você paga o open do UTG1 no BTN, BB 3-beta 8 (4x): Alto (sem Squeeze -)',
  cat({ acao: 'vs_3Bet', aposta: 8, stack: 30, heroPos: 'BTN', vilaoPos: 'BB', abridor: 'UTG1' }), 'Alto');
check('UTG1 abre 2, BTN paga, BB 3-beta 8 (4x): Alto (sem Squeeze -)',
  cat({ acao: 'vs_3Bet', aposta: 8, stack: 30, heroPos: 'UTG1', vilaoPos: 'BB', qtd: 2, callers: ['BTN'] }), 'Alto');
check('MAO 17 QJo (4049889498): UTG1 abre 2, LJ e HJ pagam, BTN 3-beta 5 (2,5x): Baixo (sem Squeeze -)',
  cat({ acao: 'vs_3Bet', aposta: 5, stack: 36.5, heroPos: 'UTG1', vilaoPos: 'BTN', qtd: 3, callers: ['LJ', 'HJ'], anterior: 2 }), 'Baixo');
check('os mesmos 8 contra o seu open sozinho (4x): Alto', cat({ acao: 'vs_3Bet', aposta: 8, stack: 30, heroPos: 'BTN', vilaoPos: 'BB' }), 'Alto');
check('Minha Bet (o open real) vale como régua', cat({ acao: 'vs_3Bet', aposta: 8, stack: 30, heroPos: 'BTN', vilaoPos: 'BB', anterior: 2.5 }), 'Médio');

// ---- 2. O degrau não troca com o stack (antes era fração do stack: Alto a 35bb, Médio a 55bb e Baixo a 80bb)
check('3x do HJ contra o UTG1 a 30bb e a 55bb: o mesmo degrau', [30, 55].map(S => cat({ acao: 'vs_3Bet', aposta: 6, stack: S, heroPos: 'UTG1', vilaoPos: 'HJ' })), ['Médio', 'Médio']);
check('2,75x é Baixo, 4x é Alto', [5.5, 8].map(a => cat({ acao: 'vs_3Bet', aposta: a, stack: 30, heroPos: 'UTG1', vilaoPos: 'HJ' })), ['Baixo', 'Alto']);
check('a régua é o open da árvore da cadeira (BTN a 40bb abre 2,1: 7,35 = 3,5x)', cat({ acao: 'vs_3Bet', aposta: 7.35, stack: 40, heroPos: 'BTN', vilaoPos: 'SB' }), 'Médio');

// ---- 3. Arredondar a aposta (1,5%) não troca o degrau dos tamanhos que o solver usa
const MULTS = [2, 2.5, 2.75, 3, 3.25, 3.5, 3.75, 4, 4.25, 4.5, 5];
for (const m of MULTS) for (const e of [0.985, 1.015]) {
  const f = (x) => cat({ acao: 'vs_Raise_and_3Bet', aposta: x * 2, stack: 55, heroPos: 'BB', vilaoPos: 'HJ', qtd: 2, callers: ['UTG1'] });
  check(`3-bet ${m}x × ${e}`, f(m * e), f(m));
}
for (const m of [2, 2.2, 2.3, 2.5, 2.6, 3]) for (const e of [0.985, 1.015]) {
  const f = (x) => cat({ acao: 'vs_4Bet', aposta: x * 8.4, stack: 100, heroPos: 'CO', vilaoPos: 'LJ', anterior: 8.4 });
  check(`4-bet ${m}x × ${e}`, f(m * e), f(m));
}

// ---- 4. 4-bet: vezes o 3-bet (o do estudo quando não há Minha Bet)
check('4-bet de 21 sobre o 3-bet de 8,4 do estudo (2,5x): Médio', cat({ acao: 'vs_4Bet', aposta: 21, stack: 100, heroPos: 'CO', vilaoPos: 'LJ' }), 'Médio');
check('4-bet de 2x: Baixo; de 3x: Alto', [16.8, 25.2].map(a => cat({ acao: 'vs_4Bet', aposta: a, stack: 100, heroPos: 'CO', vilaoPos: 'LJ' })), ['Baixo', 'Alto']);
check('4-bet que cobre o stack: All-in Total', cat({ acao: 'vs_4Bet', aposta: 40, stack: 40, heroPos: 'CO', vilaoPos: 'LJ' }), 'All-in Total');
check('shove de quem tem menos (allin): All-in Total', cat({ acao: 'vs_3Bet', aposta: 10, stack: 20, heroPos: 'CO', vilaoPos: 'BB', allin: true }), 'All-in Total');

// ---- 5. Frio (vs_Raise_and_3Bet): sempre degraus normais (Baixo/Médio/Alto), sem família Squeeze
check('MAO_AK: LJ abre 2,02, HJ paga, CO 3-beta 6,03 (BB a 25,2bb): Médio (sem Squeeze -)',
  cat({ acao: 'vs_Raise_and_3Bet', aposta: 6.03, stack: 25.2, heroPos: 'BB', vilaoPos: 'CO', qtd: 3, callers: ['LJ', 'HJ'] }), 'Médio');
check('frio com 3 no pote (SB 3-beta 7 sobre open do UTG1 e call do LJ): Médio (sem Squeeze -)',
  cat({ acao: 'vs_Raise_and_3Bet', aposta: 7, stack: 25, heroPos: 'BB', vilaoPos: 'SB', qtd: 3, callers: ['UTG1', 'LJ'] }), 'Médio');
check('frio heads-up (só quem abriu): Médio', cat({ acao: 'vs_Raise_and_3Bet', aposta: 6, stack: 55, heroPos: 'BB', vilaoPos: 'HJ', qtd: 2, callers: ['UTG1'] }), 'Médio');
check('frio com 3 no pote sem Villains (6,9 sobre 2): Médio (sem Squeeze -)',
  cat({ acao: 'vs_Raise_and_3Bet', aposta: 6.9, stack: 50, heroPos: 'BB', vilaoPos: 'LJ', qtd: 3 }), 'Médio');
check('frio com 3 no pote: Baixo (<2,875x) e Alto (>=3,875x) sem Squeeze -',
  [5.5, 8].map(a => cat({ acao: 'vs_Raise_and_3Bet', aposta: a, stack: 25, heroPos: 'BB', vilaoPos: 'CO', qtd: 3, callers: ['LJ', 'HJ'] })), ['Baixo', 'Alto']);
check('frio com 3 no pote e o UTG1 no 3-bet: não cabe caller do open antes dele (o 3º pagou o 3-bet)',
  CP._interno.callersAntes({ acao: 'vs_Raise_and_3Bet', heroPos: 'BB', vilaoPos: 'UTG1', qtd: 3, callers: [] }), 0);
check('fora dos re-raises a régua não responde', cat({ acao: 'vs_Raise', aposta: 2, stack: 30, heroPos: 'BB', vilaoPos: 'CO' }), null);

// ---- 6. Escada do VIZINHO: sempre degraus normais (Baixo/Médio/Alto) em todos os re-raises
check('escada do 3-bet', CP.escada('vs_3Bet', 'Médio'), ['Baixo', 'Médio', 'Alto']);
check('escada do 3-bet (sem Squeeze -)', CP.escada('vs_3Bet', 'Alto'), ['Baixo', 'Médio', 'Alto']);
check('escada do vs_Raise_and_3Bet', CP.escada('vs_Raise_and_3Bet', 'Médio'), ['Baixo', 'Médio', 'Alto']);
check('escada do 4-bet', CP.escada('vs_4Bet', 'Alto'), ['Baixo', 'Médio', 'Alto']);

// ---- 7. Villains da planilha no vs 3-bet: quem abriu (antes de você) é a cadeira a mais quando largou
check('abridor largou: fora do pote', ViloesMao.separarAbridor('vs_3Bet', 'BTN', 1, ['UTG1']), { abridor: 'UTG1', noPote: [] });
check('abridor pagou o squeeze: no pote', ViloesMao.separarAbridor('vs_3Bet', 'BTN', 2, ['UTG1']), { abridor: 'UTG1', noPote: ['UTG1'] });
check('open seu, flat atrás: sem abridor', ViloesMao.separarAbridor('vs_3Bet', 'UTG1', 2, ['BTN']), { abridor: null, noPote: ['BTN'] });
check('frio não tem abridor de call', ViloesMao.separarAbridor('vs_Raise_and_3Bet', 'BB', 2, ['UTG1']).abridor, null);

// ---- 8. Tamanhos padrão: o open da árvore e o squeeze em cima do seu call
check('Minha Bet do squeeze em cima do seu call = o open que você pagou', AP.minhaPre({ acao: 'vs_3Bet', heroPos: 'BTN', vilaoPos: 'BB', stack: 30, abridor: 'UTG1' }).valor, 2);
check('Bet Vilão do squeeze = o do estudo (UTG1 vs squeeze do BB a 30bb)', AP.pre({ acao: 'vs_3Bet', heroPos: 'BTN', vilaoPos: 'BB', stack: 30, qtd: 1, abridor: 'UTG1' }).valor, 8);
check('open da árvore: RFI da cadeira, não o open grande do estudo vizinho', AP._interno.openDaArvore('BTN', 40).valor, 2.1);

// ---- 9. Pote: quem abriu e largou deixa o open (11,6 do print vira 13,6)
const pote = (o) => PotEngine.potePreFlop(Object.assign({ acao: 'vs_3Bet', qtd: 1, heroPos: 'BTN', villainPos: 'BB', villainBet: 8, heroBet: 2, stack: 30 }, o)).pot;
check('pote do vs 3-bet no seu open', pote({}), 11.6);
check('pote do squeeze em cima do seu call (o open morto do UTG1)', pote({ abridor: 'UTG1' }), 13.6);
check('quem abriu e pagou o squeeze não entra duas vezes', pote({ abridor: 'UTG1', qtd: 2, callers: ['UTG1'] }), 19.6);

// ---- 10. Transform: o estudo é re-derivado pela mesma régua e o validador aceita quem abriu nos Villains
const HDR = ['My_Position', 'My_Hand', 'Stack_Real', 'Action_Type', 'PFR_Position', 'Num_Players_In_Pot', 'Bet_Raise_Size_BB',
  'Recommended_Action', 'Frequency', 'Sizing', 'Bet_Raise_Category', 'Format', 'Villains'];
const DB = construirDB({
  RFI: [['ABSURDA', 'My_Position', 'My_Hand', 'Stack_Bucket', 'Recommended_Action', 'Frequency', 'Sizing', 'Format'],
    ['30_BTN_AKs_Unopened_-_0', 'BTN', 'AKs', 30, 'Raise', 1, '2,00x', 'CHIP / EV'],
    ['30_UTG1_AKs_Unopened_-_0', 'UTG1', 'AKs', 30, 'Raise', 1, '2,00x', 'CHIP / EV']],
  vs_RR: [HDR,
    ['BTN', 'Q10s', 30, 'vs_3Bet', 'BB', 1, 8, 'Call', 1, '-', 'Alto', 'CHIP / EV', 'UTG1'],
    ['BTN', 'Q10s', 30, 'vs_3Bet', 'BB', 1, 7.5, 'Fold', 1, '-', 'Alto', 'CHIP / EV', ''],
    ['UTG1', 'AQo', 30, 'vs_3Bet', 'BB', 2, 8, 'Call', 1, '-', 'Alto', 'CHIP / EV', 'BTN'],
    ['CO', 'AQo', 30, 'vs_3Bet', 'BB', 1, 30, 'Call', 1, '-', 'All-in Total', 'CHIP / EV', '']]
}, 'PRE');
check('3-bet de 8 sobre call do BTN (4x): célula Alto', (DB.ABSURDA['PREFLOP_30_BTN_Q10s_vs_3Bet_BB_1_Alto'] || []).map(a => a.type), ['CALL']);
check('3-bet de 7,5 no seu open (3,75x): célula Médio', (DB.ABSURDA['PREFLOP_30_BTN_Q10s_vs_3Bet_BB_1_Médio'] || []).map(a => a.type), ['FOLD']);
check('3-bet de 8 com flat atrás (UTG1, qtd 2, 4x): célula Alto', !!DB.ABSURDA['PREFLOP_30_UTG1_AQo_vs_3Bet_BB_2_Alto'], true);
check('all-in segue All-in Total', !!DB.ABSURDA['PREFLOP_30_CO_AQo_vs_3Bet_BB_1_All-in Total'], true);
check('quem abriu nos Villains não é erro de planilha', DB._META.planilha.villainsInvalidoTotal, 0);
check('o NÓ do 3-bet sobre call tem quem abriu', DB.COBERTURA['CHIP / EV']['PREFLOP_30_BTN_Q10s_vs_3Bet_BB_1_Alto|UTG1|8'], 1);
check('tabela de opens da árvore no PADRAO_APOSTA', DB.PADRAO_APOSTA.OPEN, [['BTN', 30, 2], ['UTG1', 30, 2]]);

console.log(`categoria-pre: ${pass} ok, ${fail} falha(s)`);
if (fail) process.exit(1);
