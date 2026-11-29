// desktop/public/radar-pos.js
// A conta pesada do Radar de Range pós-flop: o range de cada vilão estreitado rua a rua pela linha, a sua equity
// contra ele, o que te bate, o que paga a sua aposta, quantas mãos fortes cada lado tem e que carta muda o jogo.
//
// Roda no equidade-worker.js. Até 13/10/2026 era a Fase 2 do motor na thread da tela: 85 ms de equity exata e
// ~35 ms de rótulo por combo num flop novo, em blocos de 20-60 ms que travavam a rosca e o resto da animação.
// A conta é a mesma de antes, só mudou de lugar: o index.html monta a entrada (o que depende do banco e da tela:
// ranges de chegada do PreflopEngine e as observações da linha) e pinta o que volta. Entrada e saída são objetos
// simples, porque atravessam o postMessage. Sem worker, o index.html chama a mesma função na tela.
//
// Usa MaoBoard (mao-board.js), RangePostflop (range-postflop.js, com o modelo e a calibração do banco carregados),
// RangeModelo (range-modelo.js, o percentil da mão) e eval7Fast/showdownLoop/_FULL_DECK_52 (showdown.js).

(function (global) {
  'use strict';

  // Rótulo (vocabulário do MaoBoard), classe e a mão como o modelo do range lê (classe, percentil da mão feita entre
  // todas as mãos possíveis no board, draw inteiro) de cada combo por board. O mesmo board volta a cada clique da
  // mão: guarda os últimos boards, com a tabela de percentil de cada um.
  const _classeCache = new Map();
  function rotuloCombo(cards, board) {
    const kb = board.map(c => c.val + c.suit).join(',');
    let m = _classeCache.get(kb);
    if (!m) {
      if (_classeCache.size > 12) _classeCache.clear();
      m = new Map();
      m.pct = RangeModelo.tabelaPercentil(board, eval7Fast);
      _classeCache.set(kb, m);
    }
    const kc = cards[0].val + cards[0].suit + cards[1].val + cards[1].suit;
    let r = m.get(kc);
    if (!r) {
      const f = MaoBoard.forca(cards, board);
      const classe = RangePostflop.classeDaForca(f.rotulo);
      r = { rotulo: f.rotulo, classe, mao: { classe, pct: RangeModelo.percentil(m.pct, eval7Fast([cards[0], cards[1], ...board])), draws: f.draws } };
      m.set(kc, r);
    }
    return r;
  }

  // Range de chegada (combos já sem as cartas mortas e sem a cauda < 0,5%) estreitado pela ação de cada rua e perfil do vilão.
  function estreitarRange(combos, ruas, obsPorRua, perfil) {
    const classe = (cards, board) => rotuloCombo(cards, board).mao;
    const antes = combos.reduce((s, c) => s + c.w, 0);
    const depois = RangePostflop.estreitar(combos, ruas.map((board, i) => ({ board, obs: obsPorRua[i].obs })), classe, perfil);
    return { combos: depois, antes, total: depois.reduce((s, c) => s + c.w, 0) };
  }

  // Equity contra o modelo: heads-up exata, multiway Monte Carlo. porCombo = sua equity contra cada combo.
  async function equidade(viloes, hole, board, cancel) {
    const listas = viloes.map(v => v.combos.filter(c => c.w > 1e-6).map(c => ({ cards: c.cards, weight: c.w })));
    if (!listas.length || listas.some(l => !l.length)) return null;
    const r = listas.length === 1
      ? await showdownLoop(hole, board, listas[0], { cancelSignal: cancel, porCombo: true })
      : await showdownLoop(hole, board, null, { rangesPorVilao: listas, cancelSignal: cancel, porCombo: true });
    if (!r || r.cancelled) return r;
    if (listas.length === 1) r.porCombo = [r.porCombo];
    r.listas = listas;
    r.sinal = (listas.length > 1 || board.length === 3) ? '≈' : '=';
    return r;
  }

  // Fatia de mãos fortes (top pair bom, overpair e acima) num range já estreitado.
  function fortes(rng, board) {
    if (!rng || !(rng.total > 0)) return null;
    let f = 0;
    for (const c of rng.combos) if (c.w > 0 && /^(MONSTRO|FORTE)/.test(rotuloCombo(c.cards, board).classe)) f += c.w;
    return f / rng.total;
  }

  // entrada = {
  //   hole, board: cartas { val, suit };  ruas: o board de cada rua até a atual (pro estreitamento);
  //   viloes: [{ combos: [{ cards, w }], obs (por rua), pos, papel, fonte, ip, agente, largura, perfil? }];
  //   heroi: { combos, obs } | null;  ctx: { rua, heroRole, vilaoApostou, mw }
  // }
  // Devolve { equity: { equity, n_runouts, sinal, limiares? }, viloes: [cabeçalho], lr, tb (te batem), fv, nv, fh, pc, perfilNodelockAplicado? } ou
  // { semEquity: true } (range vazio) ou { cancelado: true } (chegou consulta mais nova).
  async function calcularPos(e, cancel) {
    cancel = cancel || (() => false);
    const viloesTodos = e.viloes.map(v => Object.assign(estreitarRange(v.combos, e.ruas, v.obs, v.perfil), {
      pos: v.pos, papel: v.papel, fonte: v.fonte, ip: v.ip, agente: v.agente, largura: v.largura, perfil: v.perfil || null, obsOrig: v.obs
    }));
    // Se 1 vilão secundário em pote multiway veio com range vazio mas outro vilão tem combos válidos,
    // preserva o cálculo contra os vilões com range vivo (só retorna semEquity quando TODOS estão vazios).
    const viloes = viloesTodos.filter(v => v.combos.some(c => c.w > 1e-6));
    if (!viloes.length) return { semEquity: true };
    const heroi = e.heroi ? estreitarRange(e.heroi.combos, e.ruas, e.heroi.obs) : null;
    if (cancel()) return { cancelado: true };
    const eqR = await equidade(viloes, e.hole, e.board, cancel);
    if (!eqR) return { semEquity: true };
    if (eqR.cancelled) return { cancelado: true };
    if (viloes.length > 1) {
      const justa = 100 / (viloes.length + 1); // multiway a régua é a parte justa
      eqR.limiares = [0.8 * justa, 1.1 * justa];
    }

    // Leitura do range contra a sua mão: cada combo com a classe, a equity contra você e a chance de pagar.
    const { hole, board, ctx } = e;
    const heroScore = eval7Fast([...hole, ...board]);
    const heroRot = MaoBoard.forca(hole, board).rotulo;
    const eqMedia = eqR.equity / 100;
    // Alvo = o combo segue contra a SUA aposta: ele enfrenta bet; se ele já apostou, o seu raise.
    const papelVilao = (v) => v.agente ? (ctx.heroRole === 'AGRESSOR' ? 'DEFENSOR' : ctx.heroRole === 'DEFENSOR' ? 'AGRESSOR' : 'NEUTRO')
      : (ctx.heroRole === 'NEUTRO' ? 'NEUTRO' : 'DEFENSOR');
    let perfilNodelockAplicado = false;
    const ancorasFE = Array.isArray(RangePostflop.ANCORAS_FE) ? RangePostflop.ANCORAS_FE : [0.20, 0.33, 0.50, 0.75, 1.00, 1.50, 2.00, 2.50];
    const gamaTam = RangePostflop.GAMA_TAMANHO || 0.5;
    const enfPrincipal = (ctx && ctx.enfrentou > 0) ? Number(ctx.enfrentou) : undefined;
    const feProdAncoras = new Float64Array(ancorasFE.length).fill(1);
    let nVilAtivosFE = 0;

    const leituraViloes = viloes.map((v, iv) => {
      const cx = { rua: ctx.rua, papel: papelVilao(v), pos: v.ip ? 'IP' : 'OPP', seq: ctx.vilaoApostou ? 'RAISE' : 'BET', mw: ctx.mw };
      const refSz = cx.seq === 'RAISE' ? (RangePostflop.TAMANHO_RAISE_REF || 0.75) : (RangePostflop.TAMANHO_REF || 0.33);
      const temPerfilAgente = !!(v.agente && v.perfil && v.perfil.confianca >= 0.30 && v.perfil.tag && v.perfil.tag !== 'REG' && v.perfil.tag !== 'NEUTRO');
      const vilTeveObsAgres = temPerfilAgente && Array.isArray(v.obsOrig)
        && v.obsOrig.some(o => o && Array.isArray(o.obs) && o.obs.some(x => x && (x.acao === 'BET' || x.acao === 'RAISE' || x.acao === 'ALLIN')));
      if (vilTeveObsAgres) perfilNodelockAplicado = true;

      let totWVil = 0;
      const foldMassAnc = new Float64Array(ancorasFE.length);
      const ajustarCont = typeof RangePostflop.ajustarContinuacaoPerfil === 'function'
        ? RangePostflop.ajustarContinuacaoPerfil : (x) => x;

      const combosLidos = eqR.listas[iv].map((c, i) => {
        const r = rotuloCombo(c.cards, board);
        const pRef = RangePostflop.probAcoes(r.mao, cx);
        const contRef = pRef.CALL + pRef.RAISE + pRef.ALLIN;
        let contBase = contRef;
        if (enfPrincipal > 0 && contRef > 0 && contRef < 1 && enfPrincipal !== refSz) {
          const oddsP = (contRef / (1 - contRef)) * Math.pow(refSz / enfPrincipal, gamaTam);
          contBase = oddsP / (1 + oddsP);
        }
        const cont = ajustarCont(contBase, r.mao, cx, v.perfil);
        if (c.weight > 0) {
          totWVil += c.weight;
          for (let k = 0; k < ancorasFE.length; k++) {
            const sAnc = ancorasFE[k];
            let cAnc = contRef;
            if (contRef > 0 && contRef < 1 && sAnc !== refSz) {
              const oddsK = (contRef / (1 - contRef)) * Math.pow(refSz / sAnc, gamaTam);
              cAnc = oddsK / (1 + oddsK);
            }
            const cPerf = Math.max(0, Math.min(1, ajustarCont(cAnc, r.mao, cx, v.perfil)));
            foldMassAnc[k] += c.weight * (1 - cPerf);
          }
        }
        const eq = eqR.porCombo[iv][i];
        return { cards: c.cards, w: c.weight, eq: isFinite(eq) ? eq : eqMedia, rotulo: r.rotulo, score: eval7Fast([c.cards[0], c.cards[1], ...board]), cont };
      });

      if (totWVil > 0) {
        nVilAtivosFE++;
        for (let k = 0; k < ancorasFE.length; k++) {
          feProdAncoras[k] *= Math.max(0, Math.min(1, foldMassAnc[k] / totWVil));
        }
      }
      return { combos: combosLidos };
    });
    const lr = RangePostflop.lerRadar(leituraViloes, { rotulo: heroRot, score: heroScore });
    if (lr && lr.desiste) {
      lr.desiste.fePorSizing = nVilAtivosFE > 0
        ? Array.from(feProdAncoras, x => Math.round(x * 10000) / 10000)
        : ancorasFE.map(() => 0);
    }
    const tb = RangePostflop.teBatem(leituraViloes, heroScore);

    let fv = 0, nv = 0;
    for (const v of viloes) { const x = fortes(v, board); if (x != null) { fv = 1 - (1 - fv) * (1 - x); nv++; } }
    const fh = fortes(heroi, board);
    const pc = board.length < 5 ? RangePostflop.proximasCartas(hole, board, leituraViloes, eval7Fast, _FULL_DECK_52) : null;

    const out = {
      equity: { equity: eqR.equity, n_runouts: eqR.n_runouts, sinal: eqR.sinal, limiares: eqR.limiares },
      viloes: viloesTodos.map(v => ({ pos: v.pos, papel: v.papel, fonte: v.fonte, largura: v.largura, antes: v.antes, total: v.total })),
      lr, tb, fv, nv, fh, pc
    };
    if (perfilNodelockAplicado) out.perfilNodelockAplicado = true;
    return out;
  }

  // Pré-flop com 2+ vilões na mão: Monte Carlo, cada vilão com o próprio range (heads-up sai exata da tabela 169).
  // entrada = { hole, listas: [[{ cards, weight }]] }
  async function calcularPre(e, cancel) {
    const sd = await showdownLoop(e.hole, [], null, { rangesPorVilao: e.listas, cancelSignal: cancel || (() => false) });
    if (!sd || sd.cancelled) return { cancelado: true };
    return { equity: sd.equity };
  }

  global.RadarPos = { calcularPos, calcularPre, rotuloCombo };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).RadarPos;
}
