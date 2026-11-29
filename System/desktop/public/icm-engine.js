// Motor de ICM (Independent Chip Model) para MTT:
//  - Mesa Final (<= 9 jogadores): cálculo EXATO de Malmuth-Harville via programação dinâmica em bitmask
//    O(n · 2^n) (~4.608 operações para 9 jogadores = < 0,2 ms, zero aproximação).
//  - Pré-Bolha / Bolha / Reta Final (> 9 jogadores): Bubble Factor calibrado por distância do ITM,
//    tipo de torneio (Regular, PKO, Mystery, Satélite) e assimetria de cobertura (quem cobre quem).
//
// Módulo puro, sem DOM e sem I/O — usado no app e nos testes Node.
(function (global) {
    'use strict';

    // Curva padrão de premiação de Mesa Final MTT (PokerStars 8/9-max regular), normalizada para N lugares.
    const PAYOUT_FT_PADRAO = [0.290, 0.210, 0.150, 0.110, 0.080, 0.060, 0.045, 0.032, 0.023];

    function montarPayouts(nJogadores, itm, tipo) {
        const pagos = Math.max(1, Math.min(nJogadores, itm || nJogadores));
        if (tipo === 'SATELITE') {
            // Satélite: todos os premiados ganham exatamente o mesmo tíquete (ICM extremo).
            const p = new Array(pagos).fill(1 / pagos);
            return p;
        }
        const bruto = PAYOUT_FT_PADRAO.slice(0, pagos);
        while (bruto.length < pagos) bruto.push(bruto[bruto.length - 1] * 0.75);
        const soma = bruto.reduce((a, b) => a + b, 0) || 1;
        return bruto.map(v => v / soma);
    }

    // Malmuth-Harville EXATO via DP em bitmask para até 10 jogadores.
    // Entrada: stacks[] (positivos, em BB ou fichas), payouts[] (soma = 1).
    // Saída: eq[] (fração do prize pool de cada jogador; soma = 1).
    function calcularICM(stacks, payouts) {
        const n = Array.isArray(stacks) ? stacks.length : 0;
        if (n === 0) return [];
        const limpos = stacks.map(s => (s > 0 ? Number(s) : 0));
        const total = limpos.reduce((a, b) => a + b, 0);
        if (!(total > 0)) return new Array(n).fill(0);

        const vivos = limpos.filter(s => s > 0).length;
        if (vivos === 1) {
            const p0 = (payouts && payouts[0]) || 1;
            return limpos.map(s => (s > 0 ? p0 : 0));
        }
        // Proteção: acima de 10 jogadores faz fallback linear (não é FT).
        if (n > 10) return limpos.map(s => s / total);

        const k = Math.min(vivos, (payouts && payouts.length) || vivos);
        const pay = (payouts && payouts.length) ? payouts : montarPayouts(n, k, 'REGULAR');

        const nMasks = 1 << n;
        const dp = new Float64Array(nMasks);
        const eq = new Float64Array(n);
        dp[0] = 1.0;

        // Agrupa máscaras por popcount (lugar r = 0..k-1).
        const porR = Array.from({ length: k }, () => []);
        for (let m = 0; m < nMasks; m++) {
            // Conta bits e ignora máscaras com jogadores zerados
            let c = 0;
            let ok = true;
            for (let i = 0; i < n; i++) {
                if (m & (1 << i)) {
                    if (limpos[i] <= 0) { ok = false; break; }
                    c++;
                }
            }
            if (ok && c < k) porR[c].push(m);
        }

        for (let r = 0; r < k; r++) {
            const premio = pay[r] || 0;
            const masks = porR[r];
            for (let idx = 0; idx < masks.length; idx++) {
                const mask = masks[idx];
                const probMask = dp[mask];
                if (probMask <= 0) continue;
                let rem = 0;
                for (let i = 0; i < n; i++) if (!(mask & (1 << i)) && limpos[i] > 0) rem += limpos[i];
                if (!(rem > 0)) continue;
                for (let i = 0; i < n; i++) {
                    if ((mask & (1 << i)) || limpos[i] <= 0) continue;
                    const p = probMask * (limpos[i] / rem);
                    eq[i] += p * premio;
                    if (r + 1 < k) dp[mask | (1 << i)] += p;
                }
            }
        }
        return Array.from(eq);
    }

    // Mistura $EV de ICM com ChipEV para formatos onde parte do prize pool está em bounties (PKO/Mystery).
    function eqEfetivaFT(stacks, itm, tipo, payoutsCustom = null) {
        const total = stacks.reduce((a, b) => a + Math.max(0, b), 0) || 1;
        const chipEq = stacks.map(s => Math.max(0, s) / total);
        const pay = Array.isArray(payoutsCustom) && payoutsCustom.length ? payoutsCustom : montarPayouts(stacks.length, itm, tipo);
        const icmEq = calcularICM(stacks, pay);
        if (tipo === 'PKO') {
            // Em PKO na FT, ~55% da premiação restante é payout tradicional e ~45% bounties (mais próximo de ChipEV).
            return icmEq.map((v, i) => 0.55 * v + 0.45 * chipEq[i]);
        }
        if (tipo === 'MYSTERY') {
            return icmEq.map((v, i) => 0.65 * v + 0.35 * chipEq[i]);
        }
        return icmEq;
    }

    // Bubble Factor EXATO na Mesa Final entre `idxHeroi` e `idxVilao`.
    // BF = (E_agora - E_perde) / (E_ganha - E_agora).
    function bubbleFactorFT(stacks, idxHeroi, idxVilao, opcoes = {}) {
        const opts = Array.isArray(opcoes) ? { payouts: opcoes } : (opcoes || {});
        const { potMorto = 1.5, itm = null, tipo = 'REGULAR', payouts = null } = opts;
        if (!Array.isArray(stacks) || idxHeroi < 0 || idxVilao < 0 || idxHeroi === idxVilao) return null;
        if (idxHeroi >= stacks.length || idxVilao >= stacks.length) return null;
        const sH = Number(stacks[idxHeroi]) || 0;
        const sV = Number(stacks[idxVilao]) || 0;
        if (!(sH > 0) || !(sV > 0)) return null;

        const eff = Math.min(sH, sV);
        const morto = Math.max(0, Number(potMorto) || 0);
        const agora = eqEfetivaFT(stacks, itm || stacks.length, tipo, payouts);

        const stWin = stacks.slice();
        stWin[idxHeroi] = sH + eff + morto;
        stWin[idxVilao] = Math.max(0, sV - eff);
        const ganha = eqEfetivaFT(stWin, itm || stacks.length, tipo, payouts);

        const stLose = stacks.slice();
        stLose[idxHeroi] = Math.max(0, sH - eff);
        stLose[idxVilao] = sV + eff + morto;
        const perde = eqEfetivaFT(stLose, itm || stacks.length, tipo, payouts);

        const calcBF = (eNow, eWin, eLose) => {
            const ganho = eWin - eNow;
            const perda = eNow - eLose;
            if (ganho <= 1e-9) return perda > 1e-9 ? 8.0 : 1.0;
            if (perda <= 0) return 1.0;
            return Math.max(1.0, Math.min(8.0, Math.round((perda / ganho) * 100) / 100));
        };

        const bfHeroi = calcBF(agora[idxHeroi], ganha[idxHeroi], perde[idxHeroi]);
        // Para o vilão, ganhar significa hero perder (stLose) e perder significa hero ganhar (stWin)
        const bfVilao = calcBF(agora[idxVilao], perde[idxVilao], ganha[idxVilao]);
        return { bfHeroi, bfVilao, exato: true };
    }

    // Classifica a fase do torneio a partir de (restantes, itm, tipo).
    function classificarFase(restantes, itm, tipo = 'REGULAR') {
        if (!(restantes >= 2)) return { fase: 'EARLY', rotulo: '', ativa: false };
        if (restantes <= 9) {
            if (itm && restantes > itm) return { fase: 'BOLHA_FT', rotulo: 'BOLHA FT', ativa: true };
            return { fase: 'FT', rotulo: 'FT', ativa: true };
        }
        if (!(itm >= 1)) return { fase: 'EARLY', rotulo: '', ativa: false };
        if (restantes <= itm) {
            if (restantes <= Math.max(18, Math.round(itm * 0.25))) {
                return { fase: 'RETA_FINAL', rotulo: 'RETA FINAL', ativa: true };
            }
            return { fase: 'ITM', rotulo: 'ITM', ativa: tipo !== 'PKO' };
        }
        const margemBolha = Math.max(3, Math.min(6, Math.round(itm * 0.08)));
        if (restantes <= itm + margemBolha) {
            return { fase: 'BOLHA', rotulo: 'BOLHA', ativa: true };
        }
        const fatorPre = tipo === 'SATELITE' ? 1.55 : 1.35;
        if (restantes <= Math.ceil(itm * fatorPre)) {
            return { fase: 'PRE_BOLHA', rotulo: 'PRÉ-BOLHA', ativa: true };
        }
        return { fase: 'EARLY', rotulo: '', ativa: false };
    }

    // Calcula o estado ICM completo para uma mão (usa Malmuth-Harville exato na FT, ou modelo calibrado pré-FT).
    function analisarICM({
        restantes,
        itm,
        tipo = 'REGULAR',
        heroStack = 0,
        heroStackBB = 0,
        vilaoStack = 0,
        vilaoStackBB = 0,
        stacksViloesAtras = null,
        mediaStack = 0,
        mediaBB = 0,
        stacksMesa = null,
        idxHeroi = 0,
        idxVilao = -1,
        indicesViloesAtras = null,
        potMorto = 1.5
    } = {}) {
        const faseInfo = classificarFase(restantes, itm, tipo);
        if (!faseInfo.ativa) {
            return { ativo: false, fase: faseInfo.fase, rotulo: '', bfHeroi: 1.0, bfVilao: 1.0, exato: false, restantes, itm, tipo };
        }

        // Caso 1: Mesa Final (restantes <= 9) com stacks reais lidos na mesa -> ICM EXATO!
        // Em Unopened (indicesViloesAtras com 1+ oponentes ainda por falar atrás do herói), avalia o confronto contra
        // todos os jogadores atrás e toma o pior risco ICM real (maior bfHeroi; desempate pelo maior stack atrás),
        // evitando que um micro-stack no BB mascare um Chip Leader sentado no BTN/SB atrás do herói!
        if (restantes <= 9 && Array.isArray(stacksMesa) && stacksMesa.length >= 2 && idxHeroi >= 0) {
            let ft = null;
            if (Array.isArray(indicesViloesAtras) && indicesViloesAtras.length > 0) {
                for (const iV of indicesViloesAtras) {
                    if (iV == null || iV < 0 || iV === idxHeroi || iV >= stacksMesa.length) continue;
                    const cand = bubbleFactorFT(stacksMesa, idxHeroi, iV, { potMorto, itm, tipo });
                    if (!cand) continue;
                    if (!ft || cand.bfHeroi > ft.bfHeroi + 1e-6
                        || (Math.abs(cand.bfHeroi - ft.bfHeroi) <= 1e-6 && (Number(stacksMesa[iV]) || 0) > (ft._sV || 0))) {
                        ft = Object.assign({}, cand, { _sV: Number(stacksMesa[iV]) || 0 });
                    }
                }
            } else if (idxVilao >= 0) {
                ft = bubbleFactorFT(stacksMesa, idxHeroi, idxVilao, { potMorto, itm, tipo });
            }
            if (ft) {
                return {
                    ativo: ft.bfHeroi >= 1.08 || ft.bfVilao >= 1.25,
                    fase: faseInfo.fase,
                    rotulo: faseInfo.rotulo,
                    bfHeroi: ft.bfHeroi,
                    bfVilao: ft.bfVilao,
                    exato: true,
                    restantes, itm, tipo
                };
            }
        }

        // Caso 2: Pré-Bolha / Bolha / ITM / Reta Final -> Bubble Factor calibrado com assimetria de cobertura.
        const sH = Math.max(1, Number(heroStack || heroStackBB) || 25);
        const maiorAtras = Array.isArray(stacksViloesAtras) && stacksViloesAtras.length > 0
            ? Math.max(...stacksViloesAtras.map(x => Number(x) || 0))
            : 0;
        const sV = Math.max(1, maiorAtras > 0 ? maiorAtras : (Number(vilaoStack || vilaoStackBB) || sH));
        const med = Math.max(5, Number(mediaStack || mediaBB) || Math.max(sH, sV));

        // Base do risco de eliminação pela proximidade da bolha/payjump
        let riscoBase = 0;
        if (faseInfo.fase === 'BOLHA' || faseInfo.fase === 'BOLHA_FT') {
            const dist = Math.max(1, restantes - itm);
            riscoBase = dist === 1 ? 0.65 : dist <= 2 ? 0.52 : 0.40;
        } else if (faseInfo.fase === 'PRE_BOLHA') {
            const razao = (restantes - itm) / Math.max(1, itm * 0.35);
            riscoBase = Math.max(0.14, 0.34 * (1 - Math.min(1, razao) * 0.65));
        } else if (faseInfo.fase === 'FT') {
            riscoBase = 0.48;
        } else if (faseInfo.fase === 'RETA_FINAL') {
            riscoBase = 0.24;
        } else if (faseInfo.fase === 'ITM') {
            riscoBase = 0.12;
        }

        // Multiplicador pelo formato do torneio
        let multTipo = 1.0;
        if (tipo === 'SATELITE') multTipo = (faseInfo.fase === 'BOLHA' || faseInfo.fase === 'PRE_BOLHA') ? 2.4 : 1.8;
        else if (tipo === 'PKO') multTipo = (faseInfo.fase === 'FT' || faseInfo.fase === 'RETA_FINAL') ? 0.72 : 0.55;
        else if (tipo === 'MYSTERY') multTipo = (faseInfo.fase === 'BOLHA' || faseInfo.fase === 'PRE_BOLHA') ? 1.25 : 0.70;

        // Stacks médios (0.6x a 1.5x da média) sofrem mais ICM que micro-stacks desesperados (< 0.25x) ou mega chip leaders.
        const fatorTamanho = (s) => {
            const r = s / med;
            if (r < 0.25) return 0.65;
            if (r < 0.6) return 0.90;
            if (r <= 1.6) return 1.12;
            return 0.95;
        };

        // Fração do próprio stack em risco no confronto contra o oponente (quem cobre arrisca muito menos!)
        const fracRiscoHeroi = Math.min(1, sV / sH);
        const fracRiscoVilao = Math.min(1, sH / sV);

        const bfHeroi = Math.max(1.0, Math.min(8.0, Math.round((1 + riscoBase * multTipo * fatorTamanho(sH) * Math.pow(fracRiscoHeroi, 1.35)) * 100) / 100));
        const bfVilao = Math.max(1.0, Math.min(8.0, Math.round((1 + riscoBase * multTipo * fatorTamanho(sV) * Math.pow(fracRiscoVilao, 1.35)) * 100) / 100));

        return {
            ativo: bfHeroi >= 1.12 || bfVilao >= 1.35,
            fase: faseInfo.fase,
            rotulo: faseInfo.rotulo,
            bfHeroi,
            bfVilao,
            exato: false,
            restantes, itm, tipo
        };
    }

    // Equity necessária sob ICM dada a equity necessária em ChipEV (0..1) e o Bubble Factor (>= 1).
    function equityNecessariaICM(reqChipEV, bf) {
        if (!(reqChipEV > 0)) return 0;
        if (reqChipEV >= 1) return 1;
        const b = Math.max(1, Number(bf) || 1);
        return (reqChipEV * b) / (1 + reqChipEV * (b - 1));
    }

    const API = {
        PAYOUT_FT_PADRAO,
        montarPayouts,
        calcularICM,
        bubbleFactorFT,
        classificarFase,
        analisarICM,
        equityNecessariaICM
    };

    if (typeof module !== 'undefined' && module.exports) module.exports = API;
    global.ICMEngine = API;
})(typeof window !== 'undefined' ? window : globalThis);
