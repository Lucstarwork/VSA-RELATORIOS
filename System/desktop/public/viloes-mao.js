// desktop/public/viloes-mao.js
// Quem está na mão: ordem da mesa, quem pode ser Villains num nó pré-flop (os vilões além do Vilão, o
// agressor que você enfrenta) e IP/OOP pelas cadeiras. Fonte única do transform.js (validador de Villains
// e cobertura do NÓ) e do app (grade de vilões do pré e do multiway). Só lógica pura, sem DOM.

(function (global) {
  'use strict';

  // Ordem de ação no pré-flop, que é também a ordem em que a planilha escreve os Villains ('UTG1 / HJ').
  const MESA = ['UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
  // Ordem de ação no pós-flop: os blinds falam primeiro e o BTN por último.
  const ORDEM_POS = ['SB', 'BB', 'UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN'];

  // Posições válidas, sem repetir, na ordem da mesa.
  function ordenar(lista) {
    return [...new Set(lista || [])].filter(p => MESA.includes(p)).sort((a, b) => MESA.indexOf(a) - MESA.indexOf(b));
  }

  // O texto da coluna Villains: 'BTN / SB'.
  function canonico(lista) {
    return ordenar(lista).join(' / ');
  }

  // Raises que vêm antes do Vilão nos nós frios (você ainda não agiu): o open no raise e 3-bet; o open e o
  // 3-bet no 4-bet frio; e assim por diante.
  const RAISES_ANTES = { vs_Raise_and_3Bet: 1, vs_Raise_and_4Bet: 2, vs_Raise_and_5Bet: 3 };

  // Quem pode ser Villains: só quem já está no pote quando a ação chega em você, que ainda não agiu
  // (regra do Lucas, 10/10/2026). Antes eram as 6 cadeiras livres em qualquer nó, e o BTN contra open
  // do HJ e 3-bet do CO via "Villains 1/6" com o nó completo: o 3-bet só pode vir do CO.
  //   squeeze e all-in: quem age antes de você (caller depois do agressor, limper antes dele);
  //   raise e 3-bet (e o 4-bet e o 5-bet frios): o Vilão é quem deu o último raise, o que você enfrenta
  //     (regra do Lucas, 14/10/2026). Com o abridor no Vilão, o 3-bet do HJ e o do LJ depois do open do
  //     UTG1 caíam na mesma célula e o EXATO era a média dos dois. Villains = quem abriu e quem mais está no
  //     pote, todos antes de você, com pelo menos um (dois no 4-bet, três no 5-bet) antes do Vilão: são os
  //     raises de antes dele. Se você tivesse pago o open e levado 3-bet de trás, a linha teria uma ação
  //     sua: é outro nó do solver;
  //   limp: os outros limpers, entre o primeiro limper e você;
  //   vs_3Bet/vs_4bet: você já agiu e o caller pode estar em qualquer lugar: as cadeiras livres.
  // acao aceita o id do app (Squeeze_Opp) e o da planilha (vs_Squeeze).
  // → { cadeiras } e, nos frios, antesDoPfr (as cadeiras antes do Vilão) e minAntes (quantas delas precisa).
  function universo(cel) {
    const iHero = MESA.indexOf(cel.hero), iPfr = MESA.indexOf(cel.pfr);
    const livres = MESA.filter(p => p !== cel.hero && p !== cel.pfr);
    if (iHero < 0 || iPfr < 0) return { cadeiras: livres };
    const antes = livres.filter(p => MESA.indexOf(p) < iHero);
    const acao = cel.acao === 'Squeeze_Opp' ? 'vs_Squeeze' : cel.acao;
    if (RAISES_ANTES[acao]) return { cadeiras: antes, antesDoPfr: antes.filter(p => MESA.indexOf(p) < iPfr), minAntes: RAISES_ANTES[acao] };
    switch (acao) {
      case 'vs_Squeeze':
      case 'vs_All-in': return { cadeiras: antes };
      case 'vs_Limp': return { cadeiras: antes.filter(p => MESA.indexOf(p) > iPfr) };
      default: return { cadeiras: livres };
    }
  }

  function _comb(n, k) {
    if (k < 0 || k > n) return 0;
    let r = 1;
    for (let i = 1; i <= k; i++) r = r * (n - k + i) / i;
    return Math.round(r);
  }

  // Quantas listas de k Villains fecham o nó: as de k cadeiras do universo e, nos frios, com os raises de
  // antes do Vilão entre elas. É o total do NÓ ("Villains 1/3").
  function combinacoes(u, k) {
    if (!u.minAntes) return _comb(u.cadeiras.length, k);
    const a = u.antesDoPfr.length, b = u.cadeiras.length - a;
    let tot = 0;
    for (let j = u.minAntes; j <= k; j++) tot += _comb(a, j) * _comb(b, k - j);
    return tot;
  }

  // A lista fecha o nó? Todas no universo e, nos frios, os raises de antes do Vilão entre elas.
  function listaValida(u, lista) {
    if (!lista.every(p => u.cadeiras.includes(p))) return false;
    return !u.minAntes || lista.filter(p => u.antesDoPfr.includes(p)).length >= u.minAntes;
  }

  // Cadeiras que ainda podem ser marcadas com `marcados` já escolhidos e k Villains no total: no frio, as
  // vagas que sobram precisam cobrir os raises de antes do Vilão que ainda faltam.
  function marcaveis(u, k, marcados) {
    const resta = k - marcados.length;
    if (resta <= 0) return [];
    const falta = u.minAntes ? Math.max(0, u.minAntes - marcados.filter(p => u.antesDoPfr.includes(p)).length) : 0;
    return (falta >= resta ? u.antesDoPfr : u.cadeiras).filter(p => !marcados.includes(p));
  }

  // A única lista possível de k Villains, ou null (com mais de uma, quem escolhe é você).
  function unicaLista(u, k) {
    if (!k || combinacoes(u, k) !== 1) return null;
    return (u.cadeiras.length === k ? u.cadeiras : u.antesDoPfr).slice();
  }

  // All-in que abre o pote (vs_All-in com o Vilão antes de você): cada um dos outros no pote ou LIMPOU antes do
  // shove (cadeira antes do Vilão: pôs 1bb e ainda fala depois de você) ou PAGOU o shove (cadeira entre o Vilão e
  // você). Limp do UTG + all-in do CO é open all-in com 2 no pote, não 3-bet, e o UTG só está na mão (Lucas,
  // 24/10/2026). Quem não foi marcado: o primeiro vira limper se sobra cadeira antes do Vilão, os outros viram
  // caller se sobra cadeira entre ele e você. Medido nos 48 nós vs_All-in com 2+ no pote (call do solver por combo):
  // 98,1% com 2 no pote e 98,8% com 3+, contra 98,0%/98,4% de presumir caller e 98,1%/94,5% de presumir só limper.
  // → { limpers, callers }: as cadeiras na ordem da mesa, null onde ninguém foi marcado.
  function papeisNoAllin(hero, vil, qtd, marcados) {
    const iV = MESA.indexOf(vil), iH = MESA.indexOf(hero);
    const lista = ordenar(marcados).filter(p => p !== hero && p !== vil);
    const limpers = lista.filter(p => MESA.indexOf(p) < iV);
    const callers = lista.filter(p => MESA.indexOf(p) > iV && MESA.indexOf(p) < iH);
    let livresAntes = iV - limpers.length;
    let livresEntre = iH - iV - 1 - callers.length;
    let presumiuLimper = false;
    for (let falta = (parseInt(qtd, 10) || 0) - 1 - limpers.length - callers.length; falta > 0; falta--) {
      if (livresAntes > 0 && (!presumiuLimper || livresEntre <= 0)) { limpers.push(null); livresAntes--; presumiuLimper = true; }
      else if (livresEntre > 0) { callers.push(null); livresEntre--; }
    }
    return { limpers, callers };
  }

  // vs 3-bet com mais gente no pote (vs_3Bet: o Vilão deu o 3-bet no seu open e fala depois de você). Cada um dos outros
  // ou PAGOU O SEU OPEN antes do 3-bet (cadeira entre você e o Vilão: o flat do BTN no squeeze do BB, que ainda fala
  // depois de você) ou já PAGOU O 3-BET (cadeira depois do Vilão, ou antes de você: o BB que pagou o all-in do SB contra o
  // seu open do BTN, Lucas, 26/10/2026). Até 26/10 o motor via só o 3-bettor e o pote contava todo caller com o open.
  // Quem não foi marcado: o primeiro vira o flat se cabe entre você e o Vilão, os outros pagaram o 3-bet se cabe depois
  // dele. No estudo o solver não paga 3-bet frio que não seja all-in (call 0% em todos os nós heads-up de raise e 3-bet).
  // Presumido que ocupa todas as cadeiras livres do lado dele já tem cadeira: contra o 3-bet do SB no seu open do BTN, só
  // o BB fala depois.
  // → { abertos, pagaram }: as marcadas na ordem da mesa, depois as presumidas (null onde a cadeira não se sabe).
  function papeisNo3Bet(hero, vil, qtd, marcados) {
    const iV = MESA.indexOf(vil), iH = MESA.indexOf(hero);
    const lista = ordenar(marcados).filter(p => p !== hero && p !== vil);
    let falta = (parseInt(qtd, 10) || 0) - 1 - lista.length;
    if (iV < 0 || iH < 0) return { abertos: lista.concat(Array(Math.max(0, falta)).fill(null)), pagaram: [] };
    const abertos = lista.filter(p => MESA.indexOf(p) > iH && MESA.indexOf(p) < iV);
    const pagaram = lista.filter(p => !abertos.includes(p));
    const livresEntre = MESA.filter((p, i) => i > iH && i < iV && !lista.includes(p));
    const livresDepois = MESA.filter((p, i) => i > iV && !lista.includes(p));
    let nEntre = 0, nDepois = 0;
    for (; falta > 0; falta--) {
      if (nEntre < livresEntre.length && (nEntre === 0 || nDepois >= livresDepois.length)) nEntre++;
      else if (nDepois < livresDepois.length) nDepois++;
    }
    const presumidos = (n, livres) => n === livres.length ? livres.slice() : Array(n).fill(null);
    return { abertos: abertos.concat(presumidos(nEntre, livresEntre)), pagaram: pagaram.concat(presumidos(nDepois, livresDepois)) };
  }

  // vs 3-bet em que você PAGOU o open e o 3-bet veio de trás (o squeeze em cima do seu call, 20/11/2026): os Villains
  // da planilha trazem quem abriu, a cadeira antes de você (no vs 3-bet quem fala antes de você e não abriu largou). Se
  // ele pagou o squeeze está no pote e a lista tem os n−1 de sempre; se largou, é a cadeira a mais.
  // → { abridor, noPote }: de quem era o open que você pagou (null = o open foi seu) e quem está no pote além do Vilão.
  function separarAbridor(acao, hero, n, lista) {
    const l = ordenar(lista);
    const iH = MESA.indexOf(hero);
    const abridor = acao === 'vs_3Bet' && iH >= 0 ? (l.find(p => MESA.indexOf(p) < iH) || null) : null;
    if (!abridor) return { abridor: null, noPote: l };
    return { abridor, noPote: l.length > Math.max(0, (parseInt(n, 10) || 1) - 1) ? l.filter(p => p !== abridor) : l };
  }

  // Você em posição no pós-flop = age depois de todos que seguem na mão. Multiway, quem fica no meio é
  // OOP (convenção da planilha, medida nas 593 decisões MW do F_SRP em 12/10/2026).
  function heroiIP(hero, viloes) {
    const i = ORDEM_POS.indexOf(hero);
    const lista = (viloes || []).filter(p => ORDEM_POS.includes(p) && p !== hero);
    return i >= 0 && lista.length > 0 && lista.every(p => ORDEM_POS.indexOf(p) < i);
  }

  global.ViloesMao = { MESA, ORDEM_POS, RAISES_ANTES, ordenar, canonico, universo, combinacoes, listaValida, marcaveis, unicaLista, papeisNoAllin, papeisNo3Bet, separarAbridor, heroiIP };
})(typeof window !== 'undefined' ? window : globalThis);

// Ponte CommonJS pro transform.js e os testes em node.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).ViloesMao;
}
