// public/viloes-mao.js: ordem da mesa, universo de Villains por nó e IP/OOP pelas cadeiras.
// Roda: node tests/viloes-mao.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const V = require('../public/viloes-mao.js');

let pass = 0, fail = 0;
const eq = (nome, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) console.error(`FALHOU: ${nome}\n   esperado: ${JSON.stringify(b)}\n   obtido:   ${JSON.stringify(a)}`);
  ok ? pass++ : fail++;
};

// Villains na ordem da mesa, sem repetir e sem posição desconhecida.
eq('canonico ordena pela mesa', V.canonico(['SB', 'BTN']), 'BTN / SB');
eq('canonico tira repetido e lixo', V.canonico(['HJ', 'XX', 'HJ', 'UTG']), 'UTG / HJ');
eq('canonico vazio', V.canonico([]), '');

// Universo: só quem já está no pote quando a ação chega em você.
eq('squeeze na BB contra o UTG1: as 6 cadeiras antes de você', V.universo({ hero: 'BB', pfr: 'UTG1', acao: 'vs_Squeeze' }).cadeiras, ['UTG', 'LJ', 'HJ', 'CO', 'BTN', 'SB']);
eq('id do app (Squeeze_Opp) vale o mesmo', V.universo({ hero: 'CO', pfr: 'UTG1', acao: 'Squeeze_Opp' }).cadeiras, ['UTG', 'LJ', 'HJ']);
// Raise e 3-bet (regra de 14/10/2026): o Vilão é quem deu o 3-bet e o open vem de quem fala antes dele.
const rrBtn = V.universo({ hero: 'BTN', pfr: 'HJ', acao: 'vs_Raise_and_3Bet' });
eq('raise e 3-bet: o open vem de antes do 3-bettor', rrBtn, { cadeiras: ['UTG', 'UTG1', 'LJ', 'CO'], antesDoPfr: ['UTG', 'UTG1', 'LJ'], minAntes: 1 });
eq('BTN contra o 3-bet do HJ: 3 aberturas possíveis', V.combinacoes(rrBtn, 1), 3);
eq('o CO depois do HJ não abriu (convenção antiga)', V.listaValida(rrBtn, ['CO']), false);
eq('o UTG1 abriu', V.listaValida(rrBtn, ['UTG1']), true);
const rrUtg1 = V.universo({ hero: 'BTN', pfr: 'UTG1', acao: 'vs_Raise_and_3Bet' });
eq('contra o 3-bet do UTG1 só o UTG abriu: lista única', V.unicaLista(rrUtg1, 1), ['UTG']);
eq('com mais de uma, quem escolhe é você', V.unicaLista(rrBtn, 1), null);
// 3 no pote: um abriu (antes do Vilão) e o outro pagou em qualquer lugar antes de você
const rr3 = V.universo({ hero: 'BB', pfr: 'CO', acao: 'vs_Raise_and_3Bet' });
eq('BB contra o 3-bet do CO com 3 no pote: 15 duplas menos BTN/SB = 14', V.combinacoes(rr3, 2), 14);
eq('com o BTN marcado, a vaga que sobra é do open', V.marcaveis(rr3, 2, ['BTN']), ['UTG', 'UTG1', 'LJ', 'HJ']);
eq('com o open marcado, sobra qualquer cadeira', V.marcaveis(rr3, 2, ['UTG1']), ['UTG', 'LJ', 'HJ', 'BTN', 'SB']);
eq('lista cheia: nada a marcar', V.marcaveis(rr3, 2, ['UTG1', 'BTN']), []);
// 4-bet frio: open e 3-bet antes do 4-bettor
const r4 = V.universo({ hero: 'BB', pfr: 'BTN', acao: 'vs_Raise_and_4Bet' });
eq('4-bet frio: os dois raises de antes falam antes do Vilão', [r4.minAntes, V.combinacoes(r4, 2), V.listaValida(r4, ['HJ', 'SB'])], [2, 10, false]);
eq('limp: entre o primeiro limper e você', V.universo({ hero: 'BTN', pfr: 'LJ', acao: 'vs_Limp' }).cadeiras, ['HJ', 'CO']);
eq('vs 3-bet: qualquer cadeira livre', V.universo({ hero: 'CO', pfr: 'BTN', acao: 'vs_3Bet' }).cadeiras, ['UTG', 'UTG1', 'LJ', 'HJ', 'SB', 'BB']);

// Open all-in: o Villains antes do Vilão limpou (fala depois de você); entre o Vilão e você, pagou o shove.
eq('UTG1 limpa, CO shova, BTN decide', V.papeisNoAllin('BTN', 'CO', 2, ['UTG1']), { limpers: ['UTG1'], callers: [] });
eq('BTN shova, SB paga, BB decide', V.papeisNoAllin('BB', 'BTN', 2, ['SB']), { limpers: [], callers: ['SB'] });
eq('limper e caller juntos', V.papeisNoAllin('BB', 'CO', 3, ['SB', 'UTG']), { limpers: ['UTG'], callers: ['SB'] });
eq('sem marcar, nada entre o CO e o BTN: limper', V.papeisNoAllin('BTN', 'CO', 2, []), { limpers: [null], callers: [] });
eq('sem marcar, nada antes do UTG: caller', V.papeisNoAllin('BB', 'UTG', 2, []), { limpers: [], callers: [null] });
eq('sem marcar com 3 no pote: um limper, o outro caller', V.papeisNoAllin('BB', 'CO', 3, []), { limpers: [null], callers: [null] });
eq('sem marcar com 3 no pote e nada entre o SB e o BB: dois limpers', V.papeisNoAllin('BB', 'SB', 3, []), { limpers: [null, null], callers: [] });
eq('limper marcado e um sem marcar: o primeiro presumido segue a regra (limper)', V.papeisNoAllin('BB', 'CO', 3, ['UTG1']), { limpers: ['UTG1', null], callers: [] });

// vs 3-bet com mais gente (26/10/2026): entre você e o 3-bettor pagou o seu open (fala depois de você); depois dele, pagou
// o 3-bet.
eq('BTN abre, SB dá 3-bet all-in, BB paga', V.papeisNo3Bet('BTN', 'SB', 2, ['BB']), { abertos: [], pagaram: ['BB'] });
eq('HJ abre, BTN paga, BB faz o squeeze', V.papeisNo3Bet('HJ', 'BB', 2, ['BTN']), { abertos: ['BTN'], pagaram: [] });
eq('flat e caller do 3-bet juntos', V.papeisNo3Bet('CO', 'SB', 3, ['BB', 'BTN']), { abertos: ['BTN'], pagaram: ['BB'] });
eq('sem marcar, nada entre o BTN e o SB: pagou o 3-bet, e só pode ser o BB', V.papeisNo3Bet('BTN', 'SB', 2, []), { abertos: [], pagaram: ['BB'] });
eq('sem marcar, nada depois do BB: flat do open (CO, BTN ou SB)', V.papeisNo3Bet('HJ', 'BB', 2, []), { abertos: [null], pagaram: [] });
eq('sem marcar com cadeira dos dois lados: o primeiro é o flat, o outro pagou o 3-bet', V.papeisNo3Bet('CO', 'SB', 3, []), { abertos: ['BTN'], pagaram: ['BB'] });
eq('sem marcar com duas cadeiras depois: não se sabe qual', V.papeisNo3Bet('CO', 'BTN', 2, []), { abertos: [], pagaram: [null] });
eq('marcado antes de você (limpou e pagou o 3-bet): pagou', V.papeisNo3Bet('CO', 'BTN', 2, ['UTG']), { abertos: [], pagaram: ['UTG'] });
eq('sem Vilão: todo mundo com o open (conta antiga)', V.papeisNo3Bet('CO', null, 3, ['BB']), { abertos: ['BB', null], pagaram: [] });

// IP só se você fala por último entre os que estão na mão (pós-flop: blinds primeiro, BTN por último).
eq('BTN contra HJ e BB: IP', V.heroiIP('BTN', ['HJ', 'BB']), true);
eq('CO contra HJ e BTN: OOP (o BTN fala depois)', V.heroiIP('CO', ['HJ', 'BTN']), false);
eq('BB contra SB: IP', V.heroiIP('BB', ['SB']), true);
eq('SB contra qualquer um: OOP', V.heroiIP('SB', ['BB']), false);
eq('ninguém na mão: OOP', V.heroiIP('BTN', []), false);

console.log(`\nviloes-mao: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
