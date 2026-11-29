// Inferido? = SIM (de volta em 31/10/2026, pedido do Lucas): a célula marcada não tem estudo possível
// (em geral a mão nem chega ao nó). O transform anota só a célula em DB.INFERIDA[Format] e a linha não
// entra em banda, média, validador nem NÓ; a promoção leva a marca ao acervo pelo Format.
// Roda: node --test tests/inferida.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { construirDB } = require('../server/transform.js');
const A = require('../server/acervo.js');
const Identidade = require('../public/identidade.js');
const R = await import('../server/audit-rules.mjs');

const HDR = ['My_Position','My_Hand','Stack_Bucket','Action_Type','PFR_Position','Num_Players_In_Pot','Bet_Raise_Size_BB','Recommended_Action','Frequency','Sizing','Bet_Raise_Category','Inferido?','Format','Villains'];
const linha = (mao, acao, freq, { inf = '', fmt = 'CHIP / EV', villains = 'HJ', n = 2 } = {}) =>
  ['BB', mao, 9, 'vs_Squeeze', 'UTG1', n, 2, acao, freq, acao === 'All-in' ? 'All-in' : '-', 'Open - Padrão', inf, fmt, villains];
const chave = mao => `PREFLOP_9_BB_${mao}_vs_Squeeze_UTG1_2_Open - Padrão`;
const auditar = db => Object.assign({
  soma: R.auditarSomaPorMao(db), duplicacao: R.auditarDuplicacaoAcaoPorMao(db), repetido: R.auditarLancamentoRepetido(db)
}, R.auditarPlanilha(db));

test('linha SIM só marca a célula: nada dela entra nas bandas, no NÓ nem no validador', () => {
  const DB = construirDB({ vs_Squeeze: [HDR,
    linha('AQs', 'Call', 1),
    linha('72o', 'Call', 1, { inf: 'SIM', fmt: '', villains: '' }),   // placeholder como era lançado: Call 100%
    linha('83o', '', '', { inf: 'sim' })                              // a recomendação pode vir vazia
  ] }, 'PRE');
  assert.deepEqual(DB.INFERIDA, { 'CHIP / EV': { [chave('72o')]: true, [chave('83o')]: true } });
  assert.ok(DB.ABSURDA[chave('AQs')], 'a linha de estudo segue normal');
  for (const mao of ['72o', '83o']) {
    for (const dict of ['ABSURDA', 'PRE_STACK', 'AUXILIAR', 'GENERICA']) {
      assert.ok(!Object.keys(DB[dict]).some(k => k.includes(`_${mao}_`)), `${mao} fora de ${dict}`);
    }
    assert.ok(!Object.keys(DB.COBERTURA['CHIP / EV'] || {}).some(k => k.includes(`_${mao}_`)), `${mao} fora do NÓ`);
  }
  // Format vazio e Villains vazio da linha SIM não acusam nada no validador da planilha.
  const pl = DB._META.planilha;
  assert.deepEqual([pl.formatoVazio, pl.villainsVazio], [{}, {}]);
  assert.equal(DB._META.linhas, 1);
});

test('a marca é do Format da linha: ICM marca só o ICM', () => {
  const DB = construirDB({ vs_Squeeze: [HDR, linha('72o', 'Call', 1, { inf: 'SIM', fmt: 'ICM' })] }, 'PRE');
  assert.deepEqual(DB.INFERIDA, { ICM: { [chave('72o')]: true } });
});

test('estudo lançado na mesma célula vence a marca (sem apagar a linha SIM)', () => {
  const DB = construirDB({ vs_Squeeze: [HDR, linha('72o', 'Call', 1, { inf: 'SIM' }), linha('72o', 'Fold', 1)] }, 'PRE');
  assert.equal(DB.INFERIDA['CHIP / EV'][chave('72o')], true);
  const r = Identidade.casar([{ matchType: 'ABSURDA', dict: 'ABSURDA', key: chave('72o') }], DB, 'CHIP / EV', 'HJ', 2);
  assert.deepEqual([r.matchType, r.actionsList.map(a => a.type)], ['NO', ['FOLD']]);
});

test('célula marcada sem estudo: empresta e sai INFERIDA', () => {
  const DB = construirDB({ vs_Squeeze: [HDR, linha('72o', 'Call', 1, { inf: 'SIM' }), linha('72o', 'Fold', 1).map((v, i) => (i === 2 ? 10 : v))] }, 'PRE');
  const r = Identidade.casar(Identidade.gerarCandidatosPreflop({
    keyAbsurda: chave('72o'), vizinhosStack: [{ key: 'PREFLOP_10_BB_72o_vs_Squeeze_UTG1_2_Open - Padrão', ln: Math.log(10 / 9), stack: 10 }]
  }), DB, 'CHIP / EV', 'HJ', 2);
  assert.deepEqual([r.matchType, r.actionsList[0].type, r.origem], ['INFERIDA', 'FOLD', 'mesmo spot a 10bb']);
});

test('promoção: a marca SIM vai ao acervo pelo Format, sem Villains e sem passar pelo DB', () => {
  const planilha = { vs_Squeeze: [HDR,
    linha('AQs', 'Call', 1),                                        // estudo com Villains: vai
    linha('72o', 'Call', 1, { inf: 'SIM', villains: '' }),          // marca com Format, 2 vilões sem Villains: vai
    linha('83o', 'Call', 1, { inf: 'SIM', fmt: '', villains: '' }), // marca sem Format: fica
    linha('K2o', 'Fold', 1, { villains: '' })                       // estudo de 2 vilões sem Villains: fica
  ] };
  const acervo = { arquivo: null, existe: false, versao: 0, abas: {} };
  const db = construirDB(A.unir(planilha, acervo).dados, 'ALL');
  const plano = A.planejar(planilha, acervo, db, auditar(db));
  assert.equal(plano.bloqueio, null);
  assert.deepEqual(plano.promover.vs_Squeeze.map(g => g.valores[1]), ['AQs', '72o']);
  assert.deepEqual(plano.resumo, { lancamentos: 2, linhas: 2, sobras: 0 });
});
