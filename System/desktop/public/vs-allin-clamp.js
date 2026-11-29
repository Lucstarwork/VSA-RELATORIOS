// desktop/public/vs-allin-clamp.js
// Trava de legalidade contra all-in. Quando o vilão está all-in, o conjunto de ações
// legais colapsa para {Call, Fold} — não existe Raise/Bet/Check. Qualquer camada
// (DB, PISO, EXPLOIT e principalmente a REDE/floor-net) pode devolver uma ação
// agressiva sem saber disso; este módulo é a última palavra que garante legalidade.
//
// Regra de autoridade: se a fonte já devolveu SÓ ações legais (call/fold, inclusive
// mix estudado do DB), confia nela e passa direto. Se veio qualquer ação ILEGAL
// (raise/bet/overbet/check-raise/shove/all-in/check), a recomendação da fonte não é
// confiável contra o all-in — descarta e usa o veredito de equity (a mesma decisão
// que o rodapé mostra: equity vs pot odds). É isso que elimina o "clicou shove, deu
// raise": o master passa a espelhar o veredito, nunca uma ação impossível.

(function (global) {
  'use strict';

  // Mesma paleta do resto do painel (verde = seguir/valor, vermelho = fold).
  function _acao(type, freq, color, bg) {
    return { type, freq: freq == null ? 1.0 : freq, sizing: '-', color, bg, heuristica: true };
  }

  // Ação única pronta pro painel a partir de um veredito 'CALL' | 'FOLD'.
  function verdictAction(verdict) {
    if (String(verdict).toUpperCase() === 'CALL') return _acao('Call', 1.0, 'text-green-500', 'bg-green-500');
    return _acao('Fold', 1.0, 'text-red-500', 'bg-red-500');
  }

  // Uma ação é ilegal contra all-in se implica pôr mais fichas do que só igualar,
  // ou se é um check (não dá pra checar enfrentando aposta).
  function _ilegalVsAllin(type) {
    const t = String(type).toUpperCase();
    if (t.includes('CALL')) return false;
    if (t.includes('FOLD')) return false;
    // check-raise contém "raise"; check puro cai aqui também — ambos ilegais.
    return t.includes('RAISE') || t.includes('BET') || t.includes('OVERBET')
        || t.includes('SHOVE') || t.includes('ALL-IN') || t.includes('ALLIN')
        || t.includes('CHECK');
  }

  // Fator de Realização de Equidade (EQR) pós-flop em apostas não-allin (calibrado por PioSOLVER / GTO Wizard):
  //   - All-in ou River: EQR = 1.0 (showdown direto sem ruas futuras de aposta).
  //   - Sem metadados de contexto (chamadas legadas mínimas): EQR = 1.0 (100% retrocompatível).
  //   - Flop/Turn não-allin: ajusta por rua restante, posição (IP vs OOP), multiway, qualidade da mão/draw e textura.
  function calcularEQR(input) {
    if (!input) return 1.0;
    const ehAllin = input.facingAllin !== false;
    const isRiver = !!input.isRiver || String(input.street || '').toUpperCase() === 'RIVER';
    if (ehAllin || isRiver) return 1.0;

    const temCtx = input.street != null || input.isIP != null || input.tier != null
      || input.multiway != null || input.texture != null || input.forcaPos != null;
    if (!temCtx) return 1.0;

    const street = String(input.street || 'FLOP').toUpperCase();
    const outs = Number(input.outs) || 0;
    const tier = input.tier != null && isFinite(Number(input.tier)) ? Number(input.tier) : null;
    const forca = String(input.forcaPos || '').toUpperCase();
    const draw = String(input.drawStatus || '').toUpperCase();
    const tex = String(input.texture || '');
    const nVil = Number(input.nViloes) || (input.multiway ? 2 : 1);
    const lfd = forca.includes('(LFD');
    const drawForteLimpo = outs >= 8 && !lfd;

    let eqr = street === 'TURN' ? 0.94 : 0.90;

    if (input.isIP === false) eqr *= (street === 'TURN' ? 0.90 : 0.86);
    else if (input.isIP === true) eqr *= 1.02;

    if (nVil >= 3) eqr *= 0.80;
    else if (input.multiway || nVil >= 2) eqr *= 0.88;

    const ehUmPar = /OVP|TPTK|TPGK|TPMK|TPWK|\+ BOARD|^BOARD |\bPAIR\b|^UNDERPAIR/i.test(forca)
      && !/^TWO PAIR \((?!OVP|\d+(ST|ND|RD|TH) PAIR \+ BOARD|UNDERPAIR)/.test(forca);

    if (drawForteLimpo) {
      eqr *= 1.04;
    } else if (tier != null && tier <= 2 && !ehUmPar) {
      eqr *= 1.06;
    } else if (tier != null && tier >= 6) {
      eqr *= 0.72;
    } else if ((tier != null && tier === 5) || lfd || draw === 'GSSD') {
      eqr *= 0.82;
    } else if (input.falsoDoisPares) {
      eqr *= 0.84;
    }

    if (/4-Flush|4-Straight/i.test(tex) && !drawForteLimpo && (tier == null || tier >= 3 || ehUmPar)) {
      eqr *= 0.80;
    } else if (/Monotone|3-Flush/i.test(tex) && !drawForteLimpo && (tier == null || tier >= 4 || ehUmPar)) {
      eqr *= 0.86;
    }

    return Math.max(0.45, Math.min(1.05, eqr));
  }

  // Decide call/fold contra aposta pela MESMA regra do veredito do rodapé (_renderVeredito):
  // equity realizada vs pot odds.
  //   - Contra ALL-IN (facingAllin !== false, o padrão desta função): NÃO existem implied odds —
  //     não há fichas futuras para ganhar após o call, vale estritamente Chip-EV (equity >= potOdds).
  //   - Em aposta normal não-allin (facingAllin: false, usado no refino da REDE/EV-Gate): aplica EQR pós-flop
  //     e permite desconto de implied odds apenas com draw limpo (outs >= 8, sem LFD/board pareado/3-Flush/4-way+).
  // Devolve { decision, reason } ou null quando ainda não há equity (mostra "calculando").
  function decideVsAllin(input) {
    if (!input) return null;
    // equity == null é o sinal de "ainda calculando" (mesmo teste do _renderVeredito).
    // Number(null) seria 0, então checa antes de converter.
    if (input.equity == null) return null;
    const equity = Number(input.equity);
    const potOdds = Number(input.potOdds);
    if (!isFinite(equity)) return null;
    if (!isFinite(potOdds) || potOdds <= 0) return null;

    const ehAllin = input.facingAllin !== false;
    if (ehAllin) {
      return equity >= potOdds ? { decision: 'CALL', reason: 'EV' } : { decision: 'FOLD', reason: 'EV' };
    }

    const eqRealizada = equity * calcularEQR(input);
    if (eqRealizada >= potOdds) return { decision: 'CALL', reason: 'EV' };

    const outs = Number(input.outs) || 0;
    const spr = Number(input.spr) || 0;
    const isRiver = !!input.isRiver || String(input.street || '').toUpperCase() === 'RIVER';
    if (isRiver) return { decision: 'FOLD', reason: 'EV' };

    const tex = String(input.texture || '');
    const forca = String(input.forcaPos || '').toUpperCase();
    const draw = String(input.drawStatus || '').toUpperCase();
    const nVil = Number(input.nViloes) || (input.multiway ? 2 : 1);
    const boardPerigosoImplied = /Paired|Trips|Quads|Monotone|3-Flush|4-Flush/i.test(tex) && !forca.includes('(NFD');
    const drawDominado = forca.includes('(LFD') || draw === 'GSSD';
    if (boardPerigosoImplied || drawDominado || nVil >= 3) {
      return { decision: 'FOLD', reason: 'EV' };
    }

    const gap = potOdds - eqRealizada;
    const isTurn = String(input.street || '').toUpperCase() === 'TURN';
    const multPos = input.isIP === false ? 0.75 : 1.0;
    const multMw = (input.multiway || nVil >= 2) ? 0.80 : 1.0;
    const maxGapImplied = (input.street != null ? (isTurn ? 7.5 : 12.5) : 15) * multPos * multMw;
    const maxGapMarg = (input.street != null ? (isTurn ? 5.5 : 9.0) : 10) * multPos * multMw;

    // Implied: draw grande limpo, ainda há rua e stack restante pra pagar quando acertar.
    if (outs >= 8 && gap < maxGapImplied && spr >= 3) return { decision: 'CALL', reason: 'IMPLIED' };
    // Marginal: mais outs exigidos porque o SPR é curto (menos implied disponível).
    if (outs >= 10 && gap < maxGapMarg && spr >= 2 && spr < 3) return { decision: 'CALL', reason: 'MARGINAL' };
    return { decision: 'FOLD', reason: 'EV' };
  }

  // Sanea a lista de ações contra um all-in. verdict = 'CALL' | 'FOLD' | null.
  //   - lista só com ações legais (call/fold) → passa direto (confia no DB estudado).
  //   - opts.reverHeuristica: lista legal heurística (REDE/EXPLOIT, heuristica: true) com veredito
  //     segue o veredito. Só no pós-flop: lá a REDE decide antes da equity real chegar, e o call
  //     dela contradizia o FOLD do rodapé. Quando opts.preservarFoldGuardrail está ativo (Fold 100%
  //     estrutural de LimpExploit ou guardrail de lixo/VWET/MW), não promove Fold -> Call por margem mínima.
  //   - qualquer ação ilegal presente → substitui a lista inteira pelo veredito de equity.
  //   - veredict null → legal passa; ilegal vira best-effort: agride→Call, check→Fold
  //     (garante legalidade mesmo sem equity; o re-render deferido corrige depois).
  function clampVsAllin(actionsList, verdict, opts) {
    const list = Array.isArray(actionsList) ? actionsList : [];
    const temIlegal = list.some((a) => _ilegalVsAllin(a && a.type));
    const temVeredito = verdict === 'CALL' || verdict === 'FOLD';
    const soFoldPuro = !temIlegal && list.length === 1 && String((list[0] && list[0].type) || '').toUpperCase().includes('FOLD');
    if (soFoldPuro && verdict === 'CALL' && opts && opts.preservarFoldGuardrail) {
      return list;
    }
    const reverHeuristica = !!(opts && opts.reverHeuristica) && list.some((a) => a && a.heuristica);
    const reverAproximacao = !!(opts && opts.reverAproximacao) && verdict === 'FOLD';
    if (!temIlegal && list.length && !((reverHeuristica || reverAproximacao) && temVeredito)) return list;

    if (verdict === 'CALL' || verdict === 'FOLD') return [verdictAction(verdict)];

    // Sem veredito de equity: só garante legalidade. Nunca inventa um fold sem base —
    // uma ação agressiva vira Call (igualar) e um check puro vira Fold.
    const t = String((list[0] && list[0].type) || '').toUpperCase();
    if (t.includes('CHECK') && !t.includes('RAISE')) return [verdictAction('FOLD')];
    return [verdictAction('CALL')];
  }

  global.VsAllinClamp = { decideVsAllin, clampVsAllin, verdictAction, calcularEQR };
})(typeof window !== 'undefined' ? window : globalThis);

// Ponte CommonJS pros testes em node.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).VsAllinClamp;
}
