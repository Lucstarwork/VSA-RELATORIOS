// Testes determinísticos: computeOuts (Sklansky category-up) + computeRequiredEquity.
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import assert from 'node:assert/strict';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

function extractArrow(name) {
  const needle = `const ${name} = `;
  const start = html.indexOf(needle);
  if (start === -1) throw new Error(`${name} not found`);
  const arrowAt = html.indexOf('=>', start);
  const bodyStart = html.indexOf('{', arrowAt);
  let depth = 0, end = -1;
  for (let i = bodyStart; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  const src = html.slice(start, end);
  return eval('(' + src.replace(needle, '') + ')');
}

function extractGTOEvaluator() {
  const needle = 'const GTOEvaluator = ';
  const start = html.indexOf(needle);
  const bodyStart = html.indexOf('{', start);
  let depth = 0, end = -1;
  for (let i = bodyStart; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  return eval('(' + html.slice(bodyStart, end) + ')');
}

// computeRequiredEquity usa o PotEngine (mesma conta da física): carrega como o index.html.
new Function('window', fs.readFileSync(path.join(__dirname, '..', 'public', 'pot-engine.js'), 'utf8'))(globalThis);

const GTOEvaluator = extractGTOEvaluator();
globalThis.GTOEvaluator = GTOEvaluator;

const compareScore = extractArrow('compareScore');
globalThis.compareScore = compareScore;

const evalBestFrom = extractArrow('evalBestFrom');
globalThis.evalBestFrom = evalBestFrom;

const computeOuts = extractArrow('computeOuts');
const computeRequiredEquity = extractArrow('computeRequiredEquity');

const SUITS_MAP = { 'h': '♥', 's': '♠', 'c': '♣', 'd': '♦' };
const RANKS_MAP = { 'A': 14, 'K': 13, 'Q': 12, 'J': 11, 'T': 10 };
const card = (s) => {
  const sLast = s.slice(-1);
  const valStr = s.slice(0, -1);
  return {
    full: valStr + SUITS_MAP[sLast],
    val: RANKS_MAP[valStr] || parseInt(valStr),
    suit: SUITS_MAP[sLast],
    valStr,
  };
};

console.log('=== TEST 1: High card sem draw ===');
{
  const hero = [card('Ah'), card('Ks')];
  const board = [card('2c'), card('3d'), card('7s')];
  const outs = computeOuts(hero, board);
  console.log(`  outs=${outs}`);
  assert.equal(outs, 6, `AhKs em 2c3d7s deve ter 6 outs (3A+3K pareando), teve ${outs}`);
}

console.log('=== TEST 2: Flush draw (4 hearts) ===');
{
  const hero = [card('Ah'), card('Kh')];
  const board = [card('2h'), card('7h'), card('3s')];
  const outs = computeOuts(hero, board);
  console.log(`  outs=${outs}`);
  // 9 hearts restantes (13 - Ah - Kh - 2h - 7h) completam flush (hero tem 4 hearts).
  // + 3 A non-h + 3 K non-h pareando = 6.
  // Total esperado: 15.
  assert.ok(outs >= 13 && outs <= 16, `AhKh em 2h7h3s esperado ~15 outs, teve ${outs}`);
}

console.log('=== TEST 3: Open-ended straight ===');
{
  const hero = [card('8h'), card('9c')];
  const board = [card('7s'), card('6d'), card('2c')];
  const outs = computeOuts(hero, board);
  console.log(`  outs=${outs}`);
  // 4 Ts + 4 5s = 8 straight outs + 3 8s + 3 9s pareando = 14
  assert.ok(outs >= 12 && outs <= 16, `89 em 7-6-2 OESD esperado ~14, teve ${outs}`);
}

console.log('=== TEST 4: Gutshot ===');
{
  const hero = [card('Jh'), card('Th')];
  const board = [card('8c'), card('Qd'), card('2s')];
  const outs = computeOuts(hero, board);
  console.log(`  outs=${outs}`);
  // 4 9s straight + 3 J + 3 T pareando = 10
  assert.ok(outs >= 8 && outs <= 12, `JT em 8-Q-2 gutshot esperado ~10, teve ${outs}`);
}

console.log('=== TEST 5: Pares feitos (sem contar board-pairing como outs falsos) ===');
{
  const heroAA = [card('Ah'), card('Ad')];
  const board562 = [card('5c'), card('6d'), card('2s')];
  const outsAA = computeOuts(heroAA, board562);
  console.log(`  AA em 5-6-2: outs=${outsAA}`);
  // Apenas 2 Ases para set (parear 5/6/2 na mesa não é out real para AA).
  assert.equal(outsAA, 2, `AA em 5-6-2 esperado 2 outs (só os 2 Ases), teve ${outsAA}`);

  const outsAK = computeOuts([card('Ac'), card('Kd')], [card('Ks'), card('7h'), card('2c')]);
  console.log(`  AK em K-7-2: outs=${outsAK}`);
  // 2 Reis (trinca) + 3 Ases (dois pares top) = 5 outs (parear 7 ou 2 não é out).
  assert.equal(outsAK, 5, `AK em K-7-2 esperado 5 outs, teve ${outsAK}`);

  const outs66 = computeOuts([card('6c'), card('6d')], [card('As'), card('Kh'), card('Qc'), card('2d')]);
  console.log(`  66 em A-K-Q-2 (turn): outs=${outs66}`);
  // Apenas 2 Seis para set (antes dava 14 outs contando A/K/Q/2!).
  assert.equal(outs66, 2, `66 em A-K-Q-2 esperado 2 outs, teve ${outs66}`);

  const outsSet = computeOuts([card('8c'), card('8d')], [card('8s'), card('7h'), card('2c')]);
  console.log(`  88 em 8-7-2 (set): outs=${outsSet}`);
  // 1 Oito (quadra) + 3 Setes + 3 Dois (full house) = 7 outs reais!
  assert.equal(outsSet, 7, `Set 88 em 8-7-2 esperado 7 outs (boat/quads), teve ${outsSet}`);
}

console.log('=== TEST 6: computeRequiredEquity ===');
{
  assert.equal(computeRequiredEquity(5.5, 0), null, 'sem bet → null');
  assert.equal(computeRequiredEquity(0, 1), null, 'pot 0 → null');
  assert.equal(computeRequiredEquity(5.5, -1), null, 'bet negativo → null');

  const req1 = computeRequiredEquity(5.5, 5.5);
  console.log(`  req(5.5, 5.5)=${req1.toFixed(2)}`);
  assert.ok(Math.abs(req1 - 33.33) < 0.5, `call pot-sized ~33.33%, teve ${req1}`);

  const req2 = computeRequiredEquity(5.5, 1.0);
  console.log(`  req(5.5, 1.0)=${req2.toFixed(2)}`);
  assert.ok(Math.abs(req2 - 13.33) < 0.5, `call 1bb em pote 5.5 ~13.33%, teve ${req2}`);

  // Enfrentando raise: pote 10, sua bet 5, raise pra 15 → paga 10 de um pote final 40 = 25%.
  const req3 = computeRequiredEquity(10, 15, 5);
  console.log(`  req(10, 15, minha 5)=${req3.toFixed(2)}`);
  assert.ok(Math.abs(req3 - 25) < 0.01, `vs raise com a sua bet dentro ~25%, teve ${req3}`);
  assert.equal(computeRequiredEquity(10, 5, 5), null, 'nada a pagar → null');

  // Shove de 25 num pote de 3bet 16.6 com 16.7 atrás: só vale até onde você cobre → 16.7/50 = 33.4%
  // (sem teto dava 25/66.6 = 37.5%, o preço de um stack que você não tem).
  const req4 = computeRequiredEquity(16.6, 25, 0, 16.7);
  console.log(`  req(16.6, 25, atrás 16.7)=${req4.toFixed(2)}`);
  assert.ok(Math.abs(req4 - 33.4) < 0.01, `shove com teto no stack efetivo ~33.4%, teve ${req4}`);
  assert.ok(Math.abs(computeRequiredEquity(16.6, 25) - 37.54) < 0.01, 'sem stack informado: sem teto');
}

console.log('\n✓ TODOS OS TESTES PASSARAM');
