// Lógica de auditoria (pura): mapeia um nó de decisão pré-flop pro spot do app,
// agrega as ações cruas do motor por tipo (igual a UI faz a "frequência master") e
// emite um veredito nas duas direções — qualidade do rec do Motor E desvio do herói.
// Anexa também a NOTA da jogada: bb de EV real quando é call/fold vs aposta (equity do
// seam), categórica herdando o veredito no resto. Ver [[project_nota_jogada]].

import { evLossCallFold, notaBB, notaCategorica } from './nota.mjs';

const TAB2ACAO = {
  RFI: 'Unopened', // pote não-aberto: o herói abre ou folda — pontua o pré-flop também
  vs_Limp: 'vs_Limp', vs_Open: 'vs_Raise', vs_Squeeze: 'Squeeze_Opp',
  vs_RR: 'vs_3Bet', vs_RRR: 'vs_4Bet',
};

// Bandas de alta confiança (combo/stack exatos). O resto é média/chute.
const BANDAS_ALTAS = new Set(['NO', 'ABSURDA', 'EXATO', 'PERFEITA', 'PRE_STACK']);

const _num = txt => { const m = String(txt).match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : null; };

// O hand history do Stars usa naipe EN (c=clubs, h=hearts, d=diamonds, s=spades). O parser
// de cartas do app é PT-BR-primeiro (C=Copas=♥, P=Paus=♣), então 'c' EN viraria Copas e toda
// carta de paus seria lida como copas — corrompendo a mão (87o vira 87s falso) e o board.
// Traduz pro glifo, que o app lê sem ambiguidade. Não toca no parser do app (fonte única).
const _GLYPH = { s: '♠', h: '♥', d: '♦', c: '♣' };
function _appCard(c) {
  if (!c || c.length < 2) return c;
  const glyph = _GLYPH[c.slice(-1).toLowerCase()];
  return glyph ? c.slice(0, -1) + glyph : c;
}
const _appCards = arr => (arr || []).map(_appCard);

// Família da ação, pra comparar herói × motor sem ruído de sizing.
function _familia(tipoOuType) {
  const t = String(tipoOuType).toUpperCase();
  if (t.includes('ALL-IN') || t.includes('ALLIN') || t.includes('RAISE') || t.includes('BET')) return 'AGG';
  if (t.includes('CALL') || t.includes('LIMP') || t.includes('CHECK')) return 'PASSIVA';
  if (t.includes('FOLD')) return 'FOLD';
  return t;
}

// Constrói o spot do app a partir do nó + dados da mão. Despacha pós-flop.
function buildAppSpot(mao, node) {
  if (node.street !== 'PREFLOP') return buildAppSpotPost(mao, node);
  const acao = TAB2ACAO[node.tab];
  if (!acao) return null;
  const bl = node.betLine || [];
  const heroIdx = bl.findIndex(a => a.hero);
  const antes = heroIdx >= 0 ? bl.slice(0, heroIdx) : bl;

  let vilao = 'UTG', qtd = 1, betVilao = null;
  if (acao === 'Unopened') {
    qtd = 0; // pote não-aberto: sem vilão à frente (RFI). App decide abrir/foldar a mão.
  } else if (acao === 'vs_Limp') {
    const limps = antes.filter(a => _familia(a.kind) === 'PASSIVA');
    qtd = Math.max(1, limps.length);
    vilao = limps[0]?.pos || 'UTG';
  } else if (acao === 'Squeeze_Opp') {
    const raiseIdx = antes.findIndex(a => a.kind === 'raise');
    const opener = antes[raiseIdx];
    const callers = antes.slice(raiseIdx + 1).filter(a => a.kind === 'call');
    vilao = opener?.pos || 'UTG'; qtd = 1 + callers.length; betVilao = _num(opener?.txt);
  } else {
    const raises = antes.filter(a => a.kind === 'raise');
    const ult = raises[raises.length - 1];
    vilao = ult?.pos || 'UTG'; qtd = 1; betVilao = _num(ult?.txt);
  }
  return { street: 'PREFLOP', pos: mao.heroPos, hand: _appCards(mao.cartas), stackBB: mao.bb, acao, vilao, qtd, betVilao };
}

// Ordem de ação PÓS-FLOP (SB age primeiro = mais OOP; BTN por último = mais IP).
const ORDEM_POS_FLOP = { SB: 0, BB: 1, 'UTG-3': 2, 'UTG-2': 3, 'UTG-1': 4, UTG: 5, 'UTG+1': 6, 'UTG+2': 7, LJ: 8, HJ: 9, CO: 10, BTN: 11 };
const PREFIXO = {
  AGRESSOR: { FLOP: 'PFC_', TURN: 'FC_', RIVER: 'TC_' },   // nó = o que o vilão fez
  DEFENSOR: { FLOP: 'PFR_', TURN: 'FR_', RIVER: 'TR_' },
  NEUTRO:   { FLOP: 'PFCC_', TURN: 'FCC_', RIVER: 'TCC_' },
};

// Constrói o spot pós-flop. Só HU (multiway o app modela como HU → cai em exploit).
function buildAppSpotPost(mao, node) {
  const bl = node.betLine || [];
  const heroIdx = bl.findIndex(a => a.hero);
  const antes = heroIdx >= 0 ? bl.slice(0, heroIdx) : [];
  // O que o vilão fez antes da decisão do herói nesta rua.
  let villainVerb = 'Check', betVilao = 0;
  const agressao = antes.filter(a => !a.hero && (a.kind === 'bet' || a.kind === 'raise'));
  if (agressao.length === 1 && agressao[0].kind === 'bet') { villainVerb = 'Bet'; betVilao = _num(agressao[0].txt) || 0; }
  else if (agressao.length >= 1) { villainVerb = '3bet'; betVilao = _num(agressao[agressao.length - 1].txt) || 0; }

  const role = node.potType === 'LIMP' ? 'NEUTRO' : (mao.heroEhPFR ? 'AGRESSOR' : 'DEFENSOR');
  const pref = PREFIXO[role][node.street];
  const verbo = role === 'NEUTRO' ? (villainVerb === 'Check' ? 'Check' : villainVerb) : villainVerb;
  const postFlopAction = pref + verbo;

  // Vilão HU e IP/OOP a partir das posições da linha de aposta.
  const vilaoPos = (bl.find(a => !a.hero) || {}).pos || 'BB';
  const rHero = ORDEM_POS_FLOP[mao.heroPos] ?? 5;
  const rVil = ORDEM_POS_FLOP[vilaoPos] ?? 1;
  const postHeroPos = rHero > rVil ? 'IP' : 'OPP';
  const potType = node.potType === 'LIMP' ? (node.street === 'FLOP' ? 'LIMP' : 'CHECK') : node.potType === 'RR' ? '3BET' : 'SRP';
  const memoryPFR = node.potType === 'RR' ? 'RR' : node.potType === 'LIMP' ? 'LIMP' : 'SRP';

  return {
    street: node.street, pos: mao.heroPos, hand: _appCards(mao.cartas), stackBB: mao.bb, board: _appCards(node.board),
    postPotType: potType, memoryPFR, postHeroRole: role, postHeroPos, postVillainPos: vilaoPos,
    postFlopAction, betVilao, heroBet: _num(node.heroAcao) || null,
    pot: Math.max(2, betVilao * 2 + 3), // estimativa grossa (só afeta betcat; a maioria cai em net/exploit)
  };
}

// Agrega a lista crua de ações por família de tipo e normaliza pra 100% (a UI faz igual).
function agregar(actionsList) {
  const soma = {};
  let total = 0;
  for (const a of actionsList || []) {
    const t = String(a.type).toUpperCase().includes('ALL-IN') ? 'ALL-IN'
            : String(a.type).toUpperCase().replace(/\s+/g, ' ').trim();
    soma[t] = soma[t] || { type: t, freq: 0, sizing: a.sizing };
    soma[t].freq += a.freq; total += a.freq;
    if ((!soma[t].sizing || soma[t].sizing === '-') && a.sizing && a.sizing !== '-') soma[t].sizing = a.sizing;
  }
  const out = Object.values(soma).map(x => ({ ...x, freq: total > 0 ? x.freq / total : 0 }));
  out.sort((a, b) => b.freq - a.freq);
  return out;
}

// Veredito: combina qualidade do rec do Motor (banda × força × agressão) com o desvio do herói.
function veredito({ agg, band, forca, heroKind }) {
  if (!agg || !agg.length) return { tag: 'SEM_DADOS', icone: '·', msg: 'Motor não retornou ação pra este spot.' };
  const alta = BANDAS_ALTAS.has(band);
  const dom = agg[0];
  const domFam = _familia(dom.type);
  const heroFam = _familia(heroKind);
  const lixo = String(forca).toUpperCase().includes('LIXO');
  const desviou = heroFam !== domFam;

  const heroAgg = heroFam === 'AGG';
  // 🔴 Spew provável: agressão dominante, força lixo, banda baixa (o rec é chute agressivo).
  if (!alta && domFam === 'AGG' && lixo && dom.freq >= 0.5) {
    return {
      tag: 'SPEW', icone: '🔴',
      msg: `Motor manda ${dom.type} ${Math.round(dom.freq * 100)}% com força LIXO em banda ${band} (média/chute). Agressão sem lastro; não siga cego.`,
    };
  }
  // ↔ Desvio de estudo EXATO: só crava com baseline CONFIÁVEL (banda alta). Cobre as duas
  // direções — herói mais passivo OU mais agressivo que o Motor — mas exige que o rec do Motor
  // seja solução estudada, não chute. Sem isso não dá pra afirmar que o herói "saiu do certo".
  if (alta && desviou) {
    const msg = (heroAgg && domFam !== 'AGG')
      ? `Você foi mais agressivo (${heroKind}) do que o Motor (${dom.type} ${Math.round(dom.freq * 100)}%, banda ${band}). Over-agressão é o seu vazamento recorrente.`
      : `Banda ${band} (confiável): Motor = ${dom.type} ${Math.round(dom.freq * 100)}%, você = ${heroKind}. Você saiu do estudo exato.`;
    return { tag: 'DESVIO', icone: '↔', msg };
  }
  // Agressão vs Motor passivo em banda BAIXA: NÃO é leak cravado. O baseline é chute e a
  // heurística pós-flop quase nunca value-raiseia mão feita (manda CALL em todo tier-3+),
  // então todo value-raise legítimo cairia aqui como falso positivo. Sinaliza pra estudar,
  // reconhecendo que pode ser value fino correto — sem treinar o herói a parar de subir.
  if (heroAgg && domFam !== 'AGG') {
    return {
      tag: 'JULGA', icone: '🟡',
      msg: `Você subiu; o Motor (banda ${band}, chute) recomenda ${dom.type} ${Math.round(dom.freq * 100)}%. A heurística pós-flop quase nunca value-raiseia mão feita, então isto pode ser value fino legítimo — estude, não é leak cravado.`,
    };
  }
  // 🟡 Banda baixa: julgue.
  if (!alta) {
    return {
      tag: 'JULGA', icone: '🟡',
      msg: `Rec de banda ${band} (média/chute): ${dom.type} ${Math.round(dom.freq * 100)}%. Não é solução exata; use seu julgamento.`,
    };
  }
  // 🟢 Confiável e você seguiu.
  return {
    tag: 'CONFIA', icone: '🟢',
    msg: `Banda ${band} (confiável): ${dom.type} ${Math.round(dom.freq * 100)}%. Você seguiu.`,
  };
}

// Audita a sessão inteira: para cada nó mapeável, consulta o Motor (query = driver
// headless) e anexa node.audit = { tag, icone, msg, master, band, forca }. Nós não
// mapeáveis (ex.: pós-flop, ainda sem mapeamento) ficam sem .audit.
async function auditarSessao(sess, query) {
  const contagem = {};
  for (const m of sess) {
    for (const n of m.nos) {
      const spot = buildAppSpot(m, n);
      if (!spot) continue;
      const r = await query(spot);
      if (r.error) { n.audit = { tag: 'ERRO', icone: '·', msg: r.error, master: '—', band: '', forca: '' }; continue; }
      const agg = agregar(r.actionsList);
      const v = veredito({ agg, band: r.matchType, forca: r.forca, heroKind: n.heroKind });
      const master = agg[0] ? `${agg[0].type} ${Math.round(agg[0].freq * 100)}%` : '—';

      // Gate por banda: só pontua quando o spot resolveu no dado EXATO estudado (ABSURDA/
      // alta confiança). Fora disso o Motor está chutando — sinaliza ESTUDAR, sem nota.
      // Depois que o Lucas estuda e a linha vira ABSURDA, re-rodar traz a pontuação.
      const alta = BANDAS_ALTAS.has(r.matchType);
      let nota = null;
      if (alta) {
        const callFold = ['call', 'fold'].includes(String(n.heroKind).toLowerCase());
        const ev = (callFold && r.betVilao > 0 && r.equity != null)
          ? evLossCallFold({ equity: r.equity, betVilao: r.betVilao, pot: r.pot, heroKind: n.heroKind })
          : null;
        const overAgg = agg[0] && _familia(n.heroKind) === 'AGG' && _familia(agg[0].type) !== 'AGG';
        nota = ev ? notaBB(ev.evLossBB) : notaCategorica(v.tag, { overAgg });
      }

      n.audit = {
        ...v, master, band: r.matchType, forca: r.forca, estudar: !alta, nota,
        equity: r.equity != null ? r.equity : null, potOdds: r.potOdds != null ? r.potOdds : null,
        betVilao: r.betVilao != null ? r.betVilao : null, pot: r.pot != null ? r.pot : null,
      };
      contagem[alta ? 'PONTUADO' : 'ESTUDAR'] = (contagem[alta ? 'PONTUADO' : 'ESTUDAR'] || 0) + 1;
    }
  }
  return contagem;
}

export { TAB2ACAO, BANDAS_ALTAS, buildAppSpot, agregar, veredito, auditarSessao };
