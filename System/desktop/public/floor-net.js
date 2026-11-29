// desktop/public/floor-net.js
// Rede de segurança evolutiva (REDE v2): garante recomendação EV+ quando o DB dá miss.
//
// Arquitetura híbrida de longo prazo (auto-evolutiva com o acervo diário):
//   1) Camada Estrutural GTO (_netPosFlopRegra): política node-adaptive sem bugs estruturais —
//      separa NEUTRO (Probe Bet / River Lead OOP) de DEFENSOR (no-donk no flop/turn), diferencia
//      Monotone (33%) de VWET (66%), aplica SPR em TODAS as apostas (não só raises), protege
//      facing overbet, e libera c-bet/value-bet real em AGRESSOR / IP / RIVER.
//   2) Camada Aprendida (_mesclarComModelo): quando o banco carrega MODELO_RANGE (regressão
//      multinomial treinada no próprio estudo GTO Wizard do usuário, que evolui a cada carga),
//      combina o mix de probabilidades aprendido com a política estrutural e guardrails duros de EV
//      (piso de valor para nuts no river, disciplina no-donk OOP no flop, legalidade/pot-odds).
//   3) Refino Bidirecional na Fase 2 (refinarVsEquity): quando a equity real + Radar chegam (~30 ms),
//      tanto REBAIXA agressões marginais sem sustentação quanto PROMOVE Check -> Bet de valor
//      quando a equity real é dominante (ex.: Nut Full House com 98% no river).

(function (global) {
  'use strict';

  function _cor(type) {
    const t = String(type).toUpperCase();
    if (t.includes('RAISE') || t.includes('ALL-IN') || t.includes('BET')) {
      return { color: 'text-green-500', bg: 'bg-green-500' };
    }
    if (t.includes('FOLD')) return { color: 'text-red-500', bg: 'bg-red-500' };
    return { color: 'text-yellow-500', bg: 'bg-yellow-500' };
  }

  function _acao(type, freq, sizing) {
    const c = _cor(type);
    return { type, freq, sizing: sizing || '-', color: c.color, bg: c.bg, heuristica: true };
  }

  // Múltiplo do raise pós-flop por SPR (stack/pote).
  function _raiseSize(spr) {
    if (!isFinite(spr) || spr <= 0) return '3x';
    if (spr <= 6) return '3x';
    return '4x';
  }

  // Subida enfrentando aposta. Com SPR <= 2 vira All-in direto.
  function _acaoRaise(spr) {
    if (isFinite(spr) && spr > 0 && spr <= 2) return _acao('All-in', 1.0);
    return _acao('Raise', 1.0, _raiseSize(spr));
  }

  // Aposta de iniciativa ciente de SPR: quando o tamanho exigido já compromete quase todo o stack
  // (SPR <= 1.1 ou fração >= 0.8 * SPR), converte diretamente em All-in em vez de recomendar
  // "Overbet 125%" com 0.6 de SPR atrás.
  function _acaoBet(type, sizeStr, spr) {
    if (isFinite(spr) && spr > 0) {
      const pct = parseFloat(String(sizeStr));
      const frac = (isFinite(pct) && String(sizeStr).includes('%')) ? pct / 100 : 0.5;
      if (spr <= 1.05 || (frac > 0 && frac >= spr * 0.82)) {
        return _acao('All-in', 1.0, '-');
      }
      if (type === 'Overbet' && spr < 1.8) {
        return _acao('Bet', 1.0, '75%');
      }
    }
    return _acao(type, 1.0, sizeStr);
  }

  // Classe de wetness do board a partir da textura do mao-board.js.
  // Separa MONO (flop monotone: solver faz size-down para 25-33%) de VWET (4-Flush, 3-Flush no
  // turn/river, 4-Straight, Heavy-Conn: polarizado ~66%).
  function _texClass(tex, street) {
    const s = String(tex || '').toLowerCase();
    if (!s) return 'SEMI';
    const isFlop = String(street || '').toUpperCase() === 'FLOP';
    if (s.includes('4-flush') || s.includes('4-straight') || s.includes('board-straight') || s.includes('heavy-conn')) return 'VWET';
    if (s.includes('monotone')) return isFlop ? 'MONO' : 'VWET';
    if (s.includes('-flush') && !s.includes('no-flush')) return 'VWET';
    if (s.includes('connected') || s.includes('wheel') || s.includes('double-two-tone')) return 'WET';
    if (s.includes('oesd') || s.includes('two-tone')) return 'SEMI';
    return 'DRY';
  }

  // C-bet/barrel dimensionado por textura e street.
  // DRY e MONO usam aposta pequena (33%); WET/VWET engrossam (66%); SEMI usa meio-pote (50-60%).
  function _cbetSize(texClass, street) {
    if (texClass === 'DRY' || texClass === 'MONO') return '33%';
    if (texClass === 'VWET' || texClass === 'WET') return '66%';
    return street === 'FLOP' ? '50%' : '60%';
  }

  // Stab/probe (o vilão passou a vez ou pote neutro): menor em seco/monotone, maior em dinâmico.
  function _stabSize(texClass) {
    return (texClass === 'DRY' || texClass === 'MONO') ? '40%' : '60%';
  }

  function _capSize(sizeStr, maxPct) {
    const n = parseFloat(String(sizeStr));
    if (isFinite(n) && String(sizeStr).includes('%') && n > maxPct) return maxPct + '%';
    return sizeStr;
  }

  function _applyCaps(sizeStr, mw, capped) {
    let out = sizeStr;
    if (mw) out = _capSize(out, 50);
    if (capped) out = _capSize(out, 40);
    return out;
  }

  // Identifica mãos de no máximo 1 par próprio (OVP++/OVP+, TPTK, TP + Board Pair, Two Pair (OVP + Board), etc.),
  // que em CO/BTN/SB vs BB ou SPR <= 1.5 recebem tier=2 no GTOEvaluator, mas não podem dar raise cego sem validação de equity.
  function _ehUmParOuMenos(forcaPos) {
    const s = String(forcaPos || '').trim().toUpperCase();
    if (!s) return false;
    if (s.startsWith('BOARD ')) return true;
    if (s.includes('OVP') || /\+ BOARD\b/.test(s)) return true;
    if (/(^|\s)(TPTK|TPGK|TPMK|TPWK|TP \+ BOARD PAIR)\b/.test(s)) return true;
    if (/^(2ND|3RD|4TH|5TH)\s+(PP|PAIR)|^UNDERPAIR/.test(s)) return true;
    if (/^(NO PAIR|ACE-HIGH|[AKQJT98765432]-HIGH|\d+\s+OVERCARDS)/.test(s)) return true;
    return false;
  }

  // Política estrutural GTO (determinística, 100% livre dos bugs de passividade/donk/SPR/overbet).
  function _netPosFlopRegra(input) {
    const tier = Number(input.tier);
    const draw = String(input.drawStatus || 'CLEAN').toUpperCase();
    const facingBet = !!input.facingBet;
    const pot = Number(input.potTotal) || 0;
    const bet = Number(input.betVilao) || 0;
    const spr = Number(input.spr);
    const role = String(input.heroRole || '').toUpperCase();
    const isAgg = role === 'AGRESSOR';
    const isIP = String(input.heroPos || '').toUpperCase() === 'IP';
    const street = String(input.street || '').toUpperCase();
    const isRiver = street === 'RIVER';
    const isFlop = street === 'FLOP';
    const texClass = _texClass(input.texture, street);

    const mw = !!input.multiway;
    const potType = String(input.potType || '').toUpperCase();
    const capped = potType === '3BET' || potType === '4BET' || potType === '5BET';
    // NEUTRO: ninguém tem iniciativa (pote LIMP no flop ou CHECK-CHECK na rua anterior).
    // Diferente de DEFENSOR (onde o vilão tem iniciativa): OOP em NEUTRO faz Probe Bet e River Lead!
    const isNeutro = role === 'NEUTRO' || potType === 'CHECK' || potType === 'LIMP' || !!input.isLimp;
    const isDefensor = !isAgg && !isNeutro;

    const strongDraw = draw === 'COMBO' || draw === 'NFD' || draw === 'OESD';
    const fdDraw = draw === 'FD';
    const gsDraw = draw === 'GSSD';
    const medDraw = fdDraw || gsDraw;
    const backdoor = draw === 'BDFD' || draw === 'BDSD';

    const _thin = (a) => { a.marginal = 'THIN_VALUE'; return a; };
    const _semi = (a) => { a.marginal = 'SEMIBLUFF'; return a; };

    if (!isFinite(tier)) return facingBet ? _acao('Fold', 1.0) : _acao('Check', 1.0);

    // =========================================================================
    // 1. ENFRENTANDO APOSTA (FACING BET / RAISE)
    // =========================================================================
    if (facingBet) {
      const call = Number(input.paraPagar) > 0 ? Number(input.paraPagar) : bet;
      const req = (pot + call) > 0 ? call / (pot + call) : 0.33;
      const potAntes = Math.max(0.01, pot - bet);
      const ratioPot = bet > 0 ? bet / potAntes : 0;
      const bigBet = req >= 0.5 || ratioPot >= 1.0;

      // Tier 1 (Nuts): slowplay só vs aposta grande em seco/semi não-river HU; resto fast-play (ou Call vs all-in).
      const facingAllin = !!input.facingAllin;
      if (tier === 1) {
        if (facingAllin) return _acao('Call', 1.0);
        if (!mw && !isRiver && bigBet && (texClass === 'DRY' || texClass === 'SEMI')) return _acao('Call', 1.0);
        return _acaoRaise(spr);
      }

      // Tier 2 (Forte — Set, High Flush, Nut Straight, Top Two Pair; ou 1 par TPTK/OVP promovido em range largo):
      // Se for 1 par (TPTK/OVP+/OVP++), controla pote (Call) no Turn/River, Multiway, pote 3BET+ ou contra aposta grande,
      // e no Flop HU SRP marca THIN_VALUE para a Fase 2 validar pela equity real!
      const ehUmPar = _ehUmParOuMenos(input.forcaPos);
      if (tier === 2) {
        if (facingAllin || (isRiver && (ratioPot >= 1.0 || (mw && req >= 0.35)))) return _acao('Call', 1.0);
        if (ehUmPar) {
          if (!isFlop || mw || capped || ratioPot >= 0.70 || texClass === 'VWET') return _acao('Call', 1.0);
          return _thin(_acaoRaise(spr));
        }
        const r = _acaoRaise(spr);
        return (isRiver || texClass === 'VWET') ? _thin(r) : r;
      }

      // Semi-blefe (draw forte): sobe HU, preço ok, IP ou board dinâmico (nunca vs all-in).
      if (!facingAllin && !mw && !isRiver && strongDraw && req <= 0.5 && (isIP || texClass === 'WET' || texClass === 'VWET')) {
        return _semi(_acaoRaise(spr));
      }

      // Tier 3 (Straight, Trips, Top Two, TPTK, OVP+):
      // Protege com raise só em VWET não-river HU; senão paga (Fase 2 refina pela equity real).
      // Exceção EV+: "falso dois pares" de board pareado (ex.: 2nd Pair + Board Pair) contra aposta grande em MW
      // comporta-se como bluff-catcher, nunca como call incondicional.
      const nVil = Math.max(Number(input.nViloes) || 0, Number(input.nViloesFlop) || 0);
      const falso2P = !!input.falsoDoisPares;
      if (tier === 3 && !(mw && falso2P && (bigBet || ratioPot >= 0.65))) {
        if (!mw && !isRiver && texClass === 'VWET' && req <= 0.5) return _thin(_acaoRaise(spr));
        return _acao('Call', 1.0);
      }

      // Calls por pot odds — overfold OOP, multiway e 4-way+ (3+ vilões).
      const k = (isIP ? 1.0 : 0.85) * ((mw && nVil >= 3) ? 0.85 : 1.0);
      const isTurnOrRiver = street === 'TURN' || isRiver;
      if (!isRiver && strongDraw && req <= (mw ? 0.45 : 0.60) * k) return _acao('Call', 1.0);
      if (!isRiver && fdDraw && req <= (mw ? 0.25 : 0.35) * k) return _acao('Call', 1.0);
      // Gutshot (4 outs) separado de FD (9 outs): no flop até 18% MW / 28% HU fora de VWET/MONO;
      // no turn só com preço barato, board limpo e SPR >= 2.5 (sem implied odds raso não paga 50% pot).
      if (!isRiver && gsDraw && texClass !== 'VWET' && texClass !== 'MONO') {
        const limGs = isFlop ? (mw ? 0.18 : 0.28) : ((isFinite(spr) && spr > 0 && spr < 2.5) ? 0 : (mw ? 0.14 : 0.20));
        if (limGs > 0 && req <= limGs * k) return _acao('Call', 1.0);
      }
      if ((tier === 4 || (tier === 3 && falso2P)) && !(isRiver && texClass === 'VWET' && req >= 0.25) && req <= (mw ? 0.28 : 0.40) * k) return _acao('Call', 1.0);
      const limT5 = isTurnOrRiver ? (mw ? 0.12 : 0.20) : (mw ? 0.15 : 0.25);
      if (tier === 5 && !(isTurnOrRiver && texClass === 'VWET') && req <= limT5 * k) return _acao('Call', 1.0);
      return _acao('Fold', 1.0);
    }

    // =========================================================================
    // 2. SEM APOSTA NA FRENTE (INICIATIVA / PROBE / RIVER LEAD / STAB)
    // =========================================================================
    // Regra de no-donk OOP vale APENAS para DEFENSOR no Flop/Turn (quando o vilão tem iniciativa).
    // Em NEUTRO (CHECK/LIMP — ninguém tem iniciativa) ou no River com Nuts, OOP pode e deve apostar!
    if (isDefensor && !isIP) {
      if (isRiver && tier === 1) {
        // River Lead OOP com Nuts absoluto: vilão dá check back demais no river.
        const sz = mw ? '66%' : (capped ? '75%' : '75%');
        return _acaoBet('Bet', sz, spr);
      }
      return _acao('Check', 1.0);
    }

    const cbet = () => _applyCaps(_cbetSize(texClass, street), mw, capped);
    const stab = () => _applyCaps(_stabSize(texClass), mw, capped);

    // --- RIVER ---
    if (isRiver) {
      // SPR raso (<= 1.8) no river: vilão está comprometido (sem fold equity real) — proibido blefe-shove de ar.
      const sprCurtoBlefe = isFinite(spr) && spr > 0 && spr <= 1.8;
      if (isAgg) {
        if (tier === 1) {
          if (mw) return _acaoBet('Bet', '75%', spr);
          return capped ? _acaoBet('Bet', '100%', spr) : _acaoBet('Overbet', '125%', spr);
        }
        if (tier === 2) return _acaoBet('Bet', mw ? '66%' : '75%', spr);
        // Tier 3 (Straight, Trips, Top Two, TPTK): aposta por valor fino tanto IP quanto OOP em HU!
        if (tier === 3 && (!mw || (isIP && texClass !== 'VWET'))) {
          return _thin(_acaoBet('Bet', mw ? '40%' : '50%', spr));
        }
        if (!mw && tier >= 6 && isIP && !sprCurtoBlefe) return _acaoBet('Bet', '66%', spr);
        return _acao('Check', 1.0);
      }
      // NEUTRO (IP ou OOP — caso MAO_AF!) ou DEFENSOR IP (vilão deu check no river):
      if (tier === 1) {
        // Nuts no river: aposta forte (nunca Check 100% nem capado em 50%!).
        const sz = mw ? '75%' : (capped ? '75%' : (isIP ? '100%' : '75%'));
        return _acaoBet('Bet', sz, spr);
      }
      if (tier === 2) {
        return _acaoBet('Bet', mw ? '50%' : (isIP ? '75%' : '66%'), spr);
      }
      if (tier === 3 && !mw) {
        return _thin(_acaoBet('Bet', '50%', spr));
      }
      if (!mw && isIP && tier >= 6 && texClass !== 'VWET' && !sprCurtoBlefe) return _acaoBet('Bet', '66%', spr);
      return _acao('Check', 1.0);
    }

    // --- FLOP / TURN ---
    if (isAgg) {
      // AGRESSOR: c-bet / barrel calibrado por textura + posição + MW.
      if (isFlop) {
        if (texClass === 'DRY') {
          // Flop seco: range c-bet amplo IP (tier<=5 HU, tier<=3 MW); OOP c-beta value/médio (tier<=4 HU, tier<=2 MW).
          if (tier <= (mw ? 2 : 3)) { const b = _acaoBet('Bet', cbet(), spr); return tier === 3 ? _thin(b) : b; }
          if (!mw && tier === 4) return _thin(_acaoBet('Bet', cbet(), spr));
          if (!mw && isIP && (tier === 5 || tier >= 6 || strongDraw || medDraw || backdoor)) {
            return _acaoBet('Bet', cbet(), spr);
          }
          if (!mw && (strongDraw || medDraw)) return _semi(_acaoBet('Bet', cbet(), spr));
          return _acao('Check', 1.0);
        }
        if (texClass === 'MONO') {
          // Flop Monotone: aposta pequena (33%) com valor sólido e nut flush draw.
          if (tier <= (mw ? 2 : 3)) { const b = _acaoBet('Bet', cbet(), spr); return tier === 3 ? _thin(b) : b; }
          if (!mw && (draw === 'NFD' || draw === 'COMBO')) return _semi(_acaoBet('Bet', cbet(), spr));
          return _acao('Check', 1.0);
        }
        if (texClass === 'SEMI') {
          if (tier <= (mw ? 2 : 3)) { const b = _acaoBet('Bet', cbet(), spr); return tier === 3 ? _thin(b) : b; }
          if (!mw && isIP && tier === 4) return _thin(_acaoBet('Bet', cbet(), spr));
          if (!mw && (strongDraw || medDraw)) return _semi(_acaoBet('Bet', cbet(), spr));
          if (!mw && isIP && backdoor) return _semi(_acaoBet('Bet', '33%', spr));
          return _acao('Check', 1.0);
        }
        // WET / VWET flop
        if (tier <= 2) return _acaoBet('Bet', cbet(), spr);
        if (!mw && isIP && tier === 3 && texClass === 'WET') return _thin(_acaoBet('Bet', cbet(), spr));
        if (!mw && strongDraw) return _semi(_acaoBet('Bet', cbet(), spr));
        // Em flop WET (ex.: A-K-T Connected), OOP não força semi-blefe automático só com gutshot (4 outs):
        // apenas FD (9 outs) ou IP com gutshot mantém semi-blefe.
        if (!mw && (fdDraw || (isIP && gsDraw)) && texClass !== 'VWET') return _semi(_acaoBet('Bet', cbet(), spr));
        return _acao('Check', 1.0);
      }

      // TURN AGRESSOR (2nd barrel)
      const turnValMax = mw ? 2 : (isIP ? 3 : (texClass === 'DRY' || texClass === 'SEMI' ? 3 : 2));
      if (tier <= turnValMax) { const b = _acaoBet('Bet', cbet(), spr); return tier === 3 ? _thin(b) : b; }
      if (!mw && strongDraw) return _semi(_acaoBet('Bet', cbet(), spr));
      if (!mw && isIP && medDraw && texClass !== 'VWET') return _semi(_acaoBet('Bet', cbet(), spr));
      return _acao('Check', 1.0);
    }

    // --- NEUTRO (IP ou OOP — Probe Bet no Turn / Lead em Limp) ou DEFENSOR IP (Stab pós-check) ---
    if (tier <= 2) return _acaoBet('Bet', stab(), spr);
    if (!mw && tier === 3) return _thin(_acaoBet('Bet', stab(), spr));
    if (!mw && isIP && tier === 4 && texClass === 'DRY') return _thin(_acaoBet('Bet', '40%', spr));
    if (!mw && strongDraw) return _semi(_acaoBet('Bet', _applyCaps('50%', mw, capped), spr));
    if (!mw && isIP && medDraw && (texClass === 'DRY' || texClass === 'SEMI')) return _semi(_acaoBet('Bet', '40%', spr));
    if (!mw && isIP && tier >= 6 && (texClass === 'DRY' || texClass === 'SEMI')) return _acaoBet('Bet', '40%', spr);
    return _acao('Check', 1.0);
  }

  // =========================================================================
  // CAMADA HÍBRIDA EVOLUTIVA: combina RangeModelo (aprendido no acervo real)
  // com a política estrutural GTO e guardrails duros de EV+.
  // =========================================================================
  function _mesclarComModelo(regraAcao, input) {
    const mp = input.modeloProbs;
    if (!mp || typeof mp !== 'object') return [regraAcao];

    const tier = Number(input.tier);
    const draw = String(input.drawStatus || 'CLEAN').toUpperCase();
    const strongDraw = draw === 'COMBO' || draw === 'NFD' || draw === 'OESD';
    const fdDraw = draw === 'FD';
    const facingBet = !!input.facingBet;
    const facingAllin = !!input.facingAllin;
    const spr = Number(input.spr);
    const street = String(input.street || '').toUpperCase();
    const isRiver = street === 'RIVER';
    const isTurnOrRiver = street === 'TURN' || isRiver;
    const role = String(input.heroRole || '').toUpperCase();
    const isAgg = role === 'AGRESSOR';
    const isIP = String(input.heroPos || '').toUpperCase() === 'IP';
    const potType = String(input.potType || '').toUpperCase();
    const mw = !!input.multiway;
    const capped = potType === '3BET' || potType === '4BET' || potType === '5BET';
    const isNeutro = role === 'NEUTRO' || potType === 'CHECK' || potType === 'LIMP' || !!input.isLimp;
    const isDefensor = !isAgg && !isNeutro;
    const texClass = _texClass(input.texture, street);

    // Peso adaptativo do modelo aprendido: o RangeModelo já supera a regra fixa em +10-15pp
    // out-of-sample (medido em 5-fold CV no acervo real), então ele dirige as frequências
    // enquanto a camada estrutural fornece sizing (Monotone/SPR/caps) e guardrails duros de EV+.
    // 0 nós -> 0.80 (tabela-base); 250 nós -> 0.88; 800+ nós -> 0.94.
    const nos = Math.max(0, Number(input.modeloNos) || 0);
    const wMod = Math.min(0.94, 0.80 + 0.14 * Math.min(1, nos / 800));
    const wReg = 1 - wMod;

    // --------------------------------------------------------- Facing Bet
    if (facingBet) {
      const mCall = Number(mp.CALL) || 0;
      const mRaise = (Number(mp.RAISE) || 0) + (Number(mp.ALLIN) || 0);
      const mFold = Number(mp.FOLD) || 0;
      const mTot = mCall + mRaise + mFold;
      if (!(mTot > 0)) return [regraAcao];

      const rType = String(regraAcao.type || '').toUpperCase();
      const rCall = rType.includes('CALL') ? 1 : 0;
      const rRaise = (rType.includes('RAISE') || rType.includes('ALL-IN')) ? 1 : 0;
      const rFold = rType.includes('FOLD') ? 1 : 0;

      let pCall = wMod * (mCall / mTot) + wReg * rCall;
      let pRaise = wMod * (mRaise / mTot) + wReg * rRaise;
      let pFold = wMod * (mFold / mTot) + wReg * rFold;

      // Guardrails EV+ duros (impedem vazamentos do RangeModelo fora da amostra):
      // 1) Nuts (tier 1) nunca folda contra aposta normal.
      if (tier === 1) { pCall += pFold; pFold = 0; }
      const call = Number(input.paraPagar) > 0 ? Number(input.paraPagar) : (Number(input.betVilao) || 0);
      const pot = Number(input.potTotal) || 0;
      const req = (pot + call) > 0 ? call / (pot + call) : 0.33;
      const bet = Number(input.betVilao) || 0;
      const potAntes = Math.max(0.01, pot - bet);
      const ratioPot = bet > 0 ? bet / potAntes : 0;

      // 2) Zero spew-raise em REDE com mão fraca (tier >= 5 sem draw forte — evita Raise/All-in 11-15% em ar/GS/BDFD).
      if (tier >= 5 && !strongDraw) {
        pFold += pRaise;
        pRaise = 0;
      }
      // 3) Lixo puro (tier >= 6 sem draw forte/flush) contra aposta relevante, all-in ou river VWET = FOLD 100%.
      if (tier >= 6 && !strongDraw && !fdDraw && (req >= 0.22 || facingAllin || (isRiver && (req >= 0.15 || texClass === 'VWET')))) {
        pFold = 1; pCall = 0; pRaise = 0;
      }
      // 4) Board VWET no Turn/River (3-Flush, 4-Flush, 4-Straight, Board-Straight) com mão fraca sem draw forte = FOLD 100%.
      if (isTurnOrRiver && texClass === 'VWET' && tier >= 5 && !strongDraw && (req >= 0.18 || facingAllin || isRiver)) {
        pFold = 1; pCall = 0; pRaise = 0;
      }
      // 5) Tier 5 sem draw forte/flush enfrentando All-in, aposta pesada (>= 70% pot), Turn/River (>= 22% req) ou MW (>= 22% req).
      if (tier === 5 && !strongDraw && !fdDraw && (facingAllin || ratioPot >= 0.70 || (isTurnOrRiver && req >= 0.22) || (mw && req >= 0.22))) {
        pFold += pCall * 0.85 + pRaise;
        pCall *= 0.15;
        pRaise = 0;
      }
      // 6) River facing overbet com tier 2 não dá raise suicida; e 1 par (TPTK/OVP+) no Turn/River/MW/3BET controla pote.
      const ehUmParMod = _ehUmParOuMenos(input.forcaPos);
      if (isRiver && tier === 2 && ratioPot >= 1.0) {
        pCall += pRaise; pRaise = 0;
      } else if (tier === 2 && ehUmParMod && (isTurnOrRiver || mw || capped || ratioPot >= 0.70 || texClass === 'VWET')) {
        pCall += pRaise * 0.88; pRaise *= 0.12;
      }
      // 7) Multiway 4-way+ (3+ vilões) ou falso 2-pares de board pareado enfrentando aposta grande (>= 70% pot):
      //    o RangeModelo foi treinado majoritariamente em 2-way/3-way; aperta bluff-catchers sem draw forte.
      const nVilMod = Math.max(Number(input.nViloes) || 0, Number(input.nViloesFlop) || 0);
      const falso2PMod = !!input.falsoDoisPares;
      if (mw && (nVilMod >= 3 || falso2PMod) && (tier >= 4 || falso2PMod) && !strongDraw && ratioPot >= 0.70) {
        pFold += pRaise + pCall * 0.75;
        pRaise = 0;
        pCall *= 0.25;
      }
      // 8) Enfrentando All-in: Raise/All-in não existe no conjunto legal {Call, Fold}; peso agressivo vira Call.
      if (facingAllin && pRaise > 0) {
        pCall += pRaise;
        pRaise = 0;
      }

      // Piso anti-ruído em REDE: quando já pende claramente para Fold (>= 55%), descarta caudas < 18% para o RNG não sortear punt.
      const minAcao = pFold >= 0.55 ? 0.18 : 0.10;
      const lista = [];
      if (pCall >= minAcao) lista.push(_acao('Call', pCall));
      if (pRaise >= minAcao) {
        const ra = _acaoRaise(spr);
        ra.freq = pRaise;
        if (regraAcao.marginal) ra.marginal = regraAcao.marginal;
        lista.push(ra);
      }
      if (pFold >= 0.10) lista.push(_acao('Fold', pFold));
      return _normalizarMix(lista, regraAcao);
    }

    // --------------------------------------------------------- Sem aposta na frente
    const mCheck = Number(mp.CHECK) || 0;
    const mBetP = Number(mp.BET_P) || 0;
    const mBetG = (Number(mp.BET_G) || 0) + (Number(mp.ALLIN) || 0);
    const mTot = mCheck + mBetP + mBetG;
    if (!(mTot > 0)) return [regraAcao];

    const rType = String(regraAcao.type || '').toUpperCase();
    const rCheck = rType === 'CHECK' ? 1 : 0;
    const rPct = parseFloat(String(regraAcao.sizing || ''));
    const rEhGrande = !rCheck && (rType.includes('OVERBET') || rType.includes('ALL-IN') || (isFinite(rPct) && rPct >= 56));
    const rBetP = (!rCheck && !rEhGrande) ? 1 : 0;
    const rBetG = (!rCheck && rEhGrande) ? 1 : 0;

    let pCheck = wMod * (mCheck / mTot) + wReg * rCheck;
    let pBetP = wMod * (mBetP / mTot) + wReg * rBetP;
    let pBetG = wMod * (mBetG / mTot) + wReg * rBetG;

    // Guardrails EV+:
    // 1) Nuts (tier 1) no River nunca fica passivo (evita Check majoritário como na MAO_AF!).
    if (isRiver && tier === 1 && !isDefensor) {
      const pBetTot = pBetP + pBetG;
      if (pBetTot < 0.85) {
        const falta = 0.85 - pBetTot;
        pCheck = Math.max(0, pCheck - falta);
        pBetG += falta;
      }
    }
    // 2) DEFENSOR OOP no Flop/Turn preserva disciplina no-donk (teto de 15% donk).
    if (isDefensor && !isIP && !isRiver) {
      const pBetTot = pBetP + pBetG;
      if (pBetTot > 0.15) {
        const excesso = pBetTot - 0.15;
        pCheck += excesso;
        const esc = 0.15 / pBetTot;
        pBetP *= esc; pBetG *= esc;
      }
    }
    // 3) River com ar/mão fraca (tier >= 5) em SPR raso (<= 1.8): ZERO blefe-shove sem fold equity.
    if (isRiver && tier >= 5 && isFinite(spr) && spr > 0 && spr <= 1.8) {
      pCheck += pBetP + pBetG;
      pBetP = 0;
      pBetG = 0;
    }

    // Sizings ancorados na textura, street, multiway, pote capado e SPR.
    const szP = _applyCaps(isRiver ? '33%' : (texClass === 'DRY' || texClass === 'MONO' ? '33%' : '33%'), mw, capped);
    const szG = isRiver
      ? (tier === 1 && !mw && !capped && isAgg ? '125%' : (mw ? '75%' : (capped ? '75%' : '75%')))
      : _applyCaps(texClass === 'MONO' ? '33%' : '66%', mw, capped);
    const tipoG = (szG === '125%') ? 'Overbet' : 'Bet';

    // Se szP === szG (ex.: Monotone ou capped onde ambos ficam em 33-40%), funde numa aposta limpa.
    const aP = _acaoBet('Bet', szP, spr);
    const aG = _acaoBet(tipoG, szG, spr);
    const mesmaAposta = aP.type === aG.type && aP.sizing === aG.sizing;

    const lista = [];
    if (pCheck >= 0.10) lista.push(_acao('Check', pCheck));
    if (mesmaAposta) {
      if (pBetP + pBetG >= 0.10) {
        aP.freq = pBetP + pBetG;
        if (regraAcao.marginal) aP.marginal = regraAcao.marginal;
        lista.push(aP);
      }
    } else {
      if (pBetP >= 0.10) {
        aP.freq = pBetP;
        if (regraAcao.marginal) aP.marginal = regraAcao.marginal;
        lista.push(aP);
      }
      if (pBetG >= 0.10) {
        aG.freq = pBetG;
        if (regraAcao.marginal) aG.marginal = regraAcao.marginal;
        lista.push(aG);
      }
    }
    return _normalizarMix(lista, regraAcao);
  }

  function _normalizarMix(lista, fallback) {
    if (!lista.length) return [fallback];
    const tot = lista.reduce((s, a) => s + a.freq, 0);
    if (!(tot > 0)) return [fallback];
    lista.forEach(a => { a.freq = Math.round((a.freq / tot) * 1000) / 1000; });
    lista.sort((a, b) => b.freq - a.freq);
    // Garante soma exata 1.000
    const soma = lista.reduce((s, a) => s + a.freq, 0);
    lista[0].freq = Math.round((lista[0].freq + (1 - soma)) * 1000) / 1000;
    return lista;
  }

  // Pré-flop: decide pela REGIÃO da mão no spot (preflop-engine.js).
  function _regiaoDoTier(tier) {
    if (!isFinite(tier)) return null;
    return tier <= 2 ? 'VALOR' : tier <= 6 ? 'CONTINUA' : tier === 7 ? 'MARGINAL' : 'FORA';
  }
  function _netPreFlop(input) {
    const acaoPre = String(input.acao || '');
    const eh4B5B = /vs_4Bet|vs_5Bet|vs_Raise_and_4Bet|vs_Raise_and_5Bet/i.test(acaoPre);
    let regiao = input.regiao;
    if (!regiao) {
      // Trava anti-spew: contra 4-bet / 5-bet sem range explícito, NUNCA promove AKo/JJ/TT (tier=1..2 genérico) a jam cego!
      if (eh4B5B) {
        const mao = String(input.hand || '').toUpperCase();
        regiao = (mao === 'AA' || mao === 'KK') ? 'VALOR' : (mao === 'QQ' || mao === 'AKS') ? 'CONTINUA' : 'FORA';
      } else {
        regiao = _regiaoDoTier(Number(input.tier));
      }
    }
    if (!regiao) return _acao('Fold', 1.0);
    const stack = Number(input.stackBB) || 0;
    const bet = Number(input.betVilao) || 0;
    const players = Number(input.players) || 0;
    const joga = regiao === 'VALOR' || regiao === 'CONTINUA';

    if (input.facingAllin) return _acao(joga ? 'Call' : 'Fold', 1.0);

    if (input.isLimp) {
      if (regiao === 'VALOR') return _acao('Raise', 1.0, stack > 0 && stack <= 15 ? 'ALL-IN' : String(4 + Math.max(1, players)));
      if (input.heroPos === 'BB') return _acao('Check', 1.0);
      if (regiao === 'CONTINUA' && stack >= 25) return _acao('Call', 1.0);
      return _acao('Fold', 1.0);
    }

    if (input.facingBet) {
      if (regiao === 'VALOR') return _acao('Raise', 1.0, (bet >= 5 || (stack > 0 && stack <= 25)) ? 'ALL-IN' : '3x');
      if (regiao === 'CONTINUA') return _acao('Call', 1.0);
      return _acao('Fold', 1.0);
    }

    if (!joga) return _acao('Fold', 1.0);
    if (stack > 0 && stack <= 12) return _acao('Raise', 1.0, 'ALL-IN');
    return _acao('Raise', 1.0, input.heroPos === 'SB' ? '3' : '2');
  }

  // API única. Devolve lista de ações (1 ação na política pura, ou mix normalizado quando modeloProbs entra).
  function computeNet(input) {
    if (!input) return null;
    if (input.isPreflop) {
      const a = _netPreFlop(input);
      return a ? [a] : null;
    }
    const regra = _netPosFlopRegra(input);
    if (!regra) return null;
    if (input.modeloProbs) return _mesclarComModelo(regra, input);
    return [regra];
  }

  // Refinamento BIDIRECIONAL por EQUITY na Fase 2 (quando a equity real + Radar chegam):
  //   1) CALL/FOLD marginal → segue o veredito real de equity vs pot odds.
  //   2) AGRESSÃO MARGINAL (THIN_VALUE / SEMIBLUFF) → rebaixa se equity real não sustentar.
  //   3) PROMOÇÃO (CHECK → BET): quando a Fase 1 sugeriu Check sem aposta na frente, mas a equity
  //      real é dominante no River (ex.: >= 82% qualquer papel, ou >= 66% IP/NEUTRO/AGRESSOR com
  //      alvos que pagam) ou no Turn (>= 80% IP/NEUTRO/AGRESSOR), promove para aposta de valor!
  // Devolve 'CALL' | 'FOLD' | 'CHECK' | 'BET' ou null para manter.
  function refinarVsEquity(currentType, verdictDecision, opts) {
    opts = opts || {};
    const t = String(currentType || '').toUpperCase();
    const ehCallFold = t.includes('CALL') || t.includes('FOLD');
    if (ehCallFold) {
      if (verdictDecision === 'FOLD') return 'FOLD';
      if (verdictDecision === 'CALL') {
        // Preserva Folds estruturais (guardrails EV+ da REDE e LimpExploit) contra promoção ingênua por equidade bruta:
        if (t.includes('FOLD')) {
          const eqNum = Number(opts.equity);
          const poNum = Number(opts.potOdds);
          const tier = opts.tier != null && isFinite(Number(opts.tier)) ? Number(opts.tier) : null;
          const draw = String(opts.drawStatus || 'CLEAN').toUpperCase();
          const strongDraw = draw === 'COMBO' || draw === 'NFD' || draw === 'OESD';
          const fdDraw = draw === 'FD';
          const street = String(opts.street || '').toUpperCase();
          const isTurnOrRiver = street === 'TURN' || !!opts.isRiver || street === 'RIVER';
          const texClass = opts.texture ? _texClass(opts.texture, street) : '';
          const nVil = Number(opts.nViloes) || (opts.multiway ? 2 : 1);

          // 1) Ar puro (tier >= 6 sem draw forte/flush) ou Turn/River VWET com mão fraca (tier >= 5 sem draw forte) NUNCA vira Call.
          if (tier != null && tier >= 6 && !strongDraw && !fdDraw) return null;
          if (isTurnOrRiver && texClass === 'VWET' && tier != null && tier >= 5 && !strongDraw) return null;

          // 2) LimpExploit (matchType='EXPLOIT'): overfold intencional contra limper apostando — só promove com folga clara (+10% eq e mão feita/draw forte).
          if (String(opts.matchType || '').toUpperCase() === 'EXPLOIT') {
            if (!(isFinite(eqNum) && isFinite(poNum) && eqNum >= poNum + 10 && ((tier != null && tier <= 3) || strongDraw))) return null;
          }

          // 3) Falso 2-pares em MW, 4-way+ com bluff-catcher fraco, ou tier 5 sem draw no Turn/River/MW exigem margem sólida (+7% a +8%).
          if (opts.multiway && (opts.falsoDoisPares || (nVil >= 3 && tier != null && tier >= 4)) && !strongDraw) {
            if (!(isFinite(eqNum) && isFinite(poNum) && eqNum >= poNum + 8)) return null;
          }
          if (tier === 5 && !strongDraw && !fdDraw && (isTurnOrRiver || opts.multiway)) {
            if (!(isFinite(eqNum) && isFinite(poNum) && eqNum >= poNum + 7)) return null;
          }
        }
        return 'CALL';
      }
      return null;
    }

    const eq = Number(opts.equity);
    if (!isFinite(eq)) return null;

    // (3) PROMOÇÃO BIDIRECIONAL: Check passivo com equity dominante vira Value Bet!
    if (t === 'CHECK' && opts.facingBet === false) {
      const podeLiderar = !!(opts.isIP || opts.isNeutro || opts.isAgg);
      const temAlvos = opts.alvosFatia == null || opts.alvosFatia >= 0.04;
      if (opts.isRiver) {
        if (eq >= 82) return 'BET';
        if (eq >= 66 && podeLiderar && temAlvos) return 'BET';
      } else if (opts.street === 'TURN') {
        if (eq >= 80 && podeLiderar) return 'BET';
      }
      return null;
    }

    // (2) REBAIXAMENTO: agressão marginal sem sustentação de equity real.
    const marginal = String(opts.marginal || '').toUpperCase();
    if (!marginal) return null;
    const floor = marginal === 'THIN_VALUE' ? 50 : 25;
    if (eq >= floor) return null;
    const ehRaise = t.includes('RAISE') || t.includes('ALL-IN') || t.includes('SHOVE');
    if (ehRaise) {
      if (verdictDecision === 'CALL' || verdictDecision === 'FOLD') return verdictDecision;
      return 'FOLD';
    }
    return 'CHECK';
  }

  // Constrói a ação de valor dimensionada quando refinarVsEquity promove CHECK -> BET na Fase 2.
  function acaoValorFase2(opts) {
    opts = opts || {};
    const eq = Number(opts.equity) || 75;
    const spr = Number(opts.spr);
    const mw = !!opts.multiway;
    const capped = !!opts.capped;
    let sz;
    if (opts.isRiver) {
      if (eq >= 88) sz = mw ? '75%' : (capped ? '75%' : '100%');
      else if (eq >= 76) sz = mw ? '66%' : '75%';
      else sz = mw ? '40%' : '50%';
    } else {
      sz = mw ? '50%' : (capped ? '40%' : '66%');
    }
    return _acaoBet('Bet', sz, spr);
  }

  // Bandas grossas do DB pós-flop que droparam o tamanho da aposta (betcat) e/ou a textura/multiway.
  // Quando todas as bandas reais com betcat (NO, ABSURDA, EXATO, TRANSICAO, VILAO_STACK, STACK, VILAO, AUXILIAR)
  // deram miss, essas bandas grossas podem puxar floats/raises de c-bet 25% HU contra apostas grandes, overbets,
  // all-ins, potes multiway ou boards 3-Flush/4-Flush. Este guard devolve true nos cenários perigosos para que a
  // REDE v2 (com SPR, textura, multiway, pot odds e Fase 2 de equity real) assuma em vez da média cega.
  const _BANDAS_SEM_BETCAT = new Set(['GENÉRICA', 'CLUSTER', 'POSICAO', 'PAPEL', 'PISO', 'FAMÍLIA']);
  const _BANDAS_CEGAS_BOARD = new Set(['POSICAO', 'PAPEL', 'PISO', 'FAMÍLIA']);
  const _BANDAS_INTERM_SEM_TEXTURA = new Set(['VILAO_STACK', 'STACK', 'VILAO']);
  const _ANCORAS_FE_NET = [0.20, 0.33, 0.50, 0.75, 1.00, 1.50, 2.00, 2.50];

  function _parseSizingFracNet(sz, fallback) {
    if (sz != null && sz !== '-' && !/x/i.test(String(sz))) {
      const s = String(sz).trim();
      const temPct = s.includes('%');
      let n = parseFloat(s.replace(',', '.').replace(/[^0-9.]/g, ''));
      if (isFinite(n) && n > 0) {
        if (temPct || n > 3.5) n /= 100;
        if (n >= 0.08 && n <= 4.0) return n;
      }
    }
    const fb = Number(fallback);
    return (isFinite(fb) && fb > 0) ? fb : NaN;
  }

  function _feNoSizingNet(feDesiste, sizingPct, fallbackFE) {
    const fb = Number(fallbackFE);
    const base = (feDesiste && isFinite(feDesiste.fe)) ? Number(feDesiste.fe) : (isFinite(fb) ? fb : NaN);
    const curva = feDesiste && feDesiste.fePorSizing;
    if (!Array.isArray(curva) || curva.length !== _ANCORAS_FE_NET.length || !(sizingPct > 0) || !isFinite(sizingPct)) {
      return base;
    }
    const n = _ANCORAS_FE_NET.length;
    if (sizingPct <= _ANCORAS_FE_NET[0]) return Math.max(0, Math.min(1, curva[0]));
    if (sizingPct >= _ANCORAS_FE_NET[n - 1]) return Math.max(0, Math.min(1, curva[n - 1]));
    for (let i = 0; i < n - 1; i++) {
      const a0 = _ANCORAS_FE_NET[i], a1 = _ANCORAS_FE_NET[i + 1];
      if (sizingPct >= a0 && sizingPct <= a1) {
        const t = Math.log(sizingPct / a0) / Math.log(a1 / a0);
        return Math.max(0, Math.min(1, curva[i] + t * (curva[i + 1] - curva[i])));
      }
    }
    return base;
  }

  function deveSubstituirBandaGrossa(matchType, actionsList, input, opts) {
    if (!input || input.isPreflop) return false;
    opts = opts || {};
    const dict = String(opts.dict || '').toUpperCase();
    const matchedKey = String(opts.matchedKey || '');
    // Em pote Multiway, ABSURDA_VA e PERFEITA_VA são estudos Heads-Up servidos como fallback (chave sem _MW_):
    const ehFallbackHUMultiway = !!input.multiway && (dict === 'ABSURDA_VA' || dict === 'PERFEITA_VA'
      || ((matchType === 'ABSURDA' || matchType === 'EXATO') && !!matchedKey && !matchedKey.includes('_MW_')));
    const ehIntermSemTextura = _BANDAS_INTERM_SEM_TEXTURA.has(matchType);

    if (!_BANDAS_SEM_BETCAT.has(matchType) && !ehIntermSemTextura && !ehFallbackHUMultiway) return false;

    const tier = Number(input.tier);
    const ehUmPar = _ehUmParOuMenos(input.forcaPos);
    const draw = String(input.drawStatus || 'CLEAN').toUpperCase();
    const strongDraw = draw === 'COMBO' || draw === 'NFD' || draw === 'OESD';
    const fdDraw = draw === 'FD';
    const facingBet = !!input.facingBet;
    const facingAllin = !!input.facingAllin;
    const facingRaise = !!input.facingRaise || /_(3bet|4bet|5bet)$/i.test(String(input.acaoPos || ''));
    const mw = !!input.multiway;
    const street = String(input.street || '').toUpperCase();
    const isRiver = street === 'RIVER';
    const spr = Number(input.spr);
    const texClass = _texClass(input.texture, street);
    const pot = Number(input.potTotal) || 0;
    const bet = Number(input.betVilao) || 0;
    const call = Number(input.paraPagar) > 0 ? Number(input.paraPagar) : bet;
    const potAntes = Math.max(0.01, pot - bet);
    const ratioPot = bet > 0 ? bet / potAntes : 0;
    const req = (pot + call) > 0 ? call / (pot + call) : 0;
    const topAcao = Array.isArray(actionsList) && actionsList[0] ? String(actionsList[0].type || '').toUpperCase() : '';

    if (ehFallbackHUMultiway) {
      if (facingAllin && tier >= 5 && !strongDraw) return true;
      if (facingBet && (ratioPot >= 0.65 || req >= 0.35) && tier >= 5 && !strongDraw && !fdDraw) return true;
      const nVil = Number(input.nViloes) || 2;
      if (!facingBet && nVil >= 2 && tier >= 6 && !strongDraw && !fdDraw && /BET|OVERBET|ALL-?IN/.test(topAcao)) return true;
      return false;
    }

    // Bandas intermediárias que mantêm betcat mas DROPARAM TEXTURA (VILAO_STACK, STACK, VILAO — e VILAO dropa stack):
    // preservam especificidade em boards normais, mas não podem servir linhas de board seco em boards críticos (VWET /
    // MONO / Double-Paired / Trips) nem enfrentar raise/check-raise com <= 1 par sem redraw forte.
    const ehTexCritica = texClass === 'VWET' || texClass === 'MONO' || /double-paired|trips/i.test(String(input.texture || ''));
    if (ehIntermSemTextura) {
      if (ehTexCritica) {
        if ((facingBet || facingAllin) && (tier >= 3 || ehUmPar) && !strongDraw && !fdDraw
            && (facingAllin || facingRaise || ratioPot >= 0.55 || req >= 0.28 || isRiver)) {
          return true;
        }
        if (!facingBet && tier >= 5 && !strongDraw && !fdDraw && /BET|OVERBET|ALL-?IN/.test(topAcao)) {
          return true;
        }
      }
      if (facingRaise && (tier >= 3 || ehUmPar) && !strongDraw && !fdDraw
          && (street === 'TURN' || isRiver || texClass === 'WET' || ehTexCritica || /dynamic/i.test(String(input.texture || '')) || matchType === 'VILAO')) {
        return true;
      }
      if (matchType === 'VILAO' && facingAllin && isFinite(spr) && spr >= 2.2 && (tier >= 3 || ehUmPar) && !strongDraw) {
        return true;
      }
      return false;
    }

    // 1) Contra ALL-IN: nunca confiar em banda que dropou betcat (mistura c-bet 25% com shove).
    if (facingAllin) return true;

    // 2) Enfrentando aposta em banda cega a board + betcat (POSICAO, PAPEL, PISO, FAMÍLIA):
    if (facingBet && _BANDAS_CEGAS_BOARD.has(matchType)) {
      if (tier >= 5 && !strongDraw && !fdDraw && (ratioPot >= 0.45 || req >= 0.24 || isRiver)) return true;
      if (tier >= 6 && !strongDraw && !fdDraw && (ratioPot >= 0.30 || req >= 0.20)) return true;
      if (texClass === 'VWET' && tier >= 4 && !strongDraw) return true;
      const temMW = Array.isArray(actionsList) && actionsList.some(a => a && a.mw);
      if (mw && !temMW && ratioPot >= 0.40 && tier >= 4 && !strongDraw) return true;
    }

    // 3) Aposta grande (>= 70% pot) em GENÉRICA/CLUSTER (também droparam betcat) com mão fraca sem draw forte/flush.
    if (facingBet && (ratioPot >= 0.70 || req >= 0.35) && tier >= 5 && !strongDraw && !fdDraw) return true;

    // 4) River sem aposta na frente com ar/fraco em SPR raso (<= 1.8): evita blefe-shove sem fold equity.
    if (!facingBet && isRiver && tier >= 5 && isFinite(spr) && spr > 0 && spr <= 1.8) return true;

    return false;
  }

  // Seletor EV+ do banner principal (princípio de equilíbrio de Nash do GTO Wizard):
  //   - Em NÓ / EXATO (ABSURDA) de 1 lançamento puro SEM override exploratório, as ações mistas são
  //     indiferentes em EV no equilíbrio de Nash -> RNG proporcional é válido (podando poeira < 5%).
  //   - Em TODAS as demais bandas (VIZINHO, médias AUXILIAR..FAMÍLIA, REDE/HEURISTICA, EXPLOIT, ou
  //     qualquer ajuste da 2ª Camada EXP/ICM/PKO/MW), as frequências são médias de spots diferentes
  //     ou confiança estatística — sortear caudas minoritárias escolhe ações -EV! A regra ótima de
  //     decisão bayesiana é escolher deterministicamente a ação de MAIOR EV (MAX_EV = rngActions[0]).
  function escolherAcaoEV(rngActions, opts) {
    const list = Array.isArray(rngActions) ? rngActions : [];
    if (!list.length) return { acao: null, modo: 'PURO' };
    if (list.length === 1) return { acao: list[0], modo: 'PURO' };

    opts = opts || {};
    const mt = String(opts.matchType || '').toUpperCase();
    const dict = String(opts.dict || '').toUpperCase();
    const mk = String(opts.matchedKey || '');
    const ehFallbackHUMultiway = !!opts.multiway && (dict === 'ABSURDA_VA' || dict === 'PERFEITA_VA'
      || (!!mk && !mk.includes('_MW_')));
    // Se a 2ª Camada puxou peso CONTRA a ação do topo num NÓ/ABSURDA sem ainda cruzar 50% (ex.: ICM moderado ou amostra
    // parcial 15–30 mãos reduzindo Call 80% -> 58% / Fold 20% -> 42%), desligar o RNG forçaria Call 100% (invertendo o sinal!).
    // Mantém RNG nas frequências deslocadas nesse caso; quando mudou o topo ou reforçou o topo, aplica MAX_EV!
    const manterRngShrinkage = !!opts.ajusteAplicado && !!opts.ajusteReduziuTopo && !opts.mudouTopo;
    const ehEquilibrioGTO = (mt === 'NO' || mt === 'ABSURDA') && !ehFallbackHUMultiway && !!opts.umLancamento
      && (!opts.ajusteAplicado || manterRngShrinkage);

    if (!ehEquilibrioGTO) {
      return { acao: list[0], modo: 'MAX_EV' };
    }

    // Equilíbrio GTO real: descarta poeira numérica de convergência (< 5%) para não sortear ruído.
    const elegiveis = list.filter(a => Number(a.finalFreq) >= 5.0);
    if (elegiveis.length <= 1) {
      return { acao: elegiveis[0] || list[0], modo: 'PURO' };
    }
    const tot = elegiveis.reduce((s, a) => s + Number(a.finalFreq || 0), 0);
    const rollPct = isFinite(Number(opts.roll)) ? Number(opts.roll) : 0;
    const alvo = (Math.max(0, Math.min(99.9999, rollPct)) / 100) * tot;
    let acum = 0;
    let escolhida = elegiveis[0];
    for (const a of elegiveis) {
      acum += Number(a.finalFreq || 0);
      if (alvo <= acum) { escolhida = a; break; }
    }
    return { acao: escolhida, modo: 'RNG' };
  }

  // Portão de EV real na Fase 2 para TODAS as bandas aproximadas pós-flop (nunca altera NÓ / ABSURDA):
  // quando a equidade real (ou Fold Equity real do Radar) prova que uma ação recomendada tem EV
  // estritamente negativo, poda essa ação -EV para Fold (enfrentando aposta) ou Check (blefe -EV).
  function filtrarAcoesNegativoEV(actionsList, ctx) {
    const list = Array.isArray(actionsList) ? actionsList : [];
    if (!list.length || !ctx) return { actionsList: list, alterou: false, motivo: null };
    const mt = String(ctx.matchType || '').toUpperCase();
    const dict = String(ctx.dict || '').toUpperCase();
    const mk = String(ctx.matchedKey || '');
    const ehFallbackHUMultiway = !!ctx.multiway && (dict === 'ABSURDA_VA' || dict === 'PERFEITA_VA'
      || (mt === 'ABSURDA' && !!mk && !mk.includes('_MW_')));
    if ((mt === 'NO' || mt === 'ABSURDA') && !ehFallbackHUMultiway) return { actionsList: list, alterou: false, motivo: null };

    const eq = Number(ctx.equity);
    if (!isFinite(eq)) return { actionsList: list, alterou: false, motivo: null };
    const tier = Number(ctx.tier);
    const draw = String(ctx.drawStatus || 'CLEAN').toUpperCase();
    const strongDraw = draw === 'COMBO' || draw === 'NFD' || draw === 'OESD';

    // 1) Enfrentando aposta: EV(Call) = Eq*(Pot+Call) - Call vs EV(Fold) = 0.
    if (ctx.facingBet) {
      const potOdds = Number(ctx.potOdds);
      if (!(potOdds > 0)) return { actionsList: list, alterou: false, motivo: null };
      const margem = ctx.facingAllin ? 1.5 : 6.0;
      const vereditoFold = ctx.verdictDecision === 'FOLD';
      const evNegativo = vereditoFold && eq <= potOdds - margem;
      if (!evNegativo) return { actionsList: list, alterou: false, motivo: null };

      const ehCall = (t) => String(t || '').toUpperCase().includes('CALL');
      const ehRaise = (t) => /RAISE|3BET|4BET|5BET|ALL-?IN|SHOVE/i.test(String(t || ''));
      const ehFold = (t) => String(t || '').toUpperCase().includes('FOLD');
      const ehUmParEv = _ehUmParOuMenos(ctx.forcaPos);
      // Quando o call já é estritamente -EV (eq <= potOdds - margem) e o herói não tem draw forte (COMBO/NFD/OESD),
      // um Raise residual de <= 1 par (tier >= 3, ehUmParEv ou eq < 38%) não pode sobreviver e ser inflado para 100%!
      const removerRaiseFraco = !strongDraw && ((isFinite(tier) && tier >= 3) || ehUmParEv || eq < 38);

      let mudou = false;
      let foldFreq = 0;
      const mantidas = [];
      for (const a of list) {
        if (ehFold(a.type)) { foldFreq += Number(a.freq) || 0; continue; }
        if (ehCall(a.type) || (removerRaiseFraco && ehRaise(a.type))) {
          foldFreq += Number(a.freq) || 0;
          mudou = true;
          continue;
        }
        mantidas.push(Object.assign({}, a));
      }
      if (!mudou) return { actionsList: list, alterou: false, motivo: null };
      if (foldFreq > 0) mantidas.push(_acao('Fold', foldFreq));
      const norm = _normalizarMix(mantidas, _acao('Fold', 1.0));
      return { actionsList: norm, alterou: true, motivo: `EV(Call)<0: eq ${eq.toFixed(0)}% < odds ${potOdds.toFixed(0)}%` };
    }

    // 2) Sem aposta na frente: EV(Blefe puro) = FE(s)*1 - (1-FE(s))*s + (1-FE(s))*Eq*(1+2s) vs EV(Check) >= 0.
    // Avalia cada opção de Bet pelo seu próprio sizing (inclusive quando Check lidera um mix com Bet secundário!).
    const fdDraw = draw === 'FD';
    if (isFinite(tier) && tier >= 5 && !strongDraw && eq < 25) {
      const ehBet = (t) => /BET|OVERBET|ALL-?IN|SHOVE/i.test(String(t || ''));
      const ehCheck = (t) => String(t || '').toUpperCase().includes('CHECK');
      const eqF = Math.max(0, Math.min(1, eq / 100));
      const bandaSemTex = _BANDAS_CEGAS_BOARD.has(ctx.matchType) || _BANDAS_INTERM_SEM_TEXTURA.has(ctx.matchType);
      const clsTexCtx = ctx.texture ? _texClass(ctx.texture, String(ctx.street || '')) : '';
      const texVW = clsTexCtx === 'VWET' || clsTexCtx === 'MONO' || /double-paired|trips/i.test(String(ctx.texture || ''));
      const limiarBluff = (bandaSemTex && texVW && !fdDraw) ? 0.0 : -0.05;

      let mudou = false;
      let checkFreq = 0;
      let ultimoFE = NaN;
      const mantidas = [];
      for (const a of list) {
        if (ehCheck(a.type)) { checkFreq += Number(a.freq) || 0; continue; }
        if (ehBet(a.type)) {
          const sAcao = _parseSizingFracNet(a.sizing, ctx.sizingPct);
          const feAcao = _feNoSizingNet(ctx.feDesiste, sAcao, ctx.feReal);
          if (isFinite(feAcao) && isFinite(sAcao) && sAcao > 0) {
            const evBluff = feAcao - (1 - feAcao) * sAcao + (1 - feAcao) * eqF * (1 + 2 * sAcao);
            if (evBluff < limiarBluff) {
              checkFreq += Number(a.freq) || 0;
              mudou = true;
              ultimoFE = feAcao;
              continue;
            }
          }
        }
        mantidas.push(Object.assign({}, a));
      }
      if (mudou) {
        if (checkFreq > 0) mantidas.push(_acao('Check', checkFreq));
        const norm = _normalizarMix(mantidas, _acao('Check', 1.0));
        const feTxt = isFinite(ultimoFE) ? (ultimoFE * 100).toFixed(0) : (Number(ctx.feReal || 0) * 100).toFixed(0);
        return { actionsList: norm, alterou: true, motivo: `EV(Bluff)<0: FE ${feTxt}%, eq ${eq.toFixed(0)}%` };
      }
    }

    return { actionsList: list, alterou: false, motivo: null };
  }

  global.FloorNet = {
    computeNet, refinarVsEquity, acaoValorFase2,
    deveSubstituirBandaGrossa, escolherAcaoEV, filtrarAcoesNegativoEV,
    tamanhoRaise: _raiseSize
  };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).FloorNet;
}
