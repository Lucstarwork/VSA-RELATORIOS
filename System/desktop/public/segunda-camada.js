// 2ª Camada Inteligente de Validação EV+ (Perfil Real do Vilão + Bounty PKO + ICM Automático).
//
// Módulo puro, determinístico, sem DOM e sem I/O — usado no app (index.html) e nos testes Node.
//
// Regras de ouro (EV+ e segurança com validações duplas):
//  1. Precedência absoluta do acervo: se a resposta veio de um NÓ/EXATO já estudado no Format ICM,
//     a aproximação de ICM sobre ChipEV NÃO atua (o solver ICM do acervo manda soberano).
//  2. Amostra mínima rigorosa nos perfis: < 15 mãos sem nota manual => peso 0 (100% GTO).
//     Entre 15 e 45 mãos, o peso (confiança) cresce suavemente (shrinkage estatístico).
//     Nota manual explícita em C:\HH\NOTAS\notes.*.xml entra imediatamente com confiança 0,75.
//  3. Bounty PKO: só soma fichas equivalentes quando o herói COBRE o vilão (sem cobrir não há bounty).
//  4. Trava anti-EV-: nunca inverte mãos óbvias (topo extremo do range nem lixo absoluto contra calling station),
//     nunca gera ação ilegal (ex.: Raise contra all-in), e normaliza sempre as frequências para 100%.
(function (global) {
    'use strict';

    const ICM = global.ICMEngine || (typeof require === 'function' ? require('./icm-engine.js') : null);

    const MIN_MAOS_PERFIL = 15;
    const MAOS_CONFIANCA_PLENA = 45;
    const K_PKO_PADRAO = 0.30;

    // Ordem canônica de força pré-flop MTT das 169 mãos (0 = AA top 0,6% ... 168 = 72o 100%).
    const ORDEM_169 = (
        'AA KK QQ JJ TT AKs AQs AJs KQs AKo 99 ATs KJs QJs JTs AQo 88 KTs QTs A9s KQo J9s T9s A8s 77 ' +
        'AJo KJo K9s Q9s A7s A5s 98s A4s QJo KTo A6s T8s A3s 66 J8s A2s 87s ATo QTo K8s JTo 97s 76s ' +
        'K7s Q8s 55 A9o K6s 86s T7s K5s 65s A8o Q7s K9o J7s 44 96s 75s K4s A7o Q6s 54s T9o A5o K3s ' +
        'Q9o 85s J9o 33 K2s A6o Q5s 64s 74s A4o T6s J6s Q4s 95s 22 A3o 53s Q3s K8o J5s 84s T8o A2o ' +
        'Q2s 63s J4s 98o 43s K7o J3s 73s T5s 94s 87o J8o Q8o K6o J2s 52s T4s 83s 93s 62s T3s K5o 76o ' +
        'Q7o 42s 97o 86o T2s 92s 72s K4o J7o 65o Q6o 82s 32s K3o T7o 54o Q5o 75o 96o K2o Q4o J6o 64o ' +
        '85o Q3o T6o J5o 74o 53o Q2o 95o J4o 63o 84o 43o J3o T5o 94o J2o 73o T4o 52o 83o 93o T3o 62o ' +
        '42o T2o 92o 82o 32o 72o'
    ).split(/\s+/);
    const RANK_169 = Object.create(null);
    ORDEM_169.forEach((m, idx) => { RANK_169[m] = Math.round(((idx + 1) / ORDEM_169.length) * 1000) / 10; });

    const VALOR_CARTA = { A: 14, K: 13, Q: 12, J: 11, T: 10, '9': 9, '8': 8, '7': 7, '6': 6, '5': 5, '4': 4, '3': 3, '2': 2 };

    // Normaliza 2 cartas ("6c","5d" ou "65o" / "1010" / "A10s") para chave canônica 169 ("65o", "54s", "AA", "TT", "ATs").
    function normalizarMao169(c1, c2) {
        if (c1 && !c2) {
            const raw = String(c1).trim();
            const s = raw.replace(/10/g, 'T');
            if (RANK_169[s] != null) return s;
            const p = raw.split(/\s+/);
            if (p.length === 2) return normalizarMao169(p[0], p[1]);
            return null;
        }
        if (!c1 || !c2) return null;
        const a = String(c1).trim(), b = String(c2).trim();
        const r1 = a.slice(0, -1).toUpperCase().replace('10', 'T');
        const r2 = b.slice(0, -1).toUpperCase().replace('10', 'T');
        const n1 = a.slice(-1).toLowerCase(), n2 = b.slice(-1).toLowerCase();
        const v1 = VALOR_CARTA[r1], v2 = VALOR_CARTA[r2];
        if (!v1 || !v2) return null;
        if (v1 === v2) return r1 + r2;
        const hi = v1 > v2 ? r1 : r2;
        const lo = v1 > v2 ? r2 : r1;
        return hi + lo + (n1 === n2 ? 's' : 'o');
    }

    function rankMao169(mao) {
        const k = normalizarMao169(mao);
        return (k && RANK_169[k] != null) ? RANK_169[k] : null;
    }

    const WHEEL_SUITED = new Set(['A5s', 'A4s', 'A3s', 'A2s']);
    const CONECTOR_3B_LIGHT = new Set(['54s', '65s', '64s', '75s', '74s', '85s', '86s', '96s', 'T7s', 'J7s', 'K6s', 'K5s', 'K4s', 'K3s', 'K2s', 'Q8s', 'Q7s', 'Q6s']);
    const PREMIUM_TOPO = new Set(['AA', 'KK', 'QQ', 'AKs', 'AKo']);

    // Avalia um showdown pré-flop revelado no HH (mão exata + posição + ação pré-flop + stack).
    // Validação dupla: ignora push/fold curto (< 8 BB) e check grátis do BB para zero falso positivo.
    function avaliarShowdownPreFlop({ mao, pos = '', acao = '', stackBB = 0 } = {}) {
        const neutro = { tipo: 'NORMAL', sdAgro: 0, sdPassivo: 0, sdLoose: 0, sdNit: 0, rotulo: null };
        const m = normalizarMao169(mao);
        const pct = m ? RANK_169[m] : null;
        if (!m || pct == null || !acao) return neutro;
        // Trava de stack curto (< 8 BB): shove/open largo é push/fold padrão, não anomalia de perfil.
        if (stackBB > 0 && stackBB < 8) return neutro;

        const p = String(pos || '').toUpperCase();
        const a = String(acao || '').toUpperCase();
        const suited = m.endsWith('s');
        const par = m.length === 2;
        const ehEP = p === 'UTG' || p === 'UTG1';
        const ehMP = p === 'LJ' || p === 'MP' || p === 'HJ';
        const ehLP = p === 'CO' || p === 'BTN' || p === 'SB';
        const tagPos = p || '?';

        if (a === 'OPEN') {
            const [limLoose, limExt] = ehEP ? [26, 44]
                : (ehMP ? [36, 54]
                    : (p === 'CO' ? [50, 68] : [70, 84]));
            if (pct > limExt) {
                return { tipo: 'OPEN_EXTREMO', sdAgro: ehEP ? 1.8 : 1.5, sdPassivo: 0, sdLoose: ehEP ? 2.5 : 2.2, sdNit: 0, rotulo: `${tagPos} open ${m}` };
            }
            if (pct > limLoose) {
                return { tipo: 'OPEN_LOOSE', sdAgro: 0.6, sdPassivo: 0, sdLoose: 1.2, sdNit: 0, rotulo: `${tagPos} open ${m}` };
            }
            return neutro;
        }

        if (a === '3BET') {
            if ((!suited && !par && pct > 42) || (suited && pct > 62)) {
                return { tipo: '3BET_LOUCURA', sdAgro: 2.6, sdPassivo: 0, sdLoose: 2.0, sdNit: 0, rotulo: `${tagPos} 3B ${m}` };
            }
            if (CONECTOR_3B_LIGHT.has(m) || (pct > 34 && !WHEEL_SUITED.has(m))) {
                const foraPos = !ehLP || (stackBB > 0 && stackBB < 45);
                return {
                    tipo: '3BET_LIGHT',
                    sdAgro: foraPos ? 1.5 : 1.1,
                    sdPassivo: 0,
                    sdLoose: foraPos ? 1.0 : 0.7,
                    sdNit: 0,
                    rotulo: `${tagPos} 3B ${m}`
                };
            }
            if (PREMIUM_TOPO.has(m)) {
                return { tipo: '3BET_VALOR', sdAgro: 0, sdPassivo: 0, sdLoose: 0, sdNit: 0.7, rotulo: null };
            }
            return neutro;
        }

        if (a === '4BET') {
            if (pct > 25 && !(WHEEL_SUITED.has(m) && (stackBB === 0 || stackBB >= 45))) {
                return { tipo: '4BET_LOUCURA', sdAgro: 2.6, sdPassivo: 0, sdLoose: 2.0, sdNit: 0, rotulo: `${tagPos} 4B ${m}` };
            }
            if (PREMIUM_TOPO.has(m)) {
                return { tipo: '4BET_VALOR', sdAgro: 0, sdPassivo: 0, sdLoose: 0, sdNit: 0.7, rotulo: null };
            }
            return neutro;
        }

        if (a === 'LIMP' || a === 'LIMP_CALL') {
            if (p === 'BB' && a === 'LIMP') return neutro;
            if (PREMIUM_TOPO.has(m) && (ehEP || ehMP)) {
                return { tipo: 'LIMP_PREMIUM', sdAgro: 0, sdPassivo: 2.2, sdLoose: 0.4, sdNit: 0.4, rotulo: `${tagPos} limp ${m}` };
            }
            const limLimp = (ehEP || ehMP) ? 50 : 66;
            if (pct > limLimp) {
                return { tipo: 'LIMP_LIXO', sdAgro: 0, sdPassivo: 1.8, sdLoose: 1.5, sdNit: 0, rotulo: `${tagPos} limp ${m}` };
            }
            return neutro;
        }

        if (a === 'CALL_3BET') {
            if (pct > 44) {
                return { tipo: 'CALL_3BET_LIXO', sdAgro: 0, sdPassivo: 2.2, sdLoose: 1.8, sdNit: 0, rotulo: `${tagPos} call 3B ${m}` };
            }
            return neutro;
        }

        if (a === 'COLD_CALL') {
            if (PREMIUM_TOPO.has(m) && p !== 'BTN' && p !== 'BB') {
                return { tipo: 'FLAT_NIT', sdAgro: 0, sdPassivo: 0.8, sdLoose: 0, sdNit: 1.2, rotulo: `${tagPos} flat ${m}` };
            }
            const limCC = p === 'BB' ? 78 : 55;
            if (pct > limCC) {
                return { tipo: 'COLD_CALL_LIXO', sdAgro: 0, sdPassivo: 1.8, sdLoose: 1.8, sdNit: 0, rotulo: `${tagPos} call ${m}` };
            }
            return neutro;
        }

        return neutro;
    }

    // Padrão recomendado de cores de etiqueta do PokerStars (0..7) quando não há palavra-chave no texto da nota.
    // 0: Azul claro (Maníaco), 1: Verde (Rec Passivo/Fish), 2: Amarelo-verde (Rec Loose),
    // 3: Amarelo (Regular), 4: Vermelho (Reg Forte), 5: Roxo (Nit), 6: Azul escuro (Reg), 7: Ciano (Loose Agro).
    const LABEL_COR_PADRAO = {
        0: 'MANIACO',
        1: 'REC_PASSIVO',
        2: 'REC_LOOSE',
        3: 'REG',
        4: 'REG',
        5: 'NIT',
        6: 'REG',
        7: 'MANIACO'
    };

    const PERFIL_META = {
        MANIACO:     { curto: 'MAN', rotulo: 'MANÍACO',     cor: 'maniaco', dica: 'Muito agressivo (range largo): defenda mais largo e valorize bluff-catchers.' },
        REC_PASSIVO: { curto: 'REC', rotulo: 'REC PASSIVO', cor: 'rec',     dica: 'Limpa/paga demais e agride pouco: corte blefes puros, aposte fino por valor e respeite raises.' },
        REC_LOOSE:   { curto: 'REC', rotulo: 'REC LOOSE',   cor: 'rec',     dica: 'Joga mãos demais pré-flop: range mais fraco que GTO — amplie value bets e isolamentos.' },
        NIT:         { curto: 'NIT', rotulo: 'NIT',         cor: 'nit',     dica: 'Muito fechado (range forte): roube sem resistência e fold mãos dominadas vs 3-bet/raise.' },
        REG:         { curto: 'REG', rotulo: 'REG',         cor: 'reg',     dica: 'Frequências equilibradas próximas ao GTO.' },
        NEUTRO:      { curto: '',    rotulo: 'Amostra baixa', cor: 'neutro', dica: 'Amostra baixa — mantendo estratégia GTO padrão.' }
    };

    function pctInt(num, den) {
        if (!den || den <= 0) return null;
        return Math.round((num / den) * 100);
    }

    function _tagDoTextoNota(s) {
        const txt = String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        if (!txt) return null;
        if (/\b(maluc|maniac|louc|doid|agro|spew|lag\b|hyper|blefa muito|bluffa|shovador)/.test(txt)) return 'MANIACO';
        if (/\b(nit\b|tight|rocha|medros|duro\b|so joga premium|passivo tight)/.test(txt)) return 'NIT';
        if (/\b(calling|station|passiv|limper|limpa|pagador|paga tudo|fish passiv)/.test(txt)) return 'REC_PASSIVO';
        if (/\b(fish|recreativ|frango|pato\b|loose|largo\b|fraco\b|doador|recrea)/.test(txt)) return 'REC_LOOSE';
        if (/\b(reg\b|regular|bom\b|solido|gto\b|pro\b|forte\b)/.test(txt)) return 'REG';
        return null;
    }

    // Interpreta nota do PokerStars: 1º palavra-chave no texto da nota, 2º nome customizado da etiqueta <label>, 3º cor da etiqueta (0..7).
    function perfilDaNota(nota) {
        if (!nota) return null;
        const porTexto = _tagDoTextoNota(nota.texto);
        if (porTexto) return porTexto;
        const porNomeLabel = _tagDoTextoNota(nota.labelTexto);
        if (porNomeLabel) return porNomeLabel;
        if (nota.label != null && nota.label >= 0 && LABEL_COR_PADRAO[nota.label] && nota.usarCor !== false) {
            return LABEL_COR_PADRAO[nota.label];
        }
        return null;
    }

    function classificarPerfil(st, nota = null) {
        const m = (st && st.maos) || 0;
        const nick = (st && st.nick) || (nota && nota.player) || '';
        const vpip = pctInt(st && st.vpip, m);
        const pfr = pctInt(st && st.pfr, m);
        const limp = (st && st.limpOpp >= 6) ? pctInt(st.limp, st.limpOpp) : null;
        const threeBet = (st && st.threeBetOpp >= 8) ? pctInt(st.threeBet, st.threeBetOpp) : null;
        const foldTo3Bet = (st && st.foldTo3BetOpp >= 5) ? pctInt(st.foldTo3Bet, st.foldTo3BetOpp) : null;
        const cbet = (st && st.cbetOpp >= 5) ? pctInt(st.cbet, st.cbetOpp) : null;
        const foldToCbet = (st && st.foldToCbetOpp >= 5) ? pctInt(st.foldToCbet, st.foldToCbetOpp) : null;
        const wtsd = (st && st.sawFlop >= 6) ? pctInt(st.wtsd, st.sawFlop) : null;

        const sdAgro = (st && st.sdAgro) || 0;
        const sdPassivo = (st && st.sdPassivo) || 0;
        const sdLoose = (st && st.sdLoose) || 0;
        const sdNit = (st && st.sdNit) || 0;
        const showdowns = (st && Array.isArray(st.showdowns)) ? st.showdowns.slice(-4) : [];

        let tag = 'NEUTRO';
        let confianca = 0;
        let origem = 'nenhuma';

        const tagNota = perfilDaNota(nota);

        if (m >= MIN_MAOS_PERFIL) {
            confianca = Math.min(1, Math.round(((m - MIN_MAOS_PERFIL + 5) / (MAOS_CONFIANCA_PLENA - MIN_MAOS_PERFIL + 5)) * 100) / 100);
            origem = 'stats';
            const gap = (vpip != null && pfr != null) ? (vpip - pfr) : 0;
            const muitoLimp = limp != null && limp >= 22;
            const agroExtremo = (vpip >= 36 && pfr >= 24)
                || (threeBet != null && threeBet >= 14 && vpip >= 28)
                || (sdAgro >= 2.2 && (pfr >= 18 || vpip >= 26 || sdAgro >= 3.0));
            const nit = (m >= 20 && vpip <= 16)
                || (m >= 25 && vpip <= 20 && pfr <= 10)
                || (sdNit >= 2.0 && vpip <= 22 && sdAgro < 1.0 && sdLoose < 1.0);
            const passivoLoose = muitoLimp
                || (vpip >= 36 && gap >= 20)
                || (vpip >= 45 && pfr <= 15)
                || (vpip >= 24 && pfr <= 9 && gap >= 17)
                || (sdPassivo >= 2.0 && (gap >= 10 || (limp != null && limp >= 12) || sdPassivo >= 3.0));
            const loose = vpip >= 34 || (sdLoose >= 2.2 && (vpip >= 25 || sdLoose >= 3.0));

            if (agroExtremo) tag = 'MANIACO';
            else if (passivoLoose) tag = 'REC_PASSIVO';
            else if (nit) tag = 'NIT';
            else if (loose) tag = 'REC_LOOSE';
            else tag = 'REG';
            if (showdowns.length && tag !== 'REG') origem = 'stats+showdown';
        } else if (sdAgro >= 2.2 || sdPassivo >= 2.0 || sdLoose >= 2.2) {
            // Evidência bayesiana concreta de showdown fora da árvore (ex.: abriu 65o UTG, 3-bet lixo, call 3B com K4o):
            // desbloqueia leitura precoce com confiança moderada calibrada mesmo abaixo de 15 mãos.
            origem = 'showdown';
            if (sdAgro >= 2.2 && sdAgro >= sdPassivo) {
                tag = 'MANIACO';
                confianca = Math.min(0.68, Math.round((0.35 + sdAgro * 0.09) * 100) / 100);
            } else if (sdPassivo >= 2.0 && sdPassivo >= sdAgro) {
                tag = 'REC_PASSIVO';
                confianca = Math.min(0.65, Math.round((0.35 + sdPassivo * 0.09) * 100) / 100);
            } else {
                tag = 'REC_LOOSE';
                confianca = Math.min(0.65, Math.round((0.35 + sdLoose * 0.08) * 100) / 100);
            }
        }

        // Nota manual do usuário: vale desde a 1ª mão (conf 0,75) e reforça/desempata amostras pequenas (< 35m).
        if (tagNota && (m < 35 || tag === 'NEUTRO')) {
            tag = tagNota;
            confianca = Math.max(confianca, 0.75);
            origem = m >= MIN_MAOS_PERFIL ? 'nota+stats' : (showdowns.length ? 'nota+showdown' : 'nota');
        }

        const meta = PERFIL_META[tag] || PERFIL_META.NEUTRO;
        return {
            nick,
            maos: m,
            tag,
            curto: meta.curto,
            rotulo: meta.rotulo,
            cor: meta.cor,
            confianca,
            origem,
            notaTexto: (nota && nota.texto) || '',
            showdowns,
            vpip, pfr, limp, threeBet, foldTo3Bet, cbet, foldToCbet, wtsd,
            dica: meta.dica
        };
    }

    function tooltipPerfil(p) {
        if (!p) return '';
        const linhas = [];
        if (p.nick || p.rotulo) linhas.push(`${p.nick || 'Vilão'} · ${p.rotulo}${p.maos ? ` (${p.maos}m)` : ''}`);
        if (p.notaTexto) linhas.push(`Nota: "${p.notaTexto}"`);
        if (p.showdowns && p.showdowns.length) linhas.push(`Showdowns: ${p.showdowns.join(' · ')}`);
        const s1 = [];
        if (p.vpip != null) s1.push(`VPIP ${p.vpip}%`);
        if (p.pfr != null) s1.push(`PFR ${p.pfr}%`);
        if (p.limp != null) s1.push(`Limp ${p.limp}%`);
        if (p.threeBet != null) s1.push(`3B ${p.threeBet}%`);
        if (s1.length) linhas.push(s1.join(' · '));
        const s2 = [];
        if (p.foldTo3Bet != null) s2.push(`F3B ${p.foldTo3Bet}%`);
        if (p.cbet != null) s2.push(`CB ${p.cbet}%`);
        if (p.foldToCbet != null) s2.push(`FCB ${p.foldToCbet}%`);
        if (p.wtsd != null) s2.push(`WTSD ${p.wtsd}%`);
        if (s2.length) linhas.push(s2.join(' · '));
        if (p.dica) linhas.push(p.dica);
        return linhas.join('\n');
    }

    // Fator de poder do Bounty (kPKO) dinâmico por estágio do torneio (O'Kearney & Carter / GTO Wizard PKO):
    //   - Early stage (> 3x ITM ou >= 60 BB por startingStack): ~0.32
    //   - Mid stage: 0.30 (K_PKO_PADRAO)
    //   - Perto da bolha / ITM: 0.28 -> 0.25
    //   - Reta final / FT (3–9 jogadores): 0.21 -> 0.24 (metade dos bounties já saiu do prize pool e o ICM pesa)
    //   - Heads-Up (2 jogadores): 0.40 (o campeão também embolsa 100% do próprio bounty!)
    function calcularFatorKPKO({ restantes = null, itm = null, startingStack = null, bb = null } = {}) {
        const rest = restantes != null && isFinite(Number(restantes)) && Number(restantes) > 0 ? Number(restantes) : null;
        const nItm = itm != null && isFinite(Number(itm)) && Number(itm) > 0 ? Number(itm) : null;
        if (rest === 2) return 0.40;
        if (rest != null && rest >= 3 && rest <= 9) {
            return Math.round((0.21 + ((rest - 3) / 6) * 0.03) * 1000) / 1000;
        }
        if (rest != null && nItm != null) {
            const r = rest / nItm;
            if (r <= 0.35) return 0.24;
            if (r <= 1.00) return 0.26;
            if (r <= 1.35) return 0.28;
            if (r >= 3.00) return 0.32;
            return K_PKO_PADRAO;
        }
        if (startingStack > 0 && bb > 0) {
            const ssBB = startingStack / bb;
            if (ssBB >= 60) return 0.32;
            if (ssBB < 6) return 0.23;
            if (ssBB < 15) return 0.26;
        }
        return K_PKO_PADRAO;
    }

    // Cálculo exato do ajuste de Bounty PKO em BB equivalentes e novas Pot Odds.
    function calcularBountyPKO({
        bountyUSD,
        bountyInicialUSD,
        startingStack,
        bb,
        potTotalBB,
        paraPagarBB,
        cobreVilao,
        eqPct = null,
        kPKO = null,
        restantes = null,
        itm = null,
        usarEstagioAutomatico = false
    } = {}) {
        if (!(bountyUSD > 0) || !(bountyInicialUSD > 0) || !(startingStack > 0) || !(bb > 0)) return null;
        const kEfetivo = (kPKO != null && isFinite(Number(kPKO)) && Number(kPKO) > 0)
            ? Number(kPKO)
            : ((restantes != null || usarEstagioAutomatico)
                ? calcularFatorKPKO({ restantes, itm, startingStack, bb })
                : K_PKO_PADRAO);
        const mult = Math.round((bountyUSD / bountyInicialUSD) * 100) / 100;
        const bountyBB = Math.round(((mult * startingStack * kEfetivo) / bb) * 100) / 100;
        const temCall = paraPagarBB > 0 && potTotalBB >= 0;
        const potOddsPuro = temCall ? (paraPagarBB / (potTotalBB + paraPagarBB)) * 100 : null;
        if (!cobreVilao) {
            return {
                bountyUSD, bountyInicialUSD, mult, bountyBB, kPKO: kEfetivo, cobreVilao: false,
                potOddsPuro: potOddsPuro != null ? Math.round(potOddsPuro * 10) / 10 : null,
                potOddsPKO: null, quedaOdds: 0, evCallPKO: null, viraCall: false
            };
        }
        const potOddsPKO = temCall ? (paraPagarBB / (potTotalBB + bountyBB + paraPagarBB)) * 100 : null;
        const quedaOdds = (potOddsPuro != null && potOddsPKO != null) ? Math.round((potOddsPuro - potOddsPKO) * 10) / 10 : 0;
        const evCallPKO = (temCall && eqPct != null && isFinite(eqPct))
            ? Math.round((((eqPct / 100) * (potTotalBB + bountyBB + paraPagarBB)) - paraPagarBB) * 100) / 100
            : null;
        const viraCall = (eqPct != null && potOddsPuro != null && potOddsPKO != null)
            ? (eqPct >= potOddsPKO && eqPct < potOddsPuro)
            : false;
        return {
            bountyUSD, bountyInicialUSD, mult, bountyBB, kPKO: kEfetivo, cobreVilao: true,
            potOddsPuro: potOddsPuro != null ? Math.round(potOddsPuro * 10) / 10 : null,
            potOddsPKO: potOddsPKO != null ? Math.round(potOddsPKO * 10) / 10 : null,
            quedaOdds, evCallPKO, viraCall
        };
    }

    // ------------------------------------------------------------ utilitários de lista de ações

    const ESTILO_ACAO = {
        FOLD:   { type: 'Fold',   color: 'text-blue-400',   bg: 'bg-blue-500',   sizing: '-' },
        CALL:   { type: 'Call',   color: 'text-green-400',  bg: 'bg-green-500',  sizing: '-' },
        CHECK:  { type: 'Check',  color: 'text-green-400',  bg: 'bg-green-500',  sizing: '-' },
        BET:    { type: 'Bet',    color: 'text-orange-400', bg: 'bg-orange-500', sizing: '0.50' },
        RAISE:  { type: 'Raise',  color: 'text-orange-400', bg: 'bg-orange-500', sizing: '2,10x' },
        ALLIN:  { type: 'All-in', color: 'text-red-400',    bg: 'bg-red-500',    sizing: 'All-in' }
    };

    function familia(type) {
        const u = String(type || '').toUpperCase();
        if (/FOLD|DESIST/.test(u)) return 'FOLD';
        if (/CHECK|PASSO/.test(u)) return 'CHECK';
        if (/CALL|PAGO|LIMP/.test(u)) return 'CALL';
        if (/ALL[-\s]?IN|SHOVE|JAM/.test(u)) return 'ALLIN';
        if (/RAISE|3BET|4BET|5BET|ISO|SQUEEZE/.test(u)) return 'RAISE';
        if (/BET|APOST/.test(u)) return 'BET';
        return 'OUTRA';
    }

    function clonar(lista) {
        return (lista || []).map(a => ({ ...a, freq: Number(a.freq) || 0 }));
    }

    function normalizar(lista) {
        const vivas = lista.filter(a => a.freq > 0.005);
        if (!vivas.length) return [];
        const soma = vivas.reduce((s, a) => s + a.freq, 0);
        if (!(soma > 0)) return [];
        const out = vivas.map(a => ({ ...a, freq: a.freq / soma }));
        out.sort((a, b) => b.freq - a.freq);
        return out;
    }

    function freqDe(lista, fam) {
        return lista.reduce((s, a) => s + (familia(a.type) === fam ? a.freq : 0), 0);
    }

    // Desloca fração `delta` (0..1) do peso das famílias `deFams` para a família `paraFam`.
    // Se `paraFam` não existir na lista, só cria quando `criarSeAusente === true`.
    function deslocarPeso(lista, deFams, paraFam, delta, { criarSeAusente = false, sizingPadrao = null } = {}) {
        if (!(delta > 0.01)) return 0;
        const origens = lista.filter(a => deFams.includes(familia(a.type)) && a.freq > 0.001);
        const disp = origens.reduce((s, a) => s + a.freq, 0);
        if (disp <= 0.01) return 0;

        let destino = lista.find(a => familia(a.type) === paraFam);
        if (!destino) {
            if (!criarSeAusente) return 0;
            const est = ESTILO_ACAO[paraFam] || ESTILO_ACAO.FOLD;
            destino = { type: est.type, freq: 0, sizing: sizingPadrao || est.sizing, color: est.color, bg: est.bg };
            lista.push(destino);
        }

        const movido = Math.min(disp, delta);
        const razao = movido / disp;
        for (const o of origens) o.freq = Math.max(0, o.freq * (1 - razao));
        destino.freq += movido;
        return movido;
    }

    function resumirAcaoTopo(lista) {
        if (!lista || !lista.length) return 'N/A';
        const top = lista[0];
        return `${String(top.type || '').toUpperCase()} ${Math.round((top.freq || 0) * 100)}%`;
    }

    // Identifica "falso dois pares" em board pareado acima do par do herói (ex.: K♠T♥ em T♦J♠2♦J♥ -> "2nd Pair + Board Pair (OK)").
    // Nunca marca Top Pair + Board Pair, Overpair + Board Pair nem Dois Pares reais com as duas cartas da mão.
    function ehFalsoDoisParesBoard(forcaPos) {
        const s = String(forcaPos || '').toUpperCase();
        if (!s) return false;
        return /^(2ND|3RD|4TH|5TH) PAIR \+ BOARD PAIR/.test(s)
            || /^TWO PAIR \((2ND PP-LO|3RD |4TH |5TH |UNDERPAIR)/.test(s)
            || /^BOARD (PAIR|TWO PAIR|TRIPS|FULL HOUSE)/.test(s);
    }

    // Mão pós-flop de no máximo 1 par próprio (inclui Overpairs OVP++/OVP+, TPTK, TP + Board Pair, Two Pair (OVP + Board),
    // pares médios/baixos e mãos sem par). Em CO/BTN/SB vs BB (rangePower >= 8) ou SPR <= 1.5 o GTOEvaluator promove
    // TPTK/OVP+/OVP++ para tierPos=2, mas contra raises/check-raises/shoves/river bets de passivos/nits ou multiway,
    // 1 par NUNCA é monstro invencível (só dois pares reais+, trincas, straights, flushes, full house+).
    function ehUmParOuMenosPos(forcaPos) {
        const s = String(forcaPos || '').trim().toUpperCase();
        if (!s) return false;
        if (s.startsWith('BOARD ')) return true;
        if (ehFalsoDoisParesBoard(s)) return true;
        if (s.includes('OVP') || /\+ BOARD\b/.test(s)) return true;
        if (/(^|\s)(TPTK|TPGK|TPMK|TPWK|TP \+ BOARD PAIR)\b/.test(s)) return true;
        if (/^(2ND|3RD|4TH|5TH)\s+(PP|PAIR)|^UNDERPAIR/.test(s)) return true;
        if (/^(NO PAIR|ACE-HIGH|[AKQJT98765432]-HIGH|\d+\s+OVERCARDS)/.test(s)) return true;
        return false;
    }

    // Mão pós-flop sem par próprio (ar / cartas altas / par apenas na mesa) para corte de blefes contra calling stations / nits.
    function ehMaoSemParPos(forcaPos) {
        const s = String(forcaPos || '').trim().toUpperCase();
        if (!s) return false;
        return /^(NO PAIR|ACE-HIGH|[AKQJT98765432]-HIGH|\d+\s+OVERCARDS|BOARD PAIR)/.test(s);
    }

    // Monstro pós-flop real (2 pares próprios+, set/trips, straight, flush, full house+, ou equidade esmagadora).
    function ehMonstroRealPos(forcaPos, tierPos, equity, limiarEq = 72) {
        const temEq = equity != null && isFinite(equity);
        if (temEq && equity >= limiarEq) return true;
        const s = String(forcaPos || '').trim();
        const tierVal = tierPos != null && isFinite(Number(tierPos));
        if (!s) return tierVal && Number(tierPos) <= 1;
        if (ehUmParOuMenosPos(s)) return false;
        return tierVal && Number(tierPos) <= 2;
    }

    // ------------------------------------------------------------ Motor principal da 2ª Camada

    function ajustarAcoes({
        actionsList,
        matchType = '',
        matchedKey = '',
        formatoDoEstudo = 'CHIP / EV',
        street = 'PREFLOP',
        heroPos = '',
        acaoPre = '',
        acaoPos = '',
        maoPre = '',
        facingAllin = false,
        potTotal = 0,
        paraPagar = 0,
        betVilao = 0,
        stackEfetivo = 0,
        heroBetPre = 0,
        equity = null,       // 0..100
        equityNodelocked = false, // true quando RadarPos já estreitou o range do vilão pelo perfil ao vivo (evita dupla contagem!)
        outs = 0,
        isRiver = false,
        multiway = false,
        nViloesAtivos = 0,   // quantos vilões seguem ativos na rua atual
        nViloesFlop = 0,     // quantos vilões viram o flop (pote 4-way+ = >= 3 vilões)
        forcaPos = '',       // My_Hand_Strength pós-flop (mao-board.js)
        tierPos = null,      // 1..6 (GTOEvaluator)
        forcaPre = null,     // { regiao, tier, continua, mao? }
        perfilVilao = null,  // saída de classificarPerfil()
        bountyPKO = null,    // saída de calcularBountyPKO()
        icm = null           // saída de ICMEngine.analisarICM()
    } = {}) {
        if (!Array.isArray(actionsList) || !actionsList.length) {
            return { actionsList: actionsList || [], aplicada: false, tags: [], detalhes: [] };
        }

        const original = normalizar(clonar(actionsList));
        if (!original.length) return { actionsList, aplicada: false, tags: [], detalhes: [] };

        const lista = clonar(original);
        const gtoTopo = resumirAcaoTopo(original);
        const tags = [];
        const detalhes = [];
        const addTag = (t) => { if (!tags.includes(t)) tags.push(t); };

        // Validação dupla #1 — Precedência absoluta do NÓ estudado no Format ICM (Pré e Pós-Flop):
        //  - Se o match é NÓ nativo já estudado no ICM (matchType === 'NO' com Format ICM), NÃO aplica a aproximação ICM.
        //  - Para TODAS as demais coberturas (REDE/HEURISTICA, BASE/PISO, VIZINHO, EXATO/ABSURDA, FORTE, etc.) ou no Format CHIP / EV,
        //    o motor de ICM atua normalmente (1–2 mesas).
        //  - Perfil Real do Vilão e Bounty PKO SEMPRE atuam independentemente de ser ICM ou CHIP / EV, inclusive em NÓ de ICM.
        const ehNoICM = String(formatoDoEstudo || '').toUpperCase().includes('ICM')
            && matchType === 'NO';
        const icmAtivo = !ehNoICM && !!(icm && icm.ativo);
        const bfH = icmAtivo ? Math.max(1, icm.bfHeroi || 1) : 1;
        const bfV = icmAtivo ? Math.max(1, icm.bfVilao || 1) : 1;

        const pkoAtivo = !!(bountyPKO && bountyPKO.cobreVilao && bountyPKO.bountyBB > 0);
        const confPerfil = (perfilVilao && perfilVilao.confianca > 0 && perfilVilao.tag !== 'REG' && perfilVilao.tag !== 'NEUTRO')
            ? perfilVilao.confianca : 0;
        const tagPerfil = confPerfil > 0 ? perfilVilao.tag : 'NEUTRO';

        const ehPre = street === 'PREFLOP';
        const nVilMax = Math.max(Number(nViloesAtivos) || 0, Number(nViloesFlop) || 0);
        const temEstudoMWProprio = matchType === 'NO' || (!!matchedKey && String(matchedKey).includes('_MW_'));
        // Escudo Multiway ao vivo:
        //  1) 4-Way+ (nVilMax >= 3): solver limita o estudo a 3-way (herói + máx. 2 vilões), sempre protege fora de NÓ.
        //  2) 3-Way (nVilMax === 2) sem estudo MW próprio (fallback HU como ABSURDA_VA/PERFEITA_VA, BASE ou REDE):
        //     protege contra over-calling e blefes puros herdados de spots Heads-Up!
        const eh4WayPlus = !ehPre && !!multiway && nVilMax >= 3 && matchType !== 'NO';
        const eh3WaySemEstudoMW = !ehPre && !!multiway && nVilMax === 2 && !temEstudoMWProprio;
        const ehEscudoMW = eh4WayPlus || eh3WaySemEstudoMW;
        // Disciplina 4-Bet Shove Deep no pool micro (sem NÓ estudado): 4-bet all-in >= 35 BB é fortemente sub-blefado.
        const eh4BetShoveDeepSemNo = ehPre && !!facingAllin && matchType !== 'NO' && stackEfetivo >= 35
            && (/vs_4Bet|vs_5Bet|vs_Raise_and_4Bet|vs_Raise_and_5Bet/i.test(String(acaoPre || ''))
                || (acaoPre === 'vs_All-in' && heroBetPre >= 5));

        // Escudo de Sizing Tell Pré-Flop (sem NÓ): open gigante (>= 3.5 BB e >= 16% do stack efetivo, ex.: 4.57 BB a 20 BB)
        // indica range linear comprometido sem fold equity — não permite que um vizinho Open - Padrão empurre All-in marginal.
        const ehOpenOverbetSemNo = ehPre && !facingAllin && acaoPre === 'vs_Raise' && matchType !== 'NO'
            && betVilao >= 3.5 && stackEfetivo > 0 && (betVilao / stackEfetivo) >= 0.16;

        if (!icmAtivo && !pkoAtivo && !(confPerfil > 0) && !ehEscudoMW && !eh4BetShoveDeepSemNo && !ehOpenOverbetSemNo) {
            return { actionsList, aplicada: false, tags: [], detalhes: [] };
        }

        const temEq = equity != null && isFinite(equity);
        const eqFrac = temEq ? Math.max(0, Math.min(1, equity / 100)) : null;
        // Se o RadarPos (Fase 2) já aplicou nodelocking bayesiano por perfil nos combos do vilão, aplica apenas 35%
        // do deslocamento de equidade residual aqui para não penalizar/bonificar o mesmo perfil duas vezes.
        const kResPerfil = (!ehPre && equityNodelocked) ? 0.35 : 1.0;

        // ============================================================
        // CASO 1: ENFRENTANDO ALL-IN (Pré ou Pós-Flop)
        // Equação matemática exata unificando Perfil + Bounty PKO + ICM BF + Escudos ao vivo (4-way+ / 4-bet deep).
        // ============================================================
        if (facingAllin && temEq && paraPagar > 0 && potTotal >= 0) {
            // Ajuste proporcional de equity pelo perfil do shover (calibrado por MDA + nodelocks GTO Wizard):
            // Shove pós-flop de REC_PASSIVO ou NIT é drasticamente sub-blefado (-10.5% eq) vs GTO;
            // shove de MANÍACO é muito mais largo (+7.0% eq). Nunca derruba monstros (tierPos <= 2 ou eq >= 68%).
            let deltaPerfil = 0;
            const ehMonstroPos = !ehPre && ehMonstroRealPos(forcaPos, tierPos, equity, 68);
            if (confPerfil > 0) {
                const penPassivo = (!ehPre && (tagPerfil === 'REC_PASSIVO' || tagPerfil === 'NIT')) ? -0.105 : -0.055;
                if ((tagPerfil === 'NIT' || tagPerfil === 'REC_PASSIVO') && !ehMonstroPos) deltaPerfil = penPassivo * confPerfil * kResPerfil;
                else if (tagPerfil === 'MANIACO') deltaPerfil = 0.070 * confPerfil * kResPerfil;
                else if (tagPerfil === 'REC_LOOSE' && ehPre) deltaPerfil = 0.035 * confPerfil;
            }

            // Ajuste 4-Bet Shove Deep (>= 35 BB) sem NÓ no acervo: pool micro sub-blefa vs GTO.
            // Trava dupla: nunca folda topo real (QQ+/AK, equity >= 50%), nunca atua vs MANÍACO/REC LOOSE nem em NÓ.
            let deltaPool4B = 0;
            if (eh4BetShoveDeepSemNo && tagPerfil !== 'MANIACO' && tagPerfil !== 'REC_LOOSE' && equity < 50) {
                const regTight = !!(perfilVilao && ((perfilVilao.vpip != null && perfilVilao.vpip <= 22)
                    || (perfilVilao.threeBet != null && perfilVilao.threeBet <= 5)));
                if (tagPerfil === 'NIT' || tagPerfil === 'REC_PASSIVO') {
                    deltaPool4B = Math.min(0, -0.070 - deltaPerfil);
                } else if (regTight) {
                    deltaPool4B = -0.060;
                } else {
                    deltaPool4B = stackEfetivo >= 38 ? -0.050 : -0.035;
                }
            }

            // Ajuste Pós-Flop All-in em pote Multiway (sem NÓ): range de shove em multiway é muito mais polarizado/forte.
            // Trava dupla: nunca toca monstro real (2 pares próprios+, set, straight, flush, full house+ ou eq >= 68%) nem MANÍACO.
            let deltaMW = 0;
            const falso2P = !ehPre && ehFalsoDoisParesBoard(forcaPos);
            const ehTopoMW = ehMonstroRealPos(forcaPos, tierPos, equity, 68);
            if (ehEscudoMW && !ehTopoMW && !(tagPerfil === 'MANIACO' && confPerfil >= 0.50)) {
                if (eh4WayPlus) {
                    if (nViloesAtivos >= 3) deltaMW = falso2P ? -0.090 : -0.060;
                    else deltaMW = falso2P ? -0.080 : -0.045;
                } else {
                    deltaMW = falso2P ? -0.065 : -0.040;
                }
            }

            const pisoDelta = eh4WayPlus ? -0.125 : -0.11;
            const deltaEq = Math.max(pisoDelta, Math.min(0.085, deltaPerfil + deltaPool4B + deltaMW));
            const eqAdj = Math.max(0.02, Math.min(0.98, eqFrac + deltaEq));
            const bountyBB = pkoAtivo ? bountyPKO.bountyBB : 0;
            const reqChip = paraPagar / (potTotal + paraPagar);
            const reqComBounty = paraPagar / (potTotal + bountyBB + paraPagar);
            const reqFinal = (icmAtivo && ICM) ? ICM.equityNecessariaICM(reqComBounty, bfH) : reqComBounty;

            const margem = eqAdj - reqFinal;
            const margemChip = eqFrac - reqChip;

            // Validação dupla: só altera o GTO se os fatores ativos realmente moveram o ponto de equilíbrio
            // e a margem final supera a banda morta de 1,2% (evita ruído em coinflips de 0,3%).
            const mudouLado = (margem >= 0.012 && freqDe(lista, 'FOLD') > 0.20)
                || (margem <= -0.012 && freqDe(lista, 'CALL') > 0.20);

            if (mudouLado) {
                // Só atribui tags que realmente puxaram na direção da mudança
                if (margem >= 0.012 && margem > margemChip + 0.005) {
                    const forca = Math.min(1, Math.max(0.58, (margem - 0.005) / 0.040));
                    const mov = deslocarPeso(lista, ['FOLD'], 'CALL', forca, { criarSeAusente: true });
                    if (mov > 0.05) {
                        if (pkoAtivo) {
                            addTag('PKO');
                            detalhes.push(`Bounty $${bountyPKO.bountyUSD.toFixed(2)} (+${bountyBB.toFixed(1)}BB): odds ${(reqChip * 100).toFixed(1)}% → ${(reqFinal * 100).toFixed(1)}%`);
                        }
                        if (deltaPerfil > 0.01) {
                            addTag('EXP');
                            detalhes.push(`${perfilVilao.rotulo}: range de shove mais largo (+${(deltaPerfil * 100).toFixed(1)}% eq)`);
                        }
                    }
                } else if (margem <= -0.012 && margem < margemChip - 0.005) {
                    const forca = Math.min(1, Math.max(0.62, (-margem - 0.005) / 0.030));
                    const mov = deslocarPeso(lista, ['CALL'], 'FOLD', forca, { criarSeAusente: true });
                    if (mov > 0.05) {
                        if (icmAtivo && bfH > 1.08) {
                            addTag('ICM');
                            detalhes.push(`${icm.rotulo || 'ICM'} (BF ${bfH.toFixed(2)}): precisa ${(reqFinal * 100).toFixed(1)}% vs ${(eqAdj * 100).toFixed(1)}% eq`);
                        }
                        if (deltaPerfil < -0.01 && perfilVilao) {
                            addTag('EXP');
                            detalhes.push(`${perfilVilao.rotulo}: range de shove fechado (${(deltaPerfil * 100).toFixed(1)}% eq)`);
                        }
                        if (deltaPool4B < -0.01) {
                            addTag('EXP');
                            detalhes.push(`4-Bet All-in ${Math.round(stackEfetivo)}BB (sem NÓ): pool micro sub-blefa (${(deltaPool4B * 100).toFixed(1)}% eq)`);
                        }
                        if (deltaMW < -0.01) {
                            addTag('MW');
                            detalhes.push(`Pote ${1 + nVilMax}-way${falso2P ? ' · 2-pares do board (bluff-catcher)' : ''}: shove muito forte (${(deltaMW * 100).toFixed(1)}% eq)`);
                        }
                    }
                }
            }

            // Garante conjunto estritamente legal vs All-in ({Call, Fold})
            const san = normalizar(lista.filter(a => familia(a.type) === 'CALL' || familia(a.type) === 'FOLD'));
            const final = san.length ? san : original;
            const famOrigAllin = original[0] ? familia(original[0].type) : '';
            const famFinalAllin = final[0] ? familia(final[0].type) : '';
            const mudouTopoAllin = resumirAcaoTopo(final) !== gtoTopo && famFinalAllin !== famOrigAllin;
            const reduziuTopoAllin = !mudouTopoAllin && !!famOrigAllin && (freqDe(final, famOrigAllin) < freqDe(original, famOrigAllin) - 0.03);
            const deltaAllin = final.reduce((mx, a) => {
                const f0 = freqDe(original, familia(a.type));
                const f1 = freqDe(final, familia(a.type));
                return Math.max(mx, Math.abs(f1 - f0));
            }, 0);
            const aplicada = tags.length > 0 && (mudouTopoAllin || deltaAllin >= 0.08);
            if (aplicada) detalhes.unshift(`GTO base: ${gtoTopo}`);
            return {
                actionsList: aplicada ? final : original,
                aplicada,
                mudouTopo: aplicada ? mudouTopoAllin : false,
                reduziuTopo: aplicada ? reduziuTopoAllin : false,
                tags: aplicada ? tags : [],
                detalhes: aplicada ? detalhes : []
            };
        }

        // ============================================================
        // CASO 2: PRÉ-FLOP NÃO-ALL-IN (Unopened, vs Raise, vs 3-Bet, vs Squeeze, vs Limp)
        // ============================================================
        if (ehPre) {
            const regiao = forcaPre && forcaPre.regiao; // 'VALOR' | 'CONTINUA' | 'MARGINAL' | 'FORA'
            const ehTopoForte = regiao === 'VALOR' || (temEq && equity >= 60);
            const ehBorda = regiao === 'MARGINAL' || (freqDe(lista, 'FOLD') >= 0.12 && freqDe(lista, 'FOLD') <= 0.88);
            const ehUnopened = acaoPre === 'Unopened';
            const ehVsAgressao = acaoPre === 'vs_Raise' || acaoPre === 'vs_3Bet' || acaoPre === 'vs_4Bet'
                || acaoPre === 'vs_Squeeze' || acaoPre === 'vs_Raise_and_3Bet';

            // 2A. ICM sob pressão (herói é coberto ou stack médio na bolha/FT: BF >= 1.25)
            // Aperta SOMENTE a cauda inferior / spots marginais e mistos; nunca folda mãos de VALOR.
            // Funciona em todas as coberturas (inclusive 100% puro da REDE, BASE, VIZINHO ou NÓ ChipEV).
            if (icmAtivo && bfH >= 1.25 && !ehTopoForte) {
                const pressao = Math.min(0.85, (bfH - 1.15) * 0.65);
                if (ehBorda || (bfH >= 1.55 && regiao === 'CONTINUA' && temEq && equity < 46)) {
                    const alvo = ehUnopened ? ['RAISE', 'ALLIN', 'CALL'] : ['CALL', 'RAISE', 'ALLIN'];
                    const mov = deslocarPeso(lista, alvo, 'FOLD', pressao, { criarSeAusente: bfH >= 1.30 });
                    if (mov > 0.08) {
                        addTag('ICM');
                        detalhes.push(`${icm.rotulo || 'ICM'} (BF ${bfH.toFixed(2)}): reduzindo borda marginal`);
                    }
                }
            }

            // 2B. ICM como Chip Leader cobrindo os oponentes atrás (pressão em Unopened — inclusive borda MARGINAL 100% Fold;
            // na FT exata Malmuth-Harville contra o 2º stack o CL tem bfH ~1.20–1.24 com assimetria bfV >= bfH + 0.25)
            if (icmAtivo && ehUnopened && bfV >= 1.40 && bfH <= 1.24 && bfV >= bfH + 0.22 && freqDe(lista, 'FOLD') > 0.15
                && (freqDe(lista, 'RAISE') + freqDe(lista, 'ALLIN') > 0.10 || (bfV >= 1.45 && regiao === 'MARGINAL'))) {
                const boost = Math.min(0.60, (bfV - 1.30) * 0.55);
                const alvoAgressivo = freqDe(lista, 'ALLIN') > freqDe(lista, 'RAISE') ? 'ALLIN' : 'RAISE';
                const mov = deslocarPeso(lista, ['FOLD'], alvoAgressivo, boost, { criarSeAusente: regiao === 'MARGINAL', sizingPadrao: '2,10x' });
                if (mov > 0.08) {
                    addTag('ICM');
                    detalhes.push(`${icm.rotulo || 'ICM'} cobrindo (BF vilão ${bfV.toFixed(2)}): pressão de abertura`);
                }
            }

            // 2B-bis. Escudo de Sizing Tell Pré-Flop (ex.: open 4.57 BB a 20 BB efetivo = >= 16% do stack comprometido):
            // Um vizinho de Open - Padrão (2 BB) presume fold equity/preço que NÃO existe contra open overbet.
            // No BB (fechando a ação com desconto) aceita Call a partir de 42% eq (#71); fora do BB (SB OOP ou com jogadores atrás)
            // exige >= 48% eq e mão não-marginal, senão rebaixa All-in/Call frouxo para Fold!
            const posHeroUp = String(heroPos || '').toUpperCase();
            const foraDoBB = !!posHeroUp && posHeroUp !== 'BB';
            if (ehOpenOverbetSemNo && !ehTopoForte) {
                if ((!temEq || equity < 52) && freqDe(lista, 'ALLIN') > 0.25) {
                    const podePagarOverbet = foraDoBB
                        ? (temEq && equity >= 48 && regiao !== 'MARGINAL')
                        : ((temEq && equity >= 42) || regiao === 'CONTINUA');
                    const destino = podePagarOverbet ? 'CALL' : 'FOLD';
                    const mov = deslocarPeso(lista, ['ALLIN'], destino, 0.85, { criarSeAusente: true });
                    if (mov > 0.08) {
                        addTag('EXP');
                        detalhes.push(`Open overbet (${betVilao.toFixed(1)}BB em ${Math.round(stackEfetivo)}BB): sem fold equity para shove marginal`);
                    }
                } else if ((foraDoBB ? (ehBorda || (temEq && equity < 46)) : (betVilao >= 4.0 && temEq && equity < 39))
                    && (freqDe(lista, 'CALL') + freqDe(lista, 'RAISE') > 0.20)) {
                    const mov = deslocarPeso(lista, ['CALL', 'RAISE'], 'FOLD', 0.82, { criarSeAusente: true });
                    if (mov > 0.08) {
                        addTag('EXP');
                        detalhes.push(`Open gigante (${betVilao.toFixed(1)}BB)${foraDoBB ? ' fora do BB' : ''}: largando defesa dominada`);
                    }
                }
            }

            // 2C. Bounty PKO em spots não-all-in contra short com bounty (ex.: isolar/pagar short).
            // Guardrails MDA/GTO Wizard PKO: não perseguir bounty 1x contra open gigante (>= 3.5BB)
            // nem contra NIT / REC_PASSIVO de PFR <= 8% com mão fraca/dominada (< 46% eq).
            const vilaoTightPre = confPerfil >= 0.45 && (tagPerfil === 'NIT'
                || (tagPerfil === 'REC_PASSIVO' && perfilVilao && perfilVilao.pfr != null && perfilVilao.pfr <= 8));
            const bloquearPKO = (ehOpenOverbetSemNo && bountyPKO && bountyPKO.mult <= 1.35)
                || (vilaoTightPre && ehVsAgressao && (!temEq || equity < 46));
            if (pkoAtivo && !bloquearPKO && bountyPKO.bountyBB >= 3.0 && !ehUnopened && freqDe(lista, 'FOLD') > 0.15) {
                const boost = Math.min(0.65, (bountyPKO.bountyBB / 18) * 0.50);
                const temAcaoAtiva = freqDe(lista, 'ALLIN') > 0.10 || freqDe(lista, 'RAISE') > 0.15 || freqDe(lista, 'CALL') > 0.15;
                const jogavelPKO = bountyPKO.bountyBB >= 5.0 && (regiao === 'MARGINAL' || (temEq && equity >= 38));
                if (temAcaoAtiva || jogavelPKO) {
                    const pref = (freqDe(lista, 'ALLIN') > 0.10 && !ehOpenOverbetSemNo)
                        ? 'ALLIN'
                        : (freqDe(lista, 'RAISE') > 0.15 ? 'RAISE' : (freqDe(lista, 'CALL') > 0.15 ? 'CALL' : (stackEfetivo > 0 && stackEfetivo <= 14 && !ehOpenOverbetSemNo && temEq && equity >= 44 ? 'ALLIN' : 'CALL')));
                    const mov = deslocarPeso(lista, ['FOLD'], pref, boost, { criarSeAusente: jogavelPKO });
                    if (mov > 0.08) {
                        addTag('PKO');
                        detalhes.push(`Bounty $${bountyPKO.bountyUSD.toFixed(2)} (+${bountyPKO.bountyBB.toFixed(1)}BB): amplia continuação`);
                    }
                }
            }

            // 2D. Perfil Real do Vilão no Pré-Flop (atua em todas as coberturas, ChipEV ou ICM).
            // Helper: quando a confiança já é firme (>= 0.45), garante força >= 0.62 para virar a ação principal (MAX_EV).
            const forcaExpPre = (mult) => confPerfil >= 0.45
                ? Math.min(0.92, Math.max(0.62, mult * confPerfil))
                : Math.min(0.58, mult * confPerfil);
            const eh3B4BSq = acaoPre === 'vs_3Bet' || acaoPre === 'vs_4Bet' || acaoPre === 'vs_5Bet'
                || acaoPre === 'vs_Squeeze' || acaoPre === 'vs_Raise_and_3Bet' || acaoPre === 'vs_Raise_and_4Bet';
            const eh4B5B = acaoPre === 'vs_4Bet' || acaoPre === 'vs_5Bet' || acaoPre === 'vs_Raise_and_4Bet';
            const maoNorm = normalizarMao169(maoPre || (forcaPre && forcaPre.mao));
            // Contra 3-bet/4-bet de NIT ou REC_PASSIVO (< 3.5% = QQ+/AK), regiao='VALOR' do GTO (que inclui AQo/99/JJ/AJs em spots largos)
            // NÃO protege mãos dominadas: só QQ+/AK (ou equity >= 58% quando a mão não foi informada) são imunes!
            const ehPremium3B = maoNorm ? PREMIUM_TOPO.has(maoNorm) : (temEq && equity >= 58);
            const podeFlatSetMine3B = !eh4B5B && (maoNorm === 'JJ' || maoNorm === 'TT' || maoNorm === 'AQs')
                && stackEfetivo >= 32 && paraPagar > 0 && (paraPagar / stackEfetivo) <= 0.18;
            const passivoPfrBaixo = tagPerfil === 'REC_PASSIVO' && perfilVilao
                && ((perfilVilao.pfr != null && perfilVilao.pfr <= 8) || betVilao >= 3.5);

            if (confPerfil >= 0.30) {
                if (tagPerfil === 'NIT' && eh3B4BSq && !ehPremium3B) {
                    // MDA (347M mãos): NIT tem 3-bet < 4% = quase puro QQ+/AK -> fold decisivo com AQo/AJs/KQs/99 (e flat JJ/TT/AQs deep).
                    if (podeFlatSetMine3B && (freqDe(lista, 'RAISE') + freqDe(lista, 'ALLIN') > 0.12)) {
                        const mov = deslocarPeso(lista, ['RAISE', 'ALLIN'], 'CALL', forcaExpPre(0.85), { criarSeAusente: true });
                        if (mov > 0.08) {
                            addTag('EXP');
                            detalhes.push(`${acaoPre.replace(/_/g, ' ')} de ${perfilVilao.rotulo}: controlando pote em Call (sem 4-bet contra QQ+/AK)`);
                        }
                    } else if (!podeFlatSetMine3B && (eh4B5B || ehBorda || !temEq || equity < 56 || !!maoNorm)) {
                        const mov = deslocarPeso(lista, ['CALL', 'RAISE', 'ALLIN'], 'FOLD', forcaExpPre(0.85), { criarSeAusente: true });
                        if (mov > 0.08) {
                            addTag('EXP');
                            detalhes.push(`${acaoPre.replace(/_/g, ' ')} de ${perfilVilao.rotulo} (${perfilVilao.vpip ?? '?'}/${perfilVilao.pfr ?? '?'}): range polarizado para topo`);
                        }
                    }
                } else if (tagPerfil === 'NIT' && ehVsAgressao && !ehTopoForte && (ehBorda || (temEq && equity < 45))) {
                    const mov = deslocarPeso(lista, ['CALL', 'RAISE', 'ALLIN'], 'FOLD', forcaExpPre(0.75), { criarSeAusente: ehBorda || (temEq && equity < 43) });
                    if (mov > 0.08) {
                        addTag('EXP');
                        detalhes.push(`vs ${perfilVilao.rotulo} (${perfilVilao.vpip ?? '?'}/${perfilVilao.pfr ?? '?'}): respeitando range forte`);
                    }
                } else if (tagPerfil === 'NIT' && acaoPre === 'vs_Raise' && !ehTopoForte && confPerfil >= 0.45 && temEq && equity < 52 && freqDe(lista, 'RAISE') >= 0.20) {
                    // Contra NIT confirmado abrindo, cortar 3-bet light/especulativo com mãos offsuit dominadas (ex.: QJo):
                    // transfere frequência de 3-bet para Call (se equidade >= 44%) ou Fold.
                    const destino = equity >= 44 ? 'CALL' : 'FOLD';
                    const mov = deslocarPeso(lista, ['RAISE', 'ALLIN'], destino, forcaExpPre(0.80), { criarSeAusente: true });
                    if (mov > 0.08) {
                        addTag('EXP');
                        detalhes.push(`vs ${perfilVilao.rotulo}: cortando 3-bet especulativo contra open fechado`);
                    }
                } else if (tagPerfil === 'NIT' && ehUnopened && freqDe(lista, 'FOLD') > 0.15 && (freqDe(lista, 'RAISE') > 0.15 || regiao === 'MARGINAL')) {
                    const mov = deslocarPeso(lista, ['FOLD'], 'RAISE', forcaExpPre(0.65), { criarSeAusente: regiao === 'MARGINAL', sizingPadrao: '2,10x' });
                    if (mov > 0.08) {
                        addTag('EXP');
                        detalhes.push(`Blinds ${perfilVilao.rotulo}: mais roubo na borda`);
                    }
                } else if (tagPerfil === 'MANIACO' && ehVsAgressao && temEq && equity >= 36 && freqDe(lista, 'FOLD') > 0.15) {
                    // Contra range GTO de 3-bet (~7-9%), mãos boas como AJs/KQs/99 têm ~36-44% eq — mas contra
                    // um Maníaco (3B 14%+ / nota "Maluco") estão muito à frente; também funciona em 100% Fold se equity >= 42% ou MARGINAL.
                    const podeCriarCall = equity >= 42 || regiao === 'MARGINAL';
                    const pref = freqDe(lista, 'RAISE') + freqDe(lista, 'ALLIN') > 0.15 && equity >= 50
                        ? (freqDe(lista, 'ALLIN') > freqDe(lista, 'RAISE') ? 'ALLIN' : 'RAISE')
                        : ((freqDe(lista, 'CALL') > 0.10 || podeCriarCall) ? 'CALL' : null);
                    if (pref) {
                        const mov = deslocarPeso(lista, ['FOLD'], pref, forcaExpPre(0.75), { criarSeAusente: podeCriarCall });
                        if (mov > 0.08) {
                            addTag('EXP');
                            detalhes.push(`vs ${perfilVilao.rotulo} (${perfilVilao.vpip ?? '?'}/${perfilVilao.pfr ?? '?'}): defendendo mais largo`);
                        }
                    }
                } else if ((tagPerfil === 'REC_PASSIVO' || tagPerfil === 'REC_LOOSE') && (ehVsAgressao || acaoPre === 'vs_Limp')) {
                    // 1) REC_PASSIVO 3-betando/4-betando/squeezando/cold-3betando = quase sempre NUTS (< 3.5% 3-bet = QQ+/AK)!
                    if (eh3B4BSq && tagPerfil === 'REC_PASSIVO' && !ehPremium3B) {
                        if (podeFlatSetMine3B && (freqDe(lista, 'RAISE') + freqDe(lista, 'ALLIN') > 0.12)) {
                            const mov = deslocarPeso(lista, ['RAISE', 'ALLIN'], 'CALL', forcaExpPre(0.85), { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('EXP');
                                detalhes.push(`${acaoPre.replace(/_/g, ' ')} de ${perfilVilao.rotulo}: controlando pote em Call (sem 4-bet contra topo)`);
                            }
                        } else if (!podeFlatSetMine3B && (eh4B5B || ehBorda || !temEq || equity < 56 || !!maoNorm)) {
                            const mov = deslocarPeso(lista, ['CALL', 'RAISE', 'ALLIN'], 'FOLD', forcaExpPre(0.85), { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('EXP');
                                detalhes.push(`${acaoPre.replace(/_/g, ' ')} de ${perfilVilao.rotulo} (${perfilVilao.vpip ?? '?'}/${perfilVilao.pfr ?? '?'}): range muito forte`);
                            }
                        }
                    // 2) REC_PASSIVO de PFR <= 8% (ex.: 68/3!) ou abrindo >= 3.5BB: quando finalmente abre, tem valor real!
                    } else if (acaoPre === 'vs_Raise' && passivoPfrBaixo && !ehTopoForte) {
                        if (ehBorda || (temEq && equity < 46)) {
                            const mov = deslocarPeso(lista, ['CALL', 'RAISE', 'ALLIN'], 'FOLD', forcaExpPre(0.78), { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('EXP');
                                detalhes.push(`Open raro de ${perfilVilao.rotulo} (PFR ${perfilVilao.pfr ?? '?'}%): respeitando força`);
                            }
                        } else if (confPerfil >= 0.45 && temEq && equity < 52 && freqDe(lista, 'RAISE') >= 0.20) {
                            const mov = deslocarPeso(lista, ['RAISE', 'ALLIN'], 'CALL', forcaExpPre(0.75), { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('EXP');
                                detalhes.push(`vs open raro de ${perfilVilao.rotulo}: preferindo call a 3-bet light`);
                            }
                        }
                    // 3) Contra limp ou open loose (PFR > 8%), 3-bet / isola linearmente por VALOR (nunca blefe!)
                    } else if ((acaoPre === 'vs_Limp' || (acaoPre === 'vs_Raise' && !passivoPfrBaixo)) && temEq && equity >= 54 && freqDe(lista, 'CALL') > 0.15 && (freqDe(lista, 'RAISE') > 0.15 || equity >= 58)) {
                        const mov = deslocarPeso(lista, ['CALL'], 'RAISE', forcaExpPre(0.70), { criarSeAusente: equity >= 58, sizingPadrao: '3,00x' });
                        if (mov > 0.08) {
                            addTag('EXP');
                            detalhes.push(`vs ${perfilVilao.rotulo}: isolando linear por valor`);
                        }
                    }
                }
            }
        } else {
            // ============================================================
            // CASO 3: PÓS-FLOP NÃO-ALL-IN (Flop / Turn / River)
            // Calibrado por GTO Wizard Nodelocks (Episodes I/II/III + Zero-Bluff Raise) e MDA (347M mãos).
            // Funciona em TODAS as coberturas (REDE, BASE, VIZINHO, NÓ, EXATO, etc.),
            // inclusive em respostas puras 100% de 1 ação.
            // ============================================================
            const facingBet = paraPagar > 0;
            const potOdds = facingBet && potTotal >= 0 ? (paraPagar / (potTotal + paraPagar)) : 0;
            const betRef = betVilao > 0 ? betVilao : paraPagar;
            const potAntes = Math.max(0.1, potTotal - betRef);
            const ratioPot = facingBet && betRef > 0 ? (betRef / potAntes) : 0;
            const facingRaisePos = /3bet|4bet|Raise/i.test(String(acaoPos || ''));
            const ehTurn = street === 'TURN';
            const ehFlop = street === 'FLOP';
            const tierValPos = tierPos != null && isFinite(Number(tierPos));
            const ehUmParPos = ehUmParOuMenosPos(forcaPos);
            const ehSemParPos = ehMaoSemParPos(forcaPos);
            const ehAir = temEq && (isRiver
                ? equity < 32
                : (outs < 8 && (equity < 30 || (ehSemParPos && equity < 44) || (tierValPos && Number(tierPos) >= 6 && equity < 40))));
            const ehValorFino = temEq && equity >= 56;
            const ehMonstro = ehMonstroRealPos(forcaPos, tierPos, equity, 72);
            const ehDrawForte = !isRiver && outs >= 12;
            const falso2PPos = ehFalsoDoisParesBoard(forcaPos);

            // 3A. ICM pesado pós-flop enfrentando aposta grande que ameaça o torneio
            if (icmAtivo && bfH >= 1.30 && facingBet && temEq && stackEfetivo > 0) {
                const pesoCompromisso = Math.min(1, paraPagar / Math.max(1, stackEfetivo));
                const bfEf = 1 + (bfH - 1) * pesoCompromisso;
                const reqIcm = ICM ? ICM.equityNecessariaICM(potOdds, bfEf) : potOdds;
                if (bfEf >= 1.15 && eqFrac < reqIcm - 0.015 && freqDe(lista, 'CALL') > 0.15) {
                    const forca = Math.min(0.85, (reqIcm - eqFrac) / 0.08);
                    const mov = deslocarPeso(lista, ['CALL', 'RAISE'], 'FOLD', forca, { criarSeAusente: true });
                    if (mov > 0.08) {
                        addTag('ICM');
                        detalhes.push(`${icm.rotulo || 'ICM'} pós-flop (BF ef. ${bfEf.toFixed(2)}): call marginal vira fold`);
                    }
                }
            }

            // 3A-bis. Bounty PKO pós-flop enfrentando aposta relevante de short comprometido (sempre ativo em ChipEV e ICM)
            // Guardrail PKO: desconta penalidade de passivo/nit antes de abrir call só pelo bounty!
            if (pkoAtivo && facingBet && temEq && stackEfetivo > 0 && freqDe(lista, 'FOLD') > 0.15) {
                const pesoCompromisso = Math.min(1, paraPagar / Math.max(1, stackEfetivo));
                if (pesoCompromisso >= 0.40) {
                    const penPassPko = (confPerfil >= 0.45 && (tagPerfil === 'REC_PASSIVO' || tagPerfil === 'NIT'))
                        ? (facingRaisePos ? 0.12 : 0.07) * confPerfil * kResPerfil : 0;
                    const eqEfPko = eqFrac - penPassPko;
                    const bountyEfBB = bountyPKO.bountyBB * pesoCompromisso;
                    const reqPKO = paraPagar / (potTotal + bountyEfBB + paraPagar);
                    const reqFinal = (icmAtivo && ICM && bfH > 1.05) ? ICM.equityNecessariaICM(reqPKO, 1 + (bfH - 1) * pesoCompromisso) : reqPKO;
                    if (eqEfPko >= reqFinal + 0.015 && eqFrac < potOdds + 0.03) {
                        const forca = Math.min(0.85, Math.max(0.58, (eqEfPko - reqFinal) / 0.055));
                        const mov = deslocarPeso(lista, ['FOLD'], 'CALL', forca, { criarSeAusente: true });
                        if (mov > 0.08) {
                            addTag('PKO');
                            detalhes.push(`Bounty $${bountyPKO.bountyUSD.toFixed(2)} (+${bountyEfBB.toFixed(1)}BB ef.): odds ${(potOdds * 100).toFixed(1)}% → ${(reqFinal * 100).toFixed(1)}%`);
                        }
                    }
                }
            }

            // 3B. Perfil Real do Vilão no Pós-Flop (atua em todas as coberturas, inclusive 100% puro da REDE/BASE/VIZINHO/NÓ).
            // Helper decisivo: quando o exploit vira o EV e conf >= 0.45, desloca >= 0.62 para trocar a recomendação principal.
            const forcaExpPos = (mult) => confPerfil >= 0.45
                ? Math.min(0.95, Math.max(0.62, mult * confPerfil))
                : Math.min(0.58, mult * confPerfil);

            if (confPerfil >= 0.30 && temEq) {
                if (tagPerfil === 'REC_PASSIVO') {
                    if (!facingBet && ehAir && freqDe(lista, 'BET') > 0.15) {
                        const mov = deslocarPeso(lista, ['BET', 'ALLIN'], 'CHECK', forcaExpPos(0.85), { criarSeAusente: true });
                        if (mov > 0.08) {
                            addTag('EXP');
                            detalhes.push(`vs ${perfilVilao.rotulo}: cortando blefe puro (não larga)`);
                        }
                    } else if (!facingBet && ehValorFino && freqDe(lista, 'CHECK') > 0.15) {
                        const mov = deslocarPeso(lista, ['CHECK'], 'BET', forcaExpPos(0.80), { criarSeAusente: true, sizingPadrao: '0.50' });
                        if (mov > 0.08) {
                            addTag('EXP');
                            detalhes.push(`vs ${perfilVilao.rotulo}: extraindo valor fino (station paga pior)`);
                        }
                    } else if (facingRaisePos && !ehMonstro && !ehDrawForte && (freqDe(lista, 'CALL') + freqDe(lista, 'RAISE') > 0.15)) {
                        // GTO Wizard Nodelock (Zero-Bluff Raise): fold dobra (40% -> 82%) e 3-bet zera contra raise de passivo!
                        const penRaise = 0.14 * confPerfil * kResPerfil + (falso2PPos ? 0.04 : 0);
                        if (eqFrac - penRaise < potOdds) {
                            const mov = deslocarPeso(lista, ['CALL', 'RAISE', 'ALLIN'], 'FOLD', forcaExpPos(0.90), { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('EXP');
                                detalhes.push(`Raise/Check-Raise de ${perfilVilao.rotulo}: sub-blefado (-${Math.round(penRaise * 100)}% eq)`);
                            }
                        } else if (freqDe(lista, 'RAISE') > 0.15) {
                            // Mesmo com call defensável, zera re-raise marginal contra raise polarizado de passivo
                            const mov = deslocarPeso(lista, ['RAISE'], 'CALL', forcaExpPos(0.85), { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('EXP');
                                detalhes.push(`vs Raise de ${perfilVilao.rotulo}: mantendo call em vez de 3-betar`);
                            }
                        }
                    } else if (facingBet && !ehMonstro && !ehDrawForte && (freqDe(lista, 'CALL') + freqDe(lista, 'RAISE') > 0.15)) {
                        // MDA (Upswing/LeakBuster): passivos sub-blefam River em -9% a -16% (mesmo a 40-60% pot) e Turn/Flop grandes!
                        let penBet = 0;
                        let motivoBet = '';
                        if (isRiver && ratioPot >= 0.35) {
                            penBet = (ratioPot >= 0.75 ? 0.12 : 0.095) * confPerfil * kResPerfil + (falso2PPos ? 0.04 : 0);
                            motivoBet = `Aposta River (${Math.round(ratioPot * 100)}% pot) de ${perfilVilao.rotulo}: quase sem blefe`;
                        } else if (ehTurn && ratioPot >= 0.55 && (!tierValPos || Number(tierPos) >= 4 || ehUmParPos || falso2PPos) && outs < 9) {
                            penBet = 0.08 * confPerfil * kResPerfil + (falso2PPos ? 0.03 : 0);
                            motivoBet = `Aposta Turn (${Math.round(ratioPot * 100)}% pot) de ${perfilVilao.rotulo}: range de valor`;
                        } else if (ehFlop && ratioPot >= 0.75 && (!tierValPos || Number(tierPos) >= 4 || ehUmParPos || falso2PPos) && outs < 9) {
                            penBet = 0.075 * confPerfil * kResPerfil;
                            motivoBet = `Aposta grande Flop (${Math.round(ratioPot * 100)}% pot) de ${perfilVilao.rotulo}: quase sem blefe`;
                        }
                        if (penBet > 0 && (eqFrac - penBet < potOdds)) {
                            const mov = deslocarPeso(lista, ['CALL', 'RAISE'], 'FOLD', forcaExpPos(0.85), { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('EXP');
                                detalhes.push(`${motivoBet} (-${Math.round(penBet * 100)}% eq)`);
                            }
                        }
                    }
                } else if (tagPerfil === 'NIT') {
                    if (facingRaisePos && !ehMonstro && !ehDrawForte && (freqDe(lista, 'CALL') + freqDe(lista, 'RAISE') > 0.15)) {
                        const penRaise = 0.12 * confPerfil * kResPerfil + (falso2PPos ? 0.04 : 0);
                        if (eqFrac - penRaise < potOdds) {
                            const mov = deslocarPeso(lista, ['CALL', 'RAISE', 'ALLIN'], 'FOLD', forcaExpPos(0.88), { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('EXP');
                                detalhes.push(`Raise de ${perfilVilao.rotulo}: range de valor extremo (-${Math.round(penRaise * 100)}% eq)`);
                            }
                        }
                    } else if (facingBet && !ehMonstro && !ehDrawForte && (freqDe(lista, 'CALL') + freqDe(lista, 'RAISE') > 0.15)) {
                        const penNit = (isRiver ? 0.095 : (ehTurn ? 0.075 : 0.055)) * confPerfil * kResPerfil;
                        if (eqFrac - penNit < potOdds) {
                            const mov = deslocarPeso(lista, ['CALL', 'RAISE'], 'FOLD', forcaExpPos(0.82), { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('EXP');
                                detalhes.push(`Aposta de ${perfilVilao.rotulo} (${street}): range muito forte (-${Math.round(penNit * 100)}% eq)`);
                            }
                        }
                    } else if (!facingBet && ehFlop && freqDe(lista, 'CHECK') > 0.15 && (freqDe(lista, 'BET') > 0.15 || equity >= 28 || outs >= 6)) {
                        // GTO Wizard Episode II (The Nit): c-bet pequeno (33%) no Flop salta de 36% para 96%!
                        const mov = deslocarPeso(lista, ['CHECK'], 'BET', forcaExpPos(0.75), { criarSeAusente: equity >= 28 || outs >= 6, sizingPadrao: '0.33' });
                        if (mov > 0.08) {
                            addTag('EXP');
                            detalhes.push(`vs ${perfilVilao.rotulo}: c-bet pequeno no Flop (folda >60%)`);
                        }
                    } else if (!facingBet && !ehFlop && ehAir && freqDe(lista, 'BET') > 0.15) {
                        // GTO Wizard "Step on the Brakes": se o NIT pagou o Flop, o range dele no Turn/River está forte -> corta blefe puro!
                        const mov = deslocarPeso(lista, ['BET', 'ALLIN'], 'CHECK', forcaExpPos(0.80), { criarSeAusente: true });
                        if (mov > 0.08) {
                            addTag('EXP');
                            detalhes.push(`vs ${perfilVilao.rotulo} no ${street}: freando blefe puro após call dele no flop`);
                        }
                    }
                } else if (tagPerfil === 'MANIACO') {
                    const bonusMan = 0.08 * confPerfil * kResPerfil;
                    if (facingBet && eqFrac >= potOdds - bonusMan && freqDe(lista, 'FOLD') > 0.15) {
                        // GTO Wizard Episode III (The Maniac): bluff-catching muito mais largo contra agressão/blefe excessivo
                        const mov = deslocarPeso(lista, ['FOLD'], 'CALL', forcaExpPos(0.82), { criarSeAusente: eqFrac >= potOdds - (0.065 * confPerfil * kResPerfil) });
                        if (mov > 0.08) {
                            addTag('EXP');
                            detalhes.push(`vs ${perfilVilao.rotulo}: bluff-catching largo (+${Math.round(bonusMan * 100)}% eq vs over-bluff)`);
                        }
                    } else if (!facingBet && ehAir && freqDe(lista, 'BET') > 0.15) {
                        const mov = deslocarPeso(lista, ['BET'], 'CHECK', forcaExpPos(0.75), { criarSeAusente: true });
                        if (mov > 0.08) {
                            addTag('EXP');
                            detalhes.push(`vs ${perfilVilao.rotulo}: evitando blefar quem não larga (deixe ele blefar)`);
                        }
                    }
                } else if (tagPerfil === 'REC_LOOSE') {
                    if (!facingBet && ehValorFino && freqDe(lista, 'CHECK') > 0.15) {
                        const mov = deslocarPeso(lista, ['CHECK'], 'BET', forcaExpPos(0.75), { criarSeAusente: true, sizingPadrao: '0.50' });
                        if (mov > 0.08) {
                            addTag('EXP');
                            detalhes.push(`vs ${perfilVilao.rotulo}: apostando fino por valor`);
                        }
                    } else if (!facingBet && ehAir && (isRiver || equity < 38) && freqDe(lista, 'BET') > 0.15) {
                        const mov = deslocarPeso(lista, ['BET', 'ALLIN'], 'CHECK', forcaExpPos(0.74), { criarSeAusente: true });
                        if (mov > 0.08) {
                            addTag('EXP');
                            detalhes.push(`vs ${perfilVilao.rotulo}: evitando blefar sem par contra pagador`);
                        }
                    } else if (facingRaisePos && !ehMonstro && !ehDrawForte && (freqDe(lista, 'CALL') + freqDe(lista, 'RAISE') > 0.15)) {
                        const penRaise = 0.095 * confPerfil * kResPerfil + (falso2PPos ? 0.035 : 0);
                        if (eqFrac - penRaise < potOdds) {
                            const mov = deslocarPeso(lista, ['CALL', 'RAISE', 'ALLIN'], 'FOLD', forcaExpPos(0.82), { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('EXP');
                                detalhes.push(`Raise de ${perfilVilao.rotulo}: sub-blefado no micro (-${Math.round(penRaise * 100)}% eq)`);
                            }
                        } else if (freqDe(lista, 'RAISE') > 0.15) {
                            const mov = deslocarPeso(lista, ['RAISE'], 'CALL', forcaExpPos(0.80), { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('EXP');
                                detalhes.push(`vs Raise de ${perfilVilao.rotulo}: mantendo call em vez de re-raise marginal`);
                            }
                        }
                    } else if (facingBet && isRiver && ratioPot >= 0.65 && !ehMonstro && (freqDe(lista, 'CALL') + freqDe(lista, 'RAISE') > 0.15)) {
                        const penRiv = 0.075 * confPerfil * kResPerfil + (falso2PPos ? 0.03 : 0);
                        if (eqFrac - penRiv < potOdds) {
                            const mov = deslocarPeso(lista, ['CALL', 'RAISE'], 'FOLD', forcaExpPos(0.78), { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('EXP');
                                detalhes.push(`Aposta grande River (${Math.round(ratioPot * 100)}% pot) de ${perfilVilao.rotulo}: polarizada em valor (-${Math.round(penRiv * 100)}% eq)`);
                            }
                        }
                    }
                }
            }

            // 3C. Escudo Multiway ao vivo (4-Way+, ou 3-Way sem estudo _MW_ nativo)
            // Um fallback HU (como ABSURDA_VA/PERFEITA_VA/BASE/REDE) subestima o peso de valor em multiway e blefa ar demais.
            if (ehEscudoMW && temEq && !(tagPerfil === 'MANIACO' && confPerfil >= 0.50)) {
                const falso2P = ehFalsoDoisParesBoard(forcaPos);
                const tierValido = tierPos != null && isFinite(Number(tierPos));
                const ehValorForteMW = ehMonstroRealPos(forcaPos, tierPos, equity, 65);
                const temDrawForte = !isRiver && outs >= 12;

                if (facingBet && (ratioPot >= 0.65 || potOdds >= 0.36) && !ehValorForteMW && !temDrawForte
                    && (freqDe(lista, 'CALL') + freqDe(lista, 'RAISE') > 0.15)) {
                    const maoVulneravel = falso2P || !tierValido || Number(tierPos) >= 4
                        || (ehUmParPos && (ratioPot >= 0.80 || nViloesAtivos >= 2))
                        || (nViloesAtivos >= 3 && Number(tierPos) >= 3 && ratioPot >= 0.85);
                    if (maoVulneravel) {
                        const penalMW = (nViloesAtivos >= 3 ? 0.065 : (eh4WayPlus ? 0.045 : 0.038)) + (falso2P ? 0.035 : 0);
                        if (eqFrac < potOdds + penalMW) {
                            const forca = Math.min(0.85, Math.max(0.60, ((potOdds + penalMW) - eqFrac) / 0.070));
                            const mov = deslocarPeso(lista, ['CALL', 'RAISE'], 'FOLD', forca, { criarSeAusente: true });
                            if (mov > 0.08) {
                                addTag('MW');
                                detalhes.push(`Pote ${1 + nVilMax}-way${falso2P ? ' · 2-pares do board' : ''}: aposta grande (${Math.round(ratioPot * 100)}% pot) aperta defesa`);
                            }
                        }
                    }
                } else if (!facingBet && nViloesAtivos >= 2 && ehAir && (!tierValido || Number(tierPos) >= 5)
                    && freqDe(lista, 'BET') > 0.15) {
                    const mov = deslocarPeso(lista, ['BET', 'ALLIN'], 'CHECK', nViloesAtivos >= 3 ? 0.68 : 0.64, { criarSeAusente: true });
                    if (mov > 0.08) {
                        addTag('MW');
                        detalhes.push(`Pote ${1 + nViloesAtivos}-way ativo: cortando blefe puro sem equity`);
                    }
                }
            }
        }

        const final = normalizar(lista);
        if (!final.length) return { actionsList: original, aplicada: false, tags: [], detalhes: [] };

        // Só marca aplicada se houve mudança relevante (>= 8% na frequência do topo ou troca da ação principal)
        const famTopoOrig = original[0] ? familia(original[0].type) : '';
        const famTopoFinal = final[0] ? familia(final[0].type) : '';
        const mudouTopo = resumirAcaoTopo(final) !== gtoTopo && famTopoFinal !== famTopoOrig;
        const trocouRotuloTopo = resumirAcaoTopo(final) !== gtoTopo;
        const reduziuTopo = !mudouTopo && !!famTopoOrig && (freqDe(final, famTopoOrig) < freqDe(original, famTopoOrig) - 0.03);
        const deltaMax = final.reduce((mx, a) => {
            const f0 = freqDe(original, familia(a.type));
            const f1 = freqDe(final, familia(a.type));
            return Math.max(mx, Math.abs(f1 - f0));
        }, 0);
        const aplicada = tags.length > 0 && (trocouRotuloTopo || deltaMax >= 0.08);
        if (!aplicada) return { actionsList: original, aplicada: false, mudouTopo: false, reduziuTopo: false, tags: [], detalhes: [] };

        detalhes.unshift(`GTO base: ${gtoTopo}`);
        return { actionsList: final, aplicada: true, mudouTopo, reduziuTopo, tags, detalhes };
    }

    const API = {
        MIN_MAOS_PERFIL,
        MAOS_CONFIANCA_PLENA,
        K_PKO_PADRAO,
        LABEL_COR_PADRAO,
        normalizarMao169,
        rankMao169,
        avaliarShowdownPreFlop,
        ehFalsoDoisParesBoard,
        ehUmParOuMenosPos,
        ehMaoSemParPos,
        ehMonstroRealPos,
        perfilDaNota,
        classificarPerfil,
        tooltipPerfil,
        calcularFatorKPKO,
        calcularBountyPKO,
        ajustarAcoes
    };

    if (typeof module !== 'undefined' && module.exports) module.exports = API;
    global.SegundaCamada = API;
})(typeof window !== 'undefined' ? window : globalThis);
