// tools/medir-bandas.mjs: LOO por nó (spot novo) sobre o estudo, com a escada de bandas do app. Roda: node tests/medir-bandas.mjs
import { createRequire } from 'module';
import { medir } from '../tools/medir-bandas.mjs';
const require = createRequire(import.meta.url);
const CopiaLinha = require('../public/copia-linha.js');
const MaoBoard = require('../public/mao-board.js');
const { canonizarMaoExata } = require('../public/identidade.js');

let pass = 0, fail = 0;
const eq = (nome, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) console.error(`FALHOU: ${nome}\n   esperado: ${JSON.stringify(b)}\n   obtido:   ${JSON.stringify(a)}`);
  ok ? pass++ : fail++;
};

const T_SRP = ['Stack_Bucket', 'Position_vs_Agg', 'Agg_Def', 'PFR', 'Board', 'Board_Flop', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength',
  'Villain', 'Villains', 'Turn_Action_Seq', 'Bet_Raise_Category'];
const tex = c => MaoBoard.textura(MaoBoard.parseCartas(c)).rotulo;
const linha = (board, hole, acao) => [...CopiaLinha.montarLinha(T_SRP, {
  stack: 40, posicao: 'IP', papel: 'AGRESSOR', pfr: 'RR', board, texturaFlop: tex(board.slice(0, 6)), texturaTurn: tex(board),
  textura: tex(board), mao: canonizarMaoExata(hole), forca: MaoBoard.forca(MaoBoard.parseCartas(hole), MaoBoard.parseCartas(board)).rotulo,
  multiway: false, vilao: 'CO', viloes: [], acao: 'FC_Check', aposta: 'N/A'
}).split('\t'), acao, 1, '-', 'CHIP / EV'];

// Dois spots de turn com a textura exata diferente e a mesma mudança (brick): tirando um, o outro responde pela TRANSIÇÃO.
const dados = { T_SRP: [[...T_SRP, 'Recommended_Action', 'Frequency', 'Sizing', 'Format'], linha('Ae7c2pJo', 'Qo9o', 'Check'), linha('Ae7e2pJc', 'Qo9o', 'Check')] };
const r = medir(dados);
eq('duas decisões', r.decisoes, 2);
eq('spot novo de turn HU: responde os dois pela TRANSIÇÃO e acerta', r.grupos['HU TURN'], { n: 2, responde: 2, acerta: 2, dist: 0, bandas: { TRANSICAO: 2 } });
eq('TRANSIÇÃO x ÁRVORE nos mesmos spots', r.transicaoVsArvore, { n: 2, transicao: 2, arvore: 2 });

// O solver discorda entre os dois: nenhum acerta, e a distância é a do mix inteiro.
const r2 = medir({ T_SRP: [dados.T_SRP[0], linha('Ae7c2pJo', 'Qo9o', 'Check'), linha('Ae7e2pJc', 'Qo9o', 'Bet')] });
eq('mix oposto: responde e erra', [r2.grupos['HU TURN'].responde, r2.grupos['HU TURN'].acerta, r2.grupos['HU TURN'].dist], [2, 0, 2]);

console.log(`\nmedir-bandas: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
