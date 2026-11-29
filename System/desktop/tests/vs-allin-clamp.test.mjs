// Valida a trava de legalidade contra all-in. Encoda o bug do screenshot:
// clicou "Vilão Shove" no flop, a REDE devolveu Raise 100% — impossível contra all-in,
// e ainda por cima o veredito de equity dizia FOLD (25% < 45.5%).
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { decideVsAllin, clampVsAllin, verdictAction } = require('../public/vs-allin-clamp.js');
import assert from 'node:assert/strict';

console.log('vs-allin-clamp.test.mjs');
let n = 0;
const t = (nome, fn) => { fn(); n++; console.log('  ok -', nome); };

// --- decideVsAllin: mesma regra do rodapé ---
t('spot do screenshot (KJ vs SB shove): 25% < 45.5% => FOLD', () => {
  const v = decideVsAllin({ equity: 25, potOdds: 45.5, outs: 10, isRiver: false, spr: 5.08 });
  assert.equal(v.decision, 'FOLD');
});
t('equity acima do pot odds => CALL EV', () => {
  const v = decideVsAllin({ equity: 60, potOdds: 40, outs: 4, isRiver: false, spr: 3 });
  assert.deepEqual(v, { decision: 'CALL', reason: 'EV' });
});
t('contra ALL-IN não existem implied odds (sem fichas futuras) => FOLD', () => {
  const v = decideVsAllin({ equity: 38, potOdds: 45, outs: 9, isRiver: false, spr: 4, facingAllin: true });
  assert.deepEqual(v, { decision: 'FOLD', reason: 'EV' });
  // Padrão da função também é contra all-in
  const vDef = decideVsAllin({ equity: 38, potOdds: 45, outs: 9, isRiver: false, spr: 4 });
  assert.deepEqual(vDef, { decision: 'FOLD', reason: 'EV' });
});
t('em aposta normal (facingAllin: false), draw grande + flop + SPR alto + gap pequeno => CALL implied', () => {
  const v = decideVsAllin({ equity: 38, potOdds: 45, outs: 9, isRiver: false, spr: 4, facingAllin: false });
  assert.deepEqual(v, { decision: 'CALL', reason: 'IMPLIED' });
});
t('implied não vale no river mesmo fora de all-in (sem rua pra pagar) => FOLD', () => {
  const v = decideVsAllin({ equity: 38, potOdds: 45, outs: 9, isRiver: true, spr: 4, facingAllin: false });
  assert.equal(v.decision, 'FOLD');
});
t('sem equity ainda => null (mostra calculando)', () => {
  assert.equal(decideVsAllin({ equity: null, potOdds: 45 }), null);
  assert.equal(decideVsAllin({ equity: 25, potOdds: 0 }), null);
});

// --- clampVsAllin: o coração do fix ---
t('Raise 100% da REDE + veredito FOLD => Fold (o bug)', () => {
  const out = clampVsAllin([{ type: 'Raise', freq: 1.0 }], 'FOLD');
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'Fold');
});
t('Raise 100% + veredito CALL => Call', () => {
  const out = clampVsAllin([{ type: 'Raise', freq: 1.0 }], 'CALL');
  assert.equal(out[0].type, 'Call');
});
t('Bet/Overbet/Check-Raise também são ilegais vs all-in', () => {
  for (const type of ['Bet', 'Overbet', 'Check-Raise', 'All-in', 'Check']) {
    const out = clampVsAllin([{ type }], 'FOLD');
    assert.equal(out[0].type, 'Fold', type + ' deveria virar veredito');
  }
});
t('mix legal do DB (Call/Fold) passa direto — não sobrescreve estudo', () => {
  const mix = [{ type: 'Call', freq: 0.6 }, { type: 'Fold', freq: 0.4 }];
  const out = clampVsAllin(mix, 'CALL');
  assert.deepEqual(out, mix);
});
const POS = { reverHeuristica: true };
t('pós: Call da REDE (heurística, legal) com veredito FOLD => Fold', () => {
  // Caso real (05/10): shove de 25 num pote de 3bet com 16.7 atrás, REDE de fase 1 deu Call,
  // equity real 27% < 33.4% — o painel mostrava ALL-IN (call) e o rodapé FOLD.
  const out = clampVsAllin([{ type: 'Call', freq: 1.0, heuristica: true }], 'FOLD', POS);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'Fold');
});
t('pós: mix legal do EXPLOIT (heurístico) segue o veredito', () => {
  const out = clampVsAllin([{ type: 'Call', freq: 0.7, heuristica: true }, { type: 'Fold', freq: 0.3, heuristica: true }], 'CALL', POS);
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'Call');
});
t('pós: REDE legal sem veredito (equity pendente) passa até a equity chegar', () => {
  const lista = [{ type: 'Call', freq: 1.0, heuristica: true }];
  assert.deepEqual(clampVsAllin(lista, null, POS), lista);
});
t('pós: estudo do DB legal segue passando direto mesmo com reverHeuristica', () => {
  const mix = [{ type: 'Call', freq: 0.6 }, { type: 'Fold', freq: 0.4 }];
  assert.deepEqual(clampVsAllin(mix, 'FOLD', POS), mix);
});
t('pós: banda aproximada com reverAproximacao + veredito FOLD poda Call -EV vs All-in', () => {
  const mix = [{ type: 'Call', freq: 0.7 }, { type: 'Fold', freq: 0.3 }];
  const out = clampVsAllin(mix, 'FOLD', { reverHeuristica: true, reverAproximacao: true });
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'Fold');
});
t('pré: Call da REDE (região do solver) passa, sem a opção', () => {
  const lista = [{ type: 'Call', freq: 1.0, heuristica: true }];
  assert.deepEqual(clampVsAllin(lista, 'FOLD'), lista);
});
t('ilegal sem veredito (equity pendente): agride vira Call, check vira Fold', () => {
  assert.equal(clampVsAllin([{ type: 'Raise' }], null)[0].type, 'Call');
  assert.equal(clampVsAllin([{ type: 'Check' }], null)[0].type, 'Fold');
});
t('lista vazia com veredito => devolve o veredito', () => {
  assert.equal(clampVsAllin([], 'FOLD')[0].type, 'Fold');
});

// --- verdictAction: shape pro painel ---
t('verdictAction produz shape consumível (type/freq/color/bg)', () => {
  const a = verdictAction('CALL');
  assert.equal(a.type, 'Call');
  assert.equal(a.freq, 1.0);
  assert.ok(a.color && a.bg);
});

console.log(`\n${n} testes GREEN`);
