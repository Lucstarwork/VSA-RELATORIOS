// Tier de força que a REDE usa: GTOEvaluator.analyzePostFlop do index.html (o código vivo, extraído do HTML como o
// worker no identidade.mjs; o tests/engine.mjs é cópia velha). Roda: node tests/tier-forca.mjs
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
const MaoBoard = require('../public/mao-board.js');

let pass = 0, fail = 0;
const eq = (nome, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) console.error(`FALHOU: ${nome}\n   esperado: ${JSON.stringify(b)}\n   obtido:   ${JSON.stringify(a)}`);
  ok ? pass++ : fail++;
};

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const ini = html.indexOf('const GTOEvaluator = {');
let prof = 0, fim = html.indexOf('{', ini);
for (; fim < html.length; fim++) { if (html[fim] === '{') prof++; else if (html[fim] === '}' && --prof === 0) break; }
const GTOEvaluator = new Function('MaoBoard', html.slice(ini, fim + 1) + ';\nreturn GTOEvaluator;')(MaoBoard);

const NAIPES = ['♠', '♥', '♣', '♦'];
const app = txt => MaoBoard.parseCartas(txt).map(c => ({ val: c.r, suit: NAIPES[c.s] }));
const tier = (hole, board) => GTOEvaluator.analyzePostFlop(app(hole), app(board), 5, true).tier;

// Flush relativo do mao-board.js: a primeira mão de copas que faz cada classe no K-9-2 de copas.
const BOARD = 'Kc9c2c';
const exemplo = {};
for (const a of ['A', 'Q', 'J', '10', '8', '7', '6', '5', '4', '3']) for (const b of ['Q', 'J', '10', '8', '7', '6', '5', '4', '3']) {
  if (a === b) continue;
  const hole = `${a}c${b}c`;
  const rot = MaoBoard.forca(MaoBoard.parseCartas(hole), MaoBoard.parseCartas(BOARD)).rotulo.replace(/\s*\(.*$/, '');
  if (/Flush$/.test(rot) && !exemplo[rot]) exemplo[rot] = hole;
}
eq('o mao-board.js separa as quatro classes de flush', Object.keys(exemplo).sort(), ['High Flush', 'Low Flush', 'Mid Flush', 'Nut Flush']);
eq('Nut Flush = tier 1', tier(exemplo['Nut Flush'], BOARD), 1);
eq('High Flush = tier 2', tier(exemplo['High Flush'], BOARD), 2);
eq('Mid Flush = tier 3 (perde para flush maior)', tier(exemplo['Mid Flush'], BOARD), 3);
eq('Low Flush = tier 4 (pega blefe contra flush maior)', tier(exemplo['Low Flush'], BOARD), 4);
eq('set segue tier 2', tier('9e9o', 'Kc9c2p'), 2);
eq('top pair top kicker segue tier 3', tier('AeKo', 'Kc9c2p'), 3);

// Dois pares com as duas cartas nunca abaixo do TPTK, e o de baixo nunca acima do de cima (range largo: BB x BTN).
globalThis.selectedPosicao = 'BB'; globalThis.postVillainPos = 'BTN';
const rotulo = (hole, board) => MaoBoard.forca(MaoBoard.parseCartas(hole), MaoBoard.parseCartas(board)).rotulo;
eq('exemplos: Top Two Pair, Bot Two Pair, TPTK', [rotulo('KcJc', 'KeJo6p'), rotulo('Jc6o', 'KeJo6p'), rotulo('AcKc', 'KeJo6p')], ['Top Two Pair', 'Bot Two Pair', 'TPTK']);
eq('range largo: Bot Two Pair = Top Two Pair', tier('Jc6o', 'KeJo6p'), tier('KcJc', 'KeJo6p'));
eq('range largo: dois pares não ficam abaixo do TPTK', tier('KcJc', 'KeJo6p') <= tier('AcKc', 'KeJo6p'), true);
globalThis.selectedPosicao = 'UTG'; globalThis.postVillainPos = 'UTG1';
eq('range apertado: Bot Two Pair = Top Two Pair', tier('Jc6o', 'KeJo6p'), tier('KcJc', 'KeJo6p'));
eq('range apertado: dois pares não ficam abaixo do TPTK', tier('KcJc', 'KeJo6p') <= tier('AcKc', 'KeJo6p'), true);
delete globalThis.selectedPosicao; delete globalThis.postVillainPos;

// Pares abaixo do topo pela posição (22/10/2026): descendo a escada de equity o tier nunca melhora (range largo).
globalThis.selectedPosicao = 'BB'; globalThis.postVillainPos = 'BTN';
const escada = [['QeQc', 'Ko9p5e'], ['Ae8c', 'Ko8p4e'], ['Qe8c', 'Ko8p4e'], ['Ae4c', 'Ko8p4e'], ['3e3c', 'Ko9p5e']];
eq('escada de exemplo', escada.map(([h, b]) => rotulo(h, b)), ['2nd PP-Hi', '2nd Pair (OK)', '2nd Pair', '3rd Pair (OK)', 'Underpair-Hi']);
const tiers = escada.map(([h, b]) => tier(h, b));
eq('tier não melhora descendo a escada de equity', tiers.every((t, i) => i === 0 || t >= tiers[i - 1]), true);
eq('2nd PP-Hi no tier do antigo MPP-Hi e Underpair no 5', [tiers[0], tiers[4]], [3, 5]);
// Bloqueador relativo: K♠ com o A♠ na mesa (K-High (NFB)) no mesmo tier do K♠ com o A♠ fora (K-High 2NB).
eq('exemplos de bloqueador', [rotulo('Ke9c', 'Qe7e2p'), rotulo('Ke9c', 'Ae7e2p')], ['K-High 2NB (BDFD)', 'K-High (NFB) (BDFD)']);
eq('K-High (NFB) = K-High 2NB = tier 4', [tier('Ke9c', 'Qe7e2p'), tier('Ke9c', 'Ae7e2p')], [4, 4]);

// SPR curto (<= 1.5) NÃO promove ar/backdoor/gutshot/3rd pair nem 2nd pair multiway (regressão 26/11/2026: #54 e #50).
delete globalThis.selectedPosicao; delete globalThis.postVillainPos;
const tierSpr = (hole, board, spr, nVil = 1) => GTOEvaluator.analyzePostFlop(app(hole), app(board), spr, true, nVil).tier;
eq('SPR 1.5: K-High (BDFD) (#54) segue tier 5 (não sobe para 4)', tierSpr('Ke9e', '3eJoAo', 1.5, 2), 5);
eq('SPR 0.9: 3rd Pair (BDSD) (#50) segue tier 5 (não sobe para 4)', tierSpr('7e10c', '7p8eKo', 0.9, 3), 5);
eq('SPR 1.2: TPTK HU ainda sobe de tier 3 para 2 (comprometido)', tierSpr('AeKo', 'Kc9c2p', 1.2, 1), 2);

console.log(`\ntier-forca: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
