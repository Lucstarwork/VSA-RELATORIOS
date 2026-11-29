// Testes de identidade.js (F1 — refactor de paridade). Roda: node tests/identidade.mjs
// Garante que a composição de chaves reproduz byte-a-byte o formato inline atual
// do index.html (menos o nível morto PRIMÁRIA) e que `casar` respeita a ordem.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { gerarCandidatosPostflop, gerarCandidatosPreflop, casar, doVillains, parseTextura, classeTextura, transicao, familiaForca, canonizarMaoExata } = require('../public/identidade.js');
const MaoBoard = require('../public/mao-board.js');

let pass = 0, fail = 0;
function check(nome, cond) {
  if (cond) { pass++; } else { fail++; console.error('FALHOU:', nome); }
}
function eq(nome, a, b) {
  const ok = a === b;
  if (!ok) console.error(`FALHOU: ${nome}\n   esperado: ${b}\n   obtido:   ${a}`);
  ok ? pass++ : fail++;
}
const eqJ = (nome, a, b) => eq(nome, JSON.stringify(a), JSON.stringify(b)); // compara conteúdo, não referência
const acao = (t) => [{ type: t, freq: 1 }];

// === gerarCandidatosPostflop — FLOP (sem força na EXATO, betcat N/A) ===
const flop = gerarCandidatosPostflop({
  street: 'FLOP', macroState: 'SRP', heroRole: 'AGRESSOR', heroPos: 'IP',
  texture: 'K-High Two-Tone Dynamic', strength: 'TPTK', exactHand: 'KeQe',
  action: 'PFR_Bet', villain: 'BB', stack: '35', betcat: 'N/A'
});
const bF = 'FLOP_SRP_AGRESSOR_IP_K-High Two-Tone Dynamic';
check('flop NÃO contém PRIMÁRIA (nível morto removido)', !flop.some(c => c.matchType === 'PRIMÁRIA' || c.dict === 'PRIMARIA'));
eq('flop EXATO(ABSURDA) key (com a força desde 13/10/2026)', flop[0].key, `${bF}_TPTK_KeQe_PFR_Bet_BB_35_N/A`);
eq('flop FORTE(EXATO) key', flop[1].key, `${bF}_TPTK_PFR_Bet_BB_35_N/A`);
eq('flop ÁRVORE key (dropa só a textura)', flop[2].key, `FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet_BB_35_N/A`);
eq('flop PROFUNDIDADE key (dropa textura+vilão, marca HU)', flop[3].key, `FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet_HU_35_N/A`);
eq('flop CONFRONTO key (dropa textura+stack)', flop[4].key, `FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet_BB_N/A`);
eq('flop PRÓXIMO(AUXILIAR) key', flop[5].key, `${bF}_TPTK_PFR_Bet_N/A`);
eq('flop ANÁLOGO(GENÉRICA) key', flop[6].key, `${bF}_TPTK_PFR_Bet`);
eq('flop POSIÇÃO key (dropa textura, mantém pot+papel+posição)', flop[8].key, `FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet`);
eq('flop PAPEL key (só papel, sem pot/posição/board)', flop[9].key, `FLOP_AGRESSOR_TPTK_PFR_Bet`);
eq('flop BASE(PISO) key', flop[10].key, `FLOP_TPTK_PFR_Bet`);
eq('flop FAMÍLIA key (última banda)', flop[11].key, `FLOP_TPTK_PFR_Bet`);
eq('flop 12 bandas: ÁRVORE/PROFUNDIDADE/CONFRONTO antes do PRÓXIMO', flop.map(c => c.matchType).join('>'),
  'ABSURDA>EXATO>VILAO_STACK>STACK>VILAO>AUXILIAR>GENÉRICA>CLUSTER>POSICAO>PAPEL>PISO>FAMÍLIA');
// Bandas sem vilão na chave preferem estudo HU (o MW só entra se a banda não tiver HU).
eq('flop preferirHU só nas bandas sem vilão', flop.filter(c => c.preferirHU).map(c => c.dict).join('>'),
  'AUXILIAR>GENERICA>CLUSTER>POSICAO>PAPEL>PISO>FAMILIA');

// === gerarCandidatosPostflop — TURN (força e textura do flop na EXATO, betcat presente) ===
const turn = gerarCandidatosPostflop({
  street: 'TURN', macroState: 'SRP_UTG', heroRole: 'AGRESSOR', heroPos: 'IP',
  texture: 'A-High Rainbow Dry', texturaAnterior: 'A-High Rainbow Semi-Dry', strength: 'OVP+', exactHand: 'AcAd',
  action: 'FC_Bet', villain: 'BB', stack: '40', betcat: 'Bet_Small'
});
const bT = 'TURN_SRP_UTG_AGRESSOR_IP_A-High Rainbow Dry';
eq('turn EXATO(ABSURDA) leva a textura do flop antes da do turn e a força antes da mão', turn[0].key,
  `TURN_SRP_UTG_AGRESSOR_IP_A-High Rainbow Semi-Dry_A-High Rainbow Dry_OVP+_AcAd_FC_Bet_BB_40_Bet_Small`);
eq('turn FORTE(EXATO) key', turn[1].key, `${bT}_OVP+_FC_Bet_BB_40_Bet_Small`);
eqJ('turn TRANSIÇÃO logo depois da FORTE', [turn[2].dict, turn[2].key], ['TRANSICAO', `TURN_SRP_UTG_AGRESSOR_IP_${transicao('A-High Rainbow Semi-Dry', 'A-High Rainbow Dry')}_OVP+_FC_Bet_BB_40_Bet_Small`]);
eq('turn ÁRVORE key (TR mantém PFR no macroState)', turn[3].key, `TURN_SRP_UTG_AGRESSOR_IP_OVP+_FC_Bet_BB_40_Bet_Small`);
eq('turn PROFUNDIDADE key', turn[4].key, `TURN_SRP_UTG_AGRESSOR_IP_OVP+_FC_Bet_HU_40_Bet_Small`);
eq('turn CONFRONTO key', turn[5].key, `TURN_SRP_UTG_AGRESSOR_IP_OVP+_FC_Bet_BB_Bet_Small`);
eq('turn PRÓXIMO(AUXILIAR) key', turn[6].key, `${bT}_OVP+_FC_Bet_Bet_Small`);
eq('turn ANÁLOGO(GENÉRICA) key', turn[7].key, `${bT}_OVP+_FC_Bet`);
eq('turn CLUSTER key (textura de classe)', turn[8].key, `TURN_SRP_UTG_AGRESSOR_IP_A-High Rainbow_OVP+_FC_Bet`);
eq('turn POSIÇÃO key (TR mantém PFR no macroState)', turn[9].key, `TURN_SRP_UTG_AGRESSOR_IP_OVP+_FC_Bet`);
eq('turn PAPEL key (só papel, sem pot/PFR/posição)', turn[10].key, `TURN_AGRESSOR_OVP+_FC_Bet`);
eq('turn BASE(PISO) key', turn[11].key, `TURN_OVP+_FC_Bet`);

// === gerarCandidatosPostflop — MULTIWAY (só as 2 bandas do topo, chave com villain='MW') ===
const mw = gerarCandidatosPostflop({
  street: 'TURN', macroState: 'SRP', heroRole: 'DEFENSOR', heroPos: 'IP',
  texture: 'A-High Rainbow Dry', texturaAnterior: 'A-High Rainbow Semi-Dry', strength: 'TPTK', exactHand: 'AcKc',
  action: 'FC_Bet', villain: 'MW', stack: '40', betcat: 'Bet_Small', multiway: true
});
// Ladder MW: EXATO-MW → FORTE-MW → TRANSIÇÃO-MW → STACK-MW → EXATO → FORTE → PRÓXIMO↓ (todo estudo MW antes do HU).
eq('multiway dicts na ordem certa', mw.map(c => c.dict).join('>'),
  'ABSURDA>PERFEITA>TRANSICAO>STACK>ABSURDA_VA>PERFEITA_VA>AUXILIAR>GENERICA>CLUSTER>POSICAO>PAPEL>PISO>FAMILIA');
check('EXATO-MW (0) chaveia por MW', mw[0].key.includes('_MW_'));
check('FORTE-MW (1) chaveia por MW', mw[1].key.includes('_MW_'));
check('TRANSIÇÃO-MW (2) chaveia por MW', mw[2].dict === 'TRANSICAO' && mw[2].key.includes('_MW_'));
check('STACK-MW (3) chaveia por MW e segura stack', mw[3].dict === 'STACK' && mw[3].key.includes('_MW_40_'));
check('EXATO (4) dropa o vilão (sem _MW_) e mantém o combo exato', !mw[4].key.includes('_MW_') && mw[4].key.includes('AcKc'));
check('EXATO-MW e EXATO levam a textura do flop; FORTE não', [mw[0], mw[4]].every(c => c.key.includes('_A-High Rainbow Semi-Dry_A-High Rainbow Dry_'))
  && [mw[1], mw[5]].every(c => !c.key.includes('Semi-Dry')));
check('FORTE (5) dropa o vilão (sem _MW_)', !mw[5].key.includes('_MW_'));
check('bandas de baixo (PRÓXIMO↓) sem _MW_', mw.slice(6).every(c => !c.key.includes('_MW_')));
// Multiway usa de propósito o estudo HU nas bandas de baixo: nada de preferência HU aqui.
check('multiway não marca preferirHU', !mw.some(c => c.preferirHU));

// === gerarCandidatosPreflop — 3 níveis ===
const pre = gerarCandidatosPreflop({ keyAbsurda: 'PREFLOP_A', keyAuxiliar: 'PREFLOP_B', keyGen: 'PREFLOP_C' });
eq('pre ordem/matchTypes', pre.map(c => c.matchType).join('>'), 'ABSURDA>AUXILIAR>GENÉRICA');
eq('pre keys', pre.map(c => c.key).join(','), 'PREFLOP_A,PREFLOP_B,PREFLOP_C');

// === gerarCandidatosPreflop — banda FORTE (PRE_STACK) ===
const preVs = gerarCandidatosPreflop({
  keyAbsurda: 'PREFLOP_35_BB_AKs_vs_Raise_UTG_1_Open - Padrão',
  keyPreStack: 'PREFLOP_35_BB_AKs_vs_Raise_Open - Padrão',
  keyAuxiliar: 'PREFLOP_BB_AKs_vs_Raise_Open - Padrão',
  keyGen: 'PREFLOP_AKs_vs_Raise'
});
eq('pre vs_* ladder com FORTE', preVs.map(c => c.matchType).join('>'), 'ABSURDA>PRE_STACK>AUXILIAR>GENÉRICA');
eq('pre PRE_STACK usa dict próprio', preVs[1].dict, 'PRE_STACK');
// Unopened: keyPreStack null → banda pulada (RFI congelado)
const preUnop = gerarCandidatosPreflop({
  keyAbsurda: 'PREFLOP_35_BTN_AKs_Unopened_-_0', keyPreStack: null,
  keyAuxiliar: 'PREFLOP_BTN_AKs_Unopened_N/A', keyGen: 'PREFLOP_AKs_Unopened'
});
eq('Unopened pula PRE_STACK', preUnop.map(c => c.matchType).join('>'), 'ABSURDA>AUXILIAR>GENÉRICA');

// Cobertura PRE_STACK: stack estudado, opener diferente → ABSURDA miss, FORTE acha
const dbPre = {
  ABSURDA: {}, AUXILIAR: {}, GENERICA: {},
  PRE_STACK: { 'PREFLOP_35_BB_AKs_vs_Raise_Open - Padrão': acao('3BET') }
};
const rPre = casar(preVs, dbPre);
// Desde 31/10/2026 o PRE_STACK é empréstimo (a mão não tem estudo no EXATO): sai VIZINHO, com dict PRE_STACK.
eq('PRE_STACK acha quando muda só o opener (empréstimo VIZINHO)', rPre.matchType, 'VIZINHO');
eq('PRE_STACK devolve a ação estudada', rPre.actionsList[0].type, '3BET');
eq('PRE_STACK diz a origem', rPre.origem, 'mesmo stack, vilões juntos');
eq('PRE_STACK leva o dict (o guardião de stack não mexe)', rPre.dict, 'PRE_STACK');

// === casar — ordem e fallthrough ===
const DBcheio = { ABSURDA: { kA: acao('ABS') }, PERFEITA: { kP: acao('PER') }, AUXILIAR: { kX: acao('AUX') }, GENERICA: { kG: acao('GEN') }, PISO: { kZ: acao('PIS') } };
const cands = [
  { matchType: 'ABSURDA', dict: 'ABSURDA', key: 'kA' },
  { matchType: 'EXATO', dict: 'PERFEITA', key: 'kP' },
  { matchType: 'AUXILIAR', dict: 'AUXILIAR', key: 'kX' },
  { matchType: 'GENÉRICA', dict: 'GENERICA', key: 'kG' },
  { matchType: 'PISO', dict: 'PISO', key: 'kZ' },
];
eq('casar pega o 1º hit (ABSURDA)', casar(cands, DBcheio).matchType, 'ABSURDA');
// só AUXILIAR presente → cai nele
const soAux = casar(cands, { AUXILIAR: { kX: acao('AUX') } });
eq('casar fallthrough até AUXILIAR', soAux.matchType, 'AUXILIAR');
eq('casar fallthrough devolve a lista certa', soAux.actionsList[0].type, 'AUX');
// nada bate → vazio
eq('casar miss total = vazio', casar(cands, {}).matchType, '');

// === casar — mão sem estudo no pré-flop: sem vizinho estudado, PRE_STACK antes da média cega ===
// A média AUXILIAR/GENÉRICA larga o stack e mistura regimes (raso×profundo); a PRE_STACK mantém o stack.
// Ordem pré sem vizinho: ABSURDA>PRE_STACK>AUXILIAR>GENÉRICA. O PRE_STACK sai VIZINHO (empréstimo); as médias
// seguem com o próprio rótulo.
const candsPre = [
  { matchType: 'ABSURDA', dict: 'ABSURDA', key: 'PREFLOP_kA' },
  { matchType: 'PRE_STACK', dict: 'PRE_STACK', key: 'PREFLOP_kS' },
  { matchType: 'AUXILIAR', dict: 'AUXILIAR', key: 'PREFLOP_kX' },
  { matchType: 'GENÉRICA', dict: 'GENERICA', key: 'PREFLOP_kG' },
];
const rSemEstudo = casar(candsPre, { PRE_STACK: { PREFLOP_kS: acao('PST') }, AUXILIAR: { PREFLOP_kX: acao('AUX') } });
eq('mão sem estudo e sem vizinho: PRE_STACK antes da média cega (selo VIZINHO)', rSemEstudo.matchType, 'VIZINHO');
eq('PRE_STACK devolve o estudo do mesmo stack', rSemEstudo.actionsList[0].type, 'PST');
const rSemPreStack = casar(candsPre, { AUXILIAR: { PREFLOP_kX: acao('AUX') }, GENERICA: { PREFLOP_kG: acao('GEN') } });
eq('sem PRE_STACK cai em AUXILIAR', rSemPreStack.matchType, 'AUXILIAR');
eq('AUXILIAR vem antes da GENÉRICA', rSemPreStack.actionsList[0].type, 'AUX');
eq('só GENÉRICA estudada', casar(candsPre, { GENERICA: { PREFLOP_kG: acao('GEN') } }).matchType, 'GENÉRICA');
eq('nada estudado = vazio (a REDE decide)', casar(candsPre, {}).matchType, '');
// Não existe mais placeholder (coluna Inferido?, retirada em 30/10/2026): linha na ABSURDA é estudo da mão.
eq('linha na ABSURDA é o EXATO da mão', casar(candsPre, { ABSURDA: { PREFLOP_kA: acao('ABS') }, PRE_STACK: { PREFLOP_kS: acao('PST') } }).actionsList[0].type, 'ABS');

// === casar — VIZINHO empresta o IRMÃO DE TAMANHO antes da média (eixo monotônico) ===
// Para a mão sem estudo, o tamanho vizinho ESTUDADO é a melhor fonte — mantém pos/vilão/stack, muda
// só o betcat. Caso real: 105s LJ vs Open-Alto herda o Open-Padrão (FOLD 100%) em vez da GENÉRICA
// cega ao tamanho/posição (79/21/0).
const candsIrmao = gerarCandidatosPreflop({
  keyAbsurda: 'PREFLOP_45_LJ_105s_vs_Raise_UTG1_1_Open - Alto',
  keyIrmaosAposta: [
    'PREFLOP_45_LJ_105s_vs_Raise_UTG1_1_Open - Padrão',      // vizinho mais próximo
    'PREFLOP_45_LJ_105s_vs_Raise_UTG1_1_Open - Muito Alto',  // outro lado
    'PREFLOP_45_LJ_105s_vs_Raise_UTG1_1_Min-Open'
  ],
  keyPreStack: 'PREFLOP_45_LJ_105s_vs_Raise_Open - Alto',
  keyAuxiliar: 'PREFLOP_LJ_105s_vs_Raise_Open - Alto',
  keyGen: 'PREFLOP_105s_vs_Raise'
});
eq('irmãos entram como betSizeSibling (dict ABSURDA) logo após a ABSURDA',
  String(candsIrmao.slice(1, 4).every(c => c.betSizeSibling === true && c.dict === 'ABSURDA')), 'true');
eq('irmãos vêm antes de PRE_STACK/AUXILIAR/GENÉRICA',
  candsIrmao.map(c => c.matchType).join('>'), 'ABSURDA>VIZINHO>VIZINHO>VIZINHO>PRE_STACK>AUXILIAR>GENÉRICA');

// Open-Alto sem estudo; irmão Padrão = FOLD; média = CALL. Herda o FOLD do vizinho.
const rIrmao = casar(candsIrmao, {
  ABSURDA: { 'PREFLOP_45_LJ_105s_vs_Raise_UTG1_1_Open - Padrão': acao('FOLD') },
  AUXILIAR: {}, GENERICA: { 'PREFLOP_105s_vs_Raise': acao('CALL') }
});
eq('mão sem estudo herda o irmão de tamanho (não a média cega)', rIrmao.matchType, 'VIZINHO');
eq('VIZINHO→irmão devolve o FOLD do Open-Padrão', rIrmao.actionsList[0].type, 'FOLD');
eq('VIZINHO→irmão registra a chave do vizinho estudado', rIrmao.matchedKey, 'PREFLOP_45_LJ_105s_vs_Raise_UTG1_1_Open - Padrão');
eq('VIZINHO diz de onde emprestou', rIrmao.origem, 'mesmo spot, outro tamanho de aposta');

// Irmão mais próximo sem estudo → pega o próximo irmão estudado (não a média).
const rIrmaoPula = casar(candsIrmao, {
  ABSURDA: { 'PREFLOP_45_LJ_105s_vs_Raise_UTG1_1_Open - Muito Alto': acao('FOLD') },
  AUXILIAR: {}, GENERICA: { 'PREFLOP_105s_vs_Raise': acao('CALL') }
});
eq('irmão mais próximo sem estudo: pega o próximo irmão estudado', rIrmaoPula.actionsList[0].type, 'FOLD');
eq('pulou pro Muito Alto (Padrão sem estudo)', rIrmaoPula.matchedKey, 'PREFLOP_45_LJ_105s_vs_Raise_UTG1_1_Open - Muito Alto');

// Nenhum irmão estudado → cai na média AUXILIAR, com o rótulo dela.
const rIrmaoNada = casar(candsIrmao, { AUXILIAR: { 'PREFLOP_LJ_105s_vs_Raise_Open - Alto': acao('AUX') } });
eq('sem irmão estudado cai na média AUXILIAR', rIrmaoNada.matchType, 'AUXILIAR');
eq('sem irmão → dados da média', rIrmaoNada.actionsList[0].type, 'AUX');

// Mão com estudo próprio: o EXATO vence e nenhum irmão entra.
const rNormalIrmao = casar(candsIrmao, {
  ABSURDA: {
    'PREFLOP_45_LJ_105s_vs_Raise_UTG1_1_Open - Alto': acao('RAISE'),   // estudo real do próprio betcat
    'PREFLOP_45_LJ_105s_vs_Raise_UTG1_1_Open - Padrão': acao('FOLD')
  }, AUXILIAR: {}, GENERICA: {}
});
eq('ABSURDA real vence (não vira empréstimo de irmão)', rNormalIrmao.matchType, 'ABSURDA');
eq('ABSURDA real devolve o próprio estudo', rNormalIrmao.actionsList[0].type, 'RAISE');
// Até 30/10/2026 a mão sem estudo ia direto ao PRE_STACK; agora o irmão estudado vem antes dele.
eq('irmão de tamanho vence o PRE_STACK', casar(candsIrmao, {
  ABSURDA: { 'PREFLOP_45_LJ_105s_vs_Raise_UTG1_1_Open - Padrão': acao('FOLD') },
  PRE_STACK: { 'PREFLOP_45_LJ_105s_vs_Raise_Open - Alto': acao('PST') }
}).actionsList[0].type, 'FOLD');

// === casar — VIZINHO empresta pelo STACK e pelo VILÃO vizinhos antes da média cega ===
// Caso real (06/10/2026): BTN 87s vs Raise do HJ a 4bb sem estudo; o mesmo spot a 6bb é FOLD
// 100%, mas a AUXILIAR (todos os stacks de 6 a 160bb) dava CALL 52,5 / RAISE 25,7 / FOLD 21,8.
const pre87 = (s, vil = 'HJ', bc = 'Open - Padrão') => `PREFLOP_${s}_BTN_87s_vs_Raise_${vil}_1_${bc}`;
const ln = Math.log;
const vizStack = (S, stacks) => stacks.map(s => ({ key: pre87(s), ln: ln(s / S), stack: s }));
const ORD = ['UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
const vizVilao = (S, pares) => pares.map(([vil, s]) => ({ key: pre87(s, vil), ln: ln(s / S), stack: s, vilao: vil, cadeira: Math.abs(ORD.indexOf(vil) - ORD.indexOf('HJ')) }));
const cands87 = (S, opts = {}) => gerarCandidatosPreflop({
  keyAbsurda: pre87(S),
  keyIrmaosAposta: opts.irmaos || [],
  vizinhosStack: vizStack(S, opts.stacks || [6, 7, 8, 10, 12]),
  vizinhosVilao: vizVilao(S, opts.viloes || []),
  keyPreStack: `PREFLOP_${S}_BTN_87s_vs_Raise_Open - Padrão`,
  keyAuxiliar: 'PREFLOP_BTN_87s_vs_Raise_Open - Padrão',
  keyGen: 'PREFLOP_87s_vs_Raise'
});
const mix = (pares) => pares.map(([t, f]) => ({ type: t, freq: f }));
const aux87 = { 'PREFLOP_BTN_87s_vs_Raise_Open - Padrão': mix([['CALL', 0.525], ['RAISE', 0.257], ['FOLD', 0.218]]) };
const soma = (lista, tipo) => lista.filter(a => a.type === tipo).reduce((s, a) => s + a.freq, 0) / lista.reduce((s, a) => s + a.freq, 0);

const c87 = cands87(4, { viloes: [['UTG1', 4]] });
eq('vizinhos de stack e de vilão entram depois dos irmãos de tamanho e antes do PRE_STACK',
  c87.map(c => c.stackSibling ? 'S' : c.vilaoSibling ? 'V' : c.matchType).join('>'), 'ABSURDA>S>S>S>S>S>V>PRE_STACK>AUXILIAR>GENÉRICA');

const r87 = casar(cands87(4), { ABSURDA: { [pre87(6)]: acao('FOLD'), [pre87(12)]: acao('FOLD') }, AUXILIAR: aux87 });
eq('4bb sem estudo herda o mesmo spot a 6bb (não a média de 6 a 160bb)', r87.actionsList[0].type, 'FOLD');
eq('4bb: FOLD 100%', soma(r87.actionsList, 'FOLD'), 1);
eq('4bb registra a chave de 6bb', r87.matchedKey, pre87(6));
eq('4bb sai com o selo VIZINHO', r87.matchType, 'VIZINHO');
check('origem diz de onde veio (6bb)', /6bb/.test(r87.origem || ''));

// Cercado dos dois lados até 1,6x: interpola em log-stack. 20bb entre 17 (FOLD) e 22 (CALL).
const cInt = gerarCandidatosPreflop({ keyAbsurda: pre87(20), vizinhosStack: vizStack(20, [17, 22]), keyAuxiliar: 'aux' });
const rInt = casar(cInt, { ABSURDA: { [pre87(17)]: acao('FOLD'), [pre87(22)]: acao('CALL') }, AUXILIAR: { aux: acao('RAISE') } });
const tEsp = ln(20 / 17) / ln(22 / 17);
check('interpola: CALL pesa pela distância em log', Math.abs(soma(rInt.actionsList, 'CALL') - tEsp) < 1e-9);
check('interpola: as frequências somam 1', Math.abs(rInt.actionsList.reduce((s, a) => s + a.freq, 0) - 1) < 1e-9);
eq('interpola: chave exibida é a do lado mais pesado (22bb)', rInt.matchedKey, pre87(22));
check('interpola: não muda a lista do DB (copia as linhas)', rInt.actionsList.every(a => a.freq < 1));

// Ordem medida: mesmo spot perto > outros vilões perto > PRE_STACK > mesmo spot até 2,5x > média.
const kPS = 'PREFLOP_10_BTN_87s_vs_Raise_Open - Padrão';
const ordem = (dbAbs, extra = {}) => casar(gerarCandidatosPreflop({
  keyAbsurda: pre87(10), vizinhosStack: vizStack(10, [5, 14, 20, 25, 30]), vizinhosVilao: vizVilao(10, [['UTG1', 12], ['CO', 10]]),
  keyPreStack: kPS, keyAuxiliar: 'aux', keyGen: 'gen'
}), { ABSURDA: { ...dbAbs }, PRE_STACK: { [kPS]: acao('PST') }, AUXILIAR: { aux: acao('AUX') }, ...extra });
eq('mesmo spot a 1,4x vence outro vilão e PRE_STACK', ordem({ [pre87(14)]: acao('PERTO'), [pre87(12, 'UTG1')]: acao('VIL') }).actionsList[0].type, 'PERTO');
eq('outro vilão perto vence o PRE_STACK', ordem({ [pre87(12, 'UTG1')]: acao('VIL'), [pre87(20)]: acao('LONGE') }).actionsList[0].type, 'VIL');
eq('PRE_STACK vence o mesmo spot a 2x', ordem({ [pre87(20)]: acao('LONGE') }).actionsList[0].type, 'PST');
eqJ('PRE_STACK no meio da cascata sai como empréstimo (VIZINHO, dict PRE_STACK)', (r => [r.matchType, r.dict, r.origem])(ordem({ [pre87(20)]: acao('LONGE') })), ['VIZINHO', 'PRE_STACK', 'mesmo stack, vilões juntos']);
eq('mesmo spot a 2,5x vence a média', ordem({ [pre87(25)]: acao('LONGE') }, { PRE_STACK: {} }).actionsList[0].type, 'LONGE');
eq('mesmo spot a 2,5x sai como VIZINHO', ordem({ [pre87(25)]: acao('LONGE') }, { PRE_STACK: {} }).matchType, 'VIZINHO');
eq('mesmo spot a 3x perde pra média (longe demais)', ordem({ [pre87(30)]: acao('LONGE') }, { PRE_STACK: {} }).actionsList[0].type, 'AUX');
eq('a média no fim da cascata sai com o próprio rótulo', ordem({ [pre87(30)]: acao('LONGE') }, { PRE_STACK: {} }).matchType, 'AUXILIAR');
eq('mesmo spot só abaixo (5bb, 2x) e PRE_STACK vazio: usa o de baixo', ordem({ [pre87(5)]: acao('BAIXO') }, { PRE_STACK: {} }).actionsList[0].type, 'BAIXO');

// Outros vilões: peso cai pela metade a cada cadeira de distância (CO a 1, UTG a 3 do HJ).
const cVil = gerarCandidatosPreflop({ keyAbsurda: pre87(10), vizinhosVilao: vizVilao(10, [['CO', 10], ['UTG', 10]]), keyAuxiliar: 'aux' });
const rVilViz = casar(cVil, { ABSURDA: { [pre87(10, 'CO')]: acao('FOLD'), [pre87(10, 'UTG')]: acao('CALL') }, AUXILIAR: { aux: acao('AUX') } });
check('outros vilões: cadeira 1 pesa 4x a cadeira 3 (FOLD 80%)', Math.abs(soma(rVilViz.actionsList, 'FOLD') - 0.8) < 1e-9);
eq('outros vilões: chave exibida é a do vilão mais pesado', rVilViz.matchedKey, pre87(10, 'CO'));
const cVilLonge = gerarCandidatosPreflop({ keyAbsurda: pre87(10), vizinhosVilao: vizVilao(10, [['CO', 17]]), keyAuxiliar: 'aux' });
eq('outro vilão a 1,7x não entra (cai na média)', casar(cVilLonge, { ABSURDA: { [pre87(17, 'CO')]: acao('FOLD') }, AUXILIAR: { aux: acao('AUX') } }).actionsList[0].type, 'AUX');

// Vizinho sem estudo é pulado: 6bb vazio, 7bb (além de 1,6x de 4bb) entra na faixa até 2,5x.
eq('vizinho de stack sem estudo é pulado', casar(cands87(4), { ABSURDA: { [pre87(7)]: acao('FOLD') }, AUXILIAR: aux87 }).matchedKey, pre87(7));
// Irmão de tamanho (mesmo stack) continua na frente do vizinho de stack.
const cIrm = cands87(4, { irmaos: [pre87(4, 'HJ', 'Open - Alto')] });
eq('irmão de tamanho vem antes do vizinho de stack', casar(cIrm, { ABSURDA: { [pre87(4, 'HJ', 'Open - Alto')]: acao('TAM'), [pre87(6)]: acao('FOLD') } }).actionsList[0].type, 'TAM');
// Mão com estudo próprio ignora os vizinhos; mão sem estudo empresta deles.
eq('ABSURDA real ignora vizinhos', casar(cands87(4), { ABSURDA: { [pre87(4)]: acao('RAISE'), [pre87(6)]: acao('FOLD') } }).matchType, 'ABSURDA');
eq('mão sem estudo empresta o vizinho de stack', casar(cands87(4), { ABSURDA: { [pre87(6)]: acao('FOLD') }, AUXILIAR: aux87 }).matchType, 'VIZINHO');

// === casar — INFERIDA (31/10/2026): célula marcada Inferido? = SIM empresta na mesma cascata, com o selo dela ===
// A marca vive em DB.INFERIDA[Format][chave EXATA] (o transform nunca põe a linha SIM numa banda).
{
  const marca = (k, fmt = 'CHIP / EV') => ({ INFERIDA: { [fmt]: { [k]: true } } });
  const comMarca = (extra) => Object.assign({}, marca(pre87(4)), extra);
  const rStack = casar(cands87(4), comMarca({ ABSURDA: { [pre87(6)]: acao('FOLD') }, AUXILIAR: aux87 }));
  eqJ('marcada: o vizinho de stack sai INFERIDA, com a origem', [rStack.matchType, rStack.actionsList[0].type, /6bb/.test(rStack.origem)], ['INFERIDA', 'FOLD', true]);
  const rIrm = casar(cands87(4, { irmaos: [pre87(4, 'HJ', 'Open - Alto')] }), comMarca({ ABSURDA: { [pre87(4, 'HJ', 'Open - Alto')]: acao('TAM') } }));
  eqJ('marcada: irmão de tamanho sai INFERIDA', [rIrm.matchType, rIrm.origem], ['INFERIDA', 'mesmo spot, outro tamanho de aposta']);
  const kPS4 = 'PREFLOP_4_BTN_87s_vs_Raise_Open - Padrão';
  const rPS = casar(cands87(4), comMarca({ PRE_STACK: { [kPS4]: acao('PST') }, AUXILIAR: aux87 }));
  eqJ('marcada: PRE_STACK sai INFERIDA com dict PRE_STACK', [rPS.matchType, rPS.dict, rPS.origem], ['INFERIDA', 'PRE_STACK', 'mesmo stack, vilões juntos']);
  const rMed = casar(cands87(4), comMarca({ AUXILIAR: aux87 }));
  eqJ('marcada: a média também sai INFERIDA (não PRÓXIMO)', [rMed.matchType, rMed.origem, rMed.actionsList.length], ['INFERIDA', 'média de todos os stacks e vilões', 3]);
  eq('sem marca: a mesma média segue PRÓXIMO (AUXILIAR)', casar(cands87(4), { AUXILIAR: aux87 }).matchType, 'AUXILIAR');
  const rGen = casar(gerarCandidatosPreflop({ keyAbsurda: pre87(4), keyGen: 'gen' }), comMarca({ GENERICA: { gen: acao('GEN') } }));
  eqJ('marcada: a GENÉRICA sai INFERIDA com a origem dela', [rGen.matchType, rGen.origem], ['INFERIDA', 'média da mão em qualquer posição']);
  eqJ('marcada sem nada pra emprestar: vazio com o selo INFERIDA (a REDE do app responde)', (r => [r.actionsList.length, r.matchType, r.matchedKey])(casar(cands87(4), marca(pre87(4)))), [0, 'INFERIDA', pre87(4)]);
  eqJ('sem marca e sem nada: vazio sem selo', (r => [r.actionsList.length, r.matchType])(casar(cands87(4), {})), [0, '']);
  const rReal = casar(cands87(4), comMarca({ ABSURDA: { [pre87(4)]: acao('RAISE'), [pre87(6)]: acao('FOLD') } }));
  eqJ('estudo lançado na célula vence a marca', [rReal.matchType, rReal.actionsList[0].type], ['ABSURDA', 'RAISE']);
  eq('marca de outro Format não vale (ICM não marca CHIP / EV)', casar(cands87(4), Object.assign(marca(pre87(4), 'ICM'), { ABSURDA: { [pre87(6)]: acao('FOLD') } })).matchType, 'VIZINHO');
  eq('marca no Format da mão vale (ICM)', casar(cands87(4), Object.assign(marca(pre87(4), 'ICM'), { ABSURDA: { [pre87(6)]: [{ type: 'FOLD', freq: 1, fmt: 'ICM' }] } }), 'ICM').matchType, 'INFERIDA');
}

// === parseTextura — decomposição por eixo (todos os formatos do gerador) ===
const pt1 = parseTextura('K-High Two-Tone OESD');
eq('parse highCard', pt1.highCard, 'K-High');
eq('parse suits', pt1.suits, 'Two-Tone');
eq('parse connectedness', pt1.connectedness, 'OESD');
eq('parse pairing vazio (unpaired)', pt1.pairing, '');
const pt2 = parseTextura('A-High Double-Two-Tone Connected [WH]');
eq('parse double-two-tone', pt2.suits, 'Double-Two-Tone');
eq('parse badge [WH]', pt2.badges.join(','), '[WH]');
const pt3 = parseTextura('Low Low-Paired Two-Tone Dry');
eq('parse pairing Low-Paired', pt3.pairing, 'Low-Paired');
eq('parse highCard Low', pt3.highCard, 'Low');
const pt4 = parseTextura('Q-High Double-Paired Monotone Semi-Dry');
eq('parse Double-Paired', pt4.pairing, 'Double-Paired');
eq('parse Monotone', pt4.suits, 'Monotone');

// === classeTextura — dropa conexão + badges, mantém highCard [pairing] suits ===
eq('classe unpaired', classeTextura('K-High Two-Tone Dynamic'), 'K-High Two-Tone');
eq('classe com badge', classeTextura('A-High Double-Two-Tone Connected [WH]'), 'A-High Double-Two-Tone');
eq('classe paired', classeTextura('Low Low-Paired Two-Tone Dry'), 'Low Low-Paired Two-Tone');
eq('classe monotone', classeTextura('Mid Monotone Semi-Dry'), 'Mid Monotone');
eq('classe double-paired', classeTextura('Q-High Double-Paired Monotone Semi-Dry'), 'Q-High Double-Paired Monotone');
eq('classe formato inesperado devolve original', classeTextura('lixo qualquer'), 'lixo qualquer');
// duas texturas da mesma classe colapsam; conexões diferentes → mesma classe
check('mesma classe: Dynamic e Connected colapsam',
  classeTextura('K-High Two-Tone Dynamic') === classeTextura('K-High Two-Tone Connected'));
check('classes diferentes NÃO colapsam (suits difere)',
  classeTextura('K-High Two-Tone Dynamic') !== classeTextura('K-High Rainbow Dynamic'));

// === CLUSTER entra no ladder postflop, entre GENÉRICA (textura exata) e PISO ===
const cl = flop.find(c => c.matchType === 'CLUSTER');
eq('CLUSTER usa textura de classe (relaxa Dynamic)', cl.key, 'FLOP_SRP_AGRESSOR_IP_K-High Two-Tone_TPTK_PFR_Bet');
eq('CLUSTER vem depois de GENÉRICA (textura exata mais específica)',
  flop.findIndex(c => c.matchType === 'CLUSTER') > flop.findIndex(c => c.matchType === 'GENÉRICA') ? 'ok' : 'ordem errada', 'ok');

// === COBERTURA CLUSTER (o ponto da F2): board de conexão NÃO estudada acha via classe ===
// DB só tem "K-High Two-Tone Dynamic"; o spot é "...Semi-Dry" → GENÉRICA (textura
// exata) dá miss, mas CLUSTER (classe de board) acha. É o ganho real, invisível na contagem.
const dbCluster = {
  ABSURDA: {}, PERFEITA: {}, AUXILIAR: {}, GENERICA: {},
  CLUSTER: { 'FLOP_SRP_AGRESSOR_IP_K-High Two-Tone_TPTK_PFR_Bet': acao('CBET') }, PISO: {}
};
const liveSemiDry = gerarCandidatosPostflop({
  street: 'FLOP', macroState: 'SRP', heroRole: 'AGRESSOR', heroPos: 'IP',
  texture: 'K-High Two-Tone Semi-Dry', strength: 'TPTK', exactHand: 'KeQe',
  action: 'PFR_Bet', villain: 'BB', stack: '35', betcat: 'N/A'
});
check('GENÉRICA (textura exata) dá miss no board não estudado',
  !dbCluster.GENERICA[liveSemiDry.find(c => c.matchType === 'GENÉRICA').key]);
const rC = casar(liveSemiDry, dbCluster);
eq('CLUSTER acha board de conexão não estudada', rC.matchType, 'CLUSTER');
eq('CLUSTER devolve a ação estudada da classe', rC.actionsList[0].type, 'CBET');

// === COBERTURA POSIÇÃO: board nenhum estudado, mas mesmo pot+papel+posição+força+seq acha ===
// Nem CLUSTER (classe de board) casa — só o estudo em OUTRA textura. Antes isso caía direto no
// BASE, cego a papel/pos; agora POSIÇÃO segura a resposta agressor-IP-correta.
const dbPapelPos = {
  ABSURDA: {}, PERFEITA: {}, AUXILIAR: {}, GENERICA: {}, CLUSTER: {},
  POSICAO: { 'FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet': acao('CBET') }, PAPEL: {}, PISO: {}, FAMILIA: {}
};
const rPP = casar(flop, dbPapelPos);
eq('POSIÇÃO acha quando o board não foi estudado', rPP.matchType, 'POSICAO');
eq('POSIÇÃO devolve a ação papel/pos-correta', rPP.actionsList[0].type, 'CBET');

// === COBERTURA PAPEL: nem posição/pot bateram, mas o papel (agg/def) acha (não cai no BASE cego) ===
const dbPapel = {
  ABSURDA: {}, PERFEITA: {}, AUXILIAR: {}, GENERICA: {}, CLUSTER: {}, POSICAO: {},
  PAPEL: { 'FLOP_AGRESSOR_TPTK_PFR_Bet': acao('CBET') }, PISO: {}, FAMILIA: {}
};
const rP = casar(flop, dbPapel);
eq('PAPEL acha pelo papel quando posição/pot não bateram', rP.matchType, 'PAPEL');
eq('PAPEL devolve a ação estudada', rP.actionsList[0].type, 'CBET');
eq('PAPEL vem ANTES do BASE (papel preservado antes do piso cego)',
  flop.findIndex(c => c.matchType === 'PAPEL') < flop.findIndex(c => c.matchType === 'PISO') ? 'ok' : 'ordem errada', 'ok');

// === ÁRVORE/PROFUNDIDADE/CONFRONTO: o nó (textura) nunca foi estudado contra esse vilão/stack ===
// O DB tem o MESMO vilão+stack+força+seq estudado noutra textura, e a textura foi
// estudada contra OUTRO vilão/stack (PRÓXIMO). Medido na planilha (LOO): segurar vilão+stack e
// soltar a textura acerta mais que segurar a textura e soltar vilão+stack — então vem antes.
const kProx = flop.find(c => c.matchType === 'AUXILIAR').key;
const dbVS = {
  ABSURDA: {}, PERFEITA: {},
  VILAO_STACK: { 'FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet_BB_35_N/A': acao('BET') },
  AUXILIAR: { [kProx]: acao('CHECK') }
};
const rVS = casar(flop, dbVS);
eq('ÁRVORE vence o PRÓXIMO', rVS.matchType, 'VILAO_STACK');
eq('ÁRVORE devolve o estudo do mesmo vilão+stack', rVS.actionsList[0].type, 'BET');
const rSt = casar(flop, { STACK: { 'FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet_HU_35_N/A': acao('BET') }, AUXILIAR: { [kProx]: acao('CHECK') } });
eq('PROFUNDIDADE vence o PRÓXIMO', rSt.matchType, 'STACK');
const rStV = casar(flop, {
  STACK: { 'FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet_HU_35_N/A': acao('BET') },
  VILAO: { 'FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet_BB_N/A': acao('CHECK') }
});
eq('PROFUNDIDADE vem antes do CONFRONTO (stack de outro regime é o erro caro no MTT)', rStV.matchType, 'STACK');
const rVil = casar(flop, { VILAO: { 'FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet_BB_N/A': acao('BET') }, AUXILIAR: { [kProx]: acao('CHECK') } });
eq('CONFRONTO vence o PRÓXIMO', rVil.matchType, 'VILAO');

// === preferirHU: banda sem vilão serve estudo HU antes do MW; MW só se for tudo que tem ===
const hu1 = { type: 'BET', freq: 1 };
const mw1 = { type: 'CHECK', freq: 1, mw: true };
const rMix = casar(flop, { AUXILIAR: { [kProx]: [hu1, mw1] } });
eq('banda mista HU+MW: devolve só as linhas HU', rMix.actionsList.length, 1);
eq('banda mista HU+MW: a linha é a HU', rMix.actionsList[0].type, 'BET');
eq('banda mista mantém o matchType', rMix.matchType, 'AUXILIAR');
const rSoMW = casar(flop, { AUXILIAR: { [kProx]: [mw1] } });
eq('banda só com MW: usa o MW (melhor que cair na REDE)', rSoMW.actionsList[0].type, 'CHECK');
eq('banda só com MW: continua hit na banda', rSoMW.matchType, 'AUXILIAR');
const rMwCand = casar(mw, { AUXILIAR: { [mw.find(c => c.dict === 'AUXILIAR').key]: [hu1, mw1] } });
eq('consulta multiway NÃO filtra (pool HU+MW intacto)', rMwCand.actionsList.length, 2);

// === familiaForca — tira sufixo de draw, mantém kicker/COMMIT ===
eq('família tira draw simples', familiaForca('Ace-High (NFD)'), 'Ace-High');
eq('família tira draw mantendo kicker', familiaForca('Board Pair (A-Kicker) (GS)'), 'Board Pair (A-Kicker)');
eq('família mantém kicker sem draw', familiaForca('Board Pair (A-Kicker)'), 'Board Pair (A-Kicker)');
eq('família tira draw duplo (BDFD+BDSD) desde 13/10/2026', familiaForca('No Pair (BDFD + BDSD)'), 'No Pair');
eq('família NÃO tira COMMIT (não é draw)', familiaForca('Top Two Pair (COMMIT)'), 'Top Two Pair (COMMIT)');
eq('família encadeia dois sufixos de draw', familiaForca('J-High (OESD)'), 'J-High');
// Bloqueador de flush sai da FAMÍLIA desde 22/10/2026 (o efeito muda de sinal por spot e a FAMÍLIA não tem spot).
eq('família tira bloqueador e draw', familiaForca('2nd Pair (OK) (NFB) (GS)'), '2nd Pair (OK)');
eq('família tira bloqueador sozinho', familiaForca('Board Pair (TK) (3NB)'), 'Board Pair (TK)');
eq('família: A-High NFB vira Ace-High', familiaForca('A-High NFB (BDFD + BDSD)'), 'Ace-High');
eq('família: K-High 2NB vira K-High', familiaForca('K-High 2NB (GS)'), 'K-High');
eq('família mantém o kicker OK', familiaForca('2nd Pair + Board Pair (OK)'), '2nd Pair + Board Pair (OK)');
eq('família mantém par de bolso + mesa', familiaForca('Two Pair (2nd PP-Hi + Board)'), 'Two Pair (2nd PP-Hi + Board)');

// === COBERTURA FAMÍLIA: força-exata não estudada, família sim ===
// DB só tem "TPGK (BDFD)"; live é "TPGK" puro → PISO (força exata) miss, FAMÍLIA acha.
const dbFam = {
  ABSURDA: {}, PERFEITA: {}, AUXILIAR: {}, GENERICA: {}, CLUSTER: {}, PISO: {},
  FAMILIA: { 'FLOP_TPGK_PFC_Check': acao('CBET') }
};
const liveTPGK = gerarCandidatosPostflop({
  street: 'FLOP', macroState: 'SRP', heroRole: 'DEFENSOR', heroPos: 'OPP',
  texture: 'A-High Rainbow Dry', strength: 'TPGK', exactHand: 'AeKe',
  action: 'PFC_Check', villain: 'BTN', stack: '35', betcat: 'N/A'
});
eq('PISO (força exata) dá miss quando só a família foi estudada',
  String(!!dbFam.PISO[liveTPGK.find(c => c.matchType === 'PISO').key]), 'false');
const rFam = casar(liveTPGK, dbFam);
eq('FAMÍLIA acha via força-família (mão feita, CLEAN)', rFam.matchType, 'FAMÍLIA');
eq('FAMÍLIA devolve a ação estudada', rFam.actionsList[0].type, 'CBET');

// === GATE DE DRAW: mão com draw forte NÃO oferece FAMÍLIA (vai pra rede draw-aware) ===
const comDrawForte = gerarCandidatosPostflop({
  street: 'FLOP', macroState: 'SRP', heroRole: 'DEFENSOR', heroPos: 'OPP',
  texture: 'A-High Two-Tone Dynamic', strength: 'No Pair (NFD)', exactHand: 'AeKe',
  action: 'PFC_Check', villain: 'BTN', stack: '35', betcat: 'N/A', drawStatus: 'NFD'
});
check('draw forte (NFD) NÃO inclui FAMÍLIA', !comDrawForte.some(c => c.matchType === 'FAMÍLIA'));
check('draw forte ainda inclui PISO (força exata)', comDrawForte.some(c => c.matchType === 'PISO'));
const comBackdoor = gerarCandidatosPostflop({
  street: 'FLOP', macroState: 'SRP', heroRole: 'DEFENSOR', heroPos: 'OPP',
  texture: 'A-High Two-Tone Dynamic', strength: 'No Pair (BDFD)', exactHand: 'AeKe',
  action: 'PFC_Check', villain: 'BTN', stack: '35', betcat: 'N/A', drawStatus: 'BDFD'
});
check('backdoor (BDFD) AINDA inclui FAMÍLIA (fraco não estraga média)', comBackdoor.some(c => c.matchType === 'FAMÍLIA'));

// === canonizarMaoExata — ordem do naipe do PAR não importa (bug AoAp/ApAo) ===
// O par é o único combo com rank igual: o desempate ia pra ordem de digitação, então
// a mesma mão física virava 2 chaves. Canonizado, as duas ordens colapsam numa só.
eq('par AoAp/ApAo colapsam na mesma chave', canonizarMaoExata('AoAp'), canonizarMaoExata('ApAo'));
eq('par colapsado é determinístico', canonizarMaoExata('ApAo'), 'AoAp');
eq('par de dez (rank 2 chars) colapsa', canonizarMaoExata('10p10o'), canonizarMaoExata('10o10p'));
eq('par de dez canônico', canonizarMaoExata('10p10o'), '10o10p');
// Não-par: rank já mandava; função é idempotente e reordena rank invertido de brinde.
eq('não-par já ordenado fica intacto', canonizarMaoExata('KeQe'), 'KeQe');
eq('não-par rank invertido é reordenado', canonizarMaoExata('QeKe'), 'KeQe');
eq('não-par com dez idempotente', canonizarMaoExata('Ke10e'), 'Ke10e');
eq('não-par com dez invertido reordena', canonizarMaoExata('10eKe'), 'Ke10e');
// Robustez: formato inesperado/vazio → devolve intacto (degrada pro miss, não corrompe).
eq('lixo devolve intacto', canonizarMaoExata('lixo'), 'lixo');
eq('vazio devolve vazio', canonizarMaoExata(''), '');
eq('null vira vazio', canonizarMaoExata(null), '');

// Integração: a chave EXATA(ABSURDA) casa após canonizar os dois lados do combo.
const _kAoAp = gerarCandidatosPostflop({
  street: 'FLOP', macroState: 'SRP', heroRole: 'DEFENSOR', heroPos: 'OPP',
  texture: 'A-High Rainbow Dry', strength: 'OVP+', exactHand: canonizarMaoExata('AoAp'),
  action: 'PFC_Check', villain: 'BTN', stack: '35', betcat: 'N/A'
})[0].key;
const _kApAo = gerarCandidatosPostflop({
  street: 'FLOP', macroState: 'SRP', heroRole: 'DEFENSOR', heroPos: 'OPP',
  texture: 'A-High Rainbow Dry', strength: 'OVP+', exactHand: canonizarMaoExata('ApAo'),
  action: 'PFC_Check', villain: 'BTN', stack: '35', betcat: 'N/A'
})[0].key;
eq('chave EXATA idêntica pras 2 ordens do par', _kAoAp, _kApAo);

// === transicao: o que a carta da rua fez (texturas do mao-board.js a partir de cartas reais) ===
{
  const tex = c => MaoBoard.textura(MaoBoard.parseCartas(c)).rotulo;
  const t = (antes, depois) => transicao(tex(antes), tex(depois));
  eq('turn do naipe do flop two-tone: FLUSH', t('Ke9e2c', 'Ke9e2c5e'), 'FLUSH');
  eq('A no K-high seco: OVERCARD', t('Kc7o2p', 'Kc7o2pAe'), 'OVERCARD');
  eq('turn que pareia o board: PAREOU', t('Kc7o2p', 'Kc7o2p7e'), 'PAREOU');
  eq('overcard num board pareado não é PAREOU (Top-Paired vira Mid-Paired)', t('KcKo5p', 'KcKo5pAe'), 'OVERCARD');
  eq('turn que faz sequência possível: SEQUENCIA', t('Ke9e2c', 'Ke9e2c10p'), 'SEQUENCIA');
  eq('segundo naipe pareado: DRAW (dois projetos de flush)', t('Ke9e2c', 'Ke9e2c3c'), 'DRAW');
  eq('naipe novo no rainbow: DRAW', t('Kc7o2p', 'Kc7o2p4c'), 'DRAW');
  eq('carta baixa sem naipe novo: BRICK (projeto de sequência fraco não conta)', t('Ke9e2c', 'Ke9e2c3p'), 'BRICK');
  eq('flop monotone + turn de outro naipe não completa nada', t('Ke9e2e', 'Ke9e2e3p'), 'BRICK');
  eq('river que completa o flush do turn: FLUSH', t('Ke9e2c3o', 'Ke9e2c3o5e'), 'FLUSH');
  eq('flush ganha da overcard (precedência)', t('Ke9e2c', 'Ke9e2cAe'), 'FLUSH');
  eq('sem a textura de trás: vazio', transicao('', tex('Ke9e2c5e')), '');
  const flop = gerarCandidatosPostflop({
    street: 'FLOP', macroState: 'SRP', heroRole: 'AGRESSOR', heroPos: 'IP', texture: tex('Ke9e2c'),
    strength: 'TPTK', exactHand: 'KcQc', action: 'No_Action', villain: 'BB', stack: '40', betcat: 'N/A'
  });
  eq('flop não tem TRANSIÇÃO', flop.some(c => c.dict === 'TRANSICAO'), false);
}

// === doVillains: multiway graduado (mesmos Villains > mesmo nº > qualquer MW > HU) ===
{
  const l = [{ type: 'CHECK', freq: 1 }, { type: 'BET', freq: 1, mw: true }, { type: 'FOLD', freq: 1, mw: true, vil: 'HJ / BTN' },
  { type: 'CALL', freq: 1, mw: true, vil: 'UTG' }, { type: 'RAISE', freq: 1, mw: true, vil: 'CO / BTN' }];
  const tipos = v => doVillains(l, v).map(a => a.type).join(',');
  eq('mesmos Villains', tipos('HJ / BTN'), 'FOLD');
  eq('mesmo nº de vilões quando os da mão não foram lançados', tipos('UTG1 / CO'), 'FOLD,RAISE');
  eq('sem o mesmo nº: qualquer multiway', tipos('UTG / HJ / CO'), 'BET,FOLD,CALL,RAISE');
  eq('heads-up (sem villains): intocado', doVillains(l, null) === l, true);
  eq('só estudo HU: fica com ele', doVillains([{ type: 'CHECK', freq: 1 }], 'HJ').map(a => a.type).join(), 'CHECK');
  const r = casar([{ matchType: 'ABSURDA', dict: 'ABSURDA', key: 'kA' }], { ABSURDA: { kA: l.slice(1) } }, 'CHIP / EV', 'UTG1 / CO');
  eqJ('EXATO-MW sem esses Villains: média do mesmo nº, com o motivo', [r.actionsList.map(a => a.type).join(), r.pendente.motivo], ['FOLD,RAISE', 'villains']);
}

// === Worker externo (motor-worker.js): fonte única de verdade via importScripts ===
// Substitui a antiga cópia inline em <script id="gto-worker"> no index.html (zero duplicação).
{
  const fs = require('fs');
  const path = require('path');
  const dir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  const html = fs.readFileSync(path.join(dir, '../public/index.html'), 'utf8');
  const workerSrc = fs.readFileSync(path.join(dir, '../public/motor-worker.js'), 'utf8');
  eq('index.html não duplica mais o blob inline gto-worker', html.includes('id="gto-worker"'), false);
  eq('index.html instancia motor-worker.js externo', html.includes("new Worker('motor-worker.js')"), true);
  eq('motor-worker.js importa identidade.js via importScripts', /importScripts\([\s\S]*?'identidade\.js'/.test(workerSrc), true);
  eq('motor-worker.js usa Identidade.casar com formato, villains e bb', workerSrc.includes('Identidade.casar(msg.candidatos, self.DB, msg.formato, msg.villains, msg.bb)'), true);
}

// === casar — Format (schema 26): nenhuma banda mistura Formats ===
{
  const chip = (type) => ({ type, freq: 1 });
  const icm = (type) => ({ type, freq: 1, fmt: 'ICM' });
  const cands = [{ matchType: 'ABSURDA', dict: 'ABSURDA', key: 'kA' }, { matchType: 'AUXILIAR', dict: 'AUXILIAR', key: 'kX' }];
  const DBmix = { ABSURDA: { kA: [chip('CALL'), icm('FOLD')] }, AUXILIAR: { kX: [icm('RAISE')] } };
  const r = casar(cands, DBmix);
  eq('sem formato = CHIP / EV: só a linha sem fmt', r.actionsList.map(a => a.type).join(), 'CALL');
  eq('ICM: só a linha ICM', casar(cands, DBmix, 'ICM').actionsList.map(a => a.type).join(), 'FOLD');
  const DBsoIcm = { ABSURDA: { kA: [icm('FOLD')] }, AUXILIAR: { kX: [chip('RAISE')] } };
  const rFura = casar(cands, DBsoIcm, 'CHIP / EV');
  eq('banda só com outro Format não casa: desce pra próxima', rFura.matchType, 'AUXILIAR');
  eq('lista inteira do Format volta sem cópia', casar(cands, { ABSURDA: { kA: DBmix.AUXILIAR.kX } }, 'ICM').actionsList, DBmix.AUXILIAR.kX);
}

// === casar — NÓ pré-flop: o lançamento da mão (Villains + Format escrito, tamanho pela categoria), nunca média ===
{
  const K = 'PREFLOP_20_BTN_AJo_vs_Squeeze_UTG_2_Open - Padrão';
  const cands = [{ matchType: 'ABSURDA', dict: 'ABSURDA', key: K }, { matchType: 'PRE_STACK', dict: 'PRE_STACK', key: 'PREFLOP_kS' }];
  const hj = [{ type: 'CALL', freq: 0.6, vil: 'HJ', bb: 2, dec: 1 }, { type: 'FOLD', freq: 0.4, vil: 'HJ', bb: 2, dec: 1 }];
  const co = [{ type: 'FOLD', freq: 1, vil: 'CO', bb: 2, dec: 2 }];
  const cobCel = { est: ['HJ', 'CO'], tot: 3 };
  const DB = {
    ABSURDA: { [K]: [...hj, ...co] }, PRE_STACK: { PREFLOP_kS: [...hj, ...co] },
    COBERTURA: { 'CHIP / EV': { [K]: cobCel, [K + '|HJ|2']: 1 } }
  };
  const no = casar(cands, DB, 'CHIP / EV', 'HJ', 2);
  eqJ('callers marcados + tamanho estudado + Format escrito = NÓ', no.matchType, 'NO');
  eqJ('NÓ do pré é só o lançamento da mão (sem média)', no.actionsList, hj);
  eqJ('NÓ leva o selo da célula junto', no.cobertura, cobCel);
  eqJ('2,0 digitado como 2 bate o NÓ de 2', casar(cands, DB, 'CHIP / EV', 'HJ', '2.00').matchType, 'NO');
  const fv = casar(cands, DB, 'CHIP / EV', 'CO', 2);
  eqJ('lançamento com Format vazio: EXATO com o lançamento da mão', [fv.matchType, fv.actionsList, fv.pendente], ['ABSURDA', co, { motivo: 'format' }]);
  // O tamanho conta pela categoria, que já está na chave (pedido do Lucas, 01/11/2026): open de 2,1 no
  // Open - Padrão casa o estudo de 2. Antes saía EXATO com o selo "Tamanho · estudo a 2 BB".
  const outroTam = casar(cands, DB, 'CHIP / EV', 'HJ', 2.1);
  eqJ('Bet Vilão de 2,1 com estudo a 2 na mesma categoria: NÓ, com o lançamento de 2', [outroTam.matchType, outroTam.actionsList, outroTam.pendente], ['NO', hj, undefined]);
  eqJ('Bet Vilão de 1,9 também', casar(cands, DB, 'CHIP / EV', 'HJ', 1.9).matchType, 'NO');
  eqJ('sem Bet Vilão: o lançamento dos Villains', casar(cands, DB, 'CHIP / EV', 'HJ', null).matchType, 'NO');
  const fvOutroTam = casar(cands, DB, 'CHIP / EV', 'CO', 2.2);
  eqJ('outro tamanho não mascara o Format vazio', [fvOutroTam.matchType, fvOutroTam.actionsList, fvOutroTam.pendente], ['ABSURDA', co, { motivo: 'format' }]);
  const naoLancado = casar(cands, DB, 'CHIP / EV', 'BTN', 2);
  eqJ('Villains não lançado: EXATO com a média da célula', [naoLancado.matchType, naoLancado.actionsList.length, naoLancado.pendente], ['ABSURDA', 3, { motivo: 'villains', est: ['HJ', 'CO'] }]);
  const semCallers = casar(cands, DB, 'CHIP / EV', null, 2);
  eqJ('callers sem marcar: EXATO com a média, motivo callers', [semCallers.matchType, semCallers.actionsList.length, semCallers.pendente], ['ABSURDA', 3, { motivo: 'callers' }]);
  const ps = casar([{ matchType: 'PRE_STACK', dict: 'PRE_STACK', key: 'PREFLOP_kS' }], DB, 'CHIP / EV', 'HJ', 2);
  eqJ('banda abaixo do EXATO no pré: não filtra Villains (junta outras células)', [ps.matchType, ps.actionsList.length], ['VIZINHO', 3]);
  eqJ('outra banda nunca vira NÓ', casar([{ matchType: 'PRE_STACK', dict: 'PRE_STACK', key: 'PREFLOP_kS' }], { PRE_STACK: DB.PRE_STACK, COBERTURA: { 'CHIP / EV': { PREFLOP_kS: 1 } } }, 'CHIP / EV', '', null).matchType, 'VIZINHO');
  // Dois tamanhos lançados com os mesmos Villains (o banco de 01/11/2026 não tem nenhum): fica o mais perto da
  // Bet Vilão, em razão, e nunca a média dos dois.
  const t2 = [{ type: 'CALL', freq: 1, vil: 'HJ', bb: 2, dec: 1 }], t23 = [{ type: 'FOLD', freq: 1, vil: 'HJ', bb: 2.3, dec: 2 }];
  const DBt = { ABSURDA: { [K]: [...t2, ...t23] }, COBERTURA: { 'CHIP / EV': { [K + '|HJ|2.3']: 1 } } };
  eqJ('dois tamanhos: NÓ fica com o da mão', casar(cands, DBt, 'CHIP / EV', 'HJ', '2,3'.replace(',', '.')).actionsList, t23);
  eqJ('o outro tamanho sem Format: EXATO só com ele', casar(cands, DBt, 'CHIP / EV', 'HJ', 2).actionsList, t2);
  eqJ('2,2 fica com o de 2,3 (mais perto em razão)', (r => [r.matchType, r.actionsList])(casar(cands, DBt, 'CHIP / EV', 'HJ', 2.2)), ['NO', t23]);
  eqJ('2,1 fica com o de 2 (sem Format: EXATO só com ele)', (r => [r.matchType, r.actionsList, r.pendente])(casar(cands, DBt, 'CHIP / EV', 'HJ', 2.1)), ['ABSURDA', t2, { motivo: 'format' }]);
  eqJ('sem Bet Vilão: o primeiro lançado', casar(cands, DBt, 'CHIP / EV', 'HJ', null).actionsList, t2);
  // 0/1 vilão: sem Villains; sem tamanho (RFI, limp, all-in) a chave do NÓ é a própria célula.
  const KR = 'PREFLOP_17_UTG_AA_Unopened_-_0';
  const rfi = [{ type: 'RAISE', freq: 1 }];
  eqJ('RFI com Format escrito = NÓ', casar([{ matchType: 'ABSURDA', dict: 'ABSURDA', key: KR }], { ABSURDA: { [KR]: rfi }, COBERTURA: { 'CHIP / EV': { [KR]: 1 } } }, 'CHIP / EV', '', null).matchType, 'NO');
  const rfiFv = casar([{ matchType: 'ABSURDA', dict: 'ABSURDA', key: KR }], { ABSURDA: { [KR]: rfi } }, 'CHIP / EV', '', null);
  eqJ('RFI sem Format: EXATO, motivo format, sem cobertura', [rfiFv.matchType, rfiFv.pendente, rfiFv.cobertura], ['ABSURDA', { motivo: 'format' }, undefined]);
  eqJ('selo da célula é do Format da mão', casar(cands, { ABSURDA: { [K]: [{ type: 'CALL', freq: 1, fmt: 'ICM', vil: 'HJ', bb: 2 }] }, COBERTURA: { ICM: { [K]: { est: ['HJ'], tot: 3 } } } }, 'ICM', 'HJ', 2).cobertura, { est: ['HJ'], tot: 3 });
  eqJ('resposta diz o dict que casou', casar(cands, DB, 'CHIP / EV', 'HJ', 2).dict, 'ABSURDA');
}

// === casar — NÓ pós-flop: pode ser média; MW só com o lançamento dos vilões na mão ===
{
  const cands = [{ matchType: 'ABSURDA', dict: 'ABSURDA', key: 'kA' }, { matchType: 'AUXILIAR', dict: 'AUXILIAR', key: 'kX' }];
  const hu = [{ type: 'CALL', freq: 1, dec: 1 }, { type: 'FOLD', freq: 1, dec: 2 }];
  eqJ('HU: célula com Format escrito = NÓ (média dos lançamentos)', casar(cands, { ABSURDA: { kA: hu }, COBERTURA: { 'CHIP / EV': { kA: 1 } } }).actionsList, hu);
  eqJ('HU: Format vazio = EXATO, motivo format', casar(cands, { ABSURDA: { kA: hu } }).pendente, { motivo: 'format' });
  const mw = [{ type: 'BET', freq: 1, vil: 'CO', mw: true, dec: 1 }, { type: 'CHECK', freq: 1, vil: 'BTN', mw: true, dec: 2 }];
  const DBmw = { ABSURDA: { kA: mw }, AUXILIAR: { kX: mw }, COBERTURA: { 'CHIP / EV': { 'kA|CO': 1 } } };
  const n = casar(cands, DBmw, 'CHIP / EV', 'CO');
  eqJ('MW: lançamento dos vilões na mão com Format = NÓ', [n.matchType, n.actionsList.map(a => a.type)], ['NO', ['BET']]);
  const f = casar(cands, DBmw, 'CHIP / EV', 'BTN');
  eqJ('MW: lançamento sem Format = EXATO com ele', [f.matchType, f.actionsList.map(a => a.type), f.pendente], ['ABSURDA', ['CHECK'], { motivo: 'format' }]);
  const v = casar(cands, DBmw, 'CHIP / EV', 'SB');
  eqJ('MW: Villains não lançado = EXATO com a média', [v.matchType, v.actionsList.length, v.pendente], ['ABSURDA', 2, { motivo: 'villains', est: ['CO', 'BTN'] }]);
  const sv = casar(cands, { ABSURDA: { kA: [{ type: 'BET', freq: 1, mw: true }] }, COBERTURA: { 'CHIP / EV': { kA: 1 } } }, 'CHIP / EV', 'CO');
  eqJ('MW sem Villains na planilha não vira NÓ', [sv.matchType, sv.pendente], ['ABSURDA', { motivo: 'semVillains' }]);
  eqJ('MW: banda agregada ainda filtra pelos vilões na mão', casar([cands[1]], DBmw, 'CHIP / EV', 'BTN').actionsList.map(a => a.type), ['CHECK']);
}

// === casar — VIZINHO com Format: empresta só do Format da mão ===
{
  const cands = gerarCandidatosPreflop({
    keyAbsurda: 'PREFLOP_kA', keyPreStack: 'PREFLOP_kS', keyAuxiliar: 'PREFLOP_kX', keyGen: 'PREFLOP_kG',
    vizinhosStack: [{ key: 'PREFLOP_kViz', ln: Math.log(10 / 9), stack: 10 }]
  });
  const DB = {
    ABSURDA: { PREFLOP_kViz: [{ type: 'FOLD', freq: 1, fmt: 'ICM' }, { type: 'RAISE', freq: 1 }] },
    PRE_STACK: { PREFLOP_kS: [{ type: 'ALL-IN', freq: 1, fmt: 'ICM' }] },
    AUXILIAR: { PREFLOP_kX: [{ type: 'CALL', freq: 1 }] }
  };
  const r = casar(cands, DB);
  eq('vizinho de stack: só a linha CHIP / EV do vizinho', r.actionsList.map(a => a.type).join(), 'RAISE');
  eq('vizinho de stack: selo VIZINHO', r.matchType, 'VIZINHO');
  eq('mão em ICM: só o vizinho ICM', casar(cands, DB, 'ICM').actionsList.map(a => a.type).join(), 'FOLD');
  // Mão ICM com estudo só CHIP / EV na própria célula: o EXATO não serve, empresta do vizinho ICM.
  const rIcmExato = casar(cands, Object.assign({}, DB, { ABSURDA: Object.assign({ PREFLOP_kA: [{ type: 'CALL', freq: 1 }] }, DB.ABSURDA) }), 'ICM');
  eq('EXATO só em CHIP / EV não serve a mão ICM: VIZINHO do Format dela', rIcmExato.matchType + ' ' + rIcmExato.actionsList.map(a => a.type).join(), 'VIZINHO FOLD');
  const semViz = casar(gerarCandidatosPreflop({ keyAbsurda: 'PREFLOP_kA', keyPreStack: 'PREFLOP_kS', keyAuxiliar: 'PREFLOP_kX', keyGen: 'PREFLOP_kG' }), DB);
  eq('PRE_STACK só com ICM não serve a mão CHIP / EV: desce pra média', semViz.actionsList.map(a => a.type).join(), 'CALL');
}

console.log(`\nidentidade.mjs: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
