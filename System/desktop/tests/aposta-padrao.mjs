// Padrão dos campos de aposta (public/aposta-padrao.js): primeira tecla num campo preenchido e o tamanho
// do seu estudo por nó (pré) e por spot (pós), com o modelo quando não há estudo. Roda: node tests/aposta-padrao.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const AP = require('../public/aposta-padrao.js');

let pass = 0, fail = 0;
function check(nome, cond, extra) { if (cond) pass++; else { fail++; console.error('FALHOU:', nome, extra !== undefined ? '→ ' + JSON.stringify(extra) : ''); } }

// ---- primeira tecla (o campo veio com o padrão; o navegador põe a tecla depois)
check('número troca o valor', AP.antesDaPrimeiraTecla('2', '2') === '' && AP.antesDaPrimeiraTecla('7.35', '9') === '');
check('vírgula segue o inteiro: ",3" sobre o 2 vira 2,3', AP.antesDaPrimeiraTecla('2', ',') === '2');
check('ponto também', AP.antesDaPrimeiraTecla('2', '.') === '2');
check('padrão quebrado: 2,5 + ",3" = 2,3', AP.antesDaPrimeiraTecla('2.5', ',') === '2');
check('sem inteiro >= 1 não inventa', AP.antesDaPrimeiraTecla('', ',') === '' && AP.antesDaPrimeiraTecla('0.5', ',') === '');
check('Backspace/setas não mexem', AP.antesDaPrimeiraTecla('2', 'Backspace') === null && AP.antesDaPrimeiraTecla('2', 'ArrowLeft') === null);

// ---- tabela mínima do estudo
AP.carregar({
  PRE: [
    ['vs_Raise', 'BB', 'CO', 1, 30, 2, 169], ['vs_Raise', 'BTN', 'CO', 1, 28, 2, 169], ['vs_Raise', 'BB', 'CO', 1, 30, 2.5, 20],
    ['vs_Raise', 'BB', 'SB', 1, 20, 3, 169],
    ['vs_3Bet', 'CO', 'BTN', 1, 40, 6.5, 85], ['vs_3Bet', 'BTN', 'SB', 1, 40, 40, 169], ['vs_3Bet', 'BTN', 'SB', 1, 40, 7.35, 108],
    ['vs_Raise_and_3Bet', 'BB', 'LJ', 2, 40, 6.5, 169]
  ],
  POS: {
    'FLOP|AGRESSOR|IP|CHECK|HU': { bet: [[0.25, 100], [0.33, 60]], raise: [] },
    'FLOP|DEFENSOR|OPP|BET|HU': { bet: [], raise: [[2.68, 15], [3.78, 12]] },
    'RIVER|AGRESSOR|OPP|PRIMEIRO|HU': { bet: [[0.11, 1]], raise: [] },
    'RIVER|NEUTRO|IP|PRIMEIRO|HU': { bet: [[0.5, 7]], raise: [] }
  }
});
const pre = (o) => AP.pre(Object.assign({ qtd: 1 }, o));
check('vs Raise do CO a 30bb: 2 (o mais estudado)', pre({ acao: 'vs_Raise', heroPos: 'BB', vilaoPos: 'CO', stack: 30 }).valor === 2);
check('vs Raise do SB a 20bb: 3', pre({ acao: 'vs_Raise', heroPos: 'BB', vilaoPos: 'SB', stack: 20 }).valor === 3);
check('vs Raise sem estudo perto (CO a 100bb): modelo 2,1', pre({ acao: 'vs_Raise', heroPos: 'BB', vilaoPos: 'CO', stack: 100 }).valor === 2.1);
check('vs 3-bet do BTN no seu open do CO a 40bb: 6,5 do estudo', pre({ acao: 'vs_3Bet', heroPos: 'CO', vilaoPos: 'BTN', stack: 40 }).valor === 6.5);
check('vs 3-bet com tamanho de shove e normal no estudo: fica o normal', pre({ acao: 'vs_3Bet', heroPos: 'BTN', vilaoPos: 'SB', stack: 40 }).valor === 7.35);
check('vs 3-bet sem estudo: 3,25x o open em posição', pre({ acao: 'vs_3Bet', heroPos: 'UTG', vilaoPos: 'HJ', stack: 30 }).valor === 6.5);
check('vs 3-bet do BB sem estudo: 4x', pre({ acao: 'vs_3Bet', heroPos: 'UTG', vilaoPos: 'BB', stack: 30 }).valor === 8);
check('3-bet raso (15bb) é all-in', (() => { const r = pre({ acao: 'vs_3Bet', heroPos: 'UTG', vilaoPos: 'HJ', stack: 15 }); return r.allin && r.valor === 15; })());
check('4-bet até 50bb é all-in', pre({ acao: 'vs_4Bet', heroPos: 'BTN', vilaoPos: 'CO', stack: 40 }).allin === true);
check('4-bet fundo: 2,3x o seu 3-bet', pre({ acao: 'vs_4Bet', heroPos: 'BTN', vilaoPos: 'CO', stack: 100, heroBet: 7 }).valor === 16.1);
check('5-bet = all-in', pre({ acao: 'vs_5Bet', heroPos: 'BTN', vilaoPos: 'CO', stack: 60 }).valor === 60);
check('3-bet frio do estudo', pre({ acao: 'vs_Raise_and_3Bet', heroPos: 'BB', vilaoPos: 'LJ', stack: 40, qtd: 2 }).valor === 6.5);
check('nó sem aposta do vilão não tem padrão', pre({ acao: 'vs_Limp', heroPos: 'BB', vilaoPos: 'SB', stack: 30 }) === null && pre({ acao: 'Unopened', heroPos: 'CO', stack: 30 }) === null);
check('Minha Bet no vs 3-bet = o seu open', AP.minhaPre({ acao: 'vs_3Bet', heroPos: 'CO', vilaoPos: 'BTN', stack: 30 }).valor === 2);

// ---- pós-flop (contexto do vilão, espelho do seu)
const pos = (o) => AP.pos(Object.assign({ mw: false, stack: 50 }, o));
check('c-bet do agressor IP depois do seu check: 25% do pote', pos({ rua: 'FLOP', papel: 'AGRESSOR', pos: 'IP', seq: 'CHECK', pote: 6, tipo: 'BET' }).valor === 1.5);
check('aposta nunca abaixo de 1 BB', pos({ rua: 'FLOP', papel: 'AGRESSOR', pos: 'IP', seq: 'CHECK', pote: 2, tipo: 'BET' }).valor === 1);
check('raise do defensor: 2,68x a sua aposta', pos({ rua: 'FLOP', papel: 'DEFENSOR', pos: 'OPP', seq: 'CHECK', pote: 6, minhaBet: 2, tipo: 'RAISE' }).valor === 5.4);
check('contexto com 1 decisão não decide: cai pra rua (50%)', pos({ rua: 'RIVER', papel: 'AGRESSOR', pos: 'OPP', seq: 'PRIMEIRO', pote: 10, tipo: 'BET' }).valor === 5);
check('sem estudo nenhum: padrão da rua (turn 50%)', pos({ rua: 'TURN', papel: 'DEFENSOR', pos: 'IP', seq: 'CHECK', pote: 10, tipo: 'BET' }).valor === 5);
check('raise sem a sua aposta não tem padrão', pos({ rua: 'FLOP', papel: 'DEFENSOR', pos: 'OPP', seq: 'CHECK', pote: 6, tipo: 'RAISE' }) === null);
check('acima do stack vira all-in', pos({ rua: 'FLOP', papel: 'DEFENSOR', pos: 'OPP', seq: 'CHECK', pote: 6, minhaBet: 10, tipo: 'RAISE', stack: 20 }).allin === true);

console.log(`\naposta-padrao: ${pass} passaram, ${fail} falharam`);
if (fail) process.exit(1);
