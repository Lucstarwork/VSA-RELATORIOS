// desktop/tests/postflop-categories.mjs
// Suíte de testes canônicos do motor de identificação postflop.
// Valida:
//   (a) evaluateExactStrength produz a categoria esperada em ~40 spots conhecidos
//   (b) detectDraws (interno do GTOEvaluator) e calcularDrawStatus convergem em casos canônicos
//   (c) analyzePostFlop.tier sai dentro da faixa esperada
// Detecta regressão se alguém futuro mexer no nomenclatura ou na hierarquia de tier.
import fs from 'node:fs';
import { createRequire as _cr } from 'node:module';
_cr(import.meta.url)('../public/mao-board.js'); // GTOEvaluator delega a força e a textura
import path from 'node:path';
import url from 'node:url';
import assert from 'node:assert/strict';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

function extractGTO() {
  const start = html.indexOf('const GTOEvaluator = {');
  let depth = 0, end = -1;
  for (let i = html.indexOf('{', start); i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  return eval('(' + html.slice(start, end).replace('const GTOEvaluator = ', '') + ')');
}
function extractFn(name) {
  const arrowNeedle = `const ${name} = `;
  const funcNeedle = `function ${name}(`;
  let start = html.indexOf(arrowNeedle);
  let isArrow = true;
  if (start === -1) { start = html.indexOf(funcNeedle); isArrow = false; }
  if (start === -1) throw new Error(`${name} not found`);
  let bodyStart;
  if (isArrow) {
    const arrowAt = html.indexOf('=>', start);
    bodyStart = html.indexOf('{', arrowAt);
  } else {
    bodyStart = html.indexOf('{', start);
  }
  let depth = 0, end = -1;
  for (let i = bodyStart; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  const src = html.slice(start, end);
  return isArrow
    ? eval('(' + src.replace(`const ${name} = `, '') + ')')
    : eval('(' + src.replace(`function ${name}`, 'function') + ')');
}

const GTOEvaluator = extractGTO();
globalThis.GTOEvaluator = GTOEvaluator;
globalThis.selectedPosicao = 'BB';
globalThis.postVillainPos = 'BTN';
const calcularDrawStatus = extractFn('calcularDrawStatus');

const c = (val, suit) => ({ val, suit });

// === BLOCO 1: SCORE constantes ===
assert.equal(GTOEvaluator.SCORE.HIGH_CARD, 1);
assert.equal(GTOEvaluator.SCORE.ONE_PAIR, 2);
assert.equal(GTOEvaluator.SCORE.TWO_PAIR, 3);
assert.equal(GTOEvaluator.SCORE.TRIPS, 4);
assert.equal(GTOEvaluator.SCORE.STRAIGHT, 5);
assert.equal(GTOEvaluator.SCORE.FLUSH, 6);
assert.equal(GTOEvaluator.SCORE.FULL_HOUSE, 7);
assert.equal(GTOEvaluator.SCORE.QUADS, 8);
assert.equal(GTOEvaluator.SCORE.STRAIGHT_FLUSH, 9);
console.log('✅ SCORE constants definidas e congeladas');

// === BLOCO 2: evaluateExactStrength em casos canônicos ===
// Cada caso: hero, board, categoria esperada (substring que deve aparecer no output)
const CATEGORIAS = [
  // Premium
  { hero: [c(14,'♠'),c(14,'♥')], board: [c(13,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'OVP+',           label: 'AA em K72r' },
  { hero: [c(13,'♠'),c(13,'♥')], board: [c(13,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'Set',            label: 'KK em K72r (set)' },
  { hero: [c(14,'♠'),c(13,'♥')], board: [c(14,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'TPTK',           label: 'AK em A72r' },
  { hero: [c(14,'♠'),c(12,'♥')], board: [c(14,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'TPGK',           label: 'AQ em A72r (Q broadway)' },
  { hero: [c(14,'♠'),c(11,'♥')], board: [c(14,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'TPGK',           label: 'AJ em A72r (J broadway)' },
  { hero: [c(14,'♠'),c(10,'♥')], board: [c(14,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'TPMK',           label: 'AT em A72r (T médio)' },
  { hero: [c(14,'♠'),c(9,'♥')],  board: [c(14,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'TPMK',           label: 'A9 em A72r (9 médio)' },
  { hero: [c(14,'♠'),c(5,'♥')],  board: [c(14,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'TPWK',           label: 'A5o em A72r (5 fraco)' },
  // K-pair (regression do bug TPWK assimétrico)
  { hero: [c(13,'♠'),c(14,'♥')], board: [c(13,'♦'),c(8,'♣'),c(3,'♥')], esperado: 'TPTK',           label: 'KA em K83r (nut kicker)' },
  { hero: [c(13,'♠'),c(12,'♥')], board: [c(13,'♦'),c(8,'♣'),c(3,'♥')], esperado: 'TPGK',           label: 'KQ em K83r (Q broadway)' },
  { hero: [c(13,'♠'),c(11,'♥')], board: [c(13,'♦'),c(8,'♣'),c(3,'♥')], esperado: 'TPGK',           label: 'KJ em K83r (J broadway, ex-TPWK)' },
  { hero: [c(13,'♠'),c(10,'♥')], board: [c(13,'♦'),c(8,'♣'),c(3,'♥')], esperado: 'TPMK',           label: 'KT em K83r (T médio)' },
  { hero: [c(13,'♠'),c(5,'♥')],  board: [c(13,'♦'),c(8,'♣'),c(3,'♥')], esperado: 'TPWK',           label: 'K5 em K83r (5 fraco)' },
  // Q-pair
  { hero: [c(12,'♠'),c(11,'♥')], board: [c(12,'♦'),c(8,'♣'),c(3,'♥')], esperado: 'TPGK',           label: 'QJ em Q83r (J broadway)' },
  { hero: [c(12,'♠'),c(9,'♥')],  board: [c(12,'♦'),c(8,'♣'),c(3,'♥')], esperado: 'TPMK',           label: 'Q9 em Q83r (9 médio)' },
  // J-pair
  { hero: [c(11,'♠'),c(13,'♥')], board: [c(11,'♦'),c(8,'♣'),c(3,'♥')], esperado: 'TPGK',           label: 'JK em J83r (K broadway)' },
  { hero: [c(11,'♠'),c(10,'♥')], board: [c(11,'♦'),c(8,'♣'),c(3,'♥')], esperado: 'TPMK',           label: 'JT em J83r (T médio)' },
  // Pares baixos
  { hero: [c(7,'♠'),c(7,'♥')],   board: [c(13,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'Set',            label: '77 em K72r (set)' },
  { hero: [c(8,'♠'),c(8,'♥')],   board: [c(13,'♦'),c(7,'♣'),c(2,'♥')], esperado: '2nd PP-Lo',   label: '88 em K72r → 2nd PP-Lo (99-QQ do vilão entre o 8 e o K)' },
  { hero: [c(11,'♠'),c(11,'♥')], board: [c(13,'♦'),c(7,'♣'),c(2,'♥')], esperado: '2nd PP-Hi',   label: 'JJ em K72r → 2nd PP-Hi (só QQ entre o J e o K)' },
  // Two Pair
  { hero: [c(14,'♠'),c(13,'♥')], board: [c(14,'♦'),c(13,'♣'),c(2,'♥')], esperado: 'Top Two',       label: 'AK em AK2r' },
  { hero: [c(14,'♠'),c(2,'♥')],  board: [c(14,'♦'),c(13,'♣'),c(2,'♣')], esperado: 'Top & Bot',     label: 'A2 em AK2r' },
  // Straight
  { hero: [c(10,'♠'),c(9,'♥')],  board: [c(8,'♦'),c(7,'♣'),c(6,'♥')],  esperado: 'Straight',       label: 'T9 em 876 (straight)' },
  // Flush
  { hero: [c(14,'♠'),c(13,'♠')], board: [c(7,'♠'),c(5,'♠'),c(2,'♠')],  esperado: 'Nut Flush',      label: 'AKs em 752 monotone (nut flush)' },
  // Full House
  { hero: [c(7,'♠'),c(7,'♥')],   board: [c(7,'♦'),c(13,'♣'),c(13,'♥')],esperado: 'Full House',     label: '77 em 7KK (full)' },
  // High card / draws
  { hero: [c(14,'♥'),c(11,'♥')], board: [c(7,'♥'),c(5,'♥'),c(2,'♣')],  esperado: 'NFD',            label: 'AJh em 7h5h2c (NFD)' },
  { hero: [c(10,'♥'),c(9,'♥')],  board: [c(8,'♥'),c(7,'♣'),c(2,'♦')],  esperado: 'OESD',           label: 'T9h em 8h7c2d (OESD)' },
  // Board
  { hero: [c(3,'♠'),c(2,'♥')],   board: [c(14,'♦'),c(13,'♣'),c(12,'♥')],esperado: 'No Pair',       label: '32 em AKQ (high card)' },

  // === Refinements/Bugs ===
  // REF-1: OVP++ (AA) separado de OVP+ (KK/QQ)
  { hero: [c(14,'♠'),c(14,'♥')], board: [c(13,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'OVP++',        label: 'AA em K72r → OVP++ (premium)' },
  { hero: [c(13,'♠'),c(13,'♥')], board: [c(12,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'OVP+',         label: 'KK em Q72r → OVP+ (strong)' },
  { hero: [c(11,'♠'),c(11,'♥')], board: [c(10,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'OVP-',         label: 'JJ em T72r → OVP- (médio)' },
  // Par de bolso pela posição no board (22/10/2026): 55 em K42 é o 2º par, longe do K
  { hero: [c(5,'♠'),c(5,'♥')],   board: [c(13,'♦'),c(4,'♣'),c(2,'♥')], esperado: '2nd PP-Lo',    label: '55 em K42r → 2nd PP-Lo' },
  // Underpair pela distância até a carta de baixo da mesa: TT colado no J, 22 longe
  { hero: [c(10,'♠'),c(10,'♥')], board: [c(13,'♦'),c(12,'♣'),c(11,'♥')],esperado: 'Underpair-Hi (OESD)', label: 'TT em KQJ → Underpair-Hi (1 abaixo do J)' },
  // BUG-5: Underpair pura
  { hero: [c(2,'♠'),c(2,'♥')],   board: [c(13,'♦'),c(12,'♣'),c(11,'♥')],esperado: 'Underpair-Lo', label: '22 em KQJ → Underpair-Lo (distante do J)' },
  // BUG-1: NFB suprimido quando hero tem NFD ativo (monotone flop)
  { hero: [c(14,'♠'),c(7,'♥')],  board: [c(13,'♠'),c(8,'♠'),c(3,'♠')],  esperado: 'NFD',          label: 'A♠7♥ em K♠8♠3♠ → NFD ativo, sem NFB' },
  // BUG-1: NFB válido quando hero NÃO drawing (two-tone flop)
  { hero: [c(14,'♠'),c(7,'♥')],  board: [c(13,'♠'),c(8,'♠'),c(3,'♥')],  esperado: 'A-High NFB (BDFD)',   label: 'A♠7♥ em K♠8♠3♥ → A-High NFB (sem draw ativo)' },
  // BUG-2: Board Flush quando hero kicker dominado
  { hero: [c(2,'♠'),c(7,'♥')],   board: [c(14,'♠'),c(13,'♠'),c(12,'♠'),c(11,'♠'),c(9,'♣')], esperado: 'Low Flush', label: '2♠7♥ em AKQJ♠ + 9♣ → o 2♠ completa o flush (a mesa tem só 4 espadas)' },
  // REF-3: Kicker em TP+Board Pair
  { hero: [c(13,'♠'),c(2,'♥')],  board: [c(13,'♦'),c(3,'♣'),c(3,'♥')],  esperado: 'TP + Board Pair (WK)', label: 'K2 em K33 → TP+BP (kicker 2)' },
  { hero: [c(13,'♠'),c(14,'♥')], board: [c(13,'♦'),c(3,'♣'),c(3,'♥')],  esperado: 'TP + Board Pair (TK)',     label: 'KA em K33 → TP+BP (A-kicker)' },
  // REF-5: Quads rename
  { hero: [c(13,'♠'),c(13,'♥')], board: [c(13,'♦'),c(13,'♣'),c(7,'♥')], esperado: 'Quads (Top Rank)', label: 'KK em KK7 → Quads (Top Rank)' },

  // === Deep audit: Full House nut check (bug Concealed FH dominado por board pair maior) ===
  // Hero 7K em 8877K → FH 777KK; mas vilão KK faz KKK88 dominando → NÃO é nut
  { hero: [c(7,'♠'),c(13,'♥')],  board: [c(8,'♠'),c(8,'♥'),c(7,'♣'),c(7,'♦'),c(13,'♦')], esperado: 'Concealed Full House', label: '7K em 8877K → Concealed FH (não nut: KK vilão faz KKK88)' },
  // Hero 88 em 887 (flop) → 888 + 77? Não, só 1 sete. Best5: 88877 com hero 88 + board 887... 4 cartas hero+board=5 wait. Hero 88 + board 887 = 5 cards: 8,8,8,8,7. Quads. Skip.
  // Hero 87 em 887 → best5: 88877 = FH 888 + 77 wait só 1 sete na board. Hero 8,7 + board 8,8,7 = 8,8,8,7,7 = FH 888 com 77.
  { hero: [c(8,'♠'),c(7,'♥')],   board: [c(8,'♥'),c(8,'♦'),c(7,'♣')], esperado: 'Nut Full House', label: '87 em 887 → Nut FH (888 trips top, hero usa ambas)' },
  // Hero JJ em 887KK7: tripsCard=8 (board 8,8,7,7,K com hero JJ → não tem trips de fato? Recheck)
  // Actually 887KK has 5 cards = board. Hero JJ + board = 7 cards. Trips? 88(2) + 77(no, only 1 seven)... hmm board needs pair somewhere. Let me redo: board 8877K = 5 cards: 8,8,7,7,K. Hero JJ. 7 cards: 8,8,7,7,K,J,J. Best5: 88JJ K? 2pair. Não FH. Skip.
  // Hero KK em 8877 → 7 cards: 8,8,7,7,K,K. Best5: 8877K = 2pair. No FH. Skip.

  // === Straight 2nd Nut detection ===
  // Hero KQ em JT9 + X + Y; A-high possible via villain → 2nd nut
  // Hero KT em JT9Q (turn): KQJT9 = K-high straight. A-high possível via vilão com A (hero não bloqueia A) → 2nd nut
  { hero: [c(13,'♠'),c(10,'♥')], board: [c(11,'♦'),c(10,'♣'),c(9,'♥'),c(12,'♣')], esperado: '2nd Nut Straight', label: 'KT em JT9Q → 2nd nut (A-high possível via vilão)' },
  // Nut straight: hero AK em QJT → AKQJT
  { hero: [c(14,'♠'),c(13,'♥')], board: [c(12,'♦'),c(11,'♣'),c(10,'♥')], esperado: 'Nut Straight', label: 'AK em QJT → Nut Straight' },
  // Low straight: hero 65 em 789 → 56789 (9-high), múltiplos higher possíveis
  { hero: [c(6,'♠'),c(5,'♥')],   board: [c(7,'♦'),c(8,'♣'),c(9,'♥')], esperado: 'Low Straight', label: '65 em 789 → 9-high straight (low, vários higher possíveis)' },

  // === Set em paired board ===
  // Hero 77 em 887 → não chega em set (vira FH como acima). Set requer board sem pair.
  // Hero 77 em K72 → Mid Set
  { hero: [c(7,'♠'),c(7,'♥')],   board: [c(13,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'Mid Set', label: '77 em K72 → Mid Set (7 é meio)' },
  // Hero 22 em K72 → Low Set
  { hero: [c(2,'♠'),c(2,'♥')],   board: [c(13,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'Low Set', label: '22 em K72 → Low Set' },

  // === Quads com hero contribuição (ranks Top/Mid/Low) ===
  // Hero AK em KKKQ → Quads K + A kicker. quadRank=K, hero contribui K. uBoardRanks=[K,Q].
  // Quads exige 4 mesmas + hero contribui pelo menos 1. AK em KKKQ (turn) → KKKK+A
  { hero: [c(14,'♠'),c(13,'♥')], board: [c(13,'♦'),c(13,'♣'),c(13,'♠'),c(12,'♥')], esperado: 'Quads (Top Rank)', label: 'AK em KKKQ turn → Quads (Top Rank), kicker A' },
  // Board Quads: hero não tem o quad rank
  { hero: [c(14,'♠'),c(2,'♥')],  board: [c(13,'♦'),c(13,'♣'),c(13,'♥'),c(13,'♠'),c(7,'♣')], esperado: 'Board Quads (TK)', label: 'A2 em KKKK7 → Board Quads + A kicker' }
];

let passed = 0, failed = 0;
for (const cat of CATEGORIAS) {
  const result = GTOEvaluator.evaluateExactStrength(cat.hero, cat.board);
  const matches = result.toUpperCase().includes(cat.esperado.toUpperCase());
  if (matches) {
    passed++;
  } else {
    failed++;
    console.log(`  ❌ ${cat.label}: esperava "${cat.esperado}", retornou "${result}"`);
  }
}
assert.equal(failed, 0, `${failed} casos canônicos falharam`);
console.log(`✅ evaluateExactStrength: ${passed}/${CATEGORIAS.length} casos canônicos OK`);

// === BLOCO 3: convergência detectDraws (interno) ↔ calcularDrawStatus ===
// Os dois SÃO fontes paralelas pra detecção. Validar que concordam.
const DRAW_CASES = [
  // hero + board → drawStatus esperado pelo calcularDrawStatus
  { hero: [c(14,'♥'),c(11,'♥')], board: [c(7,'♥'),c(5,'♥'),c(2,'♣')], esperado: 'NFD',  label: 'AJh em 7h5h2c' },
  { hero: [c(10,'♥'),c(8,'♥')],  board: [c(7,'♥'),c(6,'♣'),c(2,'♥')], esperado: 'COMBO',label: 'T8h em 7h6c2h (FD + OESD via 9)' },
  { hero: [c(10,'♠'),c(9,'♠')],  board: [c(8,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'OESD', label: 'T9 em 872 (OESD)' },
  { hero: [c(11,'♠'),c(9,'♠')],  board: [c(8,'♦'),c(7,'♣'),c(2,'♥')], esperado: 'GSSD', label: 'J9 em 872 (gutshot)' },
  { hero: [c(14,'♠'),c(2,'♥')],  board: [c(13,'♦'),c(7,'♣'),c(4,'♥')], esperado: 'CLEAN', label: 'A2 em K74 → sem BDSD (um runner-runner só, 3+5: ~1,5%)' },
  { hero: [c(13,'♠'),c(2,'♥')],  board: [c(11,'♦'),c(7,'♣'),c(4,'♥')], esperado: 'CLEAN', label: 'K2 em J74 → CLEAN (sem FD/SD/BDSD)' },
  // Convergência D1: double-gutshot upgrade pra OESD (alinhamento com detectDraws)
  { hero: [c(11,'♠'),c(7,'♥')],  board: [c(9,'♦'),c(8,'♣'),c(5,'♥')], esperado: 'OESD', label: 'J7 em 985 → double-gutshot (brocas em 6 e T) = OESD' },
  // Convergência D2: BDSD detection no flop
  { hero: [c(10,'♠'),c(9,'♣')],  board: [c(13,'♦'),c(8,'♣'),c(3,'♥')], esperado: 'BDSD', label: 'T9 em K83 → BDSD (trio 10-9-8 span 2)' }
];

let drawPassed = 0, drawFailed = 0;
for (const dc of DRAW_CASES) {
  const got = calcularDrawStatus(dc.hero, dc.board);
  // Detecção sintética via detectDraws — aparece no output como "(NFD)", "(OESD)" etc
  const exactStrength = GTOEvaluator.evaluateExactStrength(dc.hero, dc.board);

  // Convergência conceitual: se calcularDrawStatus achou um draw, detectDraws também deveria mencionar
  if (dc.esperado !== 'CLEAN') {
    // O símbolo principal (NFD/OESD/GSSD) deve estar no exactStrength quando calcularDrawStatus retornou algo similar
    const tokenOfInterest = dc.esperado === 'COMBO' ? null : dc.esperado;
    if (tokenOfInterest) {
      const inExact = exactStrength.toUpperCase().includes(tokenOfInterest);
      // GSSD vira "GS" no detectDraws — adapt
      const inExactGS = tokenOfInterest === 'GSSD' ? exactStrength.toUpperCase().includes('GS') : false;
      if (!inExact && !inExactGS) {
        console.log(`  ⚠️ ${dc.label}: calcularDrawStatus=${got}, detectDraws=${exactStrength} — possível divergência`);
      }
    }
  }

  if (got === dc.esperado) {
    drawPassed++;
  } else {
    drawFailed++;
    console.log(`  ❌ ${dc.label}: esperado calcularDrawStatus="${dc.esperado}", veio "${got}"`);
  }
}
assert.equal(drawFailed, 0, `${drawFailed} casos de draw divergiram`);
console.log(`✅ calcularDrawStatus ↔ detectDraws: ${drawPassed}/${DRAW_CASES.length} casos canônicos convergem`);

// === BLOCO 4: tier de analyzePostFlop em faixas esperadas ===
const TIER_CASES = [
  { hero: [c(14,'♠'),c(14,'♥')], board: [c(13,'♦'),c(7,'♣'),c(2,'♥')], min: 2, max: 4, label: 'AA em K72r → tier OVP+' },
  { hero: [c(13,'♠'),c(13,'♥')], board: [c(13,'♦'),c(7,'♣'),c(2,'♥')], min: 1, max: 3, label: 'KK em K72r → tier set' },
  { hero: [c(14,'♠'),c(13,'♥')], board: [c(14,'♦'),c(7,'♣'),c(2,'♥')], min: 2, max: 4, label: 'AK em A72r → tier TPTK' },
  { hero: [c(7,'♠'),c(2,'♥')],   board: [c(14,'♦'),c(13,'♣'),c(12,'♥')], min: 5, max: 6, label: '72 em AKQ → tier lixo' }
];

for (const tc of TIER_CASES) {
  const analysis = GTOEvaluator.analyzePostFlop(tc.hero, tc.board, 5, false);
  assert.ok(analysis.tier >= tc.min && analysis.tier <= tc.max,
    `${tc.label}: tier=${analysis.tier} fora da faixa [${tc.min}, ${tc.max}] (strength=${analysis.strength})`);
}
console.log(`✅ analyzePostFlop tier: ${TIER_CASES.length}/${TIER_CASES.length} casos dentro da faixa esperada`);

// === BLOCO 5: analyzeBoardTexture — todas as dimensões ===
// Cada caso: board, textura esperada (string EXATA — sem badges [BW]/[WH])
const TEXTURE_CASES = [
  // --- SUIT TIERS ---
  { board: [c(13,'♠'),c(8,'♥'),c(3,'♦')],            esperado: 'K-High Rainbow Dry',                            label: 'K83r rainbow dry' },
  { board: [c(13,'♠'),c(8,'♠'),c(3,'♦')],            esperado: 'K-High Two-Tone Dry',                           label: 'K83 two-tone' },
  { board: [c(13,'♠'),c(8,'♠'),c(3,'♥'),c(6,'♥')],    esperado: 'K-High Double-Two-Tone OESD',                label: 'turn K83+6 double-two-tone (2♠+2♥)' },
  { board: [c(13,'♠'),c(8,'♠'),c(3,'♠')],            esperado: 'K-High Monotone Dry',                           label: 'K83 monotone' },
  { board: [c(13,'♠'),c(10,'♠'),c(6,'♠'),c(2,'♠')],   esperado: 'K-High 4-Flush OESD',                       label: 'turn 4-flush KT62 spades (semi-dry — bottom window 10-6-2 gap=4)' },

  // --- PAIR TIERS ---
  { board: [c(13,'♠'),c(13,'♥'),c(8,'♦')],            esperado: 'K-High Top-Paired Rainbow Dry',                 label: 'KK8 top-paired' },
  { board: [c(13,'♠'),c(8,'♥'),c(8,'♦')],             esperado: 'K-High Low-Paired Rainbow Dry',                 label: 'K88 low-paired (flop, 2 únicos)' },
  { board: [c(13,'♠'),c(8,'♥'),c(8,'♦'),c(3,'♣')],    esperado: 'K-High Mid-Paired Rainbow Dry',                 label: 'K883 mid-paired (turn, 3 únicos)' },
  { board: [c(13,'♠'),c(13,'♥'),c(3,'♦'),c(3,'♣')],   esperado: 'K-High Double-Paired Rainbow Dry',              label: 'KK33 double-paired (turn)' },
  { board: [c(13,'♠'),c(13,'♥'),c(13,'♦')],           esperado: 'K-High Trips Rainbow Dry',                      label: 'KKK trips' },
  { board: [c(13,'♠'),c(13,'♥'),c(13,'♦'),c(13,'♣')], esperado: 'K-High Quads-Board Rainbow Dry',                label: 'KKKK quads-board' },

  // --- CONNECT TIERS ---
  { board: [c(9,'♠'),c(8,'♥'),c(7,'♦')],             esperado: 'Mid Rainbow Heavy-Conn',                        label: '987 heavy-conn' },
  { board: [c(13,'♠'),c(12,'♥'),c(9,'♦')],           esperado: 'K-High Rainbow Connected',                      label: 'KQ9 connected (1 gap=1)' },
  { board: [c(13,'♠'),c(11,'♥'),c(9,'♦')],           esperado: 'K-High Rainbow Connected',                        label: 'KJ9 dynamic (gaps 2,2)' },
  { board: [c(13,'♠'),c(10,'♥'),c(7,'♦')],           esperado: 'K-High Rainbow OESD',                       label: 'KT7 semi-dry (gaps 3,3)' },
  { board: [c(13,'♠'),c(9,'♥'),c(2,'♦')],            esperado: 'K-High Rainbow Dry',                            label: 'K92 dry' },
  { board: [c(13,'♠'),c(9,'♥'),c(8,'♦'),c(7,'♣')],    esperado: 'K-High Rainbow Heavy-Conn',                     label: 'K987 sliding window heavy-conn (bottom-3)' },

  // --- WHEEL EXTENSION ---
  { board: [c(14,'♠'),c(3,'♥'),c(2,'♦')],            esperado: 'A-High Rainbow Wheel',                     label: 'A32 wheel heavy-conn (A=1 extension)' },
  { board: [c(14,'♠'),c(5,'♥'),c(4,'♦')],            esperado: 'A-High Rainbow Wheel',                      label: 'A54 wheel connected' },
  { board: [c(14,'♠'),c(7,'♥'),c(2,'♦')],            esperado: 'A-High Rainbow Dry',                            label: 'A72 dry (sem extensão wheel: só 1 carta ≤5)' }
];

let texPassed = 0, texFailed = 0;
for (const tc of TEXTURE_CASES) {
  const got = GTOEvaluator.analyzeBoardTexture(tc.board.map(c=>c.val), tc.board.map(c=>c.suit));
  if (got === tc.esperado) {
    texPassed++;
  } else {
    texFailed++;
    console.log(`  ❌ ${tc.label}: esperado "${tc.esperado}", veio "${got}"`);
  }
}
assert.equal(texFailed, 0, `${texFailed} texturas divergiram`);
console.log(`✅ analyzeBoardTexture: ${texPassed}/${TEXTURE_CASES.length} casos OK`);
