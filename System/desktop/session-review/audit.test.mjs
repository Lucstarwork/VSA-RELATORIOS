// Testa a lógica de veredito (audit.mjs). Puro, sem I/O.
// Foco: a cláusula de over-agressão só crava "leak" (DESVIO) com baseline CONFIÁVEL.
// Em banda baixa (Motor chutando) o mesmo caso vira JULGA — senão todo value-raise
// legítimo do river viraria falso positivo de vazamento.
import assert from 'node:assert/strict';
import { veredito } from './audit.mjs';

console.log('audit.test.mjs');
let n = 0;
const t = (nome, fn) => { fn(); n++; console.log('  ok -', nome); };

const call100 = [{ type: 'CALL', freq: 1 }];

// --- over-agressão gateada por banda ---
t('herói RAISE vs Motor CALL em banda BAIXA (HEURISTICA) => JULGA, não leak', () => {
  const v = veredito({ agg: call100, band: 'HEURISTICA', forca: 'TOP TWO PAIR', heroKind: 'Raise' });
  assert.equal(v.tag, 'JULGA');
  assert.ok(!/vazamento/i.test(v.msg), 'não deve acusar vazamento em banda baixa');
});
t('herói RAISE vs Motor CALL em banda ALTA (EXATO) => DESVIO (leak real preservado)', () => {
  const v = veredito({ agg: call100, band: 'EXATO', forca: 'TOP TWO PAIR', heroKind: 'Raise' });
  assert.equal(v.tag, 'DESVIO');
  assert.ok(/agressiv/i.test(v.msg));
});

// --- demais ramos intactos ---
t('herói mais PASSIVO que Motor em banda ALTA => DESVIO', () => {
  const v = veredito({ agg: [{ type: 'RAISE', freq: 1 }], band: 'ABSURDA', forca: 'X', heroKind: 'Fold' });
  assert.equal(v.tag, 'DESVIO');
});
t('seguiu o Motor em banda ALTA => CONFIA', () => {
  assert.equal(veredito({ agg: call100, band: 'ABSURDA', forca: 'X', heroKind: 'Call' }).tag, 'CONFIA');
});
t('passivo=passivo em banda BAIXA => JULGA', () => {
  assert.equal(veredito({ agg: call100, band: 'HEURISTICA', forca: 'X', heroKind: 'Call' }).tag, 'JULGA');
});
t('Motor agride LIXO em banda baixa => SPEW', () => {
  assert.equal(veredito({ agg: [{ type: 'ALL-IN', freq: 1 }], band: 'GENERICA', forca: 'LIXO', heroKind: 'Fold' }).tag, 'SPEW');
});
t('sem ação do Motor => SEM_DADOS', () => {
  assert.equal(veredito({ agg: [], band: 'EXATO', forca: 'X', heroKind: 'Call' }).tag, 'SEM_DADOS');
});

console.log(`\naudit: ${n} testes GREEN`);
