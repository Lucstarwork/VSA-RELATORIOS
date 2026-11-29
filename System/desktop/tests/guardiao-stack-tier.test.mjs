import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { _stackTierGuardiao, _classificarAcaoPreflop, aplicarGuardiaoStackTier, aplicarGuardiaoStackProfundo, aplicarGuardioesPreflop } from './guardiao-stack-tier.mjs';

function a(type, freq) { return { type, freq, sizing: '-', color: '', bg: '' }; }

// ============ _stackTierGuardiao ============

test('tier ≤6bb: nem raise nem 3bet', () => {
  const t = _stackTierGuardiao(6, 'BTN');
  assert.equal(t.permiteRaise, false);
  assert.equal(t.permite3bet, false);
});

test('tier 7-8bb: raise sim, 3bet não', () => {
  const t = _stackTierGuardiao(8, 'BTN');
  assert.equal(t.permiteRaise, true);
  assert.equal(t.permite3bet, false);
});

test('tier 9-12bb UTG-BTN: raise sim, 3bet não', () => {
  const t = _stackTierGuardiao(12, 'CO');
  assert.equal(t.permiteRaise, true);
  assert.equal(t.permite3bet, false);
});

test('tier 9-12bb SB: raise sim, 3bet sim', () => {
  const t = _stackTierGuardiao(12, 'SB');
  assert.equal(t.permiteRaise, true);
  assert.equal(t.permite3bet, true);
});

test('tier 9-12bb BB: raise sim, 3bet sim', () => {
  const t = _stackTierGuardiao(9, 'BB');
  assert.equal(t.permiteRaise, true);
  assert.equal(t.permite3bet, true);
});

test('tier ≥13bb: tudo permitido', () => {
  const t = _stackTierGuardiao(13, 'UTG');
  assert.equal(t.permiteRaise, true);
  assert.equal(t.permite3bet, true);
});

test('tier ≥13bb stack alto: tudo permitido', () => {
  const t = _stackTierGuardiao(100, 'UTG');
  assert.equal(t.permiteRaise, true);
  assert.equal(t.permite3bet, true);
});

// ============ _classificarAcaoPreflop ============

test('Unopened + RAISE → RAISE_OPEN', () => {
  assert.equal(_classificarAcaoPreflop('RAISE', 'Unopened'), 'RAISE_OPEN');
});

test('Unopened + MIN-RAISE → RAISE_OPEN', () => {
  assert.equal(_classificarAcaoPreflop('MIN-RAISE', 'Unopened'), 'RAISE_OPEN');
});

test('Unopened + BET → RAISE_OPEN (BET preflop = raise)', () => {
  assert.equal(_classificarAcaoPreflop('BET', 'Unopened'), 'RAISE_OPEN');
});

test('Unopened + 3BET → OUTRO (3bet em Unopened não faz sentido)', () => {
  assert.equal(_classificarAcaoPreflop('3BET', 'Unopened'), 'OUTRO');
});

test('vs_Raise + RAISE → 3BET (raise como resposta a raise = 3bet)', () => {
  assert.equal(_classificarAcaoPreflop('RAISE', 'vs_Raise'), '3BET');
});

test('vs_Raise + 3BET → 3BET (explícito)', () => {
  assert.equal(_classificarAcaoPreflop('3BET', 'vs_Raise'), '3BET');
});

test('vs_3Bet + RAISE → OUTRO (4bet+, fora do escopo)', () => {
  assert.equal(_classificarAcaoPreflop('RAISE', 'vs_3Bet'), 'OUTRO');
});

test('ALL-IN sempre é ALLIN (destino da conversão, nunca filtrado)', () => {
  assert.equal(_classificarAcaoPreflop('ALL-IN', 'Unopened'), 'ALLIN');
  assert.equal(_classificarAcaoPreflop('ALLIN', 'vs_Raise'), 'ALLIN');
  assert.equal(_classificarAcaoPreflop('SHOVE', 'Unopened'), 'ALLIN');
});

test('FOLD/CHECK/CALL/LIMP → OUTRO (nunca filtrado)', () => {
  assert.equal(_classificarAcaoPreflop('FOLD', 'Unopened'), 'OUTRO');
  assert.equal(_classificarAcaoPreflop('CHECK', 'vs_Raise'), 'OUTRO');
  assert.equal(_classificarAcaoPreflop('CALL', 'vs_Raise'), 'OUTRO');
  assert.equal(_classificarAcaoPreflop('LIMP', 'Unopened'), 'OUTRO');
});

// ============ aplicarGuardiaoStackTier ============

test('caso patológico K8s BTN 6bb vs CO open: Raise vira Allin', () => {
  const list = [a('RAISE', 0.30), a('CALL', 0.50), a('FOLD', 0.20)];
  const r = aplicarGuardiaoStackTier(list, 6, 'BTN', 'vs_Raise');
  assert.equal(r.convertidas, 1);
  const types = r.actionsList.map(x => x.type);
  assert.deepEqual(types, ['ALL-IN', 'CALL', 'FOLD']);
  assert.ok(Math.abs(r.actionsList[0].freq - 0.30) < 1e-9);
  assert.equal(r.actionsList[1].freq, 0.50);
  assert.equal(r.actionsList[2].freq, 0.20);
});

test('stack 6bb Unopened + Raise → vira Allin', () => {
  const list = [a('RAISE', 0.40), a('FOLD', 0.60)];
  const r = aplicarGuardiaoStackTier(list, 6, 'BTN', 'Unopened');
  assert.equal(r.convertidas, 1);
  assert.deepEqual(r.actionsList.map(x => [x.type, x.freq]), [['ALL-IN', 0.40], ['FOLD', 0.60]]);
});

test('stack 8bb + Raise (Unopened) → mantém Raise', () => {
  const list = [a('RAISE', 0.40), a('FOLD', 0.60)];
  const r = aplicarGuardiaoStackTier(list, 8, 'BTN', 'Unopened');
  assert.equal(r.convertidas, 0);
  assert.equal(r.actionsList[0].type, 'RAISE');
});

test('stack 8bb + 3BET (vs_Raise) → vira Allin', () => {
  const list = [a('3BET', 0.20), a('CALL', 0.30), a('FOLD', 0.50)];
  const r = aplicarGuardiaoStackTier(list, 8, 'CO', 'vs_Raise');
  assert.equal(r.convertidas, 1);
  assert.equal(r.actionsList[0].type, 'ALL-IN');
  assert.equal(r.actionsList[0].freq, 0.20);
});

test('stack 12bb UTG + 3BET → vira Allin', () => {
  const list = [a('3BET', 0.15), a('FOLD', 0.85)];
  const r = aplicarGuardiaoStackTier(list, 12, 'UTG', 'vs_Raise');
  assert.equal(r.convertidas, 1);
  assert.equal(r.actionsList[0].type, 'ALL-IN');
});

test('stack 12bb BB + 3BET → mantém 3bet (blinds permitidos)', () => {
  const list = [a('3BET', 0.15), a('FOLD', 0.85)];
  const r = aplicarGuardiaoStackTier(list, 12, 'BB', 'vs_Raise');
  assert.equal(r.convertidas, 0);
  assert.equal(r.actionsList[0].type, '3BET');
});

test('stack 12bb SB + 3BET → mantém 3bet', () => {
  const list = [a('3BET', 0.20), a('FOLD', 0.80)];
  const r = aplicarGuardiaoStackTier(list, 12, 'SB', 'vs_Raise');
  assert.equal(r.convertidas, 0);
});

test('stack 15bb: tudo passa intacto', () => {
  const list = [a('3BET', 0.10), a('RAISE', 0.05), a('CALL', 0.50), a('FOLD', 0.35)];
  const r = aplicarGuardiaoStackTier(list, 15, 'UTG', 'vs_Raise');
  assert.equal(r.convertidas, 0);
  assert.deepEqual(r.actionsList.map(x => x.type), ['3BET', 'RAISE', 'CALL', 'FOLD']);
});

test('Allin colidindo: soma freqs do convertido com allin existente', () => {
  const list = [a('RAISE', 0.20), a('ALL-IN', 0.10), a('CALL', 0.70)];
  const r = aplicarGuardiaoStackTier(list, 6, 'BTN', 'Unopened');
  assert.equal(r.convertidas, 1);
  assert.equal(r.actionsList.length, 2);
  const allin = r.actionsList.find(x => x.type === 'ALL-IN');
  assert.ok(Math.abs(allin.freq - 0.30) < 1e-9, 'allin freq ≈ 0.30, got ' + allin.freq);
  const call = r.actionsList.find(x => x.type === 'CALL');
  assert.equal(call.freq, 0.70);
});

test('Múltiplas conversões: Raise + 3BET no mesmo fallback (vs_Raise 6bb)', () => {
  const list = [a('RAISE', 0.10), a('3BET', 0.15), a('CALL', 0.40), a('FOLD', 0.35)];
  const r = aplicarGuardiaoStackTier(list, 6, 'BTN', 'vs_Raise');
  assert.equal(r.convertidas, 2);
  const allin = r.actionsList.find(x => x.type === 'ALL-IN');
  assert.equal(Math.round(allin.freq * 100) / 100, 0.25);
});

test('Allin pré-existente sem conversão: passa intacto', () => {
  const list = [a('ALL-IN', 0.40), a('FOLD', 0.60)];
  const r = aplicarGuardiaoStackTier(list, 6, 'BTN', 'Unopened');
  assert.equal(r.convertidas, 0);
  assert.deepEqual(r.actionsList.map(x => [x.type, x.freq]), [['ALL-IN', 0.40], ['FOLD', 0.60]]);
});

test('selectedAcao vs_3Bet (4bet+): nada filtrado mesmo com 6bb', () => {
  const list = [a('RAISE', 0.20), a('CALL', 0.50), a('FOLD', 0.30)];
  const r = aplicarGuardiaoStackTier(list, 6, 'BTN', 'vs_3Bet');
  assert.equal(r.convertidas, 0);
  assert.equal(r.actionsList[0].type, 'RAISE');
});

test('lista vazia: retorna vazia, zero conversões', () => {
  const r = aplicarGuardiaoStackTier([], 6, 'BTN', 'Unopened');
  assert.equal(r.convertidas, 0);
  assert.deepEqual(r.actionsList, []);
});

test('imutabilidade: input não é mutado', () => {
  const list = [a('RAISE', 0.30), a('FOLD', 0.70)];
  const original = JSON.parse(JSON.stringify(list));
  aplicarGuardiaoStackTier(list, 6, 'BTN', 'Unopened');
  assert.deepEqual(list, original);
});

// ============ aplicarGuardiaoStackProfundo (VIZINHO e médias do pré, direção profunda) ============

test('80bb Unopened + All-in herdado → vira Raise open 2.5, preserva freq', () => {
  const list = [a('ALL-IN', 0.40), a('FOLD', 0.60)];
  const r = aplicarGuardiaoStackProfundo(list, 80, 'Unopened');
  assert.equal(r.convertidas, 1);
  assert.deepEqual(r.actionsList.map(x => [x.type, x.sizing, x.freq]), [['Raise', '2.5', 0.40], ['FOLD', '-', 0.60]]);
});

test('80bb vs_Raise + All-in herdado → vira Raise 3x (re-raise)', () => {
  const list = [a('ALL-IN', 0.35), a('CALL', 0.25), a('FOLD', 0.40)];
  const r = aplicarGuardiaoStackProfundo(list, 80, 'vs_Raise');
  assert.equal(r.convertidas, 1);
  assert.equal(r.actionsList[0].type, 'Raise');
  assert.equal(r.actionsList[0].sizing, '3x');
  assert.ok(Math.abs(r.actionsList[0].freq - 0.35) < 1e-9);
  assert.deepEqual(r.actionsList.map(x => x.type), ['Raise', 'CALL', 'FOLD']);
});

test('20bb (re-jam): All-in mantido intacto', () => {
  const list = [a('ALL-IN', 0.40), a('FOLD', 0.60)];
  const r = aplicarGuardiaoStackProfundo(list, 20, 'Unopened');
  assert.equal(r.convertidas, 0);
  assert.deepEqual(r.actionsList.map(x => x.type), ['ALL-IN', 'FOLD']);
});

test('25bb no teto: All-in ainda é shove (limite inclusivo)', () => {
  const list = [a('ALL-IN', 1.0)];
  const r = aplicarGuardiaoStackProfundo(list, 25, 'Unopened');
  assert.equal(r.convertidas, 0);
  assert.equal(r.actionsList[0].type, 'ALL-IN');
});

test('80bb sem All-in na lista: passa intacto (não funde raises à toa)', () => {
  const list = [a('RAISE', 0.30), a('CALL', 0.30), a('FOLD', 0.40)];
  const r = aplicarGuardiaoStackProfundo(list, 80, 'Unopened');
  assert.equal(r.convertidas, 0);
  assert.deepEqual(r.actionsList.map(x => [x.type, x.freq]), [['RAISE', 0.30], ['CALL', 0.30], ['FOLD', 0.40]]);
});

test('80bb: All-in + Raise pré-existente fundem numa Raise só (freqs somam)', () => {
  const list = [a('RAISE', 0.20), a('ALL-IN', 0.15), a('CALL', 0.35), a('FOLD', 0.30)];
  const r = aplicarGuardiaoStackProfundo(list, 80, 'Unopened');
  assert.equal(r.convertidas, 1);
  assert.equal(r.actionsList.length, 3);
  const raise = r.actionsList.find(x => x.type === 'Raise');
  assert.ok(Math.abs(raise.freq - 0.35) < 1e-9, 'raise freq ≈ 0.35, got ' + raise.freq);
  assert.equal(raise.sizing, '2.5');
  assert.deepEqual(r.actionsList.map(x => x.type), ['Raise', 'CALL', 'FOLD']);
});

test('80bb: dois All-in acumulam numa Raise só', () => {
  const list = [a('ALL-IN', 0.10), a('SHOVE', 0.10), a('FOLD', 0.80)];
  const r = aplicarGuardiaoStackProfundo(list, 80, 'vs_Raise');
  assert.equal(r.convertidas, 2);
  const raise = r.actionsList.find(x => x.type === 'Raise');
  assert.ok(Math.abs(raise.freq - 0.20) < 1e-9, 'raise freq ≈ 0.20, got ' + raise.freq);
  assert.deepEqual(r.actionsList.map(x => x.type), ['Raise', 'FOLD']);
});

test('lista vazia: retorna vazia, zero conversões', () => {
  const r = aplicarGuardiaoStackProfundo([], 80, 'Unopened');
  assert.equal(r.convertidas, 0);
  assert.deepEqual(r.actionsList, []);
});

test('stackBB inválido: passa intacto', () => {
  const list = [a('ALL-IN', 0.40), a('FOLD', 0.60)];
  const r = aplicarGuardiaoStackProfundo(list, NaN, 'Unopened');
  assert.equal(r.convertidas, 0);
  assert.equal(r.actionsList[0].type, 'ALL-IN');
});

test('imutabilidade: input não é mutado (direção profunda)', () => {
  const list = [a('ALL-IN', 0.40), a('FOLD', 0.60)];
  const original = JSON.parse(JSON.stringify(list));
  aplicarGuardiaoStackProfundo(list, 80, 'Unopened');
  assert.deepEqual(list, original);
});

// ============ aplicarGuardioesPreflop: quais bandas passam pelos guardiões ============
// Médias que ignoram o stack (PRÓXIMO = AUXILIAR, ANÁLOGO = GENÉRICA) e a VIZINHO. Medido na base
// (29/09/2026): BB 200bb contra limp do UTG caía em PRÓXIMO com AKo All-in 41% e o
// profundo, que só olhava a antiga INFERIDA, deixava passar.

const LIMP200 = () => [a('RAISE', 0.50), a('ALL-IN', 0.25), a('LIMP', 0.25)];

test('PRÓXIMO a 200bb vs limp: o shove do stack curto vira raise', () => {
  const r = aplicarGuardioesPreflop(LIMP200(), 'AUXILIAR', 200, 'BB', 'vs_Limp');
  assert.equal(r.profundo, 1);
  assert.deepEqual(r.actionsList.map(x => [x.type, x.freq, x.sizing]), [['Raise', 0.75, '3x'], ['LIMP', 0.25, '-']]);
});

test('ANÁLOGO a 200bb: mesmo tratamento', () => {
  const r = aplicarGuardioesPreflop(LIMP200(), 'GENÉRICA', 200, 'BB', 'vs_Limp');
  assert.equal(r.profundo, 1);
  assert.equal(r.actionsList.some(x => x.type === 'ALL-IN'), false);
});

test('VIZINHO a 80bb (empréstimo de outro stack): segue convertendo', () => {
  const r = aplicarGuardioesPreflop(LIMP200(), 'VIZINHO', 80, 'BB', 'vs_Limp');
  assert.equal(r.profundo, 1);
});

test('INFERIDA a 80bb (célula marcada, empréstimo de outro stack): converte igual à VIZINHO', () => {
  const r = aplicarGuardioesPreflop(LIMP200(), 'INFERIDA', 80, 'BB', 'vs_Limp');
  assert.equal(r.profundo, 1);
});

// O empréstimo do PRE_STACK sai VIZINHO/INFERIDA (31/10/2026), mas o worker passa 'PRE_STACK' aqui:
// a fonte é do mesmo stack e fica intocada.
test('PRE_STACK (empréstimo do mesmo stack) e EXATO (ABSURDA): intocados', () => {
  for (const mt of ['PRE_STACK', 'ABSURDA']) {
    const r = aplicarGuardioesPreflop(LIMP200(), mt, 200, 'BB', 'vs_Limp');
    assert.equal(r.profundo + r.curto, 0, mt);
    assert.equal(r.actionsList.find(x => x.type === 'ALL-IN').freq, 0.25, mt);
  }
});

test('PRÓXIMO a 20bb: re-jam de stack curto fica', () => {
  const r = aplicarGuardioesPreflop(LIMP200(), 'AUXILIAR', 20, 'BB', 'vs_Limp');
  assert.equal(r.profundo + r.curto, 0);
});

test('PRÓXIMO a 8bb: o tier curto ainda vira 3bet em all-in', () => {
  const r = aplicarGuardioesPreflop([a('RAISE', 0.30), a('FOLD', 0.70)], 'AUXILIAR', 8, 'BTN', 'vs_Raise');
  assert.equal(r.curto, 1);
  assert.equal(r.actionsList[0].type, 'ALL-IN');
});

// ============ Worker externo usa a fonte única guardiao-preflop.js ============
test('motor-worker.js importa guardiao-preflop.js (fonte única, sem cópia inline)', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const worker = fs.readFileSync(new URL('../public/motor-worker.js', import.meta.url), 'utf8');
  assert.equal(html.includes('id="gto-worker"'), false, 'index.html não tem mais cópia inline');
  assert.ok(/importScripts\([\s\S]*?'guardiao-preflop\.js'/.test(worker), 'motor-worker importa guardiao-preflop.js');
  assert.ok(worker.includes('GuardiaoPreflop.aplicarGuardioesPreflop('), 'motor-worker chama GuardiaoPreflop.aplicarGuardioesPreflop');
});
