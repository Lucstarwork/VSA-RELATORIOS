// Stack da chave pós-flop na grade do pré (25/10/2026) com o stack antigo de reserva. Roda: node tests/stack-antigo.mjs
// Regra do Lucas: 130 no pré é 130 no pós, para o que for lançado daqui pra frente; o estudo já lançado na grade velha
// do pós-flop heads-up (…60/80/100) continua casando como antes. Cada banda com stack na chave ganha logo atrás a mesma
// banda no stack antigo: o lançado no stack novo vence, sem ele a mão casa o mesmo estudo de antes.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Identidade = require('../public/identidade.js');
const CopiaLinha = require('../public/copia-linha.js');
const { construirDB } = require('../server/transform.js');

let pass = 0, fail = 0;
const eq = (nome, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) console.error(`FALHOU: ${nome}\n   esperado: ${JSON.stringify(b)}\n   obtido:   ${JSON.stringify(a)}`);
  ok ? pass++ : fail++;
};

const TEX = 'A-High Rainbow Dry';
const flop = (o) => ({ street: 'FLOP', macroState: 'SRP', heroRole: 'AGRESSOR', heroPos: 'IP', texture: TEX, texturaAnterior: '',
  strength: 'TPTK', exactHand: 'AeKe', action: 'PFR_Bet', villain: 'BB', stack: 130, betcat: 'N/A', multiway: false, ...o });
const resumo = cands => cands.map(c => `${c.dict}@${c.stackAntigo != null ? 'antigo' : 'novo'}`);

// === Escada ===
{
  const sem = Identidade.gerarCandidatosPostflop(flop({}));
  eq('sem stackAntigo a escada é a de sempre', Identidade.gerarCandidatosPostflop(flop({ stackAntigo: null })), sem);
  eq('stack antigo igual ao novo: nenhuma banda a mais', Identidade.gerarCandidatosPostflop(flop({ stack: 100, stackAntigo: 100 })),
    Identidade.gerarCandidatosPostflop(flop({ stack: 100 })));

  const c = Identidade.gerarCandidatosPostflop(flop({ stackAntigo: 100 }));
  eq('cada banda com stack vem seguida dela no stack antigo; as sem stack ficam sozinhas', resumo(c).slice(0, 10), [
    'ABSURDA@novo', 'ABSURDA@antigo', 'PERFEITA@novo', 'PERFEITA@antigo', 'VILAO_STACK@novo', 'VILAO_STACK@antigo',
    'STACK@novo', 'STACK@antigo', 'VILAO@novo', 'AUXILIAR@novo']);
  eq('as do stack novo são a escada de sempre, na ordem', c.filter(x => x.stackAntigo == null), sem);
  eq('a do stack antigo é a chave que a grade velha montava',
    c.filter(x => x.stackAntigo != null).map(x => x.key),
    Identidade.gerarCandidatosPostflop(flop({ stack: 100 })).filter(x => /_100_/.test(x.key)).map(x => x.key));
  eq('EXATO no stack da chave', c[0].key, `FLOP_SRP_AGRESSOR_IP_${TEX}_TPTK_AeKe_PFR_Bet_BB_130_N/A`);
  eq('EXATO no stack antigo', c[1].key, `FLOP_SRP_AGRESSOR_IP_${TEX}_TPTK_AeKe_PFR_Bet_BB_100_N/A`);
  eq('cada banda no stack antigo aponta a mesma banda no novo (a lacuna vai pra ela)',
    c.filter(x => x.stackAntigo != null).every(x => x.keyNovo === x.key.replace('_100_', '_130_') && c.some(y => y.key === x.keyNovo && y.dict === x.dict)), true);

  const turn = Identidade.gerarCandidatosPostflop(flop({ street: 'TURN', macroState: 'SRP_SRP', texturaAnterior: 'A-High Rainbow Dry',
    texture: 'A-High Two-Tone Dry', action: 'FC_Bet', betcat: 'Bet_Small', stack: 45, stackAntigo: 50 }));
  eq('turn: a TRANSIÇÃO também ganha o stack antigo', resumo(turn).slice(0, 6),
    ['ABSURDA@novo', 'ABSURDA@antigo', 'PERFEITA@novo', 'PERFEITA@antigo', 'TRANSICAO@novo', 'TRANSICAO@antigo']);

  // (C): a outra versão da força fica logo depois da banda, nos dois stacks.
  const cc = Identidade.candidatosComCompromisso(flop({ strength: 'TPTK (C)', stackAntigo: 100 }));
  eq('com o (C): novo, novo sem (C), antigo, antigo sem (C)', cc.slice(0, 4).map(x => `${x.stackAntigo != null ? 'antigo' : 'novo'}${x.trocaC ? '-' + x.trocaC : ''}`),
    ['novo', 'novo-sem', 'antigo', 'antigo-sem']);
}

// === Casar contra o banco montado pelo transform (o mesmo caminho da planilha) ===
const CAB = ['Stack_Bucket', 'Position_vs_Agg', 'Agg_Def', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain',
  'Flop_Action_Seq', 'Bet_Raise_Category', 'Recommended_Action', 'Frequency', 'Sizing'];
const linha = (stack, mao, acao, freq = 1) => [stack, 'IP', 'AGRESSOR', TEX, mao, 'TPTK', 'BB', 'PFR_Bet', 'N/A', acao, freq, acao === 'Bet' ? '0.33' : '-'];
const busca = (o) => Identidade.casar(Identidade.candidatosComCompromisso(flop(o)), DBde(o.linhas), 'CHIP / EV', null, null);
const DBde = (linhas) => construirDB({ F_SRP: [CAB, ...linhas] }, 'POST');
{
  // Só o lançado antes de 25/10/2026, a 100 (a mão era de 130 e a grade velha mandava 100).
  const antes = [linha(100, 'AeKe', 'Bet', 0.7), linha(100, 'AeKe', 'Check', 0.3)];
  const velho = busca({ stack: 100, linhas: antes });
  const novo = busca({ stack: 130, stackAntigo: 100, linhas: antes });
  eq('estudo antigo: a mão de 130 casa o mesmo EXATO de antes', [novo.matchType, novo.matchedKey], [velho.matchType, velho.matchedKey]);
  eq('estudo antigo: mesma resposta de antes', novo.actionsList.map(a => [a.type, a.freq]), velho.actionsList.map(a => [a.type, a.freq]));

  // Lançado também no stack novo: ele vence.
  const ambos = busca({ stack: 130, stackAntigo: 100, linhas: [...antes, linha(130, 'AeKe', 'Check', 1)] });
  eq('lançado a 130: vence o de 100', [ambos.matchType, /_130_/.test(ambos.matchedKey), ambos.actionsList.map(a => a.type)], ['ABSURDA', true, ['CHECK']]);

  // O EXATO antigo vem antes do FORTE novo: o lançamento novo de outro combo não tira o estudo exato do combo.
  const outroCombo = busca({ stack: 130, stackAntigo: 100, linhas: [...antes, linha(130, 'AcKc', 'Check', 1)] });
  eq('EXATO a 100 antes do FORTE a 130', [outroCombo.matchType, /_100_/.test(outroCombo.matchedKey)], ['ABSURDA', true]);

  // Sem estudo em stack nenhum da mão: desce a escada como antes (aqui o CONFRONTO, que não tem stack).
  const longe = busca({ stack: 130, stackAntigo: 100, linhas: [linha(35, 'AeKe', 'Bet', 1)] });
  eq('sem o stack novo nem o antigo: banda sem stack, igual a antes', [longe.matchType, longe.matchedKey],
    [busca({ stack: 100, linhas: [linha(35, 'AeKe', 'Bet', 1)] }).matchType, busca({ stack: 100, linhas: [linha(35, 'AeKe', 'Bet', 1)] }).matchedKey]);
}

// === Faixa de cópia: a linha copiada no stack novo cai na EXATO que o app procura primeiro ===
{
  const m = { rua: 'FLOP', pote: 'SRP', stack: 130, posicao: 'IP', papel: 'AGRESSOR', pfr: 'SRP', mao: 'AeKe', forca: 'TPTK',
    textura: TEX, board: 'Ae7c2o', multiway: false, vilao: 'BB', viloes: [], acao: 'PFR_Bet', aposta: 'N/A' };
  const colunas = CAB.slice(0, CAB.indexOf('Recommended_Action'));
  const copiada = CopiaLinha.montarLinha(colunas, m).split('\t');
  eq('a faixa copia o stack da chave (130)', copiada[0], '130');
  const db = construirDB({ F_SRP: [CAB, [...copiada, 'Check', 1, '-']] }, 'POST');
  eq('e ela vira a EXATO do stack novo', Object.keys(db.ABSURDA), [Identidade.gerarCandidatosPostflop(flop({ stackAntigo: 100 }))[0].key]);
}

console.log(`\nstack-antigo: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
