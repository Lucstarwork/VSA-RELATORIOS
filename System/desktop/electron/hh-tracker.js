// Monitor incremental de C:\HH (MAOS, NOTAS e TORNEIOS) em modo 100% somente-leitura.
//
// Estrutura esperada em C:\HH (ou pasta configurada pelo menu da bandeja / FCKGTO_HH_DIR):
//   - C:\HH\MAOS\     -> Hand Histories do PokerStars (HH*.txt), lidos por delta de bytes (< 1 ms/mão)
//   - C:\HH\NOTAS\    -> Notas do PokerStars (notes.*.xml), com texto e etiqueta de cor
//   - C:\HH\TORNEIOS\ -> Resumos de torneios (TS*.txt)
//
// Nunca mistura histórico velho de AppData automaticamente: começa limpo do zero para o seu grind.
// Validação dupla no pareamento mesa da câmera (M1..M4) <-> mesa do HH:
//   - Casa pelas 2 cartas exatas do herói (mão atual ou anterior) + confirmação de posição quando disponível.
//   - Mapeia cada assento físico para a posição atual via `cadeiraVisual = (seat - seatHero + maxSeats) % maxSeats`
//     cruzado com `dec.posicoes` do estado-mao.js — zero OCR de nomes, zero cliques manuais.

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const SegundaCamada = require('../public/segunda-camada');

const PASTA_RAIZ_PADRAO = 'C:\\HH';
const MAX_ARQUIVOS_INICIAIS = 300;
const INTERVALO_POLL_MS = 2500;
const JANELA_MESA_ATIVA_MS = 25 * 60 * 1000;
const STARTING_STACKS_PADRAO = [1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 25000, 30000, 50000, 100000];

const POS_POR_MESA = {
    // Heads-up (2 jogadores): estado-mao.js (e a convenção da planilha) rotula o botão como 'SB' (posta SB e age 1º no pré).
    2: ['SB', 'BB'],
    3: ['BTN', 'SB', 'BB'],
    4: ['BTN', 'SB', 'BB', 'CO'],
    5: ['BTN', 'SB', 'BB', 'HJ', 'CO'],
    6: ['BTN', 'SB', 'BB', 'LJ', 'HJ', 'CO'],
    7: ['BTN', 'SB', 'BB', 'UTG1', 'LJ', 'HJ', 'CO'],
    8: ['BTN', 'SB', 'BB', 'UTG', 'UTG1', 'LJ', 'HJ', 'CO'],
    9: ['BTN', 'SB', 'BB', 'UTG', 'UTG1', 'LJ', 'MP', 'HJ', 'CO']
};

const NAIPE_HH = { s: 'E', h: 'C', c: 'P', d: 'O' };
function cartaHHParaToken(c) {
    if (!c || c.length < 2) return null;
    const rank = c.slice(0, -1).toUpperCase();
    const naipe = NAIPE_HH[c.slice(-1).toLowerCase()];
    if (!naipe) return null;
    return (rank === '10' ? 'T' : rank) + naipe;
}

const RE_CABECALHO = /^PokerStars Hand #(\d+):\s+Tournament #(\d+),\s+(.+?)\s+-\s+Level\s+(\S+)\s+\((\d+)\/(\d+)\)/;
const RE_MESA = /^Table '([^']+)'\s+(\d+)-max\s+Seat #(\d+) is the button/;
const RE_ASSENTO = /^Seat (\d+): (.+?) \((\d+) in chips(?:,\s*([^)]*))?\)(.*)$/;
const RE_BOUNTY_ASSENTO = /\$?\s*([\d.,]+)\s+bounty/i;
const RE_DEALT = /^Dealt to (.+?) \[([2-9TJQKA][shcd])\s+([2-9TJQKA][shcd])\]/;
const RE_BLIND = /^(.+?): posts (small|big) blind (\d+)/;
const RE_ACAO = /^(.+?): (folds|checks|calls|bets|raises)(?: (\d+))?(?: to (\d+))?/;
const RE_BOUNTY_WIN = /^(.+?) wins \$([\d.,]+) for eliminating (.+?) and their own bounty increases by \$([\d.,]+) to \$([\d.,]+)/i;
const RE_BOUNTY_WIN_ALT = /^(.+?) wins the \$([\d.,]+) bounty for eliminating (.+)/i;
const RE_RECOLHE = /^(.+?) collected (\d+) from/;
const RE_DEVOLVIDO = /^Uncalled bet \((\d+)\) returned to (.+)$/;
const RE_RUA = /^\*\*\* (FLOP|TURN|RIVER|SHOW DOWN|SUMMARY) \*\*\*/;
const RE_SHOWS = /^(.+?): shows \[([2-9TJQKA][shcd])\s+([2-9TJQKA][shcd])\]/;
const RE_SUMMARY_CARDS = /^Seat \d+: (.+?)(?:\s+\((?:button|small blind|big blind)[^)]*\))?\s+(?:showed|mucked)\s+\[([2-9TJQKA][shcd])\s+([2-9TJQKA][shcd])\]/;

function decodificarXml(s) {
    return String(s || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)));
}

// Parseia notes.<nick>.xml do PokerStars -> Map<nick, { player, label, labelTexto, texto, update, usarCor }>
function parsearNotasXml(conteudo) {
    const mapa = new Map();
    if (!conteudo) return mapa;

    // 1) Lê definições customizadas de etiquetas (<label id="1" color="...">Fish Passivo</label>) do PokerStars
    const labelsMapa = new Map();
    const reLabel = /<label\b([^>]*)>([\s\S]*?)<\/label>/gi;
    let ml;
    while ((ml = reLabel.exec(conteudo)) !== null) {
        const attrsL = ml[1] || '';
        const idM = /\bid="(\d+)"/i.exec(attrsL);
        if (!idM) continue;
        const idL = parseInt(idM[1], 10);
        const txtL = decodificarXml((ml[2] || '').trim());
        if (idL >= 0 && txtL) labelsMapa.set(idL, txtL);
    }

    // 2) Lê notas individuais por jogador (<note player="..." label="0" ...>texto</note>)
    const re = /<note\b([^>]*)>([\s\S]*?)<\/note>/gi;
    let m;
    while ((m = re.exec(conteudo)) !== null) {
        const attrs = m[1] || '';
        const texto = decodificarXml((m[2] || '').trim());
        const pm = /\bplayer="([^"]+)"/i.exec(attrs);
        if (!pm) continue;
        const player = decodificarXml(pm[1]).trim();
        const lm = /\blabel="(-?\d+)"/i.exec(attrs);
        const um = /\bupdate="(\d+)"/i.exec(attrs);
        const label = lm ? parseInt(lm[1], 10) : null;
        const update = um ? parseInt(um[1], 10) : 0;
        const temLabelValido = label != null && label >= 0;
        const prev = mapa.get(player);
        if (!prev || update >= prev.update) {
            mapa.set(player, {
                player,
                label: temLabelValido ? label : null,
                labelTexto: temLabelValido ? (labelsMapa.get(label) || '') : '',
                texto,
                update,
                // No PokerStars XML, "sem cor" é label="-1"; label >= 0 é etiqueta real e serve de fallback mesmo se o texto for observação de mão!
                usarCor: temLabelValido
            });
        }
    }
    return mapa;
}

// Extrai formato e bounty inicial do buy-in (ex.: "$0.25+$0.24+$0.06 USD" -> PKO bountyInicial=0.24).
function analisarTipoTorneio(buyinStr) {
    const s = String(buyinStr || '');
    const nums = [...s.matchAll(/(?:US\$|\$|€|£)\s*([\d.,]+)/g)]
        .map(m => parseFloat(m[1].replace(',', '.')))
        .filter(n => isFinite(n) && n > 0);
    const ehMystery = /mystery/i.test(s);
    const ehSatelite = /ticket|t[ií]quete|sat|step|pass|seat/i.test(s);
    if (!ehMystery && nums.length >= 3) {
        return { tipo: 'PKO', pko: true, bountyInicial: nums[1], buyinTotal: Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100 };
    }
    if (ehMystery) {
        return { tipo: 'MYSTERY', pko: false, bountyInicial: 0, buyinTotal: Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100 };
    }
    if (ehSatelite) {
        return { tipo: 'SATELITE', pko: false, bountyInicial: 0, buyinTotal: nums[0] || 0 };
    }
    return { tipo: 'REGULAR', pko: false, bountyInicial: 0, buyinTotal: Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100 };
}

function nivelRomanoParaInt(s) {
    const u = String(s || '').trim().toUpperCase();
    if (!u) return 0;
    if (/^\d+$/.test(u)) return parseInt(u, 10) || 0;
    const VAL = { I: 1, V: 5, X: 10, L: 50, C: 100 };
    let tot = 0;
    for (let k = 0; k < u.length; k++) {
        const cur = VAL[u[k]] || 0;
        const nxt = VAL[u[k + 1]] || 0;
        tot += cur < nxt ? -cur : cur;
    }
    return tot;
}

function aproximarStartingStack(valor) {
    if (!(valor > 0)) return 0;
    let melhor = STARTING_STACKS_PADRAO[0];
    let dist = Math.abs(valor - melhor);
    for (const s of STARTING_STACKS_PADRAO) {
        const d = Math.abs(valor - s);
        if (d < dist) { dist = d; melhor = s; }
    }
    return dist <= melhor * 0.15 ? melhor : Math.round(valor / 500) * 500;
}

function parsearMaoHH(bloco) {
    const linhas = bloco.split(/\r?\n/);
    const cab = RE_CABECALHO.exec(linhas[0] || '');
    if (!cab) return null;
    const mesaM = RE_MESA.exec(linhas[1] || '');
    if (!mesaM) return null;

    const handId = cab[1];
    const torneio = cab[2];
    const buyinStr = cab[3];
    const nivelStr = String(cab[4] || '').toUpperCase();
    const bb = parseInt(cab[6], 10) || 1;
    const mesaNome = mesaM[1];
    const maxSeats = parseInt(mesaM[2], 10) || 8;
    const buttonSeat = parseInt(mesaM[3], 10) || 1;
    const infoTorneio = analisarTipoTorneio(buyinStr);

    const assentos = new Map();
    const seatPorNick = new Map();
    let temBountyAssento = false;
    let i = 2;
    for (; i < linhas.length; i++) {
        const m = RE_ASSENTO.exec(linhas[i]);
        if (!m) break;
        const seat = parseInt(m[1], 10);
        const nick = m[2].trim();
        const chips = parseInt(m[3], 10) || 0;
        const extraPar = m[4] || '';
        const cauda = m[5] || '';
        const bm = RE_BOUNTY_ASSENTO.exec(extraPar);
        const bounty = bm ? (parseFloat(bm[1].replace(',', '.')) || 0) : 0;
        if (bounty > 0) temBountyAssento = true;
        const outOfHand = /out of hand/i.test(cauda);
        const sittingOut = /sitting out/i.test(cauda);
        if (!outOfHand) {
            assentos.set(seat, { seat, nick, chips, bounty, sittingOut });
            seatPorNick.set(nick, seat);
        }
    }
    if (!assentos.size) return null;

    if (temBountyAssento && !infoTorneio.pko && infoTorneio.tipo !== 'MYSTERY') {
        infoTorneio.pko = true;
        infoTorneio.tipo = 'PKO';
        const minBounty = Math.min(...[...assentos.values()].map(a => a.bounty).filter(b => b > 0));
        if (isFinite(minBounty) && minBounty > 0) infoTorneio.bountyInicial = minBounty;
    }

    // Calcula posição do herói nesta mão (para validação dupla no pareamento com a câmera)
    const ordemSeats = [...assentos.keys()].sort((a, b) => a - b);
    const idxBtn = ordemSeats.indexOf(buttonSeat);
    const posPorSeat = new Map();
    if (idxBtn >= 0 && POS_POR_MESA[ordemSeats.length]) {
        const girada = ordemSeats.slice(idxBtn).concat(ordemSeats.slice(0, idxBtn));
        const nomes = POS_POR_MESA[ordemSeats.length];
        girada.forEach((s, idx) => posPorSeat.set(s, nomes[idx]));
    }

    let heroiNick = null;
    let heroCards = [];
    let bbNick = null;
    let rua = 'PRE';
    let raisesPre = 0;
    let abridorPre = null;
    let pfrNick = null;
    let flopTeveAposta = false;
    let flopCbetador = null;

    const vpipSet = new Set();
    const pfrSet = new Set();
    const limpSet = new Set();
    const limpOppSet = new Set();
    const threeBetSet = new Set();
    const threeBetOppSet = new Set();
    const fold3BetSet = new Set();
    const fold3BetOppSet = new Set();
    const cbetSet = new Set();
    const cbetOppSet = new Set();
    const foldCbetSet = new Set();
    const foldCbetOppSet = new Set();
    const sawFlopSet = new Set();
    const wtsdSet = new Set();
    const ativos = new Set();
    const eliminados = new Set();
    const novoBounty = new Map();
    const investido = new Map();
    const postoRua = new Map();
    const recebido = new Map();
    const acaoPrePorNick = new Map(); // nick -> 'OPEN' | '3BET' | '4BET' | 'LIMP' | 'LIMP_CALL' | 'COLD_CALL' | 'CALL_3BET'
    const cartasMostradas = new Map(); // nick -> [c1, c2] (ex.: ['6c','5d'])

    for (const a of assentos.values()) {
        if (!a.sittingOut) ativos.add(a.nick);
    }

    for (; i < linhas.length; i++) {
        const l = linhas[i];
        if (!l) continue;
        const rm = RE_RUA.exec(l);
        if (rm) {
            if (rm[1] === 'SUMMARY') {
                rua = 'SUMMARY';
            } else if (rm[1] === 'FLOP') {
                rua = 'FLOP';
                postoRua.clear();
                for (const n of ativos) sawFlopSet.add(n);
            } else if (rm[1] === 'TURN') {
                rua = 'TURN';
                postoRua.clear();
            } else if (rm[1] === 'RIVER') {
                rua = 'RIVER';
                postoRua.clear();
            } else if (rm[1] === 'SHOW DOWN') {
                rua = 'SHOWDOWN';
                for (const n of ativos) wtsdSet.add(n);
            }
            continue;
        }

        if (rua === 'SUMMARY') {
            const sc = RE_SUMMARY_CARDS.exec(l);
            if (sc) {
                const nick = sc[1].trim();
                if (seatPorNick.has(nick) && !cartasMostradas.has(nick)) {
                    cartasMostradas.set(nick, [sc[2], sc[3]]);
                }
            }
            continue;
        }

        if (rua === 'SHOWDOWN') {
            const sh = RE_SHOWS.exec(l);
            if (sh) {
                const nick = sh[1].trim();
                if (seatPorNick.has(nick)) cartasMostradas.set(nick, [sh[2], sh[3]]);
            }
        }

        const dm = RE_DEALT.exec(l);
        if (dm) {
            heroiNick = dm[1].trim();
            const t1 = cartaHHParaToken(dm[2]);
            const t2 = cartaHHParaToken(dm[3]);
            if (t1 && t2) heroCards = [t1, t2];
            continue;
        }

        if (rua === 'PRE') {
            const bm = RE_BLIND.exec(l);
            if (bm) {
                const nick = bm[1].trim();
                const val = parseInt(bm[3], 10) || 0;
                if (bm[2] === 'big') bbNick = nick;
                postoRua.set(nick, (postoRua.get(nick) || 0) + val);
                investido.set(nick, (investido.get(nick) || 0) + val);
                continue;
            }
            const amAnte = /^(.+?): posts the ante (\d+)/.exec(l);
            if (amAnte) {
                const nick = amAnte[1].trim();
                const val = parseInt(amAnte[2], 10) || 0;
                investido.set(nick, (investido.get(nick) || 0) + val);
                continue;
            }
        }

        const bw = RE_BOUNTY_WIN.exec(l);
        if (bw) {
            const quem = bw[1].trim();
            const vitima = bw[3].trim();
            const novo = parseFloat(bw[5].replace(',', '.')) || 0;
            if (novo > 0) novoBounty.set(quem, novo);
            eliminados.add(vitima);
            continue;
        }
        const bw2 = RE_BOUNTY_WIN_ALT.exec(l);
        if (bw2) {
            eliminados.add(bw2[3].trim());
            continue;
        }

        const dev = RE_DEVOLVIDO.exec(l);
        if (dev) {
            const val = parseInt(dev[1], 10) || 0;
            const nick = dev[2].trim();
            recebido.set(nick, (recebido.get(nick) || 0) + val);
            continue;
        }
        const rec = RE_RECOLHE.exec(l);
        if (rec) {
            const nick = rec[1].trim();
            const val = parseInt(rec[2], 10) || 0;
            recebido.set(nick, (recebido.get(nick) || 0) + val);
            continue;
        }

        const ac = RE_ACAO.exec(l);
        if (!ac) continue;
        const nick = ac[1].trim();
        const verbo = ac[2];
        if (!seatPorNick.has(nick)) continue;
        ativos.add(nick);

        const ja = postoRua.get(nick) || 0;
        let extra = 0;
        if (verbo === 'raises') {
            const para = parseInt(ac[4], 10) || 0;
            extra = Math.max(0, para - ja);
            postoRua.set(nick, para);
        } else if (verbo === 'calls' || verbo === 'bets') {
            extra = parseInt(ac[3], 10) || 0;
            postoRua.set(nick, ja + extra);
        }
        if (extra > 0) investido.set(nick, (investido.get(nick) || 0) + extra);

        if (rua === 'PRE') {
            if (raisesPre === 0 && nick !== bbNick) limpOppSet.add(nick);
            if (raisesPre === 1 && nick !== abridorPre) threeBetOppSet.add(nick);
            if (raisesPre === 2 && nick === abridorPre) fold3BetOppSet.add(nick);

            if (verbo === 'folds') {
                ativos.delete(nick);
                if (raisesPre === 2 && nick === abridorPre) fold3BetSet.add(nick);
            } else if (verbo === 'calls') {
                vpipSet.add(nick);
                if (raisesPre === 0 && nick !== bbNick) {
                    limpSet.add(nick);
                    if (!acaoPrePorNick.has(nick)) acaoPrePorNick.set(nick, 'LIMP');
                } else if (raisesPre === 1) {
                    if (acaoPrePorNick.get(nick) === 'LIMP') acaoPrePorNick.set(nick, 'LIMP_CALL');
                    else if (!acaoPrePorNick.has(nick)) acaoPrePorNick.set(nick, 'COLD_CALL');
                } else if (raisesPre >= 2 && acaoPrePorNick.get(nick) !== '3BET' && acaoPrePorNick.get(nick) !== '4BET') {
                    acaoPrePorNick.set(nick, 'CALL_3BET');
                }
            } else if (verbo === 'raises') {
                vpipSet.add(nick);
                pfrSet.add(nick);
                raisesPre++;
                if (raisesPre === 1) {
                    abridorPre = nick;
                    acaoPrePorNick.set(nick, 'OPEN');
                } else if (raisesPre === 2) {
                    threeBetSet.add(nick);
                    acaoPrePorNick.set(nick, '3BET');
                } else {
                    acaoPrePorNick.set(nick, '4BET');
                }
                pfrNick = nick;
            }
        } else if (rua === 'FLOP') {
            if (nick === pfrNick && !flopTeveAposta) {
                cbetOppSet.add(nick);
                if (verbo === 'bets') {
                    cbetSet.add(nick);
                    flopTeveAposta = true;
                    flopCbetador = nick;
                }
            } else if (flopCbetador && nick !== flopCbetador && flopTeveAposta) {
                foldCbetOppSet.add(nick);
                if (verbo === 'folds') foldCbetSet.add(nick);
            }
            if (verbo === 'bets' || verbo === 'raises') flopTeveAposta = true;
            if (verbo === 'folds') ativos.delete(nick);
        } else {
            if (verbo === 'folds') ativos.delete(nick);
        }
    }

    const assentosFinais = new Map();
    for (const [seat, a] of assentos.entries()) {
        const fimChips = Math.max(0, a.chips - (investido.get(a.nick) || 0) + (recebido.get(a.nick) || 0));
        if (fimChips <= 0 || eliminados.has(a.nick)) continue;
        const bFinal = novoBounty.has(a.nick) ? novoBounty.get(a.nick) : a.bounty;
        assentosFinais.set(seat, { seat, nick: a.nick, chips: fimChips, bounty: bFinal });
    }

    const seatHero = heroiNick ? (seatPorNick.get(heroiNick) || null) : null;
    const heroPos = seatHero ? (posPorSeat.get(seatHero) || null) : null;
    const participantes = new Set([...assentos.values()].filter(a => !a.sittingOut).map(a => a.nick));

    // Showdowns revelados dos vilões com posição, ação pré-flop exata e stack em BB.
    const showdowns = [];
    for (const [nick, parCartas] of cartasMostradas.entries()) {
        if (nick === heroiNick) continue;
        const seat = seatPorNick.get(nick);
        const ass = seat != null ? assentos.get(seat) : null;
        const pos = seat != null ? (posPorSeat.get(seat) || '') : '';
        const acao = acaoPrePorNick.get(nick) || '';
        const mao169 = SegundaCamada.normalizarMao169(parCartas[0], parCartas[1]);
        if (!mao169 || !acao) continue;
        const stackBB = (ass && bb > 0) ? Math.round((ass.chips / bb) * 10) / 10 : 0;
        showdowns.push({ nick, mao: mao169, pos, acao, stackBB });
    }

    return {
        handId,
        torneio,
        mesaNome,
        maxSeats,
        buttonSeat,
        nivelStr,
        bb,
        infoTorneio,
        heroiNick,
        seatHero,
        heroPos,
        posPorSeat,
        heroCards,
        assentosInicio: assentos,
        assentosFinais,
        showdowns,
        statsMao: {
            participantes,
            vpipSet, pfrSet, limpSet, limpOppSet,
            threeBetSet, threeBetOppSet, fold3BetSet, fold3BetOppSet,
            cbetSet, cbetOppSet, foldCbetSet, foldCbetOppSet,
            sawFlopSet, wtsdSet
        }
    };
}

// Resolve subpastas MAOS / NOTAS dentro da raiz configurada (ex.: C:\HH).
// Se o PokerStars criar uma subpasta com o nick dentro de C:\HH\MAOS\Lucstarwork, encontra automaticamente.
function resolverSubpastas(raiz) {
    const base = raiz || process.env.FCKGTO_HH_DIR || PASTA_RAIZ_PADRAO;
    const dirsMaos = [];
    const dirsNotas = [];

    const coletar = (dir, lista, padrao) => {
        if (!dir || !fs.existsSync(dir)) return;
        lista.push(dir);
        try {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                if (e.isDirectory()) {
                    const sub = path.join(dir, e.name);
                    if (padrao) lista.push(sub);
                }
            }
        } catch (_) { }
    };

    const maosSub = path.join(base, 'MAOS');
    const notasSub = path.join(base, 'NOTAS');
    if (fs.existsSync(maosSub)) coletar(maosSub, dirsMaos, true);
    else if (fs.existsSync(base)) dirsMaos.push(base);

    if (fs.existsSync(notasSub)) coletar(notasSub, dirsNotas, true);
    else if (fs.existsSync(base)) dirsNotas.push(base);

    return { base, dirsMaos, dirsNotas };
}

class HHTracker extends EventEmitter {
    constructor({ pasta = null } = {}) {
        super();
        this.pasta = pasta || process.env.FCKGTO_HH_DIR || PASTA_RAIZ_PADRAO;
        this.arquivos = new Map();         // fullPath -> { offset, resto }
        this.notasMtime = new Map();       // fullPath -> mtimeMs
        this.notas = new Map();            // nick -> { player, label, texto, update, usarCor }
        this.jogadores = new Map();        // nick -> contadores cumulativos
        this.maosVistas = new Set();       // handId
        this.torneios = new Map();         // torneioId -> { tipo, pko, bountyInicial, startingStack, amostras[] }
        this.mesasHH = new Map();          // mesaNome -> { ultimaMao, vistaEm }
        this.pareamento = new Map();       // mesaIdx (0..3) -> mesaNome
        this.ultimaMaoCamera = new Map();  // mesaIdx -> { cartasKey, heroiPos, anteriorKey, anteriorPos, vistaEm }
        this.watchers = [];
        this.timerPoll = null;
        this.parado = false;
    }

    _statsDe(nick) {
        let s = this.jogadores.get(nick);
        if (!s) {
            s = {
                nick, maos: 0, vpip: 0, pfr: 0,
                limp: 0, limpOpp: 0,
                threeBet: 0, threeBetOpp: 0,
                foldTo3Bet: 0, foldTo3BetOpp: 0,
                cbet: 0, cbetOpp: 0,
                foldToCbet: 0, foldToCbetOpp: 0,
                sawFlop: 0, wtsd: 0,
                sdAgro: 0, sdPassivo: 0, sdLoose: 0, sdNit: 0, sdCount: 0,
                showdowns: []
            };
            this.jogadores.set(nick, s);
        }
        return s;
    }

    _registrarMao(mao, { aoVivo = false, mtimeMs = Date.now() } = {}) {
        if (!mao || this.maosVistas.has(mao.handId)) return false;
        this.maosVistas.add(mao.handId);

        let t = this.torneios.get(mao.torneio);
        if (!t) {
            t = { ...mao.infoTorneio, startingStack: 0, startingStackConfirmado: false, amostras: [], amostrasNivel1: [] };
            this.torneios.set(mao.torneio, t);
        } else if (mao.infoTorneio.pko && !t.pko) {
            t.pko = true;
            t.tipo = 'PKO';
            if (mao.infoTorneio.bountyInicial > 0) t.bountyInicial = mao.infoTorneio.bountyInicial;
        }
        if (t.pko && t.bountyInicial > 0 && !t.startingStackConfirmado) {
            const nivelNum = nivelRomanoParaInt(mao.nivelStr);
            if (nivelNum === 1) {
                for (const a of mao.assentosInicio.values()) {
                    if (Math.abs(a.bounty - t.bountyInicial) <= 0.015 && a.chips > 0) t.amostrasNivel1.push(a.chips);
                }
                if (t.amostrasNivel1.length >= 2) {
                    const ord1 = t.amostrasNivel1.slice().sort((a, b) => a - b);
                    t.startingStack = aproximarStartingStack(ord1[Math.floor(ord1.length * 0.5)]);
                    if (t.amostrasNivel1.length >= 4) t.startingStackConfirmado = true;
                }
            } else if (t.amostras.length < 24) {
                // Entrada tardia / app aberto no meio do torneio (Level II+):
                // quem dobrou fichas sem eliminar ninguém ainda tem bounty == bountyInicial, mas stack 2x–5x maior!
                // 1) Prioriza stacks colados (±5%) nos starting stacks clássicos de PKO PokerStars (3k / 5k / 10k).
                // 2) Bloqueia amostras infladas (> 11.500 fichas em micro/low PKO <= $5.50 de bounty inicial a partir do Level IV).
                const tetoPlausivel = (nivelNum >= 4 && t.bountyInicial <= 5.5) ? 11500 : Infinity;
                for (const a of mao.assentosInicio.values()) {
                    if (Math.abs(a.bounty - t.bountyInicial) <= 0.015 && a.chips > 0 && a.chips <= tetoPlausivel) {
                        t.amostras.push(a.chips);
                    }
                }
                if (t.amostras.length) {
                    const exatosPadrao = t.amostras.filter(c => [3000, 5000, 10000].some(p => Math.abs(c - p) <= p * 0.04));
                    const base = exatosPadrao.length ? exatosPadrao : t.amostras;
                    const ord = base.slice().sort((a, b) => a - b);
                    t.startingStack = aproximarStartingStack(ord[Math.floor(ord.length * 0.20)]);
                } else if (!t.startingStack && nivelNum >= 4 && t.bountyInicial <= 5.5) {
                    // Todos os jogadores 1x na mesa já dobraram acima de 11.5k: usa o padrão modal PokerStars PKO (5.000) em vez de inflar 3x–5x!
                    t.startingStack = 5000;
                }
            }
        }

        const sm = mao.statsMao;
        for (const nick of sm.participantes) this._statsDe(nick).maos++;
        for (const nick of sm.vpipSet) this._statsDe(nick).vpip++;
        for (const nick of sm.pfrSet) this._statsDe(nick).pfr++;
        for (const nick of sm.limpSet) this._statsDe(nick).limp++;
        for (const nick of sm.limpOppSet) this._statsDe(nick).limpOpp++;
        for (const nick of sm.threeBetSet) this._statsDe(nick).threeBet++;
        for (const nick of sm.threeBetOppSet) this._statsDe(nick).threeBetOpp++;
        for (const nick of sm.fold3BetSet) this._statsDe(nick).foldTo3Bet++;
        for (const nick of sm.fold3BetOppSet) this._statsDe(nick).foldTo3BetOpp++;
        for (const nick of sm.cbetSet) this._statsDe(nick).cbet++;
        for (const nick of sm.cbetOppSet) this._statsDe(nick).cbetOpp++;
        for (const nick of sm.foldCbetSet) this._statsDe(nick).foldToCbet++;
        for (const nick of sm.foldCbetOppSet) this._statsDe(nick).foldToCbetOpp++;
        for (const nick of sm.sawFlopSet) this._statsDe(nick).sawFlop++;
        for (const nick of sm.wtsdSet) this._statsDe(nick).wtsd++;

        if (Array.isArray(mao.showdowns)) {
            for (const sd of mao.showdowns) {
                const st = this._statsDe(sd.nick);
                const ev = SegundaCamada.avaliarShowdownPreFlop(sd);
                st.sdCount++;
                st.sdAgro = Math.round((st.sdAgro + ev.sdAgro) * 100) / 100;
                st.sdPassivo = Math.round((st.sdPassivo + ev.sdPassivo) * 100) / 100;
                st.sdLoose = Math.round((st.sdLoose + ev.sdLoose) * 100) / 100;
                st.sdNit = Math.round((st.sdNit + ev.sdNit) * 100) / 100;
                if (ev.rotulo) {
                    st.showdowns.push(ev.rotulo);
                    if (st.showdowns.length > 4) st.showdowns.shift();
                }
            }
        }

        const prev = this.mesasHH.get(mao.mesaNome);
        if (!prev || Number(mao.handId) >= Number(prev.ultimaMao.handId)) {
            this.mesasHH.set(mao.mesaNome, { ultimaMao: mao, vistaEm: mtimeMs });
        }
        if (aoVivo && mao.heroCards.length === 2) this._tentarParearPorMao(mao);
        return true;
    }

    _chaveCartas(cartas) {
        if (!Array.isArray(cartas) || cartas.length < 2) return '';
        return cartas.slice(0, 2).sort().join('|');
    }

    // Em mesa 9-max, o estado-mao.js mapeia 9 cadeiras na grade 8-max (sem 'MP': UTG/UTG/UTG1/LJ/HJ/CO),
    // enquanto o HH usa UTG/UTG1/LJ/MP/HJ/CO. Aceita posições adjacentes do miolo quando as 2 cartas exatas já bateram.
    _posCompativel(posHH, posCam, maxSeats, nJogadores) {
        if (!posHH || !posCam || posHH === posCam) return true;
        if ((nJogadores === 2 || maxSeats === 2)
            && ((posHH === 'BTN' && posCam === 'SB') || (posHH === 'SB' && posCam === 'BTN'))) {
            return true;
        }
        if (maxSeats !== 9) return false;
        const PARES_9MAX = {
            UTG: ['UTG', 'UTG1'],
            UTG1: ['UTG', 'UTG1', 'LJ'],
            LJ: ['UTG1', 'LJ', 'MP'],
            MP: ['LJ', 'MP', 'HJ'],
            HJ: ['MP', 'HJ']
        };
        return !!(PARES_9MAX[posHH] && PARES_9MAX[posHH].includes(posCam));
    }

    // Validação dupla de pareamento: cartas exatas + posição do herói (se disponível nos dois lados).
    _casaMaoComRegistro(mao, reg) {
        if (!mao || !reg) return false;
        const k = this._chaveCartas(mao.heroCards);
        if (!k) return false;
        const nJog = mao.assentosInicio ? mao.assentosInicio.size : 0;
        if (reg.cartasKey === k) {
            return this._posCompativel(mao.heroPos, reg.heroiPos, mao.maxSeats, nJog);
        }
        if (reg.anteriorKey === k) {
            return this._posCompativel(mao.heroPos, reg.anteriorPos, mao.maxSeats, nJog);
        }
        return false;
    }

    _tentarParearPorMao(mao) {
        for (const [mesaIdx, reg] of this.ultimaMaoCamera.entries()) {
            if (this._casaMaoComRegistro(mao, reg)) {
                this.pareamento.set(mesaIdx, mao.mesaNome);
            }
        }
    }

    contextoParaDecisao(mesaIdx, dec) {
        if (!dec || !Array.isArray(dec.heroi) || dec.heroi.length < 2) return null;
        const k = this._chaveCartas(dec.heroi);
        const prevCam = this.ultimaMaoCamera.get(mesaIdx);
        if (!prevCam || prevCam.cartasKey !== k) {
            const novoReg = {
                cartasKey: k,
                heroiPos: dec.heroiPos || null,
                anteriorKey: prevCam ? prevCam.cartasKey : '',
                anteriorPos: prevCam ? prevCam.heroiPos : null,
                vistaEm: Date.now()
            };
            this.ultimaMaoCamera.set(mesaIdx, novoReg);
            for (const [mesaNome, info] of this.mesasHH.entries()) {
                if (Date.now() - info.vistaEm > JANELA_MESA_ATIVA_MS) continue;
                if (dec.nAssentos && info.ultimaMao.maxSeats && info.ultimaMao.maxSeats !== dec.nAssentos) continue;
                if (this._casaMaoComRegistro(info.ultimaMao, novoReg)) {
                    this.pareamento.set(mesaIdx, mesaNome);
                    break;
                }
            }
        } else if (!prevCam.heroiPos && dec.heroiPos) {
            prevCam.heroiPos = dec.heroiPos;
        }

        const mesaNome = this.pareamento.get(mesaIdx);
        const info = mesaNome ? this.mesasHH.get(mesaNome) : null;
        if (!info || !info.ultimaMao) return null;
        // Evita vazar notas de mesa anterior fechada quando o usuário abre mesa nova (ex.: 8-max -> 9-max PKO) no mesmo slot
        if (Date.now() - info.vistaEm > JANELA_MESA_ATIVA_MS
            || (dec.nAssentos && info.ultimaMao.maxSeats && info.ultimaMao.maxSeats !== dec.nAssentos)) {
            this.pareamento.delete(mesaIdx);
            return null;
        }
        const maoHH = info.ultimaMao;
        if (!maoHH.seatHero || !dec.posicoes) return null;

        const maxSeats = maoHH.maxSeats || 8;
        const torneio = this.torneios.get(maoHH.torneio) || maoHH.infoTorneio;
        const porPosicao = {};
        const porCadeira = {};
        const vivoPorCadeira = new Map(
            Array.isArray(dec.stacksAssentos) ? dec.stacksAssentos.map(s => [s.assento, s]) : []
        );

        const prioridadeEntrada = (ent) => {
            const v = vivoPorCadeira.get(ent.cadeiraVisual);
            return {
                naMao: v ? (v.naMao !== false ? 1 : 0) : 0,
                aposta: v ? (Number(v.aposta) || 0) : 0,
                ehUtgReal: ent.posHH === 'UTG' ? 1 : 0
            };
        };

        for (const [seat, a] of maoHH.assentosFinais.entries()) {
            const cadeiraVisual = (seat - maoHH.seatHero + maxSeats) % maxSeats;
            const pos = dec.posicoes[cadeiraVisual];
            if (!pos || cadeiraVisual === 0) continue;
            const st = this.jogadores.get(a.nick) || { nick: a.nick, maos: 0 };
            const nota = this.notas.get(a.nick) || null;
            const perfil = SegundaCamada.classificarPerfil(st, nota);
            const entry = {
                nick: a.nick,
                cadeiraVisual,
                posHH: maoHH.posPorSeat ? (maoHH.posPorSeat.get(seat) || null) : null,
                bountyUSD: a.bounty || 0,
                chipsFimAnterior: a.chips,
                stackBBAnterior: maoHH.bb > 0 ? Math.round((a.chips / maoHH.bb) * 10) / 10 : null,
                perfil
            };
            porCadeira[cadeiraVisual] = entry;
            if (!porPosicao[pos]) {
                porPosicao[pos] = entry;
            } else {
                // Em 9-max cheio, estado-mao.js rotula tanto k=3 quanto k=4 como 'UTG':
                // prioriza quem segue na mão (naMao) e apostou na rua; em empate preserva o UTG real (1º a falar) e guarda o 2º em UTG_2!
                const cur = porPosicao[pos];
                const pNovo = prioridadeEntrada(entry);
                const pCur = prioridadeEntrada(cur);
                const novoVence = (pNovo.naMao !== pCur.naMao) ? (pNovo.naMao > pCur.naMao)
                    : (pNovo.aposta !== pCur.aposta) ? (pNovo.aposta > pCur.aposta)
                    : (pNovo.ehUtgReal > pCur.ehUtgReal);
                if (novoVence) {
                    porPosicao[pos + '_2'] = cur;
                    porPosicao[pos] = entry;
                } else {
                    porPosicao[pos + '_2'] = entry;
                }
            }
        }

        const heroiFim = maoHH.assentosFinais.get(maoHH.seatHero);
        return {
            mesa: mesaIdx,
            mesaNome,
            torneio: maoHH.torneio,
            tipo: torneio.tipo || 'REGULAR',
            pko: !!torneio.pko,
            bountyInicialUSD: torneio.bountyInicial || 0,
            startingStack: torneio.startingStack || 0,
            bb: maoHH.bb || 0,
            heroiBountyUSD: heroiFim ? (heroiFim.bounty || 0) : 0,
            heroiChipsFimAnterior: heroiFim ? (heroiFim.chips || 0) : 0,
            porPosicao,
            porCadeira
        };
    }

    lerNotas() {
        const { dirsNotas } = resolverSubpastas(this.pasta);
        let mudou = false;
        for (const dir of dirsNotas) {
            let arqs;
            try { arqs = fs.readdirSync(dir).filter(f => /^notes.*\.xml$/i.test(f)); } catch (_) { continue; }
            for (const f of arqs) {
                const full = path.join(dir, f);
                let st;
                try { st = fs.statSync(full); } catch (_) { continue; }
                if (this.notasMtime.get(full) === st.mtimeMs) continue;
                try {
                    const txt = fs.readFileSync(full, 'utf8');
                    const parsed = parsearNotasXml(txt);
                    for (const [k, v] of parsed.entries()) this.notas.set(k, v);
                    this.notasMtime.set(full, st.mtimeMs);
                    mudou = true;
                } catch (_) { }
            }
        }
        return mudou;
    }

    lerArquivo(fullPath, { aoVivo = false } = {}) {
        let st;
        try { st = fs.statSync(fullPath); } catch (_) { return 0; }
        if (!st.isFile()) return 0;
        let reg = this.arquivos.get(fullPath);
        if (!reg) { reg = { offset: 0, resto: '' }; this.arquivos.set(fullPath, reg); }
        if (st.size < reg.offset) { reg.offset = 0; reg.resto = ''; }
        if (st.size === reg.offset) return 0;

        let textoNovo = '';
        let fd;
        try {
            fd = fs.openSync(fullPath, 'r');
            const tam = st.size - reg.offset;
            const buf = Buffer.allocUnsafe(tam);
            const lidos = fs.readSync(fd, buf, 0, tam, reg.offset);
            reg.offset += lidos;
            textoNovo = buf.slice(0, lidos).toString('utf8').replace(/^\uFEFF/, '');
        } catch (_) {
            return 0;
        } finally {
            if (fd !== undefined) { try { fs.closeSync(fd); } catch (_) { } }
        }

        const combinado = reg.resto + textoNovo;
        const partes = combinado.split(/(?=^PokerStars Hand #)/m).filter(p => p.trim().startsWith('PokerStars Hand #'));
        if (!partes.length) {
            reg.resto = combinado.slice(-4096);
            return 0;
        }
        let novas = 0;
        let resto = '';
        for (let idx = 0; idx < partes.length; idx++) {
            const p = partes[idx];
            const ultimo = idx === partes.length - 1;
            const completo = p.includes('*** SUMMARY ***') && /\r?\n\r?\n\s*$/.test(p);
            if (ultimo && !completo && aoVivo) {
                resto = p;
                break;
            }
            if (p.includes('*** SUMMARY ***')) {
                const mao = parsearMaoHH(p);
                if (mao && this._registrarMao(mao, { aoVivo, mtimeMs: st.mtimeMs })) novas++;
            }
        }
        reg.resto = resto;
        return novas;
    }

    escanear({ aoVivo = false } = {}) {
        const notasMudaram = this.lerNotas();
        const { dirsMaos } = resolverSubpastas(this.pasta);
        const lista = [];
        for (const dir of dirsMaos) {
            try {
                for (const f of fs.readdirSync(dir)) {
                    if (!/^HH.*\.txt$/i.test(f)) continue;
                    const full = path.join(dir, f);
                    let mtimeMs = 0;
                    try { mtimeMs = fs.statSync(full).mtimeMs; } catch (_) { }
                    lista.push({ full, mtimeMs });
                }
            } catch (_) { }
        }
        const arqs = lista.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, MAX_ARQUIVOS_INICIAIS).reverse();
        let total = 0;
        for (const a of arqs) total += this.lerArquivo(a.full, { aoVivo });
        if (total > 0 || notasMudaram) {
            this.emit('atualizado', { novas: total, notasMudaram, jogadores: this.jogadores.size, notas: this.notas.size });
        }
        return total;
    }

    iniciar() {
        if (this.parado) return;
        this.pararWatchers();
        setTimeout(() => {
            if (this.parado) return;
            this.escanear({ aoVivo: false });
            const { dirsMaos, dirsNotas } = resolverSubpastas(this.pasta);
            for (const dir of new Set([...dirsMaos, ...dirsNotas])) {
                try {
                    const w = fs.watch(dir, { persistent: false }, (_ev, nome) => {
                        if (this.parado || !nome) return;
                        const s = String(nome);
                        if (/^HH.*\.txt$/i.test(s)) {
                            if (this.lerArquivo(path.join(dir, s), { aoVivo: true }) > 0) {
                                this.emit('atualizado', { arquivo: s, jogadores: this.jogadores.size });
                            }
                        } else if (/^notes.*\.xml$/i.test(s)) {
                            if (this.lerNotas()) this.emit('atualizado', { notasMudaram: true, notas: this.notas.size });
                        }
                    });
                    w.on('error', () => { });
                    this.watchers.push(w);
                } catch (_) { }
            }
            this.timerPoll = setInterval(() => {
                if (!this.parado) this.escanear({ aoVivo: true });
            }, INTERVALO_POLL_MS);
        }, 400);
    }

    definirPasta(novaPasta) {
        this.pararWatchers();
        this.pasta = novaPasta || PASTA_RAIZ_PADRAO;
        this.arquivos.clear();
        this.notasMtime.clear();
        this.notas.clear();
        this.jogadores.clear();
        this.maosVistas.clear();
        this.torneios.clear();
        this.mesasHH.clear();
        this.pareamento.clear();
        if (!this.parado) this.iniciar();
    }

    pararWatchers() {
        for (const w of this.watchers) { try { w.close(); } catch (_) { } }
        this.watchers = [];
        if (this.timerPoll) { clearInterval(this.timerPoll); this.timerPoll = null; }
    }

    parar() {
        this.parado = true;
        this.pararWatchers();
    }
}

module.exports = {
    PASTA_RAIZ_PADRAO,
    HHTracker,
    parsearMaoHH,
    parsearNotasXml,
    analisarTipoTorneio,
    aproximarStartingStack,
    resolverSubpastas
};
