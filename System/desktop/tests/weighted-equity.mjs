// desktop/tests/weighted-equity.mjs
// showdownLoop real (extraído do index.html): equity ponderada heads-up exata, a equity contra cada
// combo (porCombo, base dos grupos do radar) e o Monte Carlo multiway com board (um range por vilão).
// Roda: node tests/weighted-equity.mjs
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import assert from 'node:assert/strict';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
// eval7Fast e showdownLoop moram em showdown.js desde 13/10/2026 (rodam no equidade-worker.js): a busca por nome cobre os dois.
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
  + '\n' + fs.readFileSync(path.join(__dirname, '..', 'public', 'showdown.js'), 'utf8');

function extractFnFrom(name) {
  const arrowNeedle = `const ${name} = `;
  const funcNeedle = `function ${name}(`;
  let start = html.indexOf(arrowNeedle);
  let isArrow = true;
  if (start === -1) { start = html.indexOf(funcNeedle); isArrow = false; }
  if (start === -1) throw new Error(`${name} não encontrado`);
  const bodyStart = html.indexOf('{', isArrow ? html.indexOf('=>', start) : start);
  let depth = 0, end = -1;
  for (let i = bodyStart; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  const src = html.slice(start, end);
  return isArrow ? eval('(' + src.replace(`const ${name} = `, '') + ')') : eval('(' + src.replace(`function ${name}`, 'function') + ')');
}

globalThis._yieldToBrowser = () => new Promise(r => setTimeout(r, 0));
globalThis._SUITS_LIST = ['♠', '♥', '♣', '♦'];
globalThis._SUIT_TO_IDX = { '♠': 0, '♥': 1, '♣': 2, '♦': 3 };
globalThis._cardInt = (c) => (c.val << 4) | globalThis._SUIT_TO_IDX[c.suit];
globalThis._FULL_DECK_52 = (() => { const d = []; for (let v = 2; v <= 14; v++) for (const s of globalThis._SUITS_LIST) d.push({ val: v, suit: s }); return d; })();
globalThis._EV_SCRATCH = new Int8Array(15);
globalThis._popcount = extractFnFrom('_popcount');
globalThis._straightHigh = extractFnFrom('_straightHigh');
globalThis._packScore = extractFnFrom('_packScore');
globalThis.eval7Fast = extractFnFrom('eval7Fast');
globalThis._makeSeededRng = extractFnFrom('_makeSeededRng');
globalThis._hashCards = extractFnFrom('_hashCards');
const showdownLoop = extractFnFrom('showdownLoop');

const card = (v, s) => ({ val: v, suit: s });
const hero_AA = [card(14, '♠'), card(14, '♥')];
const board_K72r = [card(13, '♦'), card(7, '♣'), card(2, '♥')];
const vKK = [
  { cards: [card(13, '♠'), card(13, '♣')], weight: 1 },
  { cards: [card(13, '♠'), card(13, '♥')], weight: 1 },
  { cards: [card(13, '♣'), card(13, '♥')], weight: 1 }
];

// 1. Heads-up exato, peso uniforme não muda nada, formato legado aceito.
const r1 = await showdownLoop(hero_AA, board_K72r, vKK);
assert.ok(r1.equity > 5 && r1.equity < 15, `AA vs KK em K72r esperado 5-15%, foi ${r1.equity.toFixed(1)}%`);
assert.equal(r1.n_runouts, 1081, 'flop enumera 1081 runouts');
const r2 = await showdownLoop(hero_AA, board_K72r, vKK.map(c => ({ ...c, weight: 0.5 })));
assert.ok(Math.abs(r1.equity - r2.equity) < 1e-9, 'peso uniforme não muda equity');
const r3 = await showdownLoop(hero_AA, board_K72r, vKK.map(c => c.cards));
assert.ok(Math.abs(r1.equity - r3.equity) < 1e-9, 'compat legado funciona');

// 2. porCombo: a equity contra cada combo bate a equity heads-up contra aquele combo sozinho.
const misto = [vKK[0], { cards: [card(10, '♠'), card(10, '♣')], weight: 2 }];
const rm = await showdownLoop(hero_AA, board_K72r, misto, { porCombo: true });
assert.equal(rm.porCombo.length, 2, 'porCombo paralelo à lista');
const soKK = await showdownLoop(hero_AA, board_K72r, [vKK[0]]);
const soTT = await showdownLoop(hero_AA, board_K72r, [misto[1]]);
assert.ok(Math.abs(100 * rm.porCombo[0] - soKK.equity) < 1e-9, 'porCombo[KK] = equity contra KK');
assert.ok(Math.abs(100 * rm.porCombo[1] - soTT.equity) < 1e-9, 'porCombo[TT] = equity contra TT');
const ponderada = (soKK.equity * 1 + soTT.equity * 2) / 3;
assert.ok(Math.abs(rm.equity - ponderada) < 1e-6, 'equity total = média dos combos pelo peso');
const rRiver = await showdownLoop(hero_AA, [...board_K72r, card(4, '♠'), card(9, '♦')], misto, { porCombo: true });
assert.equal(rRiver.porCombo[0], 0, 'river: set de K bate AA'); assert.equal(rRiver.porCombo[1], 1, 'river: AA bate TT');

// 3. Monte Carlo multiway com board: AA contra dois ranges que nunca melhoram muito ~ produto das HU.
const listaKK = vKK, listaQQ = [{ cards: [card(12, '♠'), card(12, '♣')], weight: 1 }, { cards: [card(12, '♦'), card(12, '♥')], weight: 1 }];
const mw = await showdownLoop(hero_AA, board_K72r, null, { rangesPorVilao: [listaKK, listaQQ], porCombo: true });
const huKK = r1.equity / 100, huQQ = (await showdownLoop(hero_AA, board_K72r, listaQQ)).equity / 100;
assert.ok(Math.abs(mw.equity / 100 - huKK * huQQ) < 0.05, `MW ~ produto (${(mw.equity).toFixed(1)}% vs ${(100 * huKK * huQQ).toFixed(1)}%)`);
assert.equal(mw.porCombo.length, 2, 'porCombo por vilão');
assert.ok(mw.porCombo[0].every(x => isFinite(x)) && mw.porCombo[1].every(x => isFinite(x)), 'todo combo amostrado');
const mw2 = await showdownLoop(hero_AA, board_K72r, null, { rangesPorVilao: [listaKK, listaQQ] });
assert.equal(mw.equity, mw2.equity, 'Monte Carlo determinístico (seed do spot)');

console.log(`✅ showdownLoop: AA vs KK em K72r = ${r1.equity.toFixed(1)}% · porCombo exato · MW ${mw.equity.toFixed(1)}% (produto ${(100 * huKK * huQQ).toFixed(1)}%)`);
