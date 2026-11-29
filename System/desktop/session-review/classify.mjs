// Classifica cada mão parseada nos pontos de decisão do herói e monta os dados
// visuais: a tira de mesa (posições × ação/size, estilo GTO Wizard) e a linha de
// aposta de cada rua com todos os valores em big blinds. Puro.
//
// Regra de inclusão (pedido do Lucas): estuda-se/pontua-se tudo, INCLUSIVE o RFI
// (open ou fold em pote não-aberto) — ele quer a nota do pré-flop também, não só do pós.
// RFI resolve em banda alta (EXATO), então pontua de verdade: confirma o open certo e
// pega o open perdido (fold de mão que o solver abre). Fold enfrentando bet/raise (pré
// ou pós) entra. Limps entram, mas flagados off-tree (vão pra camada de exploit).

const NOMES_RANK = { A: 'A', K: 'K', Q: 'Q', J: 'J', T: 'T' };

// Ordem de mesa (UTG à esquerda, BB à direita), como um grid de posições.
const ORDEM_POS = { 'UTG-3': -3, 'UTG-2': -2, 'UTG-1': -1, UTG: 0, 'UTG+1': 1, 'UTG+2': 2, LJ: 3, HJ: 4, CO: 5, BTN: 6, SB: 7, BB: 8, '?': 99 };

function _notacao(cartas) {
  if (cartas.length !== 2) return cartas.join('');
  const ordem = '23456789TJQKA';
  let [a, b] = cartas;
  if (ordem.indexOf(a[0]) < ordem.indexOf(b[0])) [a, b] = [b, a];
  if (a[0] === b[0]) return a[0] + b[0];
  return a[0] + b[0] + (a[1] === b[1] ? 's' : 'o');
}

// Chips -> big blinds, sem casa decimal supérflua (2, 2.1, 49.8).
function _bb(chips, bb) {
  const v = Math.round((chips / bb) * 10) / 10;
  return String(v);
}

// Formata uma ação num rótulo curto com valor em bb + a "cor" (kind) da ação.
function _fmtAcao(a, bb) {
  switch (a.tipo) {
    case 'fold':  return { txt: 'Fold', kind: 'fold' };
    case 'check': return { txt: 'Check', kind: 'check' };
    case 'call':  return { txt: `Call ${_bb(a.valor, bb)}`, kind: 'call' };
    case 'bet':   return { txt: `${a.allin ? 'Allin' : 'Bet'} ${_bb(a.valor, bb)}`, kind: a.allin ? 'allin' : 'bet' };
    case 'raise': return { txt: `${a.allin ? 'Allin' : 'Raise'} ${_bb(a.valor, bb)}`, kind: a.allin ? 'allin' : 'raise' };
    default:      return { txt: a.tipo, kind: 'check' };
  }
}

// Descritor leve do board (orientação; não é a taxonomia do engine).
function _descreverBoard(cards) {
  if (cards.length < 3) return '';
  const suits = cards.map(c => c[1]);
  const partes = [];
  if (cards.length === 3) {
    const d = new Set(suits).size;
    partes.push(d === 1 ? 'monotone' : d === 2 ? 'two-tone' : 'rainbow');
  } else {
    const mx = Math.max(...[...new Set(suits)].map(s => suits.filter(x => x === s).length));
    if (mx >= 3) partes.push(`${mx} do mesmo naipe`);
  }
  const ranks = cards.map(c => c[0]);
  if (new Set(ranks).size < ranks.length) partes.push('pareado');
  const ord = '23456789TJQKA';
  const alto = ranks.slice().sort((a, b) => ord.indexOf(b) - ord.indexOf(a))[0];
  partes.unshift(`${NOMES_RANK[alto] || alto}-alto`);
  return partes.join(', ');
}

const TAB_POSTFLOP = {
  FLOP:  { LIMP: 'F_LIMP', SRP: 'F_SRP', RR: 'F_RR' },
  TURN:  { LIMP: 'T_CHECK', SRP: 'T_SRP', RR: 'T_RR' },
  RIVER: { LIMP: 'R_CHECK', SRP: 'R_SRP', RR: 'R_RR' },
};
const RUA_PT = { FLOP: 'flop', TURN: 'turn', RIVER: 'river' };
const VERBO = { bet: 'aposta', raise: 'raise', call: 'call', check: 'check', fold: 'fold' };

function _contextoPreflop(pre, heroi) {
  let raises = 0, limpers = 0, callersAposRaise = 0, ultimoRaiser = null;
  const idxHero = pre.findIndex(a => a.actor === heroi);
  for (let i = 0; i < (idxHero < 0 ? pre.length : idxHero); i++) {
    const a = pre[i];
    if (a.tipo === 'raise') { raises++; ultimoRaiser = a.actor; }
    else if (a.tipo === 'call') { if (raises === 0) limpers++; else callersAposRaise++; }
  }
  return { raises, limpers, callersAposRaise, ultimoRaiser, idxHero };
}

function _agressorPreflop(pre) {
  let u = null;
  for (const a of pre) if (a.tipo === 'raise') u = a.actor;
  return u;
}

function _acaoRelevante(acoes, heroi) {
  const doHero = acoes.filter(a => a.actor === heroi);
  for (let i = doHero.length - 1; i >= 0; i--) {
    if (['bet', 'raise', 'call', 'fold'].includes(doHero[i].tipo)) return doHero[i];
  }
  return null;
}

function classificarMao(hand) {
  const seatDe = {};
  for (const [seat, j] of Object.entries(hand.jogadores)) seatDe[j.nome] = +seat;
  const posDe = nome => hand.posicoes[seatDe[nome]] || '?';
  const heroi = hand.heroi;
  const heroPos = hand.posicoes[hand.heroiSeat] || '?';
  const bb = hand.bb;
  const heroBB = +(hand.jogadores[hand.heroiSeat].fichas / bb).toFixed(0);
  const mao = _notacao(hand.heroiCartas);
  const pre = hand.ruas.PREFLOP;

  // --- Tira de mesa: cada posição com stack e as ações preflop (com size) ---
  const acoesPre = {};
  for (const a of pre) (acoesPre[a.actor] ||= []).push(a);
  const mesa = Object.entries(hand.jogadores).map(([seat, j]) => ({
    pos: hand.posicoes[+seat] || '?',
    stackBB: _bb(j.fichas, bb),
    hero: +seat === hand.heroiSeat,
    acts: (acoesPre[j.nome] || []).map(a => _fmtAcao(a, bb)),
  })).sort((x, y) => (ORDEM_POS[x.pos] ?? 50) - (ORDEM_POS[y.pos] ?? 50));

  // --- Contexto de pote/agressor ---
  const totalRaises = pre.filter(a => a.tipo === 'raise').length;
  const potType = totalRaises === 0 ? 'LIMP' : totalRaises === 1 ? 'SRP' : 'RR';
  const multiway = hand.jogadoresNoFlop >= 3;
  const heroEhPFR = _agressorPreflop(pre) === heroi;
  const foldPre = new Set(pre.filter(a => a.tipo === 'fold').map(a => a.actor));
  const viramFlop = Object.values(hand.jogadores).map(j => j.nome).filter(n => !foldPre.has(n));
  const vilaoHU = (!multiway && viramFlop.length === 2) ? viramFlop.find(n => n !== heroi) : null;

  const nos = [];
  const ctx = _contextoPreflop(pre, heroi);
  const acaoHeroPre = ctx.idxHero >= 0 ? pre[ctx.idxHero] : null;

  const linhaDaRua = acoes => acoes.map(a => ({ pos: posDe(a.actor), hero: a.actor === heroi, ..._fmtAcao(a, bb) }));

  // --- Nó preflop (RFI/unopened é excluído: já estudado) ---
  if (acaoHeroPre) {
    let tab, cena, incluir = false, off = null;
    if (ctx.raises === 0 && ctx.limpers === 0) {
      tab = 'RFI'; incluir = true; // pote não-aberto: pontua o open/fold do herói (RFI)
      const v = acaoHeroPre.tipo === 'raise' ? 'open' : acaoHeroPre.tipo === 'fold' ? 'fold' : VERBO[acaoHeroPre.tipo];
      cena = `RFI · ${v} · ${heroPos}`;
    } else if (ctx.raises === 0 && ctx.limpers >= 1) {
      tab = 'vs_Limp'; incluir = true;
      off = { flag: true, reason: 'pote limpado (fora da árvore GTO)' };
      const v = acaoHeroPre.tipo === 'raise' ? 'iso sobre' : acaoHeroPre.tipo === 'fold' ? 'fold vs' : 'entra atrás de';
      cena = `vs Limp · ${v} ${ctx.limpers} limp(s)`;
    } else if (ctx.raises === 1) {
      const sq = ctx.callersAposRaise >= 1;
      tab = sq ? 'vs_Squeeze' : 'vs_Open'; incluir = true;
      const abre = ctx.ultimoRaiser ? posDe(ctx.ultimoRaiser) : '?';
      cena = sq ? `vs Squeeze · open de ${abre} + ${ctx.callersAposRaise} call(s)`
                : `vs Open · ${VERBO[acaoHeroPre.tipo]} vs open de ${abre}`;
    } else {
      tab = ctx.raises === 2 ? 'vs_RR' : 'vs_RRR'; incluir = true;
      cena = `${ctx.raises === 2 ? '3bet pot' : '4bet pot'} · ${VERBO[acaoHeroPre.tipo]}`;
    }
    if (incluir) {
      nos.push({
        street: 'PREFLOP', tab, potType: null, offTree: off,
        board: [], betLine: linhaDaRua(pre),
        heroAcao: _fmtAcao(acaoHeroPre, bb).txt, heroKind: acaoHeroPre.tipo, cena,
      });
    }
  }

  // --- Nós postflop ---
  for (const rua of ['FLOP', 'TURN', 'RIVER']) {
    const acoes = hand.ruas[rua];
    if (!acoes.length) continue;
    const rel = _acaoRelevante(acoes, heroi);
    if (!rel) continue;
    const nBoard = rua === 'FLOP' ? 3 : rua === 'TURN' ? 4 : 5;
    const board = hand.board.slice(0, nBoard);
    const tab = TAB_POSTFLOP[rua][potType];
    const contraQuem = multiway ? `multiway (${hand.jogadoresNoFlop}-way)` : vilaoHU ? `vs ${posDe(vilaoHU)}` : 'HU';
    const papel = potType === 'SRP' && !multiway ? (heroEhPFR ? ' (agressor)' : ' (defesa)') : '';
    const potTxt = potType === 'LIMP' ? 'Limpado' : potType === 'RR' ? '3bet+ pot' : 'SRP';
    let off = null;
    if (potType === 'LIMP') off = { flag: true, reason: 'pote limpado (fora da árvore GTO)' };
    else if (multiway) off = { flag: true, reason: `multiway ${hand.jogadoresNoFlop}-way (GTO Wizard resolve HU)` };
    nos.push({
      street: rua, tab, potType, offTree: off,
      board, boardDesc: _descreverBoard(board), betLine: linhaDaRua(acoes),
      heroAcao: _fmtAcao(rel, bb).txt, heroKind: rel.tipo, cena: `${potTxt}${papel} · ${heroPos} ${contraQuem}`,
    });
  }

  return { id: hand.id, nivel: hand.nivel, heroPos, mao, cartas: hand.heroiCartas, bb: heroBB, busted: hand.heroiBusted, heroEhPFR, multiway, mesa, nos };
}

function classificarSessao(hands) {
  return hands.map(classificarMao);
}

export { classificarSessao, classificarMao, _notacao, _bb };
