// desktop/public/categoria-pre.js
// Categoria do tamanho do re-raise que você enfrenta no pré-flop (a Bet_Raise_Category da chave): o 3-bet no seu open
// (vs_3Bet), o 4-bet no seu 3-bet (vs_4Bet) e os frios (vs_Raise_and_3Bet, vs_Raise_and_4Bet). Fonte única do app
// (calcularBetRaiseCategory), do transform.js (re-deriva a categoria das linhas da planilha e do acervo pelo tamanho em
// BB) e do Analises/analise/spots.py (porte em Python).
//
// O tamanho conta em vezes o raise que o agressor enfrentou: o open no 3-bet, o 3-bet no 4-bet. Até 20/11/2026 era
// fração do stack (o 3-bet do BB era Alto a partir de 12% do stack) e o mesmo 3-bet padrão do solver trocava de degrau
// com o stack: os 2,75x do HJ contra o UTG1 eram Alto a 35bb, os 3x Médio a 55bb e os 3,5x Baixo a 80bb. E a 30bb todo
// 3-bet de verdade (7 a 9bb) caía em Alto.
//
// Squeeze (o 3-bet entrou num pote com open e call): cada caller que pagou o open antes do 3-bet desconta meio open.
// No estudo o caller a mais sobe o 3-bet entre um quarto e meio open (BB a 30bb: 7,5 contra o open sozinho, 8 sobre open
// e call; LJ a 50bb: 6 e 6,9; SB a 25bb: 7 sobre open e call): o 8 vale 3,5x, o mesmo degrau dos 7,5 (3,75x). O
// squeeze tem família própria ('Squeeze - Médio'): o range de quem squeeza e o de quem pagou o open são outros, e o
// estudo dele não pode cair na célula do 3-bet no seu open. Vale para quem abriu (o flat ficou entre você e o
// 3-bettor), para quem pagou o open (o 3-bet veio de trás, `abridor` = de quem era o open) e para o frio.
//
// Cortes no meio entre os tamanhos que o solver usa (os 2,75x / 3x e 3,75x / 4x dos 3-bets do estudo), longe dos
// tamanhos de verdade: arredondar a aposta digitada não troca o degrau.
//   3-bet: Baixo < 2,875x <= Médio < 3,875x <= Alto (sem Muito Alto: o solver não passa de 4,5x)
//   4-bet: Baixo < 2,15x  <= Médio < 2,75x  <= Alto (o 4-bet do estudo é 2,5x o 3-bet)
// O 5-bet segue em fração do stack (index.html): é all-in em todo o estudo.
//
// Sem DOM. Ponte CommonJS para o transform e os testes.

(function (global) {
  'use strict';

  const MESA = ['UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
  const NOS_3BET = ['vs_3Bet', 'vs_Raise_and_3Bet'];
  const NOS_4BET = ['vs_4Bet', 'vs_Raise_and_4Bet'];
  const CORTES = { '3BET': [2.875, 3.875], '4BET': [2.15, 2.75] };
  // Quanto do open cada caller do squeeze acrescenta ao 3-bet (em opens).
  const POR_CALLER = 0.5;
  const SQUEEZE = 'Squeeze - ';
  const DEGRAUS = ['Baixo', 'Médio', 'Alto'];

  const ApostaPadrao = () => global.ApostaPadrao || require('./aposta-padrao.js');
  const ViloesMao = () => global.ViloesMao || require('./viloes-mao.js');
  const idx = (p) => MESA.indexOf(p);

  function ehReRaise(acao) {
    return NOS_3BET.includes(acao) || NOS_4BET.includes(acao);
  }

  function degrau(x, cortes) {
    return x < cortes[0] ? DEGRAUS[0] : x < cortes[1] ? DEGRAUS[1] : DEGRAUS[2];
  }

  // Quantos pagaram o open antes do 3-bet (o squeeze), contados das cadeiras que você marcou e do que sobra presumido.
  //   vs_3Bet, você abriu: o flat entre você e o 3-bettor (ViloesMao.papeisNo3Bet, que presume o que não foi marcado).
  //   vs_3Bet, você pagou o open de `abridor`: você e quem mais está no pote entre ele e o 3-bettor.
  //   frio: os Villains antes do 3-bettor tirando quem abriu. Vaga sem cadeira marcada pagou o open se ainda cabe
  //   cadeira antes dele: o solver não paga 3-bet frio que não seja all-in (call 0% nos nós de raise e 3-bet do estudo).
  function callersAntes(ctx) {
    const hero = ctx.heroPos, vil = ctx.vilaoPos;
    const qtd = Math.max(1, parseInt(ctx.qtd, 10) || 1);
    const marcados = ViloesMao().ordenar(ctx.callers || []).filter(p => p !== hero && p !== vil && p !== ctx.abridor);
    if (ctx.acao === 'vs_3Bet') {
      if (ctx.abridor) return 1 + marcados.filter(p => idx(p) > idx(ctx.abridor) && idx(p) < idx(vil)).length;
      return ViloesMao().papeisNo3Bet(hero, vil, qtd, marcados).abertos.length;
    }
    const antes = marcados.filter(p => idx(p) < idx(vil));
    let vagas = Math.max(0, qtd - 1 - marcados.length);
    let livres = MESA.filter(p => idx(p) < idx(vil) && p !== hero && !marcados.includes(p)).length;
    let callers = Math.max(0, antes.length - 1);
    if (!antes.length && vagas > 0 && livres > 0) { vagas--; livres--; } // a vaga do open
    return callers + Math.min(vagas, livres);
  }

  // ctx: { acao, aposta, stack, heroPos, vilaoPos, qtd, callers, abridor, anterior, allin }
  //   callers  = quem mais está no pote além do Vilão (os Villains marcados; no frio, quem abriu entre eles)
  //   abridor  = vs_3Bet: de quem era o open que você pagou (null = o open foi seu)
  //   anterior = o raise que o agressor enfrentou, em BB (a Minha Bet no app); sem ele, o tamanho do seu estudo
  //              (ApostaPadrao.referenciaPre), o mesmo que o app põe na Minha Bet
  // → a categoria, ou null fora dos nós de re-raise (o chamador segue a regra dele).
  function categoria(ctx) {
    const acao = ctx.acao;
    if (!ehReRaise(acao)) return null;
    const aposta = Number(ctx.aposta), stack = Number(ctx.stack);
    if (!(aposta > 0)) return null;
    if (ctx.allin || (stack > 0 && aposta >= stack)) return 'All-in Total';
    let ref = Number(ctx.anterior);
    if (!(ref > 0)) ref = ApostaPadrao().referenciaPre(ctx);
    if (!(ref > 0)) return null;
    if (NOS_4BET.includes(acao)) return degrau(aposta / ref, CORTES['4BET']);
    // 3-bet (no seu open/call ou frio): sempre usa os degraus normais (Baixo/Médio/Alto), sem família Squeeze.
    // No sistema do Lucas, squeeze é exclusivamente o nó Squeeze_Opp (open + caller(s) chegando até você).
    return degrau(aposta / ref, CORTES['3BET']);
  }

  function ehSqueeze(cat) {
    return String(cat || '').startsWith(SQUEEZE);
  }

  // Escada ORDENADA de categorias do nó (do menor pro maior): o empréstimo VIZINHO no eixo de tamanho anda nela.
  function escada(acao, cat) {
    return ehReRaise(acao) ? DEGRAUS.slice() : null;
  }

  global.CategoriaPre = { categoria, escada, ehReRaise, ehSqueeze, CORTES, POR_CALLER, _interno: { callersAntes } };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).CategoriaPre;
}
