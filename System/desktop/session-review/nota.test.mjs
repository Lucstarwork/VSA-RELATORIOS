// Testa o cálculo da nota da jogada. Puro, sem I/O.
import assert from 'node:assert/strict';
import { faixaNota, notaBB, evLossCallFold, notaCategorica, CORTES } from './nota.mjs';

console.log('nota.test.mjs');
let n = 0;
const t = (nome, fn) => { fn(); n++; console.log('  ok -', nome); };

// --- faixaNota ---
t('cortes de faixa', () => {
  assert.equal(faixaNota(0), 'otimo');
  assert.equal(faixaNota(0.1), 'otimo');
  assert.equal(faixaNota(0.3), 'ok');
  assert.equal(faixaNota(1.0), 'imprecisao');
  assert.equal(faixaNota(3), 'erro');
  assert.equal(faixaNota(8), 'blunder');
});

// --- evLossCallFold ---
t('spot do bug: call num fold óbvio custa bb de EV-', () => {
  // KJ vs SB shove: equity 25%, pote 6.5 + shove 33 (pot já inclui? aqui passo pot=6.5, bet=33).
  // final = 6.5 + 33 = 39.5; evCall = 0.25*39.5 - 33 = 9.875 - 33 = -23.125.
  const r = evLossCallFold({ equity: 25, betVilao: 33, pot: 6.5, heroKind: 'call' });
  assert.equal(r.escolhaCerta, false);
  assert.ok(Math.abs(r.evLossBB - 23.13) < 0.02, 'evLoss ~23.13 bb, veio ' + r.evLossBB);
});
t('mesmo spot, fold correto: custo ~0', () => {
  const r = evLossCallFold({ equity: 25, betVilao: 33, pot: 6.5, heroKind: 'fold' });
  assert.equal(r.escolhaCerta, true);
  assert.equal(r.evLossBB, 0);
});
t('fold errado num call +EV: perde o EV que abriu mão', () => {
  // equity 60%, bet 5, pot 10 -> final 15; evCall = 0.6*15 - 5 = 9 - 5 = 4.
  const r = evLossCallFold({ equity: 60, betVilao: 5, pot: 10, heroKind: 'fold' });
  assert.equal(r.escolhaCerta, false);
  assert.equal(r.evLossBB, 4);
});
t('call correto num call +EV: custo 0', () => {
  const r = evLossCallFold({ equity: 60, betVilao: 5, pot: 10, heroKind: 'call' });
  assert.equal(r.evLossBB, 0);
});
t('raise vs all-in é tratado como comprometer (call)', () => {
  const r = evLossCallFold({ equity: 25, betVilao: 33, pot: 6.5, heroKind: 'raise' });
  assert.ok(r.evLossBB > 20);
});
t('sem aposta (betVilao<=0) => null', () => {
  assert.equal(evLossCallFold({ equity: 50, betVilao: 0, pot: 10, heroKind: 'call' }), null);
  assert.equal(evLossCallFold({ equity: NaN, betVilao: 5, pot: 10, heroKind: 'call' }), null);
});

// --- notaBB ---
t('notaBB mapeia pra faixa', () => {
  const a = notaBB(23.13);
  assert.equal(a.nota, 'blunder');
  assert.equal(a.tipo, 'bb');
  assert.equal(notaBB(0.05).nota, 'otimo');
});

// --- notaCategorica ---
t('mapeamento veredito -> nota', () => {
  assert.equal(notaCategorica('CONFIA').nota, 'otimo');
  assert.equal(notaCategorica('JULGA').nota, 'ok');
  assert.equal(notaCategorica('DESVIO').nota, 'imprecisao');
  assert.equal(notaCategorica('DESVIO', { overAgg: true }).nota, 'erro');
  assert.equal(notaCategorica('SPEW').nota, 'blunder');
  assert.equal(notaCategorica('SEM_DADOS').nota, null);
});

console.log(`\n${n} testes GREEN`);
