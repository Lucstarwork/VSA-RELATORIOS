// Regressão do avaliador rápido do showdown (eval7Fast).
// Invariante crítico: eval7Fast(a) - eval7Fast(b) tem o MESMO sinal que
// compareScore(evalBestFrom(a), evalBestFrom(b)) pra QUALQUER par de mãos de 7 cartas.
// Se isso quebrar, a equity fica errada silenciosamente. Substitui o antigo equity.mjs
// (que testava a API pré-villain-strata, já removida). Roda: node tests/eval7fast.mjs
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import assert from 'node:assert/strict';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
// eval7Fast e showdownLoop moram em showdown.js desde 13/10/2026 (rodam no equidade-worker.js): a busca por nome cobre os dois.
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
  + '\n' + fs.readFileSync(path.join(__dirname, '..', 'public', 'showdown.js'), 'utf8');

function extractFn(name) {
  const arrowNeedle = `const ${name} = `; const funcNeedle = `function ${name}(`;
  let start = html.indexOf(arrowNeedle); let isArrow = true;
  if (start === -1) { start = html.indexOf(funcNeedle); isArrow = false; }
  if (start === -1) throw new Error(`${name} não encontrado`);
  let bodyStart;
  if (isArrow) { const arrowAt = html.indexOf('=>', start); bodyStart = html.indexOf('{', arrowAt); }
  else bodyStart = html.indexOf('{', start);
  let depth = 0, end = -1;
  for (let i = bodyStart; i < html.length; i++) { if (html[i]==='{') depth++; else if (html[i]==='}'){depth--; if(depth===0){end=i+1;break;}} }
  const src = html.slice(start, end);
  return isArrow ? eval('('+src.replace(`const ${name} = `,'')+')') : eval('('+src.replace(`function ${name}`,'function')+')');
}
function extractGTO() {
  const start = html.indexOf('const GTOEvaluator = {');
  let depth=0,end=-1; for (let i=html.indexOf('{',start);i<html.length;i++){if(html[i]==='{')depth++;else if(html[i]==='}'){depth--;if(depth===0){end=i+1;break;}}}
  return eval('('+html.slice(start,end).replace('const GTOEvaluator = ','')+')');
}

globalThis.GTOEvaluator = extractGTO();
globalThis._SUIT_TO_IDX = { '♠':0,'♥':1,'♣':2,'♦':3 };
globalThis._EV_SCRATCH = new Int8Array(15);
globalThis._popcount = extractFn('_popcount');
globalThis._straightHigh = extractFn('_straightHigh');
globalThis._packScore = extractFn('_packScore');
globalThis.eval7Fast = extractFn('eval7Fast');
globalThis.compareScore = extractFn('compareScore');
globalThis.evalBestFrom = extractFn('evalBestFrom');
const { eval7Fast, compareScore, evalBestFrom } = globalThis;

const SUITS = ['♠','♥','♣','♦'];
const DECK = [];
for (let v = 2; v <= 14; v++) for (const s of SUITS) DECK.push({ val: v, suit: s });
const C = (v, s) => ({ val: v, suit: s });

let pass = 0, fail = 0;
function check(nome, cond) { if (cond) pass++; else { fail++; console.error('FALHOU:', nome); } }

// === Casos canônicos por classe de mão (ordenação absoluta esperada) ===
// Cada entrada: [nome, 7 cartas]. Ordenados do mais forte pro mais fraco.
const casos = [
  ['straight flush',  [C(14,'♠'),C(13,'♠'),C(12,'♠'),C(11,'♠'),C(10,'♠'),C(2,'♥'),C(3,'♦')]],
  ['quads',           [C(9,'♠'),C(9,'♥'),C(9,'♣'),C(9,'♦'),C(14,'♠'),C(2,'♥'),C(3,'♦')]],
  ['full house',      [C(9,'♠'),C(9,'♥'),C(9,'♣'),C(14,'♦'),C(14,'♠'),C(2,'♥'),C(3,'♦')]],
  ['flush',           [C(14,'♠'),C(11,'♠'),C(8,'♠'),C(5,'♠'),C(3,'♠'),C(9,'♥'),C(9,'♦')]],
  ['straight',        [C(9,'♠'),C(8,'♥'),C(7,'♣'),C(6,'♦'),C(5,'♠'),C(14,'♥'),C(2,'♦')]],
  ['wheel straight',  [C(14,'♠'),C(2,'♥'),C(3,'♣'),C(4,'♦'),C(5,'♠'),C(13,'♥'),C(11,'♦')]],
  ['trips',           [C(9,'♠'),C(9,'♥'),C(9,'♣'),C(14,'♦'),C(11,'♠'),C(2,'♥'),C(3,'♦')]],
  ['two pair',        [C(9,'♠'),C(9,'♥'),C(11,'♣'),C(11,'♦'),C(14,'♠'),C(2,'♥'),C(3,'♦')]],
  ['one pair',        [C(9,'♠'),C(9,'♥'),C(14,'♣'),C(11,'♦'),C(8,'♠'),C(2,'♥'),C(3,'♦')]],
  ['high card',       [C(14,'♠'),C(11,'♥'),C(9,'♣'),C(7,'♦'),C(5,'♠'),C(3,'♥'),C(2,'♦')]],
];
// Categoria decresce monotonicamente na ordem acima
for (let i = 0; i < casos.length - 1; i++) {
  const a = eval7Fast(casos[i][1]);
  const b = eval7Fast(casos[i+1][1]);
  check(`${casos[i][0]} > ${casos[i+1][0]}`, a > b);
}
// wheel straight NÃO deve bater straight normal 9-high (5-high < 9-high)
check('wheel < straight 9-high', eval7Fast(casos[5][1]) < eval7Fast(casos[4][1]));

// === Cross-check massivo vs evalBestFrom (ordenação idêntica) ===
function randHand(n) {
  const used = new Set(); const h = [];
  while (h.length < n) { const c = DECK[(Math.random()*52)|0]; const k = c.val+c.suit; if (!used.has(k)) { used.add(k); h.push(c); } }
  return h;
}
let mism = 0;
const N = 60000;
for (let i = 0; i < N; i++) {
  const a = randHand(7), b = randHand(7);
  const ref = Math.sign(compareScore(evalBestFrom(a), evalBestFrom(b)));
  const fast = Math.sign(eval7Fast(a) - eval7Fast(b));
  if (ref !== fast) { mism++; if (mism <= 3) console.error('MISMATCH', a.map(c=>c.val+c.suit).join(' '), '||', b.map(c=>c.val+c.suit).join(' ')); }
}
check(`cross-check ordenação (${N} pares, 0 divergências)`, mism === 0);

// === Empate: mãos com mesma força absoluta empatam (score igual) ===
check('mesma mão = score igual',
  eval7Fast([C(14,'♠'),C(14,'♥'),C(13,'♣'),C(12,'♦'),C(11,'♠'),C(2,'♥'),C(3,'♦')]) ===
  eval7Fast([C(14,'♠'),C(14,'♥'),C(13,'♣'),C(12,'♦'),C(11,'♠'),C(2,'♣'),C(3,'♣')]));

console.log(`\neval7fast.mjs: ${pass} passaram, ${fail} falharam${mism ? ` (${mism} divergências)` : ''}`);
process.exit(fail ? 1 : 0);
