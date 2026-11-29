import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditarSomaPorMao, auditarDuplicacaoAcaoPorMao, auditarLancamentoRepetido, auditarPlanilha } from '../server/audit-rules.mjs';

function fakeDB({ absurda = {}, perfeita = {} } = {}) {
  return { _META: { linhas: 0, schema: 12, warnings: [] }, ABSURDA: absurda, PERFEITA: perfeita, PRIMARIA: {}, AUXILIAR: {}, GENERICA: {} };
}
function a(type, freq, { aba = 'F_C_C', linha = 100, sizing = '-', vil, fmt } = {}) {
  const o = { type, freq, sizing, color: '', bg: '', aba, linha };
  if (vil) o.vil = vil;
  if (fmt) o.fmt = fmt;
  return o;
}

// ============================ auditarSomaPorMao ============================

test('soma OK: 3 ações somando 1.0 não geram erro', () => {
  const db = fakeDB({ absurda: { K1: [a('CALL', 0.6), a('RAISE', 0.3), a('FOLD', 0.1)] } });
  const r = auditarSomaPorMao(db);
  assert.equal(r.checked, 1);
  assert.equal(r.errors.length, 0);
});

test('soma errada: 0.99 (arredondamento manual ruim) é flag', () => {
  const db = fakeDB({ absurda: { K1: [a('CALL', 0.33), a('RAISE', 0.33), a('FOLD', 0.33)] } });
  const r = auditarSomaPorMao(db);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].soma, 0.99);
  assert.equal(r.errors[0].diff, -0.01);
});

test('soma errada: 1.2 (overshoot) é flag', () => {
  const db = fakeDB({ absurda: { K1: [a('CALL', 0.8), a('RAISE', 0.4)] } });
  const r = auditarSomaPorMao(db);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].diff, 0.2);
});

test('soma exata com decimais (0.333+0.333+0.334=1.0) é OK', () => {
  const db = fakeDB({ absurda: { K1: [a('CALL', 0.333), a('RAISE', 0.333), a('FOLD', 0.334)] } });
  const r = auditarSomaPorMao(db);
  assert.equal(r.errors.length, 0);
});

test('só audita ABSURDA, ignora PERFEITA/PRIMARIA/AUXILIAR/GENERICA (níveis agregados)', () => {
  const db = fakeDB({ perfeita: { Kp: [a('BET', 0.5), a('CHECK', 0.49)] } });
  db.PRIMARIA = { Kx: [a('CALL', 0.5)] };
  db.AUXILIAR = { Ky: [a('RAISE', 2)] };
  db.GENERICA = { Kz: [a('FOLD', 9.99)] };
  const r = auditarSomaPorMao(db);
  assert.equal(r.checked, 0);
  assert.equal(r.errors.length, 0);
});

// PERFEITA agrega N combos da mesma força (soma = N×100% por design — ver index.html:1621);
// auditar sua soma só geraria falso positivo. Só ABSURDA carrega o invariante "soma = 1.0".
test('PERFEITA NÃO é auditada (agrega combos — soma não é 1.0 por design)', () => {
  const db = fakeDB({ perfeita: { Kp: [a('BET', 0.5), a('CHECK', 0.49)] } });
  const r = auditarSomaPorMao(db);
  assert.equal(r.checked, 0);
  assert.equal(r.errors.length, 0);
});

test('erro inclui ações com aba/linha/freq pra rastreio', () => {
  const db = fakeDB({ absurda: { K1: [a('CALL', 0.6, { aba: 'F_SRP', linha: 247 }), a('RAISE', 0.27, { aba: 'F_SRP', linha: 248 })] } });
  const r = auditarSomaPorMao(db);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].acoes.length, 2);
  assert.equal(r.errors[0].acoes[0].aba, 'F_SRP');
  assert.equal(r.errors[0].acoes[0].linha, 247);
  assert.equal(r.errors[0].acoes[0].freq, 0.6);
});

// ======================= auditarDuplicacaoAcaoPorMao =======================

test('sem duplicação: 3 types diferentes não geram erro', () => {
  const db = fakeDB({ absurda: { K1: [a('CALL', 60), a('RAISE', 30), a('FOLD', 10)] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 0);
});

test('duplicação: CALL aparece 2x é flag', () => {
  const db = fakeDB({ absurda: { K1: [a('CALL', 0.8, { linha: 189 }), a('CALL', 0.2, { linha: 190 })] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].type, 'CALL');
  assert.equal(r.errors[0].ocorrencias.length, 2);
});

test('case + trim: "call" e "CALL " contam como mesmo type', () => {
  const db = fakeDB({ absurda: { K1: [a('call', 0.5), a('CALL ', 0.5)] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].type, 'CALL');
});

test('só audita ABSURDA, ignora PERFEITA + os 3 níveis agregados', () => {
  const db = fakeDB({ perfeita: { Kp: [a('CALL', 0.5), a('CALL', 0.5)] } });
  db.PRIMARIA = { Kx: [a('CALL', 0.5), a('CALL', 0.5)] };
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 0);
});

test('erro inclui ocorrências com aba/linha/freq', () => {
  const db = fakeDB({ absurda: { K1: [a('CALL', 0.8, { aba: 'F_C_B', linha: 189 }), a('CALL', 0.2, { aba: 'F_C_B', linha: 190 })] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors[0].ocorrencias[0].linha, 189);
  assert.equal(r.errors[0].ocorrencias[1].linha, 190);
});

// ======= BET/RAISE podem repetir em tamanhos diferentes (pré e pós) =======

test('POSTFLOP: BET x2 em tamanhos diferentes NÃO é erro', () => {
  const db = fakeDB({ absurda: { 'FLOP_3BET_DEFENSOR_OPP_X_Y': [a('BET', 0.3, { sizing: '0.33' }), a('BET', 0.7, { sizing: '0.75' })] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 0);
});

test('POSTFLOP: RAISE x2 em tamanhos diferentes NÃO é erro', () => {
  const db = fakeDB({ absurda: { 'TURN_CHECK_RR_X_Y': [a('RAISE', 0.4, { sizing: '2,50x' }), a('RAISE', 0.6, { sizing: '3,50x' })] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 0);
});

test('POSTFLOP: BET 6x em 6 tamanhos não é erro (mesmo padrão do T_CHECK real)', () => {
  const sz = ['0.25', '0.33', '0.5', '0.75', '1', '1.25'];
  const db = fakeDB({ absurda: { 'TURN_CHECK_X': [0.1, 0.15, 0.2, 0.15, 0.2, 0.2].map((f, i) => a('BET', f, { sizing: sz[i] })) } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 0);
});

test('POSTFLOP: BET repetido no MESMO tamanho é erro (T_SRP L1000/L1001 real: 0.25 duas vezes)', () => {
  const db = fakeDB({ absurda: { 'TURN_SRP_X': [a('CHECK', 0.002), a('BET', 0.046, { sizing: '0.25', linha: 1000 }), a('BET', 0.952, { sizing: '0.25', linha: 1001 })] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].type, 'BET');
  assert.equal(r.errors[0].sizing, '0.25');
  assert.deepEqual(r.errors[0].ocorrencias.map(o => o.linha), [1000, 1001]);
});

test('POSTFLOP: CALL x2 ainda é erro (não tem sizing)', () => {
  const db = fakeDB({ absurda: { 'FLOP_X': [a('CALL', 0.5), a('CALL', 0.5)] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].type, 'CALL');
});

test('POSTFLOP: CHECK x2 ainda é erro', () => {
  const db = fakeDB({ absurda: { 'RIVER_X': [a('CHECK', 0.5), a('CHECK', 0.5)] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 1);
});

test('POSTFLOP: ALL-IN x2 ainda é erro', () => {
  const db = fakeDB({ absurda: { 'FLOP_X': [a('ALL-IN', 0.4), a('ALL-IN', 0.6)] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 1);
});

test('POSTFLOP: FOLD x2 ainda é erro', () => {
  const db = fakeDB({ absurda: { 'TURN_X': [a('FOLD', 0.3), a('FOLD', 0.7)] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 1);
});

test('PREFLOP: RAISE em tamanhos diferentes NÃO é erro (iso do BB vs limp do BTN em 3x/4,5x/7x)', () => {
  const db = fakeDB({ absurda: { 'PREFLOP_25_BB_JJ_vs_Limp_BTN_1_N/A': [
    a('RAISE', 0.05, { sizing: '3,00x' }), a('RAISE', 0.598, { sizing: '4,50x' }), a('RAISE', 0.352, { sizing: '7,00x' })
  ] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 0);
});

test('PREFLOP: RAISE repetido no MESMO tamanho é erro', () => {
  const db = fakeDB({ absurda: { 'PREFLOP_17_BTN_AQs_vs_Raise_UTG_1': [a('RAISE', 0.4, { sizing: '3,00x' }), a('RAISE', 0.6, { sizing: '3,00x' })] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].type, 'RAISE');
  assert.equal(r.errors[0].sizing, '3,00x');
});

test('PREFLOP: ação sem tamanho repetida segue erro, mesmo com o campo Sizing divergente', () => {
  const db = fakeDB({ absurda: { 'PREFLOP_25_BB_72o_vs_Limp_BTN_1_N/A': [a('LIMP', 0.5), a('LIMP', 0.5, { sizing: '1' })] } });
  const r = auditarDuplicacaoAcaoPorMao(db);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].type, 'LIMP');
  assert.equal(r.errors[0].sizing, undefined);
});

// ====================== lançamento = célula + Villains + Format (schema 26) ======================

const K_SQZ = 'PREFLOP_9_CO_AQs_vs_Squeeze_HJ_2_Open - Padrão';

test('Villains diferentes na mesma célula: cada lançamento soma 100%, nenhum erro', () => {
  const db = fakeDB({ absurda: { [K_SQZ]: [
    a('CALL', 0.45, { vil: 'CO' }), a('ALL-IN', 0.55, { vil: 'CO' }),
    a('CALL', 0.2, { vil: 'BTN' }), a('ALL-IN', 0.8, { vil: 'BTN' })
  ] } });
  assert.equal(auditarSomaPorMao(db).errors.length, 0);
  assert.equal(auditarDuplicacaoAcaoPorMao(db).errors.length, 0);
  assert.equal(auditarLancamentoRepetido(db).errors.length, 0);
  assert.equal(auditarSomaPorMao(db).checked, 2);
});

test('mesmo Villains lançado 2x: só o repetido acusa (soma/duplicação não repetem o aviso)', () => {
  const db = fakeDB({ absurda: { [K_SQZ]: [
    a('CALL', 0.45, { vil: 'CO', linha: 10 }), a('ALL-IN', 0.55, { vil: 'CO', linha: 11 }),
    a('CALL', 0.4, { vil: 'CO', linha: 90 }), a('ALL-IN', 0.6, { vil: 'CO', linha: 91 })
  ] } });
  const r = auditarLancamentoRepetido(db);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].villains, 'CO');
  assert.equal(r.errors[0].formato, 'CHIP / EV');
  assert.equal(r.errors[0].vezes, 2);
  assert.deepEqual(r.errors[0].acoes.map(x => x.linha), [10, 11, 90, 91]);
  assert.equal(auditarSomaPorMao(db).errors.length, 0);
  assert.equal(auditarDuplicacaoAcaoPorMao(db).errors.length, 0);
});

test('Formats diferentes no mesmo Villains não são repetição', () => {
  const db = fakeDB({ absurda: { [K_SQZ]: [a('CALL', 1, { vil: 'CO' }), a('FOLD', 1, { vil: 'CO', fmt: 'ICM' })] } });
  assert.equal(auditarLancamentoRepetido(db).errors.length, 0);
  assert.equal(auditarSomaPorMao(db).errors.length, 0);
});

test('heads-up repetido (sem Villains) também acusa', () => {
  const db = fakeDB({ absurda: { K1: [a('FOLD', 1), a('FOLD', 1)] } });
  const r = auditarLancamentoRepetido(db);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].villains, undefined);
});

test('soma errada aponta o Villains do lançamento', () => {
  const db = fakeDB({ absurda: { [K_SQZ]: [a('CALL', 0.5, { vil: 'CO' }), a('ALL-IN', 0.4, { vil: 'CO' }), a('CALL', 1, { vil: 'BTN' })] } });
  const r = auditarSomaPorMao(db);
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].villains, 'CO');
  assert.equal(r.errors[0].diff, -0.1);
});

test('auditarPlanilha devolve o validador do build (e vazio sem _META.planilha)', () => {
  const db = fakeDB();
  db._META.planilha = {
    formatoVazio: { vs_Open: { linhas: 3, faixas: [[2, 4]] } }, formatoOutro: { vs_Open: { ICMM: 1 } },
    villainsVazio: {}, villainsInvalido: [{ aba: 'vs_Squeeze', linha: 7, valor: 'XX', motivo: 'posição desconhecida: XX' }], villainsInvalidoTotal: 1
  };
  const r = auditarPlanilha(db);
  assert.equal(r.villains.total, 1);
  assert.equal(r.villains.errors[0].linha, 7);
  assert.deepEqual(r.avisos.formatoVazio, { vs_Open: { linhas: 3, faixas: [[2, 4]] } });
  assert.deepEqual(auditarPlanilha(fakeDB()), { villains: { errors: [], total: 0 }, avisos: { formatoVazio: {}, formatoOutro: {}, villainsVazio: {}, villainsVazioFrio: {}, villainsVazioMW: {}, boardVazio: {}, boardInvalido: {}, boardDifere: {}, boardAnteriorVazio: {} } });
  db._META.planilha.boardAnteriorVazio = { T_SRP: { linhas: 2, faixas: [[5, 6]] } };
  assert.deepEqual(auditarPlanilha(db).avisos.boardAnteriorVazio, { T_SRP: { linhas: 2, faixas: [[5, 6]] } });
});
