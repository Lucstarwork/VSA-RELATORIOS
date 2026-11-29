// tools/medir-range.mjs: o modelo do range do vilão contra o solver, nó fora (spot novo). Roda: node tests/medir-range.mjs
import { medir } from '../tools/medir-range.mjs';

let pass = 0, fail = 0;
const check = (nome, ok, extra) => { if (ok) pass++; else { fail++; console.error('FALHOU:', nome, extra !== undefined ? JSON.stringify(extra) : ''); } };

const F_SRP = ['Stack_Bucket', 'Position_vs_Agg', 'Agg_Def', 'Board', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Villains',
  'Flop_Action_Seq', 'Bet_Raise_Category', 'Recommended_Action', 'Frequency', 'Sizing', 'Format'];
// O agressor em posição depois do check, ar puro, em boards diferentes (um nó por board): o solver aposta pequeno.
const linha = (board, mao, acao, freq, sizing) => [25, 'IP', 'AGRESSOR', board, '', mao, '', 'BB', '-', 'PFC_Check', 'N/A', acao, freq, sizing, 'CHIP / EV'];
const boards = ['Kd7c2h', 'Ks8d3c', 'Qh7s2d', 'Jc6d2s', 'Ad8s3h', 'Kh9c4d'];
const rows = [F_SRP];
for (const b of boards) { rows.push(linha(b, '6h5h', 'Bet', 0.9, '0.33'), linha(b, '6h5h', 'Check', 0.1, '-')); }

const r = medir({ F_SRP: rows });
check('uma decisão por nó', r.decisoes === boards.length && r.nos === boards.length, r);
const ref = r.res['referência fixa'], so = r.res['tabela, só o banco'], tudo = r.res['tabela, banco + base'];
const mod = r.res['modelo (o do app)'], modSem = r.res['modelo sem base'];
check('as variantes medem as mesmas decisões', [ref, so, tudo, mod, modSem].every(x => x.n === boards.length));
check('com os outros nós no banco, a tabela prevê melhor que a referência fixa', so.h < ref.h, [so.h, ref.h]);
check('a tabela acerta a ação principal (aposta) em todos', so.certo === boards.length, so);
check('o modelo aprende com os outros nós: melhor que a referência fixa', modSem.h < ref.h, [modSem.h, ref.h]);
check('o modelo acerta a ação principal (aposta) em todos', modSem.certo === boards.length && mod.certo === boards.length, [modSem, mod]);

console.log(`\nmedir-range: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
