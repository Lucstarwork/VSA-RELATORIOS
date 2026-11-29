// desktop/public/pot-engine.js
// Contabilidade do pote e identificação do tipo de pote. Premissa do jogo: o hero segue 100% a
// ação que o painel EXIBE (tipo + sizing em BB, a mesma do destaque — inclusive a sorteada pelo
// RNG num spot misto), então o lado dele é sempre conhecido; avançar de rua É o sinal de que a
// ação fechou (quem ficou, pagou). O que o motor não tem como saber é a aposta do vilão (campo
// Bet Vilão) e quem mais entrou num pote multiway.
//
// O pré-flop é modelado como mesa: cada jogador com o quanto já pôs (blinds, limps, raises) mais
// os antes de todo mundo. Quem continua para o flop iguala o nível final; quem desiste deixa o
// que pôs como dinheiro morto. Assim blinds, antes, limpers e callers entram sem caso especial.
//
// Toda estimativa devolve { pot, estimado, motivo, ... }: 'estimado' liga o alerta vermelho só
// quando a conta encosta numa suposição de verdade. Linha padrão (open + BB paga, 3bet + paga,
// rua HU com aposta conhecida) deriva exata e fica no verde.
//
// Só main-thread — o worker não mexe em pote, então não há cópia byte-a-byte.

(function (global) {
  'use strict';

  // Apostas obrigatórias, em BB.
  const SB = 0.5;
  const BB = 1.0;
  // Soma dos antes da mesa inteira. Medido em 142 mãos reais (PokerStars, set/2026): ante de
  // 0.12–0.16 BB por jogador × 7–8 pagantes → média 1.10 BB, mediana 1.12. Entra em todo pote,
  // inclusive o de quem foldou.
  const ANTE = 1.1;
  // Tamanhos de mesa quando o real não é conhecido (aposta do vilão não digitada, raise anterior
  // de quem já saiu da mão). Moda da POKER.xlsx e das mãos reais: open 2.0 BB (RFI "2,00x"),
  // 3bet ~3.5x o open (vs_Open), 4bet ~2.1x o 3bet (vs_RR).
  const OPEN_PADRAO = 2.0;
  const MULT_3BET = 3.5;
  const MULT_4BET = 2.1;

  // Raises que já aconteceram quando o hero decide, por nó pré-flop. Somado ao raise do próprio
  // hero dá o tipo de pote do flop. vs_All-in é tratado à parte (pote de all-in).
  const RAISES_NO = {
    Unopened: 0, vs_Limp: 0,
    vs_Raise: 1, Squeeze_Opp: 1,
    vs_3Bet: 2, vs_Raise_and_3Bet: 2,
    vs_4Bet: 3, vs_Raise_and_4Bet: 3,
    vs_5Bet: 4, vs_Raise_and_5Bet: 4
  };

  // Nós em que o seu raise já está no pote quando você decide (o open que levou 3bet, o 3bet que levou
  // 4bet): é o campo Minha Bet do pré. Nos frios (vs_Raise_and_*) você ainda não pôs nada voluntário.
  const ACOES_MINHA_BET_PRE = ['vs_3Bet', 'vs_4Bet', 'vs_5Bet'];

  function num(v) {
    const n = parseFloat(String(v == null ? '' : v).replace(',', '.'));
    return isFinite(n) ? n : 0;
  }

  function round1(v) {
    return Math.round(v * 10) / 10;
  }

  function blindDe(pos) {
    return pos === 'SB' ? SB : (pos === 'BB' ? BB : 0);
  }

  const ORDEM_PRE = ['UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];

  function agiuDepois(pos, ref) {
    const i = ORDEM_PRE.indexOf(pos);
    const j = ORDEM_PRE.indexOf(ref);
    return i >= 0 && j >= 0 && i > j;
  }

  // Ação do hero como o painel exibiu: { tipo, bb, allin } — tipo cru do DB/REDE (case livre:
  // 'RAISE', 'Bet', 'Call', 'Limp', 'All-in'...), bb = sizing absoluto exibido (null quando o
  // painel não mostra número), allin = o sizing foi clampado em "(ALL-IN)".
  // → { modo: 'agride'|'passa'|'desiste'|'nenhuma', nivel, allin }. nivel = aposta/raise-to em
  // BB; 0 num all-in sem número (quem chama resolve pelo stack).
  function lerAcaoHeroi(acao) {
    if (!acao || !acao.tipo) return { modo: 'nenhuma', nivel: 0, allin: false };
    const t = String(acao.tipo).toUpperCase();
    const bb = num(acao.bb);
    if (acao.allin || /ALL-?IN|SHOVE/.test(t)) return { modo: 'agride', nivel: bb, allin: true };
    if (/RAISE|BET/.test(t)) {
      return bb > 0 ? { modo: 'agride', nivel: bb, allin: false } : { modo: 'nenhuma', nivel: 0, allin: false };
    }
    if (/FOLD/.test(t)) return { modo: 'desiste', nivel: 0, allin: false };
    return { modo: 'passa', nivel: 0, allin: false }; // Call / Check / Limp
  }

  // Minha Bet do pré pelo que o painel exibiu no nó anterior da sequência: o seu raise de lá só é o
  // que está no pote agora se, somado ao re-raise do vilão, ele leva ao nó atual (open em Unopened →
  // vs_3Bet; 3bet em vs_Raise → vs_4Bet). Fora disso devolve 0: o pote segue a estimativa de mesa.
  //   acao:    nó atual (selectedAcao)
  //   exibida: { tipo, bb, allin, no } — a ação exibida no pré e o nó em que foi exibida
  function minhaBetPre(acao, exibida) {
    if (ACOES_MINHA_BET_PRE.indexOf(acao) < 0 || !exibida) return 0;
    const heroi = lerAcaoHeroi(exibida);
    if (heroi.modo !== 'agride' || heroi.allin || !(heroi.nivel > 0)) return 0;
    const antes = RAISES_NO[exibida.no];
    return antes != null && antes + 2 === RAISES_NO[acao] ? heroi.nivel : 0;
  }

  // O hero seguiu na mão sem uma ação utilizável (fold exibido, ou nada exibido): supõe o mínimo
  // pra ter continuado — open padrão num pote ainda fechado, call/check com ação na frente.
  function modoEfetivo(acao, heroi) {
    if (heroi.modo === 'agride' || heroi.modo === 'passa') return heroi;
    if (acao === 'Unopened') return { modo: 'agride', nivel: OPEN_PADRAO, allin: false };
    return { modo: 'passa', nivel: 0, allin: false };
  }

  // Mesa antes da decisão do hero: quanto cada um já pôs (antes fora — entram no total). Os vilões extras
  // (limpers/callers além do principal) sentam nas cadeiras marcadas na grade (o.callers, os Villains);
  // sem elas, ficam sem posição e fora dos blinds. Blind que não é do hero nem de um vilão entra com o
  // blind postado; o SB/BB que pagou não conta duas vezes.
  // Flags do que foi suposto: semAposta (Bet Vilão vazio), allin (vilão all-in), estimativa
  // (tamanho de quem já saiu da mão).
  function montarMesaPre(o) {
    const acao = String(o.acao || 'Unopened');
    const qtd = Math.max(0, Math.floor(num(o.qtd)));
    const heroPos = o.heroPos || '-';
    // Unopened não tem vilão ainda: o selectedInimigo pode estar velho (a UI não o limpa em toda
    // troca), e um 'SB'/'BB' velho sumiria com o blind da conta.
    const vPos = (acao !== 'Unopened' && o.villainPos && o.villainPos !== '-') ? o.villainPos : null;
    const vBet = num(o.villainBet);
    const stack = num(o.stack);
    // Minha Bet (só nos nós de ACOES_MINHA_BET_PRE): o seu raise real substitui a proporção de mesa.
    const heroBet = num(o.heroBet);

    let semAposta = false;
    let allin = false;
    let estimativa = '';
    const heroi = { pos: heroPos, pus: blindDe(heroPos) };
    const viloes = [];
    const aposta = (padrao) => {
      if (vBet > 0) return vBet;
      semAposta = true;
      return padrao;
    };
    const callers = (o.callers || []).filter((p) => p && p !== '-' && p !== heroPos && p !== vPos);
    const principal = (pus) => viloes.push({ pos: vPos, pus: Math.max(pus, blindDe(vPos)), voluntario: true });
    let proxCaller = 0; // os callers marcados entram na ordem, um por vilão extra
    const extras = (n, pus) => {
      for (let i = 0; i < n; i++) {
        const pos = callers[proxCaller++] || null;
        viloes.push({ pos, pus: Math.max(pus, blindDe(pos)), voluntario: true });
      }
    };

    switch (acao) {
      case 'Unopened':
        break;
      case 'vs_Limp':
        principal(BB);
        extras(qtd - 1, BB);
        break;
      case 'vs_Raise':
        principal(aposta(OPEN_PADRAO));
        // Raise de quem age depois de você no pré só existe se você limpou: é o isolamento do seu
        // limp, e o seu 1 BB já está no pote (SB completou, ou limp de qualquer posição).
        if (agiuDepois(vPos, heroPos)) heroi.pus = BB;
        break;
      case 'Squeeze_Opp': {
        const r = aposta(OPEN_PADRAO);
        principal(r);
        extras(qtd - 1, r);
        break;
      }
      case 'vs_3Bet': {
        // Seu open ficou no pote. Quem mais está nele (ViloesMao.papeisNo3Bet): o flat do seu open, entre você e o
        // Vilão, pôs o open; quem fala depois do Vilão já pagou o 3-bet. Até 26/10/2026 todo caller entrava com o open:
        // o BB que pagou o all-in de 45 do SB contra o seu open do BTN deixava o pote em 50,3 em vez de 93,2.
        heroi.pus = Math.max(heroi.pus, heroBet > 0 ? heroBet : OPEN_PADRAO);
        const tres = aposta(OPEN_PADRAO * MULT_3BET);
        principal(tres);
        const papeis = (global.ViloesMao || require('./viloes-mao.js')).papeisNo3Bet(heroPos, vPos, qtd, callers);
        for (const pos of papeis.abertos) viloes.push({ pos, pus: Math.max(heroi.pus, blindDe(pos)), voluntario: true });
        for (const pos of papeis.pagaram) viloes.push({ pos, pus: tres, voluntario: true });
        // Squeeze em cima do seu call (o.abridor = de quem era o open que você pagou): se ele largou, o open dele (o
        // mesmo que você pagou) fica no pote como dinheiro morto. Se pagou o squeeze, já está nos callers.
        const abr = o.abridor;
        if (abr && abr !== vPos && abr !== heroPos && callers.indexOf(abr) < 0) viloes.push({ pos: abr, pus: Math.max(heroi.pus, blindDe(abr)), voluntario: false });
        break;
      }
      case 'vs_4Bet':
      case 'vs_5Bet': {
        const f = aposta(acao === 'vs_4Bet' ? OPEN_PADRAO * MULT_3BET * MULT_4BET : stack);
        heroi.pus = Math.max(heroi.pus, heroBet > 0 ? heroBet : f / MULT_4BET); // seu raise anterior (ou a proporção de mesa)
        principal(f);
        extras(qtd - 1, heroi.pus);
        break;
      }
      case 'vs_Raise_and_3Bet': {
        // O Vilão Original deu o 3-bet (regra do Lucas, 14/10/2026); o open veio do primeiro Villains marcado,
        // que fala antes dele. Quem mais está no pote pagou o open se fala antes do 3-bettor, ou já pagou o
        // 3-bet se fala depois dele. Quem iguala o 3-bet é quem segue pro flop se você pagar.
        const tres = aposta(OPEN_PADRAO * MULT_3BET);
        principal(tres);
        for (let i = 0; i < qtd - 1; i++) {
          const pos = callers[proxCaller++] || null;
          const pagouTres = i > 0 && pos && agiuDepois(pos, vPos);
          viloes.push({ pos, pus: Math.max(pagouTres ? tres : OPEN_PADRAO, blindDe(pos)), voluntario: true });
        }
        estimativa = 'open anterior estimado';
        break;
      }
      case 'vs_Raise_and_4Bet':
      case 'vs_Raise_and_5Bet': {
        // O Vilão deu o último raise; o primeiro Villains abriu e os outros puseram o raise de antes (estimado).
        const f = aposta(acao === 'vs_Raise_and_4Bet' ? OPEN_PADRAO * MULT_3BET * MULT_4BET : stack);
        principal(f);
        extras(Math.min(1, qtd - 1), OPEN_PADRAO);
        extras(qtd - 2, f / MULT_4BET);
        estimativa = 'raise anterior estimado';
        break;
      }
      case 'vs_All-in': {
        const shove = vBet > 0 ? vBet : stack;
        principal(shove);
        allin = true;
        if (heroPos === 'SB' && vPos === 'BB' && qtd >= 2) {
          // Limp antes + SB completa (1 BB) + BB shova + limper(s) pagam o shove (ex.: MAO_AJ).
          heroi.pus = Math.max(heroi.pus, BB);
          extras(qtd - 1, shove);
          break;
        }
        if (!vPos || agiuDepois(vPos, heroPos)) { extras(qtd - 1, OPEN_PADRAO); break; } // reshove em cima do seu open
        // All-in que abre o pote: o limper deixou 1bb (e ainda fala depois de você); quem pagou, o shove inteiro.
        // Até 24/10/2026 os dois entravam com 2bb: o limper ganhava 1bb a mais e o caller ficava sem o shove que pagou.
        const papeis = (global.ViloesMao || require('./viloes-mao.js')).papeisNoAllin(heroPos, vPos, qtd, callers);
        for (const pos of papeis.limpers) viloes.push({ pos, pus: BB, voluntario: true });
        for (const pos of papeis.callers) viloes.push({ pos, pus: shove, voluntario: true });
        break;
      }
      default:
        principal(aposta(OPEN_PADRAO));
        estimativa = 'linha pré-flop sem modelo';
    }

    ['SB', 'BB'].forEach((pos) => {
      if (heroPos !== pos && !viloes.some((j) => j.pos === pos)) viloes.push({ pos, pus: blindDe(pos), voluntario: false });
    });

    return { acao, heroi, viloes, stack, semAposta, allin, estimativa };
  }

  function somaPus(lista) {
    return lista.reduce((s, j) => s + j.pus, 0);
  }

  // Pote ANTES da decisão do hero (o que está na mesa agora) e quanto falta pra ele pagar.
  // Pra exibição/pot odds no pré-flop; o carry pro flop é estimarPotePreFlop.
  function potePreFlop(o) {
    const mesa = montarMesaPre(o || {});
    const pot = ANTE + mesa.heroi.pus + somaPus(mesa.viloes);
    const nivel = Math.max(mesa.heroi.pus, ...mesa.viloes.map((j) => j.pus));
    // "Falta pagar" só existe contra aposta de verdade: blind não é aposta a pagar no RFI/limp.
    const encaraAposta = (RAISES_NO[mesa.acao] || 0) > 0 || mesa.acao === 'vs_All-in';
    let paraPagar = encaraAposta ? Math.max(0, nivel - mesa.heroi.pus) : 0;
    if (mesa.stack > 0) paraPagar = Math.min(paraPagar, Math.max(0, mesa.stack - mesa.heroi.pus));
    return { pot: round1(pot), paraPagar: round1(paraPagar) };
  }

  // Pote e preço do call numa rua pós-flop (exibição e pot odds). Enfrentando raise, a Minha Bet já
  // está no meio e você só paga a diferença. Aposta maior que o que você tem atrás só vale até onde
  // você cobre: o excesso volta pro vilão (o Vilão Shove põe o stack inteiro do campo e inflava o
  // preço). Teto = o stack efetivo da física, que já é a estimativa do app pro que sobra atrás.
  //   potInicial: pote no início da rua; heroBet: Minha Bet na rua; villainBet: aposta total do vilão
  //   stackEfetivo: o que você tinha atrás no início da rua (0 = desconhecido, sem teto)
  function potePosFlop(o) {
    o = o || {};
    const potInicial = num(o.potInicial);
    const heroBet = num(o.heroBet);
    const stackEf = num(o.stackEfetivo);
    let bet = num(o.villainBet);
    if (stackEf > 0) bet = Math.min(bet, Math.max(stackEf, heroBet));
    return { pot: potInicial + heroBet + bet, paraPagar: Math.max(0, bet - heroBet) };
  }

  // Pote que carrega para o flop depois da ação do hero (a exibida) e do fechamento da rua.
  //   o.acao / o.qtd / o.heroPos / o.villainPos / o.villainBet / o.stack / o.callers: estado do pré-flop
  //   o.heroAcao:  { tipo, bb, allin } — o que o painel mostrou no pré-flop
  //   o.multiway:  pote multiway marcado no flop (garante >= 3 jogadores)
  //   o.nViloes:   quantos vilões você marcou na mão no flop (multiway): o pote conta exatamente eles
  //   o.chamador:  posição do vilão escolhida no flop — quem pagou o SEU raise (só vale quando o
  //                hero foi o último agressor; senão quem continua já é conhecido)
  // Hero agride: 1 caller (o vilão principal; no Unopened, o BB), o resto desiste. Hero passa:
  // continua todo mundo que já está no nível (o raiser, os callers, o BB com a opção no limp).
  // → também `posicoes`: as cadeiras conhecidas de quem continua (ponto de partida dos Villains do MW).
  function estimarPotePreFlop(o) {
    o = o || {};
    const mesa = montarMesaPre(o);
    const lido = lerAcaoHeroi(o.heroAcao);
    const heroi = modoEfetivo(mesa.acao, lido);
    const stack = mesa.stack;

    const viloes = mesa.viloes.map((j) => Object.assign({}, j));
    let nivel;
    let continuam; // vilões que continuam (o hero sempre continua)
    let umCallerSuposto = false;
    let sbPodeTerCompletado = false;

    if (heroi.modo === 'agride') {
      nivel = heroi.nivel > 0 ? heroi.nivel : stack;
      let chamador = null;
      if (o.chamador && o.chamador !== '-' && o.chamador !== mesa.heroi.pos) {
        chamador = viloes.find((j) => j.pos === o.chamador);
        if (!chamador) { chamador = { pos: o.chamador, pus: 0, voluntario: true }; viloes.push(chamador); }
      } else {
        chamador = viloes.find((j) => j.voluntario) || viloes.find((j) => j.pos === 'BB') || viloes[0];
      }
      continuam = chamador ? [chamador] : [];
      umCallerSuposto = viloes.some((j) => j.voluntario && j !== chamador);
    } else {
      // Limp do Unopened sobe o nível pra 1 BB (o SB completa).
      nivel = Math.max(mesa.heroi.pus, BB, ...viloes.map((j) => j.pus));
      continuam = viloes.filter((j) => j.pus >= nivel - 1e-9);
      sbPodeTerCompletado = nivel <= BB + 1e-9 && viloes.some((j) => j.pos === 'SB' && !j.voluntario);
    }
    if (stack > 0) nivel = Math.min(nivel, stack);

    // MW marcado no flop: garante 3+ na mão (ou exatamente os vilões que você marcou). Entra quem já
    // tinha mais dinheiro no pote (mais comprometido); sem ninguém de fora, um jogador novo. Marcou menos
    // do que o modelo supôs: sai quem menos pôs (folda e deixa o que pôs como dinheiro morto).
    if (o.multiway) {
      const alvo = Math.max(2, Math.floor(num(o.nViloes)) || 2);
      const fora = viloes.filter((j) => continuam.indexOf(j) < 0).sort((a, b) => b.pus - a.pus);
      while (continuam.length < alvo) {
        const extra = fora.shift() || { pos: null, pus: 0, voluntario: true };
        if (viloes.indexOf(extra) < 0) viloes.push(extra);
        continuam.push(extra);
      }
      // Ordem estável: no empate fica quem veio antes (o vilão principal é o primeiro da mesa).
      if (o.nViloes && continuam.length > alvo) continuam = continuam.slice().sort((a, b) => b.pus - a.pus).slice(0, alvo);
    }

    const mortos = viloes.filter((j) => continuam.indexOf(j) < 0);
    const jogadores = 1 + continuam.length;
    const pot = ANTE + jogadores * nivel + somaPus(mortos);

    // Stack atrás no flop. O STACK digitado já vem sem o ante e sem o blind obrigatório (o número da mesa, a
    // mesma regra do stackEfBB do parse_hh), então do pré só sai o que você pôs além do blind: o BB que paga
    // open de 2 perde 1. Nível no teto do stack = all-in (seu, ou pagando o shove que te cobre).
    const blind = blindDe(mesa.heroi.pos);
    const atras = stack > 0 ? (lido.allin || nivel >= stack - 1e-9 ? 0 : round1(Math.max(0, stack + blind - nivel))) : null;
    // O que você já tinha no pote além do blind (o open que levou 3-bet): é o que um fold perde.
    const noMeio = round1(Math.max(0, mesa.heroi.pus - blind));
    // Só a sua parte entra aqui: a aposta do vilão só pesa quando você pagou (no raise vale o seu número).
    let motivoAtras = '';
    if (lido.modo === 'desiste') motivoAtras = 'recomendação era fold — supus que você seguiu na mão';
    else if (lido.modo === 'nenhuma') motivoAtras = 'sem recomendação exibida no pré — supus ' + (heroi.modo === 'agride' ? 'open padrão' : 'call');
    else if (heroi.modo === 'passa' && mesa.semAposta) motivoAtras = 'aposta do vilão não informada';

    // Motivo exibido = o primeiro da lista: primeiro o que você corrige na hora (Bet Vilão),
    // depois as suposições que mais mexem no pote.
    const avisos = [];
    if (mesa.semAposta) avisos.push('aposta do vilão não informada');
    if (lido.allin || mesa.allin) avisos.push('all-in — pote supõe stacks iguais');
    if (lido.modo === 'desiste') avisos.push('recomendação era fold — supus que você seguiu na mão');
    else if (lido.modo === 'nenhuma') avisos.push('sem recomendação exibida no pré — supus ' + (heroi.modo === 'agride' ? 'open padrão' : 'call'));
    if (jogadores >= 3) avisos.push('pote multiway (' + jogadores + ' jogadores) — confere os callers');
    if (umCallerSuposto) avisos.push('supus 1 caller do seu raise');
    if (mesa.estimativa) avisos.push(mesa.estimativa);
    if (sbPodeTerCompletado) avisos.push('SB pode ter completado');

    return {
      pot: round1(pot),
      jogadores,
      nivel: round1(nivel),
      estimado: avisos.length > 0,
      motivo: avisos[0] || '',
      posicoes: continuam.map((j) => j.pos).filter((p) => p && p !== '-'),
      atras,
      noMeio,
      atrasEstimado: motivoAtras !== '',
      motivoAtras
    };
  }

  // Tipo de pote e papel do hero no flop pelo que ACONTECEU no pré: raises do nó + o raise do
  // próprio hero (ação exibida). 0 = LIMP/NEUTRO; 1 = SRP; 2 = 3BET; 3 = 4BET; 4+ = 5BET. Quem
  // deu o último raise é o AGRESSOR. Ex.: vs_Raise + 3bet do hero = 3BET/AGRESSOR; vs_Limp + iso
  // = SRP/AGRESSOR; overcall num squeeze = SRP/DEFENSOR.
  function classificarPotePre(acao, heroAcao) {
    acao = String(acao || 'Unopened');
    if (acao === 'vs_All-in') return { potType: '5BET', papel: 'DEFENSOR', memoryPFR: 'RR' };
    const heroi = modoEfetivo(acao, lerAcaoHeroi(heroAcao));
    const heroRaise = heroi.modo === 'agride';
    const raises = (RAISES_NO[acao] || 0) + (heroRaise ? 1 : 0);
    if (raises === 0) return { potType: 'LIMP', papel: 'NEUTRO', memoryPFR: 'LIMP' };
    return {
      potType: ['SRP', '3BET', '4BET'][raises - 1] || '5BET',
      papel: heroRaise ? 'AGRESSOR' : 'DEFENSOR',
      memoryPFR: raises === 1 ? 'SRP' : 'RR'
    };
  }

  // Tipo de pote e papel da rua seguinte pelo que fechou a rua de trás. No turn e no river o "pote"
  // da base é a ação da rua anterior (o pré fica no memoryPFR): CHECK = passou em check, SRP = uma
  // agressão paga, 3BET = aposta + raise, 4BET = + re-raise. Ex.: TURN pot=SRP pfr=LIMP = flop com
  // aposta paga num pote limpado. O papel é de quem deu a última agressão; check-check = NEUTRO.
  // Avançar = a rua fechou, então aposta na frente com fold exibido (ou nada exibido) vira call.
  // Agressão sai do TIPO exibido, não do sizing (BET sem número continua sendo aposta).
  //   acaoVilao: id da Ação Até Mim ('No_Action', 'PFR_Check', 'FC_Bet', 'PFC_3bet', 'TR_Allin'...)
  //   heroAcao:  { tipo, bb, allin } exibido na rua (null se nada)
  // → { potType, papel }, ou null num all-in (não há decisão na rua seguinte).
  function classificarRua(acaoVilao, heroAcao) {
    const a = String(acaoVilao || 'No_Action');
    const t = String((heroAcao && heroAcao.tipo) || '').toUpperCase();
    if (/Allin$/i.test(a) || (heroAcao && heroAcao.allin) || /ALL-?IN|SHOVE/.test(t)) return null;
    const vilao = /4bet$/i.test(a) ? 3 : /3bet$/i.test(a) ? 2 : /bet$/i.test(a) ? 1 : 0;
    const heroAgride = /RAISE|BET/.test(t);
    const agressoes = vilao + (heroAgride ? 1 : 0);
    if (agressoes === 0) return { potType: 'CHECK', papel: 'NEUTRO' };
    return {
      potType: ['SRP', '3BET', '4BET'][agressoes - 1] || '5BET',
      papel: heroAgride ? 'AGRESSOR' : 'DEFENSOR'
    };
  }

  // Crescimento quando uma rua pós-flop fecha (você avançou = quem ficou igualou o nível). Nível
  // = o maior entre a sua ação exibida (bet/raise-to; all-in = o stack efetivo) e a aposta do
  // vilão; check-check não mexe. Cresce o nível vezes quem pagou (HU: você e ele), capado no stack
  // efetivo (all-in do vilão maior que o seu stack só vale até onde você cobre).
  //   potAtual:     pote no início da rua
  //   heroAcao:     { tipo, bb, allin } exibido nesta rua (null se não houve)
  //   villainBet:   aposta total do vilão nesta rua, em BB (0 se não houve)
  //   stackEfetivo: o que você tinha atrás no início da rua
  //   multiway:     pote multiway (postMultiway)
  //   jogadores:    quem igualou o nível, você incluído (multiway: você + os vilões que seguem na mão).
  //                 Quem largou na rua fica de fora (supõe que desistiu antes de pôr ficha nela).
  function crescerPoteRua(o) {
    o = o || {};
    const potAtual = num(o.potAtual);
    const villainBet = num(o.villainBet);
    const stackEf = num(o.stackEfetivo);
    const heroi = lerAcaoHeroi(o.heroAcao);
    const jogadores = Math.max(2, Math.floor(num(o.jogadores)) || 2);

    let nivelHeroi = 0;
    if (heroi.modo === 'agride') nivelHeroi = heroi.nivel > 0 ? heroi.nivel : stackEf;
    let nivel = Math.max(nivelHeroi, villainBet);
    if (stackEf > 0) nivel = Math.min(nivel, stackEf);
    const pot = potAtual + jogadores * nivel;

    let motivo = '';
    if (heroi.allin && nivel > 0) motivo = 'all-in — confere o pote';
    else if (o.multiway && nivel > 0) motivo = 'multiway — confere quem pagou a rua';
    else if (heroi.modo === 'desiste' && villainBet > 0) motivo = 'recomendação era fold — supus que você pagou';
    else if (heroi.modo === 'nenhuma') motivo = 'sem recomendação exibida na rua — supus ' + (villainBet > 0 ? 'call' : 'check');

    // Stack atrás na rua seguinte: o do início desta menos o nível que você igualou. Sem stack (0) não há conta.
    const atras = stackEf > 0 ? (heroi.allin || nivel >= stackEf - 1e-9 ? 0 : round1(stackEf - nivel)) : null;
    let motivoAtras = '';
    if (heroi.modo === 'desiste' && villainBet > 0) motivoAtras = 'recomendação era fold — supus que você pagou';
    else if (heroi.modo === 'nenhuma') motivoAtras = 'sem recomendação exibida na rua — supus ' + (villainBet > 0 ? 'call' : 'check');

    return { pot: round1(pot), nivel: round1(nivel), estimado: motivo !== '', motivo, atras, atrasEstimado: motivoAtras !== '', motivoAtras };
  }

  // Stack da próxima mão quando você aperta Nova Mão no meio desta rua (pedido do Lucas, 24/10/2026): o que
  // sobrou atrás se você perdeu a mão seguindo a ação exibida; ganhou, você ajusta no pré-flop da próxima.
  //   o.rua:          rua em que a mão acabou
  //   o.stack:        stack atrás no início da rua (no pré, o digitado)
  //   o.heroAcao:     { tipo, bb, allin } exibido na rua (null se nada)
  //   o.noMeio:       o que você já tinha posto na rua além do blind (Minha Bet; no pré, o open que levou 3-bet)
  //   o.atrasSePagar: o que sobra se a rua fechar com a ação exibida (estimarPotePreFlop / crescerPoteRua .atras)
  // Fold ou nenhuma ação: sai só o que já estava no meio. No pré, call e raise não mexem: a mão seguiria pro flop
  // ou ninguém pagou, e é aqui que você aperta Nova Mão pra recomeçar uma mão digitada errado. No pós, aposta ou
  // raise seu antes do river também volta: pago, a mão iria pra próxima rua. All-in: dobrou ou caiu, null = o
  // stack não muda sozinho e você digita o novo.
  function stackProximaMao(o) {
    o = o || {};
    const stack = num(o.stack);
    if (!(stack > 0)) return null;
    const heroi = lerAcaoHeroi(o.heroAcao);
    if (heroi.modo === 'desiste' || heroi.modo === 'nenhuma') return round1(Math.max(0, stack - num(o.noMeio)));
    if (heroi.allin) return null;
    if (o.rua === 'PREFLOP') return round1(stack);
    if (heroi.modo === 'agride' && o.rua !== 'RIVER') return round1(stack);
    const atras = o.atrasSePagar == null ? null : num(o.atrasSePagar);
    return atras != null && atras > 0 ? round1(atras) : null;
  }

  global.PotEngine = {
    ANTE, OPEN_PADRAO, ACOES_MINHA_BET_PRE,
    lerAcaoHeroi, minhaBetPre, potePreFlop, potePosFlop, estimarPotePreFlop, classificarPotePre, classificarRua, crescerPoteRua,
    stackProximaMao
  };
})(typeof window !== 'undefined' ? window : globalThis);
