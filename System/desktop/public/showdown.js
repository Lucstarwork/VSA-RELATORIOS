// desktop/public/showdown.js
// Showdown do motor: eval7Fast (avaliador de 7 cartas só pra ordenar mãos) e showdownLoop (equity contra um
// range: heads-up por enumeração exata dos runouts, multiway e pré-flop por Monte Carlo com semente).
//
// Otimizações de desempenho:
//  - _yieldToBrowser usa setImmediate (Node) / MessageChannel (Browser/Worker) em vez de setTimeout(0),
//    eliminando o clamp de ~12-15 ms do timer do Windows (~95 ms -> < 2 ms no River MW) mantendo o
//    cancelamento de consultas obsoletas no equidade-worker 100% funcional.
//  - eval7Fast elimina todas as alocações de array (const t=[], k=[]) no hotpath de 594k+ evals.
//  - showdownLoop multiway troca `new Set([...].map(val+suit))` por Uint32Array(256) com carimbo de
//    geração (zero alocações/strings por amostra) e pré-avalia eval7Fast 1x por combo no River MW.
//  - showdownLoop heads-up reusa buffers de 7 cartas em vez de `[...hero, ...finalBoard]` por combo.

// Helper: cede execução à fila de macrotasks (permite chegada de mensagens de cancelamento no Worker)
// sem sofrer o clamp de 4-15 ms do setTimeout(0).
const _yieldToBrowser = (() => {
    if (typeof setImmediate === 'function') {
        return () => new Promise(r => setImmediate(r));
    }
    if (typeof MessageChannel === 'function') {
        const ch = new MessageChannel();
        const fila = [];
        ch.port1.onmessage = () => {
            const fn = fila.shift();
            if (fn) fn();
        };
        return () => new Promise(r => { fila.push(r); ch.port2.postMessage(0); });
    }
    return () => new Promise(r => setTimeout(r, 0));
})();

// Pré-alocações estáticas reusadas em todo showdownLoop.
const _SUITS_LIST = ['♠', '♥', '♣', '♦'];
const _SUIT_TO_IDX = { '♠': 0, '♥': 1, '♣': 2, '♦': 3 };
// Card key como inteiro: 8 bits = (val << 4) | suit_idx.
const _cardInt = (c) => (c.val << 4) | _SUIT_TO_IDX[c.suit];
const _FULL_DECK_52 = (() => {
    const deck = [];
    for (let v = 2; v <= 14; v++) for (const s of _SUITS_LIST) deck.push({ val: v, suit: s });
    return deck;
})();

// PRNG seeded determinístico (mulberry32) — mesmo spot sempre produz o mesmo valor.
const _makeSeededRng = (seed) => {
    let a = (seed >>> 0) || 1;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};
const _hashCards = (cards) => {
    let h = 0;
    for (const c of cards) {
        h = ((h * 31) + c.val) | 0;
        h = ((h * 31) + (c.suit.charCodeAt(0) || 0)) | 0;
    }
    return h | 0;
};

// ==========================================
// eval7Fast — avaliador de mão zero-allocation pro hotpath do showdown.
// Retorna um INT comparável (categoria nos bits altos + 5 tiebreaks em nibbles).
// ==========================================
const _EV_SCRATCH = new Int8Array(15);
const _popcount = (x) => {
    x = x - ((x >> 1) & 0x5555);
    x = (x & 0x3333) + ((x >> 2) & 0x3333);
    x = (x + (x >> 4)) & 0x0F0F;
    return (x + (x >> 8)) & 0x1F;
};
const _straightHigh = (mask) => {
    let m = mask;
    if (m & 16384) m |= 2; // Ás baixo pra wheel A-2-3-4-5
    const s = m & (m << 1) & (m << 2) & (m << 3) & (m << 4);
    return s ? (31 - Math.clz32(s)) : 0;
};
const _packScore = (cat, t1, t2, t3, t4, t5) => {
    return (cat << 20) | ((t1 || 0) << 16) | ((t2 || 0) << 12) | ((t3 || 0) << 8) | ((t4 || 0) << 4) | (t5 || 0);
};
const eval7Fast = (cards) => {
    const rc = _EV_SCRATCH;
    rc[2] = 0; rc[3] = 0; rc[4] = 0; rc[5] = 0; rc[6] = 0; rc[7] = 0; rc[8] = 0;
    rc[9] = 0; rc[10] = 0; rc[11] = 0; rc[12] = 0; rc[13] = 0; rc[14] = 0;
    let sm0 = 0, sm1 = 0, sm2 = 0, sm3 = 0, rankMask = 0;
    for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        const v = c.val;
        const bit = 1 << v;
        rc[v]++;
        rankMask |= bit;
        // '♠'(9824)&3=0, '♥'(9829)&3=1, '♦'(9830)&3=2, '♣'(9827)&3=3 — evita hash lookup por string.
        const si = c.suit.charCodeAt(0) & 3;
        if (si === 0) sm0 |= bit;
        else if (si === 1) sm1 |= bit;
        else if (si === 2) sm2 |= bit;
        else sm3 |= bit;
    }
    // Flush / straight-flush
    let flushMask = 0;
    if (_popcount(sm0) >= 5) flushMask = sm0;
    else if (_popcount(sm1) >= 5) flushMask = sm1;
    else if (_popcount(sm2) >= 5) flushMask = sm2;
    else if (_popcount(sm3) >= 5) flushMask = sm3;
    if (flushMask) {
        const sf = _straightHigh(flushMask);
        if (sf) return _packScore(9, sf);
    }
    // Quads / trips / pares
    let quad = 0, trips = 0, trips2 = 0, p1 = 0, p2 = 0;
    for (let r = 14; r >= 2; r--) {
        const c = rc[r];
        if (c === 4) quad = r;
        else if (c === 3) { if (!trips) trips = r; else if (!trips2) trips2 = r; }
        else if (c === 2) { if (!p1) p1 = r; else if (!p2) p2 = r; }
    }
    if (quad) {
        let k = 0; for (let r = 14; r >= 2; r--) if (r !== quad && rc[r]) { k = r; break; }
        return _packScore(8, quad, k);
    }
    if (trips && (p1 || trips2)) {
        return _packScore(7, trips, p1 > trips2 ? p1 : trips2);
    }
    if (flushMask) {
        let t0 = 0, t1 = 0, t2 = 0, t3 = 0, t4 = 0, n = 0;
        for (let r = 14; r >= 2; r--) {
            if (flushMask & (1 << r)) {
                if (n === 0) t0 = r; else if (n === 1) t1 = r; else if (n === 2) t2 = r;
                else if (n === 3) t3 = r; else { t4 = r; break; }
                n++;
            }
        }
        return _packScore(6, t0, t1, t2, t3, t4);
    }
    const sh = _straightHigh(rankMask);
    if (sh) return _packScore(5, sh);
    if (trips) {
        let k0 = 0, k1 = 0;
        for (let r = 14; r >= 2; r--) {
            if (r !== trips && rc[r]) {
                if (!k0) k0 = r; else { k1 = r; break; }
            }
        }
        return _packScore(4, trips, k0, k1);
    }
    if (p1 && p2) {
        let k = 0; for (let r = 14; r >= 2; r--) if (r !== p1 && r !== p2 && rc[r]) { k = r; break; }
        return _packScore(3, p1, p2, k);
    }
    if (p1) {
        let k0 = 0, k1 = 0, k2 = 0;
        for (let r = 14; r >= 2; r--) {
            if (r !== p1 && rc[r]) {
                if (!k0) k0 = r; else if (!k1) k1 = r; else { k2 = r; break; }
            }
        }
        return _packScore(2, p1, k0, k1, k2);
    }
    let t0 = 0, t1 = 0, t2 = 0, t3 = 0, t4 = 0, n = 0;
    for (let r = 14; r >= 2; r--) {
        if (rankMask & (1 << r)) {
            if (n === 0) t0 = r; else if (n === 1) t1 = r; else if (n === 2) t2 = r;
            else if (n === 3) t3 = r; else { t4 = r; break; }
            n++;
        }
    }
    return _packScore(1, t0, t1, t2, t3, t4);
};

// ==========================================
// SHOWDOWN async + chunked (HU exato, MW e Pré-flop Monte Carlo seeded).
// ==========================================
const showdownLoop = async (hero, board, villainCombos, opts) => {
    opts = opts || {};
    const cancelSignal = opts.cancelSignal || (() => false);
    const CHUNK = 250;

    // Cartas mortas como inteiro 8-bit em tabela fixa (zero string concat).
    const deadArr = new Uint8Array(256);
    for (let i = 0; i < hero.length; i++) deadArr[_cardInt(hero[i])] = 1;
    for (let i = 0; i < board.length; i++) deadArr[_cardInt(board[i])] = 1;
    const fullDeck = [];
    const deckInts = [];
    for (let i = 0; i < _FULL_DECK_52.length; i++) {
        const c = _FULL_DECK_52[i];
        const ci = _cardInt(c);
        if (!deadArr[ci]) { fullDeck.push(c); deckInts.push(ci); }
    }

    const norm = (c) => Array.isArray(c) ? { cards: c, weight: 1 } : c;
    const h0i = _cardInt(hero[0]), h1i = _cardInt(hero[1]);

    // MULTIWAY (2+ vilões) ou PRÉ-FLOP (board vazio): Monte Carlo com semente determinística.
    const listasMW = (opts.rangesPorVilao && opts.rangesPorVilao.length) ? opts.rangesPorVilao : null;
    if (board.length === 0 || (listasMW && listasMW.length > 1)) {
        const SAMPLES = 4000;
        const listasRaw = listasMW || Array.from({ length: Math.max(1, opts.nVillains || 1) }, () => villainCombos);
        const N_VILLAINS = listasRaw.length;
        const rng = _makeSeededRng(_hashCards([...hero, ...board]) ^ (N_VILLAINS * 7919));

        // Pré-normaliza combos com chaves inteiras 8-bit e pesos acumulados.
        const listas = listasRaw.map((l) => l.map((item) => {
            const c = norm(item);
            return { c0: c.cards[0], c1: c.cards[1], k0: _cardInt(c.cards[0]), k1: _cardInt(c.cards[1]), weight: c.weight };
        }));
        const cums = listas.map((lista) => {
            const cum = new Float64Array(lista.length);
            let acc = 0;
            for (let i = 0; i < lista.length; i++) { acc += lista[i].weight; cum[i] = acc; }
            return cum;
        });
        const pickWeighted = (v) => {
            const cum = cums[v];
            const r = rng() * cum[cum.length - 1];
            let lo = 0, hi = cum.length - 1;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (cum[mid] < r) lo = mid + 1; else hi = mid;
            }
            return lo;
        };

        const wonC = opts.porCombo ? listas.map(l => new Float64Array(l.length)) : null;
        const seenC = opts.porCombo ? listas.map(l => new Float64Array(l.length)) : null;
        const used = new Uint32Array(256);
        const baseDeadInts = [h0i, h1i];
        for (let i = 0; i < board.length; i++) baseDeadInts.push(_cardInt(board[i]));
        const nBaseDead = baseDeadInts.length;

        // Otimização River MW (board.length === 5): nenhuma carta a sortear — pré-avalia eval7Fast
        // 1x para o herói e 1x por combo de cada vilão (300 evals em vez de 12.000!).
        const ehRiver = board.length === 5;
        const heroRiverScore = ehRiver ? eval7Fast([hero[0], hero[1], board[0], board[1], board[2], board[3], board[4]]) : 0;
        const vilRiverScores = ehRiver ? listas.map(l => {
            const sc = new Int32Array(l.length);
            const buf = [null, null, board[0], board[1], board[2], board[3], board[4]];
            for (let i = 0; i < l.length; i++) { buf[0] = l[i].c0; buf[1] = l[i].c1; sc[i] = eval7Fast(buf); }
            return sc;
        }) : null;

        const hero7 = [hero[0], hero[1], board[0] || null, board[1] || null, board[2] || null, board[3] || null, board[4] || null];
        const vil7 = [null, null, board[0] || null, board[1] || null, board[2] || null, board[3] || null, board[4] || null];
        const idxs = new Int32Array(N_VILLAINS);
        const chosenHands = new Array(N_VILLAINS);
        const deckLen = fullDeck.length;
        const bLen = board.length;

        let wins = 0, validSamples = 0, stamp = 0;
        for (let s = 0; s < SAMPLES; s++) {
            stamp++;
            for (let d = 0; d < nBaseDead; d++) used[baseDeadInts[d]] = stamp;

            let abortSample = false;
            for (let v = 0; v < N_VILLAINS; v++) {
                const lv = listas[v];
                let chosen = null, attempts = 0;
                while (attempts < 200 && !chosen) {
                    const idx = pickWeighted(v);
                    const combo = lv[idx];
                    if (used[combo.k0] !== stamp && used[combo.k1] !== stamp) {
                        used[combo.k0] = stamp;
                        used[combo.k1] = stamp;
                        chosen = combo;
                        idxs[v] = idx;
                    }
                    attempts++;
                }
                if (!chosen) { abortSample = true; break; }
                chosenHands[v] = chosen;
            }
            if (abortSample) continue;

            let ganho;
            if (ehRiver) {
                let heroWins = true, ties = 0;
                for (let v = 0; v < N_VILLAINS; v++) {
                    const cmp = heroRiverScore - vilRiverScores[v][idxs[v]];
                    if (cmp < 0) { heroWins = false; break; }
                    if (cmp === 0) ties++;
                }
                ganho = heroWins ? 1 / (1 + ties) : 0;
            } else {
                let filled = bLen, attemptsBoard = 0;
                while (filled < 5 && attemptsBoard < 300) {
                    const di = Math.floor(rng() * deckLen);
                    const dk = deckInts[di];
                    if (used[dk] !== stamp) {
                        used[dk] = stamp;
                        const c = fullDeck[di];
                        hero7[2 + filled] = c;
                        vil7[2 + filled] = c;
                        filled++;
                    }
                    attemptsBoard++;
                }
                if (filled < 5) continue;

                const heroBest = eval7Fast(hero7);
                let heroWins = true, ties = 0;
                for (let v = 0; v < N_VILLAINS; v++) {
                    const ch = chosenHands[v];
                    vil7[0] = ch.c0; vil7[1] = ch.c1;
                    const cmp = heroBest - eval7Fast(vil7);
                    if (cmp < 0) { heroWins = false; break; }
                    if (cmp === 0) ties++;
                }
                ganho = heroWins ? 1 / (1 + ties) : 0;
            }

            wins += ganho;
            validSamples++;
            if (wonC) for (let v = 0; v < N_VILLAINS; v++) { wonC[v][idxs[v]] += ganho; seenC[v][idxs[v]]++; }

            if ((s & 1023) === 1023) {
                await _yieldToBrowser();
                if (cancelSignal()) return { equity: null, n_runouts: validSamples, cancelled: true };
            }
        }
        const out = { equity: validSamples ? 100 * wins / validSamples : 0, n_runouts: validSamples, cancelled: false };
        if (wonC) out.porCombo = wonC.map((w, v) => w.map((x, i) => seenC[v][i] > 0 ? x / seenC[v][i] : NaN));
        return out;
    }

    // HEADS-UP: enumeração exata dos runouts contra um range.
    const combos = villainCombos.map((item) => {
        const c = norm(item);
        return { c0: c.cards[0], c1: c.cards[1], k0: _cardInt(c.cards[0]), k1: _cardInt(c.cards[1]), weight: c.weight };
    });
    const wonC = opts.porCombo ? new Float64Array(combos.length) : null;
    const seenC = opts.porCombo ? new Float64Array(combos.length) : null;
    let wonWeight = 0, seenWeight = 0;
    const fechar = (n) => {
        const out = { equity: seenWeight ? 100 * wonWeight / seenWeight : 0, n_runouts: n, cancelled: false };
        if (wonC) out.porCombo = Array.from(wonC, (x, i) => seenC[i] > 0 ? x / seenC[i] : NaN);
        return out;
    };

    if (board.length === 5) {
        const heroBest = eval7Fast([hero[0], hero[1], board[0], board[1], board[2], board[3], board[4]]);
        const v7 = [null, null, board[0], board[1], board[2], board[3], board[4]];
        for (let i = 0; i < combos.length; i++) {
            const c = combos[i];
            if (c.k0 === h0i || c.k0 === h1i || c.k1 === h0i || c.k1 === h1i) continue;
            v7[0] = c.c0; v7[1] = c.c1;
            const cmp = heroBest - eval7Fast(v7);
            const r = cmp > 0 ? 1 : cmp === 0 ? 0.5 : 0;
            wonWeight += c.weight * r;
            seenWeight += c.weight;
            if (wonC) { wonC[i] += r; seenC[i]++; }
        }
        return fechar(1);
    }

    const h7 = [hero[0], hero[1], board[0], board[1], board[2], board[3] || null, null];
    const v7 = [null, null, board[0], board[1], board[2], board[3] || null, null];

    if (board.length === 4) {
        let n = 0;
        for (let d = 0; d < fullDeck.length; d++) {
            const rv = fullDeck[d], rvi = deckInts[d];
            h7[6] = rv; v7[6] = rv;
            const heroBest = eval7Fast(h7);
            for (let i = 0; i < combos.length; i++) {
                const c = combos[i];
                if (c.k0 === rvi || c.k1 === rvi) continue;
                v7[0] = c.c0; v7[1] = c.c1;
                const cmp = heroBest - eval7Fast(v7);
                const r = cmp > 0 ? 1 : cmp === 0 ? 0.5 : 0;
                wonWeight += c.weight * r;
                seenWeight += c.weight;
                if (wonC) { wonC[i] += r; seenC[i]++; }
            }
            n++;
            if (n % CHUNK === 0) {
                await _yieldToBrowser();
                if (cancelSignal()) return { equity: null, n_runouts: n, cancelled: true };
            }
        }
        return fechar(fullDeck.length);
    }

    // FLOP: enumeração exata 47C2 = 1081 runouts, buffers reusados (zero alocação por combo).
    let n = 0;
    const deckLen = fullDeck.length;
    for (let i = 0; i < deckLen; i++) {
        const cA = fullDeck[i], kA = deckInts[i];
        h7[5] = cA; v7[5] = cA;
        for (let j = i + 1; j < deckLen; j++) {
            const cB = fullDeck[j], kB = deckInts[j];
            h7[6] = cB; v7[6] = cB;
            const heroBest = eval7Fast(h7);
            for (let k = 0; k < combos.length; k++) {
                const c = combos[k];
                if (c.k0 === kA || c.k1 === kA || c.k0 === kB || c.k1 === kB) continue;
                v7[0] = c.c0; v7[1] = c.c1;
                const cmp = heroBest - eval7Fast(v7);
                const r = cmp > 0 ? 1 : cmp === 0 ? 0.5 : 0;
                wonWeight += c.weight * r;
                seenWeight += c.weight;
                if (wonC) { wonC[k] += r; seenC[k]++; }
            }
            n++;
            if (n % CHUNK === 0) {
                await _yieldToBrowser();
                if (cancelSignal()) return { equity: null, n_runouts: n, cancelled: true };
            }
        }
    }
    return fechar(n);
};

// Ponte CommonJS pros testes em node.
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { _yieldToBrowser, _SUITS_LIST, _SUIT_TO_IDX, _cardInt, _FULL_DECK_52, _makeSeededRng, _hashCards, eval7Fast, showdownLoop };
}
