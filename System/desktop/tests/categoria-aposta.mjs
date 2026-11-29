// Categoria da aposta do vilão no pós-flop (calcularBetCategoryPosFlop, extraída do index.html).
// Os cortes ficam no meio entre os tamanhos vizinhos que o solver usa no estudo: dois tamanhos do mesmo menu
// nunca caem na mesma categoria, arredondar a aposta digitada não troca a categoria, e as linhas já lançadas
// na planilha (18/10/2026) continuam na categoria em que foram lançadas.
// Roda: node tests/categoria-aposta.mjs
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

function extractFn(name) {
  const start = html.indexOf(`function ${name}(`);
  if (start === -1) throw new Error(`${name} não encontrado`);
  let depth = 0, end = -1;
  for (let i = html.indexOf('{', start); i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  return eval('(' + html.slice(start, end).replace(`function ${name}`, 'function') + ')');
}

// O raise lê a sua aposta (Minha Bet) do campo da tela.
let minhaBet = '';
globalThis.document = { getElementById: (id) => (id === 'heroBet' ? { value: minhaBet } : null) };
const categoria = extractFn('calcularBetCategoryPosFlop');
const FUNDO = '10000'; // stack fundo: nada encosta na trava de all-in
const bet = (frac, pote = 20) => categoria(String(frac * pote), pote, FUNDO, 'PFR_Bet');
const raise = (mult, aposta = 4) => { minhaBet = String(aposta); return categoria(String(mult * aposta), 30, FUNDO, 'PFC_3bet'); };

let pass = 0, fail = 0;
function check(nome, got, esperado) {
  if (got === esperado) pass++;
  else { fail++; console.error(`FALHOU: ${nome} → ${JSON.stringify(got)} (esperado ${JSON.stringify(esperado)})`); }
}

// ---- 1. O caso do print: river de 15,7bb, menu 10/35/61/86 e all-in
check('river 1,5 em 15,7 (10%)', categoria('1.5', 15.7, FUNDO, 'TR_Bet'), 'Bet_Micro');
check('river 5,5 em 15,7 (35%)', categoria('5.5', 15.7, FUNDO, 'TR_Bet'), 'Bet_Small');
check('river 9,5 em 15,7 (61%) é Medium, não Large', categoria('9.5', 15.7, FUNDO, 'TR_Bet'), 'Bet_Medium');
check('river 13,5 em 15,7 (86%)', categoria('13.5', 15.7, FUNDO, 'TR_Bet'), 'Bet_Large');
check('river 27,9 com 27,9 atrás = All-in', categoria('27.9', 15.7, '27.9', 'TR_Bet'), 'All-in');
// O resto do mesmo print: flop de 5,9 (20/33/55/83), turn de 15,7 (20/33/55/83 e o donk 20/50), raise 33%/55% no flop.
check('flop 1,2 em 5,9', categoria('1.2', 5.9, FUNDO, 'PFR_Bet'), 'Bet_Micro');
check('flop 1,95 em 5,9', categoria('1.95', 5.9, FUNDO, 'PFR_Bet'), 'Bet_Small');
check('flop 3,25 em 5,9', categoria('3.25', 5.9, FUNDO, 'PFR_Bet'), 'Bet_Medium');
check('flop 4,9 em 5,9', categoria('4.9', 5.9, FUNDO, 'PFR_Bet'), 'Bet_Large');
check('turn 7,85 em 15,7 (donk 50%)', categoria('7.85', 15.7, FUNDO, 'FC_Bet'), 'Bet_Medium');
minhaBet = '4.9';
check('raise 33% em cima de 4,9 (10,1)', categoria('10.1', 15.7, FUNDO, 'PFC_3bet'), 'Raise_Micro');
check('raise 55% em cima de 4,9 (13,55)', categoria('13.55', 15.7, FUNDO, 'PFC_3bet'), 'Raise_Small');

// ---- 2. Menus do solver no estudo (tamanhos que aparecem juntos no mesmo nó): uma categoria por tamanho
const MENUS = [[0.2, 0.33, 0.55, 0.83, 1.25], [0.1, 0.25, 0.5, 0.75, 1, 1.5], [0.33, 0.67, 1, 1.5], [0.1, 0.35, 0.61, 0.86],
  [0.09, 0.34, 0.59], [0.15, 0.4], [0.26, 0.43, 0.72], [0.11, 0.27, 0.54], [0.15, 0.3, 0.5], [0.33, 0.65], [0.2, 0.5], [0.55, 0.83, 1.25, 2]];
for (const m of MENUS) {
  const cats = m.map(f => bet(f));
  check(`menu ${m.map(f => Math.round(f * 100)).join('/')} sem categoria repetida`, new Set(cats).size, m.length);
}

// ---- 3. Arredondar a aposta digitada (até 1,5% de erro) não troca a categoria dos tamanhos do solver
const BETS = [0.1, 0.13, 0.15, 0.2, 0.21, 0.23, 0.25, 0.33, 0.35, 0.4, 0.43, 0.5, 0.55, 0.59, 0.61, 0.65, 0.66, 0.67, 0.75, 0.83, 0.86, 0.9, 1, 1.25, 1.5, 2];
for (const f of BETS) for (const e of [0.985, 1.015]) check(`bet ${f} × ${e}`, bet(f * e), bet(f));
const RAISES = [2.04, 2.15, 2.25, 2.33, 2.66, 2.77, 2.92, 3, 3.31, 3.5, 3.77, 4, 4.17, 4.32, 4.5, 4.73, 4.85, 4.97, 5.18, 6, 6.81, 7.29];
for (const m of RAISES) for (const e of [0.985, 1.015]) check(`raise ${m}x × ${e}`, raise(m * e), raise(m));
check('o raise de 55% sobre aposta de 20% (4,73x a 4,97x) fica inteiro numa categoria', new Set([4.73, 4.77, 4.8, 4.82, 4.85, 4.92, 4.97].map(m => raise(m))).size, 1);

// ---- 4. As linhas lançadas até 18/10/2026 continuam na categoria em que foram lançadas
// Aposta do vilão nas abas pós-flop: os tamanhos do solver nas árvores do estudo (flop/turn 20/33/55/83/125,
// pote de 3-bet 10/25/50/75, limp 33/67/100/150) e os raises das linhas Raise_* (2,66x/2,67x, 3,29x/3,32x, 4,00x).
const LANCADAS = { 0.1: 'Bet_Micro', 0.19: 'Bet_Micro', 0.2: 'Bet_Micro', 0.21: 'Bet_Micro', 0.25: 'Bet_Small', 0.32: 'Bet_Small', 0.33: 'Bet_Small',
  0.34: 'Bet_Small', 0.5: 'Bet_Medium', 0.51: 'Bet_Medium', 0.55: 'Bet_Medium', 0.66: 'Bet_Large', 0.67: 'Bet_Large', 0.75: 'Bet_Large',
  0.76: 'Bet_Large', 0.83: 'Bet_Large', 1: 'Bet_Overbet', 1.25: 'Bet_Overbet', 1.5: 'Bet_Massive', 2: 'Bet_Massive' };
for (const [f, cat] of Object.entries(LANCADAS)) check(`lançada: bet ${f}`, bet(+f), cat);
for (const [m, cat] of [[2.66, 'Raise_Small'], [2.67, 'Raise_Small'], [3.29, 'Raise_Medium'], [3.32, 'Raise_Medium'], [4, 'Raise_Large']]) check(`lançada: raise ${m}x`, raise(m), cat);

// ---- 5. O resto da função não mudou
check('check não tem categoria', categoria('0', 10, FUNDO, 'PFR_Check'), 'N/A');
check('aposta acima de 80% do stack = All-in', categoria('8', 10, '10', 'PFR_Bet'), 'All-in');
minhaBet = '';
check('raise sem Minha Bet não chuta', categoria('9', 10, FUNDO, 'PFC_3bet'), 'N/A');
check('Micro é estrito: 22% cheios já é Small', bet(0.22, 100), 'Bet_Small');

// ---- 6. Stack que desce no pós-flop (24/10/2026): a chave segue no stack do começo da mão. O botão Vilão all-in e o
// Vilão Shove põem o que você tem atrás (antes punham o stack inteiro), e aposta igual a ele é All-in.
check('aposta igual ao seu atrás = All-in, mesmo abaixo de 80% do stack da chave', categoria('12', 20, '40', 'TR_Bet', 12), 'All-in');
check('aposta digitada que não é o seu atrás segue pelo pote', categoria('11', 20, '40', 'TR_Bet', 12), bet(11 / 20, 20));
check('sem o atrás (chamada antiga) nada muda', categoria('12', 20, '40', 'TR_Bet'), bet(12 / 20, 20));
check('raise do vilão do tamanho do seu atrás = All-in', (minhaBet = '3', categoria('12', 20, '40', 'TC_3bet', 12)), 'All-in');

console.log(`categoria-aposta: ${pass} ok, ${fail} falha(s)`);
if (fail) process.exit(1);
