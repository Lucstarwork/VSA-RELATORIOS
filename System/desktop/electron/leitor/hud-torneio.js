// Leitura e validação dupla do painel de torneio no canto superior direito da mesa do PokerStars
// (Posição / Restantes, ITM e Média em BB).
//
// Regra rígida de qualidade:
//  - ATIVO APENAS EM 1 OU 2 MESAS (nMesas <= 2). Em 3 ou 4 mesas retorna null imediatamente (0 ms de CPU).
//  - Validação dupla: exige 2 leituras consistentes consecutivas antes de confirmar ITM novo ou
//    qualquer salto grande em `restantes`, eliminando falsos positivos de ICM por ruído de OCR.

const sharp = require('sharp');

const MAX_MESAS_HUD = 2;

function recorteHudTorneio(r, bmpW, bmpH, nMesas) {
    if (!r || nMesas > MAX_MESAS_HUD || nMesas < 1) return null;
    const rw = r.width != null ? r.width : r.w;
    const rh = r.height != null ? r.height : r.h;
    if (!rw || !rh) return null;
    if (nMesas === 1) {
        const rightEdge = Math.min(bmpW, Math.round(r.x + rw + Math.max(0, r.x)));
        const width = Math.min(bmpW, Math.round(rh * 0.56));
        const left = Math.max(0, rightEdge - width);
        const top = Math.max(0, Math.round(r.y - rh * 0.050));
        const height = Math.min(bmpH - top, Math.round(rh * 0.094));
        if (width < 120 || height < 24) return null;
        return { x: left, y: top, w: width, h: height };
    }
    // 2 mesas lado a lado
    const left = Math.max(0, Math.round(r.x + rw * 0.715));
    const width = Math.min(bmpW - left, Math.round(rw * 0.285));
    const top = Math.max(0, Math.round(r.y - rh * 0.052));
    const height = Math.min(bmpH - top, Math.round(rh * 0.095));
    if (width < 120 || height < 20) return null;
    return { x: left, y: top, w: width, h: height };
}

function parsearNumeroBR(s) {
    const m = String(s || '').match(/(\d+(?:[.,]\d+)?)/);
    return m ? parseFloat(m[1].replace(',', '.')) : null;
}

// Interpreta os 4 quadrantes do painel de torneio:
//   - txtPos:    "128° de 145" / "153 of 186"
//   - txtItm:    "41°:US$ 1,33" / "34°:US$ 2,40"
//   - txtMedia:  "Média: 30,7 BB" / "Avg: 38.8 BB"
//   - txtItmAlt: "30 + US$ 12" (satélite, quando o topo mostra só ícone/0)
function parsearHudTorneio({ txtPos = '', txtItm = '', txtMedia = '', txtItmAlt = '' } = {}) {
    let posicao = null;
    let restantes = null;
    let itm = null;
    let mediaBB = null;

    const mPos = String(txtPos).match(/(\d{1,5})\s*[°ºo%]*\s*(?:de|of)\s*(\d{1,5})/i);
    if (mPos) {
        const p = parseInt(mPos[1], 10);
        const r = parseInt(mPos[2], 10);
        if (r >= 2 && r <= 50000 && p >= 1 && p <= r) {
            posicao = p;
            restantes = r;
        }
    }

    let sateliteHud = false;
    const mItm = String(txtItm).match(/(\d{1,4})\s*[°ºo%]*\s*:/);
    if (mItm) {
        const v = parseInt(mItm[1], 10);
        if (v >= 1 && v <= 10000 && (restantes == null || v <= restantes)) itm = v;
    } else if (txtItmAlt) {
        // Satélite / tíquete: "30 [icone] + US$ 12" na linha inferior direita.
        // Exige '+' explícito e extrai o número ANTES do '+' (nunca o valor em US$ depois).
        const sAlt = String(txtItmAlt).trim();
        if (sAlt.includes('+') && !/^(?:US)?\$/i.test(sAlt)) {
            const antesMais = sAlt.split('+')[0].trim();
            const mSat = antesMais.match(/(\d{1,3})/);
            if (mSat) {
                const v = parseInt(mSat[1], 10);
                if (v >= 1 && v <= 500 && (restantes == null || v <= Math.max(restantes, 100))) {
                    itm = v;
                    sateliteHud = true;
                }
            }
        }
    }

    const mMed = String(txtMedia).match(/(\d+(?:[.,]\d+)?)\s*B/i);
    if (mMed) {
        const v = parsearNumeroBR(mMed[1]);
        if (v > 0 && v <= 500) mediaBB = v;
    }

    if (restantes == null && itm == null && mediaBB == null) return null;
    return { posicao, restantes, itm, mediaBB, sateliteHud };
}

async function _prepararSub(rawBuf, w, h, ch, sub, minLum = 0) {
    const left = Math.max(0, Math.min(w - 2, Math.round(sub.x * w)));
    const top = Math.max(0, Math.min(h - 2, Math.round(sub.y * h)));
    const width = Math.max(2, Math.min(w - left, Math.round(sub.w * w)));
    const height = Math.max(2, Math.min(h - top, Math.round(sub.h * h)));
    // Extrai apenas pixels neutros (texto branco/cinza claro) e apaga ícones coloridos
    // ou ícones cinza-médio (ex.: troféu e tíquete do PokerStars) quando minLum > 0.
    const gray = Buffer.alloc(width * height, 255);
    for (let y = 0; y < height; y++) {
        const srcRow = (top + y) * w;
        const dstRow = y * width;
        for (let x = 0; x < width; x++) {
            const i = (srcRow + left + x) * ch;
            const r = rawBuf[i], g = rawBuf[i + 1], b = rawBuf[i + 2];
            const mx = Math.max(r, g, b);
            const mn = Math.min(r, g, b);
            if (mx - mn > 38 || mx < minLum) {
                gray[dstRow + x] = 255;
            } else {
                gray[dstRow + x] = 255 - mx;
            }
        }
    }
    return sharp(gray, { raw: { width, height, channels: 1 } })
        .resize(width * 3, height * 3, { kernel: 'cubic' })
        .normalise()
        .extend({ top: 10, bottom: 10, left: 10, right: 10, background: { r: 255, g: 255, b: 255 } })
        .withMetadata({ density: 300 })
        .png()
        .toBuffer();
}

// Lê os 4 sub-blocos do recorte do painel de torneio usando um worker Tesseract livre.
async function lerHudDeBuffer(worker, rawBuf, w, h, ch = 4) {
    if (!worker || !rawBuf || w < 80 || h < 18) return null;
    const [bPos, bItm, bMed, bItmAlt] = await Promise.all([
        _prepararSub(rawBuf, w, h, ch, { x: 0.02, y: 0.12, w: 0.36, h: 0.44 }),
        _prepararSub(rawBuf, w, h, ch, { x: 0.64, y: 0.12, w: 0.35, h: 0.44 }),
        _prepararSub(rawBuf, w, h, ch, { x: 0.02, y: 0.56, w: 0.38, h: 0.42 }),
        _prepararSub(rawBuf, w, h, ch, { x: 0.68, y: 0.56, w: 0.32, h: 0.42 }, 162)
    ]);
    const rec = async (buf) => {
        try {
            const { data: { text } } = await worker.recognize(buf);
            return String(text || '').trim().replace(/\s+/g, ' ');
        } catch (_) {
            return '';
        }
    };
    const txtPos = await rec(bPos);
    const txtItm = await rec(bItm);
    const txtMedia = await rec(bMed);
    const txtItmAlt = txtItm.includes(':') ? '' : await rec(bItmAlt);
    return parsearHudTorneio({ txtPos, txtItm, txtMedia, txtItmAlt });
}

// Validador Duplo por mesa: garante que nenhum glitch isolado de OCR dispare falso alerta de bolha/FT.
class ValidadorHudTorneio {
    constructor() {
        this.zerar();
    }

    zerar() {
        this.confirmado = { posicao: null, restantes: null, itm: null, mediaBB: null, sateliteHud: false };
        this.candRestantes = null;
        this.candItm = null;
        this.ultimaAtualizacao = 0;
    }

    atualizar(lido, agora = Date.now()) {
        if (!lido) return this.snapshot();

        // 1. Validação dupla para `restantes`
        if (lido.restantes != null) {
            const atual = this.confirmado.restantes;
            if (atual == null) {
                // Primeira confirmação exige 2 leituras próximas (diferença <= 5 jogadores)
                if (this.candRestantes != null && Math.abs(lido.restantes - this.candRestantes) <= 5) {
                    this.confirmado.restantes = lido.restantes;
                    this.confirmado.posicao = lido.posicao;
                    this.candRestantes = null;
                    this.ultimaAtualizacao = agora;
                } else {
                    this.candRestantes = lido.restantes;
                }
            } else {
                const delta = Math.abs(lido.restantes - atual);
                const saltoNatural = delta <= Math.max(8, Math.round(atual * 0.22));
                if (saltoNatural) {
                    this.confirmado.restantes = lido.restantes;
                    if (lido.posicao != null) this.confirmado.posicao = lido.posicao;
                    this.candRestantes = null;
                    this.ultimaAtualizacao = agora;
                } else if (this.candRestantes != null && Math.abs(lido.restantes - this.candRestantes) <= Math.max(5, Math.round(lido.restantes * 0.1))) {
                    // Salto grande confirmado em 2 leituras seguidas (ex.: reentrada/late reg ou troca de torneio)
                    this.confirmado.restantes = lido.restantes;
                    this.confirmado.posicao = lido.posicao;
                    this.candRestantes = null;
                    this.ultimaAtualizacao = agora;
                } else {
                    this.candRestantes = lido.restantes;
                }
            }
        }

        // 2. Validação dupla para `itm` (exige 2 leituras exatas antes de fixar ou trocar)
        if (lido.itm != null) {
            if (this.confirmado.itm === lido.itm) {
                this.candItm = null;
                if (lido.sateliteHud) this.confirmado.sateliteHud = true;
            } else if (this.candItm === lido.itm) {
                this.confirmado.itm = lido.itm;
                this.confirmado.sateliteHud = !!lido.sateliteHud;
                this.candItm = null;
                this.ultimaAtualizacao = agora;
            } else {
                this.candItm = lido.itm;
            }
        }

        if (lido.mediaBB != null) {
            this.confirmado.mediaBB = lido.mediaBB;
        }

        return this.snapshot();
    }

    snapshot() {
        const c = this.confirmado;
        if (c.restantes == null && c.itm == null) return null;
        return {
            posicao: c.posicao,
            restantes: c.restantes,
            itm: c.itm,
            mediaBB: c.mediaBB,
            sateliteHud: !!c.sateliteHud,
            confirmado: c.restantes != null
        };
    }
}

module.exports = {
    MAX_MESAS_HUD,
    recorteHudTorneio,
    parsearHudTorneio,
    lerHudDeBuffer,
    ValidadorHudTorneio
};
