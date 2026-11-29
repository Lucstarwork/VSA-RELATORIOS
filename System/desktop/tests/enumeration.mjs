// desktop/tests/enumeration.mjs
// Confirma que flop=1081 (C47,2), turn=46 (52-hero-board), river=1 — enumeração total, sem MC.
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import assert from 'node:assert/strict';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
// eval7Fast e showdownLoop moram em showdown.js desde 13/10/2026 (rodam no equidade-worker.js): a busca por nome cobre os dois.
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
  + '\n' + fs.readFileSync(path.join(__dirname, '..', 'public', 'showdown.js'), 'utf8');

function extractFn(name) {
  const arrowNeedle = `const ${name} = `;
  let start = html.indexOf(arrowNeedle);
  if (start === -1) throw new Error(`${name} not found`);
  const arrowAt = html.indexOf('=>', start);
  const bodyStart = html.indexOf('{', arrowAt);
  let depth = 0, end = -1;
  for (let i = bodyStart; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  return eval('(' + html.slice(start, end).replace(`const ${name} = `, '') + ')');
}
function extractGTO() {
  const start = html.indexOf('const GTOEvaluator = {');
  let depth = 0, end = -1;
  for (let i = html.indexOf('{', start); i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  return eval('(' + html.slice(start, end).replace('const GTOEvaluator = ', '') + ')');
}

const GTOEvaluator = extractGTO();
globalThis.GTOEvaluator = GTOEvaluator;
globalThis._yieldToBrowser = () => new Promise(r => setTimeout(r, 0));
// Tier 1 perf pre-allocs
globalThis._SUITS_LIST = ['♠', '♥', '♣', '♦'];
globalThis._SUIT_TO_IDX = { '♠': 0, '♥': 1, '♣': 2, '♦': 3 };
globalThis._cardInt = (c) => (c.val << 4) | globalThis._SUIT_TO_IDX[c.suit];
globalThis._FULL_DECK_52 = (() => {
    const deck = [];
    for (let v = 2; v <= 14; v++) for (const s of globalThis._SUITS_LIST) deck.push({ val: v, suit: s });
    return deck;
})();
// eval7Fast + helpers (avaliador rápido do showdown). Extraídos da fonte pra não driftar.
globalThis._EV_SCRATCH = new Int8Array(15);
globalThis._popcount = extractFn('_popcount');
globalThis._straightHigh = extractFn('_straightHigh');
globalThis._packScore = extractFn('_packScore');
globalThis.eval7Fast = extractFn('eval7Fast');
const compareScore = extractFn('compareScore');
const evalBestFrom = extractFn('evalBestFrom');
globalThis.compareScore = compareScore;
globalThis.evalBestFrom = evalBestFrom;
const showdownLoop = extractFn('showdownLoop');

const card = (v, s) => ({ val: v, suit: s });

// Teste 1: flop enumera 1081 runouts
const hero = [card(14,'♠'), card(14,'♥')];
const board = [card(13,'♦'), card(7,'♣'), card(2,'♥')];
const v = [{ cards: [card(13,'♠'), card(13,'♣')], weight: 1 }];
const r = await showdownLoop(hero, board, v);
assert.equal(r.n_runouts, 1081, `flop = 1081, foi ${r.n_runouts}`);

// Teste 2: AKo vs 22 em K72r (vilão tem set, hero TPTK)
const heroAKo = [card(14,'♠'), card(13,'♥')];
const v22 = [
  { cards: [card(2,'♠'), card(2,'♣')], weight: 1 },
  { cards: [card(2,'♠'), card(2,'♦')], weight: 1 },
  { cards: [card(2,'♣'), card(2,'♦')], weight: 1 }
];
const r2 = await showdownLoop(heroAKo, [card(13,'♦'), card(7,'♣'), card(2,'♥')], v22);
// AKo vs set 22 em K72r: hero precisa de runner-runner trips K, ou board específico.
// Set domina overcards; equity real é baixa (~2-10%).
assert.ok(r2.equity > 0 && r2.equity < 20, `AKo vs 22 em K72r: ${r2.equity.toFixed(1)}%, esperado 0-20%`);

// Teste 3: turn enumera 46 runouts (52 - 2 hero - 4 board)
const board4 = [card(13,'♦'), card(7,'♣'), card(2,'♥'), card(5,'♠')];
const r3 = await showdownLoop(hero, board4, v);
assert.equal(r3.n_runouts, 46, `turn = 46, foi ${r3.n_runouts}`);

// Teste 4: river enumera 1 (sem runout)
const board5 = [...board4, card(9,'♦')];
const r4 = await showdownLoop(hero, board5, v);
assert.equal(r4.n_runouts, 1, `river = 1, foi ${r4.n_runouts}`);

console.log(`✅ enumeração: flop=1081 turn=46 river=1, AA vs KK em K72r = ${r.equity.toFixed(1)}%, AKo vs 22 em K72r = ${r2.equity.toFixed(1)}%`);
