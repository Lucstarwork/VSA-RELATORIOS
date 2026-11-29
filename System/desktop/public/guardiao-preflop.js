// desktop/public/guardiao-preflop.js
// Guardião de stack tier & stack profundo no pré-flop — fonte única de verdade
// usada pelo motor-worker.js (via importScripts) e pelos testes em Node.
//
// - Tier curto (<= 12bb): converte Raise/3bet incompatíveis com o stack efetivo
//   nos fallbacks AUXILIAR/GENÉRICA/VIZINHO/INFERIDA em All-in, preservando freq.
// - Stack profundo (> 25bb): quando empréstimo/média herda um All-in do regime raso,
//   converte em Raise/3bet dimensionado (2.5bb RFI, 3x vs agressão), preservando freq.
// - EXATO e empréstimo do mesmo stack (PRE_STACK) passam intocados.

(function (global) {
  'use strict';

  function _stackTierGuardiao(stackBB, posicao) {
    if (stackBB <= 6) return { permiteRaise: false, permite3bet: false };
    if (stackBB <= 8) return { permiteRaise: true, permite3bet: false };
    if (stackBB <= 12) {
      const ehBlinds = (posicao === 'SB' || posicao === 'BB');
      return { permiteRaise: true, permite3bet: ehBlinds };
    }
    return { permiteRaise: true, permite3bet: true };
  }

  function _classificarAcaoPreflop(type, selectedAcao) {
    const t = String(type || '').toUpperCase().trim();
    if (t === 'ALL-IN' || t === 'ALLIN' || t === 'SHOVE' || t.includes('ALL-IN') || t.includes('ALLIN')) return 'ALLIN';
    const ehRaise = (t === 'RAISE' || t === 'MIN-RAISE' || t === 'BET');
    const eh3bet = (t === '3BET');
    if (selectedAcao === 'Unopened') {
      if (ehRaise) return 'RAISE_OPEN';
      return 'OUTRO';
    }
    if (selectedAcao === 'vs_Raise') {
      if (ehRaise || eh3bet) return '3BET';
      return 'OUTRO';
    }
    return 'OUTRO';
  }

  // Acima deste stack efetivo (bb) um All-in pré-flop deixa de ser a linha padrão de MTT
  // (push/fold e re-jam vivem até ~25bb). Complemento simétrico do tier curto (<=6-12bb).
  const TETO_SHOVE_PROFUNDO_BB = 25;

  // Raise-família no pré-flop (destino da conversão e alvo de fusão). All-in é a ORIGEM, não entra aqui.
  function _ehRaisePreflop(type) {
    const t = String(type || '').toUpperCase().trim();
    if (t.includes('ALL-IN') || t.includes('ALLIN') || t === 'SHOVE') return false;
    return t === 'RAISE' || t === 'MIN-RAISE' || t === 'BET' || t === '3BET' || t === '4BET';
  }

  function aplicarGuardiaoStackProfundo(actionsList, stackBB, selectedAcao) {
    if (!Array.isArray(actionsList) || actionsList.length === 0) {
      return { actionsList: [], convertidas: 0 };
    }
    const eff = Number(stackBB);
    if (!isFinite(eff) || eff <= TETO_SHOVE_PROFUNDO_BB) {
      return { actionsList: actionsList.slice(), convertidas: 0 };
    }
    const temAllin = actionsList.some((ac) => _classificarAcaoPreflop(ac.type, selectedAcao) === 'ALLIN');
    if (!temAllin) return { actionsList: actionsList.slice(), convertidas: 0 };

    const sizeRaise = (selectedAcao === 'Unopened') ? '2.5' : '3x';
    let raiseAcumulada = null;
    let convertidas = 0;
    const out = [];

    for (const acao of actionsList) {
      const ehAllin = _classificarAcaoPreflop(acao.type, selectedAcao) === 'ALLIN';
      if (ehAllin || _ehRaisePreflop(acao.type)) {
        if (ehAllin) convertidas++;
        if (raiseAcumulada) {
          raiseAcumulada.freq += acao.freq;
        } else {
          raiseAcumulada = Object.assign({}, acao, { type: 'Raise', sizing: sizeRaise });
          out.push(raiseAcumulada);
        }
      } else {
        out.push(acao);
      }
    }

    return { actionsList: out, convertidas };
  }

  function aplicarGuardiaoStackTier(actionsList, stackBB, posicao, selectedAcao) {
    if (!Array.isArray(actionsList) || actionsList.length === 0) {
      return { actionsList: [], convertidas: 0 };
    }
    const tier = _stackTierGuardiao(stackBB, posicao);
    if (tier.permiteRaise && tier.permite3bet) {
      return { actionsList: actionsList.slice(), convertidas: 0 };
    }

    let allinAcumulada = null;
    let convertidas = 0;
    const out = [];

    for (const acao of actionsList) {
      const cat = _classificarAcaoPreflop(acao.type, selectedAcao);
      const dropar =
        (cat === 'RAISE_OPEN' && !tier.permiteRaise) ||
        (cat === '3BET' && !tier.permite3bet);

      if (dropar) {
        convertidas++;
        if (allinAcumulada) {
          allinAcumulada.freq += acao.freq;
        } else {
          allinAcumulada = Object.assign({}, acao, { type: 'ALL-IN' });
          out.push(allinAcumulada);
        }
      } else if (cat === 'ALLIN') {
        if (allinAcumulada) {
          allinAcumulada.freq += acao.freq;
        } else {
          allinAcumulada = Object.assign({}, acao);
          out.push(allinAcumulada);
        }
      } else {
        out.push(acao);
      }
    }

    return { actionsList: out, convertidas };
  }

  function aplicarGuardioesPreflop(actionsList, matchType, stackBB, posicao, selectedAcao) {
    if (matchType !== 'AUXILIAR' && matchType !== 'GENÉRICA' && matchType !== 'VIZINHO' && matchType !== 'INFERIDA') {
      return { actionsList: actionsList, curto: 0, profundo: 0 };
    }
    const r = aplicarGuardiaoStackTier(actionsList, stackBB, posicao, selectedAcao);
    const rp = aplicarGuardiaoStackProfundo(r.actionsList, stackBB, selectedAcao);
    return { actionsList: rp.actionsList, curto: r.convertidas, profundo: rp.convertidas };
  }

  global.GuardiaoPreflop = {
    _stackTierGuardiao,
    _classificarAcaoPreflop,
    TETO_SHOVE_PROFUNDO_BB,
    _ehRaisePreflop,
    aplicarGuardiaoStackProfundo,
    aplicarGuardiaoStackTier,
    aplicarGuardioesPreflop
  };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).GuardiaoPreflop;
}
