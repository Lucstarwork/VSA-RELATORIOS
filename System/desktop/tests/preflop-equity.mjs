// desktop/tests/preflop-equity.mjs
// Equity pré-flop multiway: o Monte Carlo do showdownLoop com UM range por vilão (o que o motor
// pré-flop manda pro index.html quando há 2+ vilões na mão). Heads-up a equity sai exata da
// tabela 169x169 — aqui o MC é conferido contra ela e contra valores conhecidos.
// Roda: node tests/preflop-equity.mjs
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
// eval7Fast e showdownLoop moram em showdown.js desde 13/10/2026 (rodam no equidade-worker.js): a busca por nome cobre os dois.
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
  + '\n' + fs.readFileSync(path.join(__dirname, '..', 'public', 'showdown.js'), 'utf8');
const PE = require('../public/preflop-engine.js');

function extractFnFrom(src, name) {
  const arrowNeedle = `const ${name} = `;
  const funcNeedle = `function ${name}(`;
  let start = src.indexOf(arrowNeedle);
  let isArrow = true;
  if (start === -1) { start = src.indexOf(funcNeedle); isArrow = false; }
  if (start === -1) throw new Error(`${name} não encontrado`);
  const bodyStart = isArrow ? src.indexOf('{', src.indexOf('=>', start)) : src.indexOf('{', start);
  let depth = 0, end = -1;
  for (let i = bodyStart; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  const code = src.slice(start, end);
  return isArrow
    ? eval('(' + code.replace(`const ${name} = `, '') + ')')
    : eval('(' + code.replace(`function ${name}`, 'function') + ')');
}

// Dependências do showdownLoop, extraídas da fonte pra não driftar.
globalThis._yieldToBrowser = () => new Promise(r => setTimeout(r, 0));
globalThis._SUITS_LIST = ['♠', '♥', '♣', '♦'];
globalThis._SUIT_TO_IDX = { '♠': 0, '♥': 1, '♣': 2, '♦': 3 };
globalThis._cardInt = (c) => (c.val << 4) | globalThis._SUIT_TO_IDX[c.suit];
globalThis._FULL_DECK_52 = (() => { const d = []; for (let v = 2; v <= 14; v++) for (const s of globalThis._SUITS_LIST) d.push({ val: v, suit: s }); return d; })();
globalThis._EV_SCRATCH = new Int8Array(15);
globalThis._popcount = extractFnFrom(html, '_popcount');
globalThis._straightHigh = extractFnFrom(html, '_straightHigh');
globalThis._packScore = extractFnFrom(html, '_packScore');
globalThis.eval7Fast = extractFnFrom(html, 'eval7Fast');
globalThis._makeSeededRng = extractFnFrom(html, '_makeSeededRng');
globalThis._hashCards = extractFnFrom(html, '_hashCards');
const showdownLoop = extractFnFrom(html, 'showdownLoop');

const { IDX, eqClasse, compatHero } = PE._interno;
const card = (v, s) => ({ val: v, suit: s });
const range = (...maos) => { const w = new Float32Array(169); for (const m of maos) w[IDX.get(m)] = 1; return w; };
const combos = (w, hero) => PE.combosDoRange(w, hero);
const todas = new Float32Array(169).fill(1);

// 1. Heads-up: MC com um range bate a tabela exata (desvio do MC ~0,7pp em 4000 amostras).
const heroAA = [card(14, '♠'), card(14, '♥')];
const faixa = range('KK', 'QQ', 'AKs', 'AKo', '76s', 'JTs', '22');
const exata = 100 * eqClasse(IDX.get('AA'), faixa, compatHero(heroAA));
const mcHU = await showdownLoop(heroAA, [], null, { rangesPorVilao: [combos(faixa, heroAA)] });
console.log(`AA vs faixa: tabela ${exata.toFixed(2)}% · MC ${mcHU.equity.toFixed(2)}%`);
assert.ok(Math.abs(mcHU.equity - exata) < 2, `MC heads-up deve bater a tabela (±2pp): ${mcHU.equity} vs ${exata}`);

// 2. AA vs mão aleatória: 85,2% (valor clássico).
const mcRand = await showdownLoop(heroAA, [], null, { rangesPorVilao: [combos(todas, heroAA)] });
console.log(`AA vs aleatória: ${mcRand.equity.toFixed(1)}%`);
assert.ok(mcRand.equity > 83.5 && mcRand.equity < 87, `AA vs random esperado ~85,2%, foi ${mcRand.equity.toFixed(1)}%`);

// 3. Três-way com ranges DIFERENTES por vilão: AA vs KK vs QQ ≈ 66% (AA precisa bater os dois).
const mc3 = await showdownLoop(heroAA, [], null, { rangesPorVilao: [combos(range('KK'), heroAA), combos(range('QQ'), heroAA)] });
console.log(`AA vs KK vs QQ: ${mc3.equity.toFixed(1)}%`);
assert.ok(mc3.equity > 63 && mc3.equity < 69.5, `AA 3-way contra KK e QQ esperado ~66%, foi ${mc3.equity.toFixed(1)}%`);

// 4. Um range por vilão importa: par baixo vs [KK, QQ] é muito pior que vs duas mãos aleatórias.
const hero22 = [card(2, '♠'), card(2, '♥')];
const vsPremium = await showdownLoop(hero22, [], null, { rangesPorVilao: [combos(range('KK'), hero22), combos(range('QQ'), hero22)] });
const vsAleat = await showdownLoop(hero22, [], null, { rangesPorVilao: [combos(todas, hero22), combos(todas, hero22)] });
console.log(`22 vs KK+QQ: ${vsPremium.equity.toFixed(1)}% · 22 vs 2 aleatórias: ${vsAleat.equity.toFixed(1)}%`);
assert.ok(vsPremium.equity < 17 && vsAleat.equity > 25, 'ranges por vilão têm que entrar separados');

// 5. Determinismo: mesma mão e mesmos ranges → mesmo número (seeded).
const again = await showdownLoop(heroAA, [], null, { rangesPorVilao: [combos(range('KK'), heroAA), combos(range('QQ'), heroAA)] });
assert.equal(again.equity, mc3.equity, 'MC seeded determinístico');

// 6. Caminho legado (mesmo range copiado nVillains vezes) segue funcionando.
const legado = await showdownLoop(heroAA, [], combos(todas, heroAA), { nVillains: 3 });
console.log(`AA vs 3 aleatórias (legado): ${legado.equity.toFixed(1)}%`);
assert.ok(legado.equity > 55 && legado.equity < 72, `AA 4-way random esperado ~64%, foi ${legado.equity.toFixed(1)}%`);

console.log('\npreflop-equity: multiway por vilão OK');
