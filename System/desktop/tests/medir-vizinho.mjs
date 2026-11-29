// tools/medir-vizinho.mjs: deixa uma chave pré-flop de fora por vez e compara a cascata com e sem a VIZINHO.
// Roda: node tests/medir-vizinho.mjs
import { medir } from '../tools/medir-vizinho.mjs';

let pass = 0, fail = 0;
const eq = (nome, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) console.error(`FALHOU: ${nome}\n   esperado: ${JSON.stringify(b)}\n   obtido:   ${JSON.stringify(a)}`);
  ok ? pass++ : fail++;
};
const perto = (a, b) => Math.abs(a - b) < 1e-9;

const HDR = ['My_Position', 'My_Hand', 'Stack_Bucket', 'Action_Type', 'PFR_Position', 'Num_Players_In_Pot', 'Bet_Raise_Size_BB',
  'Recommended_Action', 'Frequency', 'Sizing', 'Bet_Raise_Category', 'Format', 'Villains'];
const linha = (stack, acao) => ['BTN', '87s', stack, 'vs_Raise', 'HJ', 1, 2, acao, 1, '-', 'Open - Padrão', 'CHIP / EV', ''];

// 20 e 22bb foldam, 100bb paga. Tirando 20 (ou 22), o vizinho de stack responde FOLD; sem ele, a AUXILIAR
// junta 22 (ou 20) com 100 e dá 50/50. Tirando 100, ninguém está perto: as duas cascatas caem na AUXILIAR (FOLD).
const r = medir({ vs_Open: [HDR, linha(20, 'Fold'), linha(22, 'Fold'), linha(100, 'Call')] });
const t = r.grupos.TOTAL;
eq('três chaves medidas', [r.chaves, t.n], [3, 3]);
eq('as duas cascatas respondem as três', [t.com.n, t.sem.n], [3, 3]);
eq('com VIZINHO: erra só o 100bb', perto(t.com.erro / 3, 100 / 3), true);
eq('sem VIZINHO: 50 + 50 + 100', perto(t.sem.erro / 3, 200 / 3), true);
eq('grave: com VIZINHO só o 100bb; sem, os três (50% de fold não é fold)', [t.com.grave, t.sem.grave], [1, 3]);
eq('de onde veio a resposta', r.bandas, { 'VIZINHO: mesmo spot': 2, AUXILIAR: 1 });
eq('grupo por ação', r.grupos.vs_Raise.n, 3);

console.log(`\nmedir-vizinho: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
