// public/copia-linha.js: a faixa de cópia do pós-flop monta a linha da decisão no layout da aba da planilha.
// O que importa é a ida e volta: a linha copiada, colada sob o cabeçalho e completada com a resposta do solver,
// tem que virar no transform as mesmas chaves que o app procura (EXATO, TRANSIÇÃO e o NÓ, no multiway).
// Roda: node tests/copia-linha.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const CopiaLinha = require('../public/copia-linha.js');
const MaoBoard = require('../public/mao-board.js');
const { gerarCandidatosPostflop, canonizarMaoExata, transicao } = require('../public/identidade.js');
const { construirDB } = require('../server/transform.js');

let pass = 0, fail = 0;
const eq = (nome, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) console.error(`FALHOU: ${nome}\n   esperado: ${JSON.stringify(b)}\n   obtido:   ${JSON.stringify(a)}`);
  ok ? pass++ : fail++;
};

// Cabeçalho das abas pós-flop da planilha online (recriadas em 13/10/2026, coluna Board no mesmo dia): a faixa
// copia tudo antes da resposta do solver.
const LAYOUT = {
  F_LIMP:  ['Stack_Bucket', 'Position_vs_Agg', 'Board', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Villains', 'Flop_Action_Seq', 'Bet_Raise_Category'],
  F_SRP:   ['Stack_Bucket', 'Position_vs_Agg', 'Agg_Def', 'Board', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Villains', 'Flop_Action_Seq', 'Bet_Raise_Category'],
  F_RR:    ['Stack_Bucket', 'Pot_Type', 'Position_vs_Agg', 'Agg_Def', 'Board', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Villains', 'Flop_Action_Seq', 'Bet_Raise_Category'],
  T_CHECK: ['Stack_Bucket', 'Position_vs_Agg', 'PFR', 'Board', 'Board_Flop', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Villains', 'Turn_Action_Seq', 'Bet_Raise_Category'],
  T_SRP:   ['Stack_Bucket', 'Position_vs_Agg', 'Agg_Def', 'PFR', 'Board', 'Board_Flop', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Villains', 'Turn_Action_Seq', 'Bet_Raise_Category'],
  T_RR:    ['Stack_Bucket', 'Pot_Type', 'Position_vs_Agg', 'Agg_Def', 'PFR', 'Board', 'Board_Flop', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Villains', 'Turn_Action_Seq', 'Bet_Raise_Category'],
  R_CHECK: ['Stack_Bucket', 'Position_vs_Agg', 'PFR', 'Board', 'Board_Turn', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Villains', 'River_Action_Seq', 'Bet_Raise_Category'],
  R_SRP:   ['Stack_Bucket', 'Position_vs_Agg', 'Agg_Def', 'PFR', 'Board', 'Board_Turn', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Villains', 'River_Action_Seq', 'Bet_Raise_Category'],
  R_RR:    ['Stack_Bucket', 'Pot_Type', 'Position_vs_Agg', 'Agg_Def', 'PFR', 'Board', 'Board_Turn', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Villains', 'River_Action_Seq', 'Bet_Raise_Category']
};
const SOLVER = ['Recommended_Action', 'Frequency', 'Sizing', 'Format'];
const cabecalho = aba => [...LAYOUT[aba], ...SOLVER];

// A mão como o app vê: cartas da mão e da mesa; textura, força e a rua de trás saem do mao-board.js.
const textura = cartas => MaoBoard.textura(MaoBoard.parseCartas(cartas)).rotulo;
function mao(m) {
  const board = MaoBoard.parseCartas(m.board), hole = MaoBoard.parseCartas(m.hole);
  const flop = m.board.match(/(10|[2-9TJQKA])[ecpo]/gi);
  return {
    ...m, mao: canonizarMaoExata(m.hole), textura: MaoBoard.textura(board).rotulo, forca: MaoBoard.forca(hole, board).rotulo,
    texturaFlop: textura(flop.slice(0, 3).join('')), texturaTurn: flop.length > 3 ? textura(flop.slice(0, 4).join('')) : ''
  };
}

// === Aba da decisão: rua + pote da chave (no turn/river, o que aconteceu na rua de trás) ===
eq('flop limpado', CopiaLinha.abaDaRua('FLOP', 'LIMP'), 'F_LIMP');
eq('flop SRP', CopiaLinha.abaDaRua('FLOP', 'SRP'), 'F_SRP');
eq('flop 3-bet', CopiaLinha.abaDaRua('FLOP', '3BET'), 'F_RR');
eq('flop 5-bet', CopiaLinha.abaDaRua('FLOP', '5BET'), 'F_RR');
eq('turn depois de check-check', CopiaLinha.abaDaRua('TURN', 'CHECK'), 'T_CHECK');
eq('turn depois de aposta paga', CopiaLinha.abaDaRua('TURN', 'SRP'), 'T_SRP');
eq('turn depois de raise', CopiaLinha.abaDaRua('TURN', '4BET'), 'T_RR');
eq('river depois de check-check', CopiaLinha.abaDaRua('RIVER', 'CHECK'), 'R_CHECK');
eq('river depois de aposta paga', CopiaLinha.abaDaRua('RIVER', 'SRP'), 'R_SRP');
eq('river depois de raise', CopiaLinha.abaDaRua('RIVER', '3BET'), 'R_RR');

// === Mãos de exemplo, uma por aba (o estado da tela que o app passa pra faixa) ===
const MAOS = [
  { rua: 'FLOP', pote: 'LIMP', stack: 20, posicao: 'OPP', papel: 'NEUTRO', pfr: 'LIMP', hole: 'AeKo', board: 'Qp7c2o',
    multiway: false, vilao: 'BB', viloes: [], acao: 'No_Action', aposta: 'N/A' },
  { rua: 'FLOP', pote: 'SRP', stack: 100, posicao: 'IP', papel: 'DEFENSOR', pfr: 'SRP', hole: 'QcJc', board: 'Kc10c4e',
    multiway: false, vilao: 'CO', viloes: [], acao: 'PFR_Bet', aposta: 'Bet_Small' },
  { rua: 'FLOP', pote: '3BET', stack: 60, posicao: 'OPP', papel: 'DEFENSOR', pfr: 'RR', hole: 'Ko5o', board: 'Ae9e5p',
    multiway: true, vilao: 'BTN', viloes: ['HJ', 'BTN'], acao: 'PFR_Bet', aposta: 'Bet_Medium' },
  { rua: 'TURN', pote: 'CHECK', stack: 40, posicao: 'OPP', papel: 'NEUTRO', pfr: 'SRP', hole: 'Jc10c', board: 'Je7p2o3c',
    multiway: false, vilao: 'BTN', viloes: [], acao: 'No_Action', aposta: 'N/A' },
  { rua: 'TURN', pote: 'SRP', stack: 40, posicao: 'IP', papel: 'AGRESSOR', pfr: 'RR', hole: 'Qo9o', board: 'Ae7c2pJo',
    multiway: false, vilao: 'CO', viloes: [], acao: 'FC_Check', aposta: 'N/A' },
  { rua: 'TURN', pote: '3BET', stack: 100, posicao: 'OPP', papel: 'DEFENSOR', pfr: 'SRP', hole: 'Jc10c', board: 'Qe9e5p8e',
    multiway: true, vilao: 'UTG1', viloes: ['UTG1', 'HJ'], acao: 'FR_Bet', aposta: 'Bet_Small' },
  { rua: 'RIVER', pote: 'CHECK', stack: 20, posicao: 'IP', papel: 'NEUTRO', pfr: 'LIMP', hole: 'Qp8o', board: 'Ae8c3p3oKc',
    multiway: false, vilao: 'SB', viloes: [], acao: 'TCC_Check', aposta: 'N/A' },
  { rua: 'RIVER', pote: 'SRP', stack: 32, posicao: 'IP', papel: 'DEFENSOR', pfr: 'SRP', hole: 'Ac9c', board: 'Ae10c6c5o2c',
    multiway: true, vilao: 'UTG', viloes: ['UTG', 'CO'], acao: 'TR_Allin', aposta: 'All-in' },
  { rua: 'RIVER', pote: '3BET', stack: 25, posicao: 'OPP', papel: 'AGRESSOR', pfr: 'SRP', hole: 'Ko8o', board: 'Ke9c4p2o7e',
    multiway: false, vilao: 'HJ', viloes: [], acao: 'No_Action', aposta: 'N/A' }
].map(mao);

// === A linha sai na ordem do cabeçalho da aba ===
eq('F_LIMP heads-up: cartas da mesa, Villains "-" e aposta N/A',
  CopiaLinha.montarLinha(LAYOUT.F_LIMP, MAOS[0]),
  ['20', 'OPP', 'Qp7c2o', MAOS[0].textura, 'AeKo', MAOS[0].forca, 'BB', '-', 'No_Action', 'N/A'].join('\t'));
eq('F_RR multiway: pote 3-bet, MW e os vilões que seguem na mão',
  CopiaLinha.montarLinha(LAYOUT.F_RR, MAOS[2]),
  ['60', '3BET', 'OPP', 'DEFENSOR', 'Ae9e5p', MAOS[2].textura, 'Ko5o', MAOS[2].forca, 'MW', 'HJ / BTN', 'PFR_Bet', 'Bet_Medium'].join('\t'));
eq('T_SRP: PFR, cartas e a textura do flop antes da textura do turn',
  CopiaLinha.montarLinha(LAYOUT.T_SRP, MAOS[4]),
  ['40', 'IP', 'AGRESSOR', 'RR', 'Ae7c2pJo', textura('Ae7c2p'), MAOS[4].textura, 'Qo9o', MAOS[4].forca, 'CO', '-', 'FC_Check', 'N/A'].join('\t'));
eq('R_RR: a textura do turn no Board_Turn',
  CopiaLinha.montarLinha(LAYOUT.R_RR, MAOS[8]),
  ['25', '3BET', 'OPP', 'AGRESSOR', 'SRP', 'Ke9c4p2o7e', textura('Ke9c4p2o'), MAOS[8].textura, 'Ko8o', MAOS[8].forca, 'HJ', '-', 'No_Action', 'N/A'].join('\t'));
eq('a ordem é a do cabeçalho, não uma fixa',
  CopiaLinha.montarLinha(['Mao_Exata', 'Stack_Bucket', 'Villain'], MAOS[1]), 'QcJc\t100\tCO');
eq('coluna que o app não conhece sai vazia (não desalinha a colagem)',
  CopiaLinha.montarLinha(['Stack_Bucket', 'Coluna_Nova', 'Villain'], MAOS[1]), '100\t\tCO');
eq('Stack_Real vale o mesmo stack', CopiaLinha.montarLinha(['Stack_Real'], MAOS[1]), '100');

// === O transform devolve o cabeçalho de cada aba pós-flop (o app copia nessa ordem) ===
{
  const db = construirDB(Object.fromEntries(Object.keys(LAYOUT).map(a => [a, [cabecalho(a)]])), 'POST');
  for (const aba of Object.keys(LAYOUT)) eq(`copiaColunas de ${aba} = cabeçalho até o solver`, db._META.copiaColunas[aba], LAYOUT[aba]);
}

// === Ida e volta: a linha copiada vira as chaves que o app procura ===
const entradaDoApp = m => ({
  street: m.rua, macroState: m.rua === 'FLOP' ? m.pote : `${m.pote}_${m.pfr}`, heroRole: m.papel, heroPos: m.posicao,
  texture: m.textura, texturaAnterior: m.rua === 'TURN' ? m.texturaFlop : m.rua === 'RIVER' ? m.texturaTurn : undefined,
  strength: m.forca, exactHand: m.mao, action: m.acao, villain: m.multiway ? 'MW' : m.vilao, stack: m.stack,
  betcat: m.aposta, multiway: m.multiway
});
const colar = (aba, m, solver = ['Check', 1, '-', 'CHIP / EV']) => [...CopiaLinha.montarLinha(LAYOUT[aba], m).split('\t'), ...solver];
for (const m of MAOS) {
  const aba = CopiaLinha.abaDaRua(m.rua, m.pote);
  const colunas = construirDB({ [aba]: [cabecalho(aba)] }, 'POST')._META.copiaColunas[aba];
  const linha = CopiaLinha.montarLinha(colunas, m).split('\t');
  const db = construirDB({ [aba]: [cabecalho(aba), [...linha, 'Check', 1, '-', 'CHIP / EV']] }, 'POST');
  const cands = gerarCandidatosPostflop(entradaDoApp(m));
  const exato = cands[0].key;
  const tipo = `${aba} ${m.multiway ? 'MW' : 'HU'}`;
  eq(`${tipo}: a linha colada cai na EXATO que o app procura`, Object.keys(db.ABSURDA), [exato]);
  // NÓ: heads-up é a célula com Format; multiway é o lançamento dos vilões que seguem na mão.
  const no = m.multiway ? `${exato}|${m.viloes.join(' / ')}` : exato;
  eq(`${tipo}: vira NÓ`, (db.COBERTURA['CHIP / EV'] || {})[no], 1);
  const pl = db._META.planilha;
  eq(`${tipo}: sem aviso (cartas batem com os rótulos, Villains ok)`,
    [pl.villainsInvalido, pl.villainsVazioMW, pl.boardVazio, pl.boardInvalido, pl.boardDifere, pl.boardAnteriorVazio], [[], {}, {}, {}, {}, {}]);
  const trans = cands.find(c => c.dict === 'TRANSICAO');
  if (m.rua === 'FLOP') eq(`${tipo}: flop não tem TRANSIÇÃO`, trans, undefined);
  else eq(`${tipo}: a linha colada cai na TRANSIÇÃO que o app procura`, Object.keys(db.TRANSICAO), [trans.key]);
}

// === Com as cartas, a textura da rua de trás sai delas (como textura e força) ===
{
  const turn = MAOS[4];
  const errada = colar('T_SRP', turn); errada[LAYOUT.T_SRP.indexOf('Board_Flop')] = 'K-High Monotone Dry';
  const vazia = colar('T_SRP', turn); vazia[LAYOUT.T_SRP.indexOf('Board_Flop')] = '';
  const db = construirDB({ T_SRP: [cabecalho('T_SRP'), colar('T_SRP', turn), errada, vazia] }, 'POST');
  const exato = gerarCandidatosPostflop(entradaDoApp(turn))[0].key;
  eq('Board_Flop digitado errado ou vazio: vale o das cartas (as 3 linhas na mesma EXATO)', Object.keys(db.ABSURDA), [exato]);
  eq('Board_Flop diferente das cartas vira aviso "Rótulo diferente do Board"', db._META.planilha.boardDifere, { T_SRP: { linhas: 1, faixas: [[3, 3]] } });
  eq('Board_Flop vazio com as cartas na linha não é aviso', db._META.planilha.boardAnteriorVazio, {});
}

// === Turn/river: a textura da rua de trás separa a EXATO, e só ela ===
{
  const turn = mao({ ...MAOS[4], board: 'Ae7c2pJe' });      // flop rainbow, o J de espadas faz o turn two-tone
  const outroFlop = mao({ ...MAOS[4], board: 'Ae7e2pJo' }); // flop two-tone, o J de ouros não muda os naipes
  eq('o exemplo tem flops de textura diferente e o mesmo turn', [turn.texturaFlop !== outroFlop.texturaFlop, turn.textura === outroFlop.textura], [true, true]);
  const db = construirDB({ T_SRP: [cabecalho('T_SRP'), colar('T_SRP', turn, ['Bet', 1, '0.5', 'CHIP / EV']), colar('T_SRP', outroFlop, ['Bet', 1, '0.5', 'CHIP / EV'])] }, 'POST');
  const [a, b] = [turn, outroFlop].map(m => gerarCandidatosPostflop(entradaDoApp(m)));
  eq('dois flops: duas células EXATO', Object.keys(db.ABSURDA).sort(), [a[0].key, b[0].key].sort());
  eq('cada uma é uma decisão (não é lançamento repetido)', db.ABSURDA[a[0].key][0].dec !== db.ABSURDA[b[0].key][0].dec, true);
  eq('a textura do flop entra logo antes da do turn',
    a[0].key, `TURN_SRP_RR_AGRESSOR_IP_${turn.texturaFlop}_${turn.textura}_${turn.forca}_Qo9o_FC_Check_CO_40_N/A`);
  const mw = gerarCandidatosPostflop(entradaDoApp(MAOS[5]));
  eq('multiway: a EXATO sem vilão também leva a textura do flop',
    mw.find(c => c.dict === 'ABSURDA_VA').key, `TURN_3BET_SRP_DEFENSOR_OPP_${MAOS[5].texturaFlop}_${MAOS[5].textura}_${MAOS[5].forca}_Jc10c_FR_Bet_100_Bet_Small`);
  const flop = gerarCandidatosPostflop(entradaDoApp(MAOS[1]));
  eq('flop não tem rua de trás', flop[0].key, `FLOP_SRP_DEFENSOR_IP_${MAOS[1].textura}_${MAOS[1].forca}_QcJc_PFR_Bet_CO_100_Bet_Small`);
}

// === TRANSIÇÃO: o turn de outro flop com a mesma mudança cai na banda, antes da ÁRVORE ===
{
  // A-7-2 rainbow + J (brick) estudado; a pergunta é A-7-2 two-tone + J de outro naipe: também brick, textura exata outra
  const estudado = MAOS[4];
  const pergunta = mao({ ...estudado, board: 'Ae7e2pJc' });
  const [ce, cp] = [estudado, pergunta].map(m => gerarCandidatosPostflop(entradaDoApp(m)));
  const te = ce.find(c => c.dict === 'TRANSICAO'), tp = cp.find(c => c.dict === 'TRANSICAO');
  eq('a TRANSIÇÃO vem logo depois da FORTE', ce.map(c => c.dict).slice(0, 4), ['ABSURDA', 'PERFEITA', 'TRANSICAO', 'VILAO_STACK']);
  eq('categoria da mudança do turn', transicao(estudado.texturaFlop, estudado.textura), transicao(pergunta.texturaFlop, pergunta.textura));
  eq('mesma mudança, mesma força, mesmo contexto: mesma chave TRANSIÇÃO', te.key, tp.key);
  eq('texturas exatas diferentes: a FORTE não casa', ce[1].key !== cp[1].key, true);
}

// === Validador: turn/river sem a textura da rua de trás nunca casa a EXATO (aviso de limpeza) ===
{
  const semCartas = m => { const l = colar('R_SRP', m, ['Call', 1, '-', 'CHIP / EV']); l[LAYOUT.R_SRP.indexOf('Board')] = ''; return l; };
  const cheia = semCartas(MAOS[7]);
  const vazia = cheia.slice(); vazia[LAYOUT.R_SRP.indexOf('Board_Turn')] = '';
  const db = construirDB({ R_SRP: [cabecalho('R_SRP'), cheia, vazia, vazia] }, 'POST');
  eq('R_SRP sem cartas e com Board_Turn vazio: aviso com a faixa', db._META.planilha.boardAnteriorVazio, { R_SRP: { linhas: 2, faixas: [[3, 4]] } });
  const semColuna = cabecalho('T_SRP').filter(c => c !== 'Board_Flop' && c !== 'Board');
  const linha = CopiaLinha.montarLinha(semColuna.slice(0, semColuna.indexOf('Recommended_Action')), MAOS[4]).split('\t');
  const db2 = construirDB({ T_SRP: [semColuna, [...linha, 'Check', 1, '-', 'CHIP / EV']] }, 'POST');
  eq('T_SRP sem a coluna Board_Flop (e sem Board): aviso marca a aba', db2._META.planilha.boardAnteriorVazio, { T_SRP: { linhas: 1, faixas: [[2, 2]], semColuna: true } });
  const db3 = construirDB({ F_SRP: [cabecalho('F_SRP'), colar('F_SRP', MAOS[1], ['Bet', 1, '0.33', 'CHIP / EV'])] }, 'POST');
  eq('flop não tem rua de trás: sem aviso', db3._META.planilha.boardAnteriorVazio, {});
}

console.log(`\ncopia-linha: ${pass} ok, ${fail} falhou`);
process.exit(fail ? 1 : 0);
