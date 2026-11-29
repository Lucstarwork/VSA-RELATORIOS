// Acha a mesa na tela sozinho: o feltro do PokerStars é uma elipse grande cercada pelo sulco escuro e pelo
// aro metálico, e a posição dela dentro do quadro canônico 1380x710 é fixa (medida nos prints reais).
// Achou o feltro na captura da tela, achou o recorte inteiro — com escala, sem alinhar guia nenhuma.
//
// Trabalha sobre pixels crus (RGB, RGBA ou BGRA). Puro: roda no processo do leitor e nos testes.

const L = require('./layout-opengto');

// ====================================================================================================
// [BARREIRA — NÃO MODIFICAR ESTAS CONSTANTES]
// Caixa e elipse do feltro no quadro canônico 1380x710, calibradas pixel a pixel nos 47 prints reais
// (replayer. Qualquer alteração em FELTRO_REF ou ELIPSE_REF desloca todas as caixas de
// leitura (cartas, stacks, apostas e dealer) em layout-opengto.js.
// ====================================================================================================
const FELTRO_REF = { x0: 294, y0: 172, x1: 1087, y1: 550 };
const ELIPSE_REF = { cx: 690.5, cy: 368.15, a: 458.50, b: 210.45 };

// Tema escuro padrão do PokerStars: miolo do feltro cinza-escuro neutro (25..39), separado das placas e do
// aro pelo sulco escuro (<= 16).
function ehFeltroEscuroMiolo(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mn >= 25 && mx <= 39 && mx - mn <= 6;
}
function ehFeltroEscuroBorda(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mn >= 17 && mx <= 39 && mx - mn <= 6;
}
// Tema Mystery Bounty / gradiente escuro com aro vermelho inferior: o feltro desce até 21 na metade de baixo
// e é estritamente neutro (mx - mn <= 1), enquanto o ornamento interno e o aro superior têm tom quente ou >= 36.
function ehFeltroEscuroLiso(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mn >= 21 && mx <= 35 && mx - mn <= 1;
}

// Tema verde ou colorido: critério por matiz/saturação.
function ehFeltroVerde(r, g, b) {
    return g >= 18 && g >= r + 12 && g >= b + 12;
}

function matizDe(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (!d) return { h: 0, s: 0, mx };
    const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s: d / mx, mx };
}

function predicado(matiz, borda = false) {
    if (matiz === 'escuro') return borda ? ehFeltroEscuroBorda : ehFeltroEscuroMiolo;
    if (matiz === 'escuro-liso') return borda ? ehFeltroEscuroBorda : ehFeltroEscuroLiso;
    if (matiz == null) return ehFeltroVerde;
    return (r, g, b) => {
        const c = matizDe(r, g, b);
        const d = Math.abs(c.h - matiz) % 360;
        return c.mx >= 18 && c.s >= 0.45 && Math.min(d, 360 - d) <= 25;
    };
}

// Matizes candidatas quando o feltro foi trocado para outra cor saturada (azul, vermelho, verde).
function matizesCandidatas(pixels, largura, altura, formato) {
    const canais = formato === 'rgb' ? 3 : 4;
    const iR = formato === 'bgra' ? 2 : 0, iB = formato === 'bgra' ? 0 : 2;
    const bins = new Array(12).fill(0);
    let n = 0;
    for (let y = 0; y < altura; y += 6) {
        for (let x = 0; x < largura; x += 6) {
            const i = (y * largura + x) * canais;
            const c = matizDe(pixels[i + iR], pixels[i + 1], pixels[i + iB]);
            if (c.s >= 0.45 && c.mx >= 30) { bins[Math.floor(c.h / 30) % 12]++; n++; }
        }
    }
    return bins.map((q, k) => ({ q, h: k * 30 + 15 })).filter(b => b.q >= n * 0.05).sort((a, b) => b.q - a.q).slice(0, 3).map(b => b.h);
}

// pixels: Buffer cru; formato: 'rgb', 'rgba' (canvas da janela de captura) ou 'bgra' (NativeImage).
// Devolve todos os feltros candidatos na tela (em ordem decrescente de área): suporta 2+ mesas lado a
// lado (escala reduzida até ~45%) e não deixa uma janela escura grande na outra metade da tela esconder a mesa.
function acharFeltros(pixels, largura, altura, formato = 'rgb', matiz = 'escuro') {
    const ehCor = predicado(matiz, false);
    const canais = formato === 'rgb' ? 3 : 4;
    const iR = formato === 'bgra' ? 2 : 0, iB = formato === 'bgra' ? 0 : 2;
    const dentro = (x, y) => {
        const i = (y * largura + x) * canais;
        return ehCor(pixels[i + iR], pixels[i + 1], pixels[i + iB]);
    };

    const passo = 3;
    const gw = Math.floor((largura - 1) / passo), gh = Math.floor((altura - 1) / passo);
    const mask = new Uint8Array(gw * gh);
    // Exige 2x2 dentro do feltro em cada célula da grade de passo 3: em mesas a 50% o sulco escuro entre o
    // feltro e a placa lateral tem só ~2 px e um ponto isolado pulava por cima dele e colava a placa no feltro.
    for (let y = 0; y < gh; y++) {
        const py = y * passo;
        for (let x = 0; x < gw; x++) {
            const px = x * passo;
            if (dentro(px, py) && dentro(px + 1, py) && dentro(px, py + 1)) mask[y * gw + x] = 1;
        }
    }

    const candidatos = [];
    const pilha = [];
    for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        let x0 = gw, y0 = gh, x1 = -1, y1 = -1, area = 0;
        mask[i] = 0;
        pilha.push(i);
        while (pilha.length) {
            const p = pilha.pop();
            const x = p % gw, y = (p - x) / gw;
            area++;
            if (x < x0) x0 = x; if (x > x1) x1 = x;
            if (y < y0) y0 = y; if (y > y1) y1 = y;
            if (x > 0 && mask[p - 1]) { mask[p - 1] = 0; pilha.push(p - 1); }
            if (x < gw - 1 && mask[p + 1]) { mask[p + 1] = 0; pilha.push(p + 1); }
            if (y > 0 && mask[p - gw]) { mask[p - gw] = 0; pilha.push(p - gw); }
            if (y < gh - 1 && mask[p + gw]) { mask[p + gw] = 0; pilha.push(p + gw); }
        }
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
        const aspecto = bw / bh;
        const preenchido = area / (bw * bh);
        if (bw * passo < largura * 0.10 || bh * passo < altura * 0.10 || aspecto < 1.55 || aspecto > 2.85 || preenchido < 0.33 || preenchido > 0.92) continue;
        candidatos.push({ x0, y0, x1, y1, area, aspecto, preenchido });
    }
    candidatos.sort((a, b) => b.area - a.area);

    const out = [];
    for (const c of candidatos) {
        const ax0 = Math.max(0, (c.x0 - 1) * passo), ax1 = Math.min(largura - 1, (c.x1 + 1) * passo + passo - 1);
        const ay0 = Math.max(0, (c.y0 - 1) * passo), ay1 = Math.min(altura - 1, (c.y1 + 1) * passo + passo - 1);
        const col = new Uint32Array(ax1 - ax0 + 1), lin = new Uint32Array(ay1 - ay0 + 1);
        for (let y = ay0; y <= ay1; y++) {
            for (let x = ax0; x <= ax1; x++) {
                if (dentro(x, y)) { col[x - ax0]++; lin[y - ay0]++; }
            }
        }
        const primeiro = (v) => { for (let i = 0; i < v.length; i++) if (v[i] >= 3) return i; return -1; };
        const ultimo = (v) => { for (let i = v.length - 1; i >= 0; i--) if (v[i] >= 3) return i; return -1; };
        const fx0 = primeiro(col), fx1 = ultimo(col), fy0 = primeiro(lin), fy1 = ultimo(lin);
        if (fx0 < 0 || fy0 < 0) continue;
        out.push({ x0: ax0 + fx0, y0: ay0 + fy0, x1: ax0 + fx1 + 1, y1: ay0 + fy1 + 1, aspecto: c.aspecto, preenchido: c.preenchido });
    }
    return out;
}

function acharFeltro(pixels, largura, altura, formato = 'rgb', matiz = 'escuro') {
    return acharFeltros(pixels, largura, altura, formato, matiz)[0] || null;
}

// Mínimos quadrados de A·x² + B·y² + C·x + D·y = 1 (elipse alinhada aos eixos).
function ajustarElipse(pts) {
    if (pts.length < 12) return null;
    let mx = 0, my = 0;
    for (const [x, y] of pts) { mx += x; my /= 1; my += y; }
    mx /= pts.length; my /= pts.length;
    const S = 500;
    const M = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], v = [0, 0, 0, 0];
    for (const [x, y] of pts) {
        const u = (x - mx) / S, w = (y - my) / S;
        const f = [u * u, w * w, u, w];
        for (let i = 0; i < 4; i++) { v[i] += f[i]; for (let j = 0; j < 4; j++) M[i][j] += f[i] * f[j]; }
    }
    for (let c = 0; c < 4; c++) {
        let p = c;
        for (let r = c + 1; r < 4; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
        [M[c], M[p]] = [M[p], M[c]];[v[c], v[p]] = [v[p], v[c]];
        if (Math.abs(M[c][c]) < 1e-12) return null;
        for (let r = c + 1; r < 4; r++) {
            const k = M[r][c] / M[c][c];
            for (let j = c; j < 4; j++) M[r][j] -= k * M[c][j];
            v[r] -= k * v[c];
        }
    }
    const s = [0, 0, 0, 0];
    for (let r = 3; r >= 0; r--) {
        let t = v[r];
        for (let j = r + 1; j < 4; j++) t -= M[r][j] * s[j];
        s[r] = t / M[r][r];
    }
    const [A, B, C, D] = s;
    if (!(A > 0 && B > 0)) return null;
    const G = 1 + C * C / (4 * A) + D * D / (4 * B);
    if (!(G > 0)) return null;
    return { cx: mx + S * (-C / (2 * A)), cy: my + S * (-D / (2 * B)), a: S * Math.sqrt(G / A), b: S * Math.sqrt(G / B) };
}

// Contorno do feltro (transição feltro -> sulco escuro <= 16) caminhando de dentro do feltro para fora:
// nunca atravessa cartas, fichas ou placas laterais, e descarta outliers no ajuste iterativo da elipse.
function elipseDoFeltro(pixels, largura, altura, formato, feltro, matiz = 'escuro') {
    const ehCor = predicado(matiz, true);
    const canais = formato === 'rgb' ? 3 : 4;
    const iR = formato === 'bgra' ? 2 : 0, iB = formato === 'bgra' ? 0 : 2;
    const dentro = (x, y) => {
        const i = (y * largura + x) * canais;
        return ehCor(pixels[i + iR], pixels[i + 1], pixels[i + iB]);
    };
    const ehSulco = (x, y) => {
        const i = (y * largura + x) * canais;
        return Math.max(pixels[i + iR], pixels[i + 1], pixels[i + iB]) <= 16;
    };

    const bw = feltro.x1 - feltro.x0, bh = feltro.y1 - feltro.y0;
    const mx = Math.max(12, Math.round(bw * 0.04)), my = Math.max(12, Math.round(bh * 0.08));
    const padX = Math.round(bw * 0.14), padY = Math.round(bh * 0.14);
    const pts = [];

    for (let x = feltro.x0 + mx; x <= feltro.x1 - mx; x += 2) {
        const yIniCima = Math.round(feltro.y0 + bh * 0.22);
        if (dentro(x, yIniCima)) {
            for (let y = yIniCima; y >= Math.max(2, feltro.y0 - padY); y--) {
                if (!dentro(x, y)) {
                    if (ehSulco(x, y) && ehSulco(x, y - 1)) pts.push([x, y + 1]);
                    break;
                }
            }
        }
        const yIniBaixo = Math.round(feltro.y1 - bh * 0.15);
        if (dentro(x, yIniBaixo)) {
            for (let y = yIniBaixo; y <= Math.min(altura - 3, feltro.y1 + padY); y++) {
                if (!dentro(x, y)) {
                    if (ehSulco(x, y) && ehSulco(x, y + 1)) pts.push([x, y]);
                    break;
                }
            }
        }
    }

    for (let y = feltro.y0 + my; y <= feltro.y1 - my; y += 2) {
        const xIniEsq = Math.round(feltro.x0 + bw * 0.18);
        if (dentro(xIniEsq, y)) {
            for (let x = xIniEsq; x >= Math.max(2, feltro.x0 - padX); x--) {
                if (!dentro(x, y)) {
                    if (ehSulco(x, y) && ehSulco(x - 1, y)) pts.push([x + 1, y]);
                    break;
                }
            }
        }
        const xIniDir = Math.round(feltro.x1 - bw * 0.18);
        if (dentro(xIniDir, y)) {
            for (let x = xIniDir; x <= Math.min(largura - 3, feltro.x1 + padX); x++) {
                if (!dentro(x, y)) {
                    if (ehSulco(x, y) && ehSulco(x + 1, y)) pts.push([x, y]);
                    break;
                }
            }
        }
    }

    let ativos = pts, e = ajustarElipse(ativos);
    for (const tol of [0.04, 0.015, 0.008]) {
        if (!e) return null;
        ativos = pts.filter(([x, y]) => Math.abs(Math.hypot((x - e.cx) / e.a, (y - e.cy) / e.b) - 1) < tol);
        e = ajustarElipse(ativos);
    }
    return e ? { ...e, pontos: ativos.length, ativos } : null;
}

// Feltro achado -> recorte da mesa (mesma proporção do quadro canônico), em px da imagem analisada.
function retanguloPelaElipse(e) {
    const s = e.b / ELIPSE_REF.b;
    const a = ELIPSE_REF.a * s;
    const centros = [];
    for (const [x, y] of e.ativos) {
        const t = (y - e.cy) / e.b;
        if (Math.abs(t) > 0.85) continue;
        const dx = a * Math.sqrt(1 - t * t);
        centros.push(x < e.cx ? x + dx : x - dx);
    }
    centros.sort((p, q) => p - q);
    const cx = centros.length ? centros[centros.length >> 1] : e.cx;
    return { x: cx - ELIPSE_REF.cx * s, y: e.cy - ELIPSE_REF.cy * s, width: L.LARGURA * s, height: L.ALTURA * s, escala: s };
}

function retanguloDaMesa(feltro) {
    const sx = (feltro.x1 - feltro.x0) / (FELTRO_REF.x1 - FELTRO_REF.x0);
    const sy = (feltro.y1 - feltro.y0) / (FELTRO_REF.y1 - FELTRO_REF.y0);
    const s = Math.abs(sx - sy) / sx < 0.06 ? (sx + sy) / 2 : sy;
    const cx = (feltro.x0 + feltro.x1) / 2;
    const cy = (feltro.y0 + feltro.y1) / 2;
    const refCx = (FELTRO_REF.x0 + FELTRO_REF.x1) / 2;
    const refCy = (FELTRO_REF.y0 + FELTRO_REF.y1) / 2;
    return {
        x: cx - refCx * s,
        y: cy - refCy * s,
        width: L.LARGURA * s,
        height: L.ALTURA * s,
        escala: s
    };
}

// Mesa com aro vermelho inferior (ex.: Mystery Bounty): a borda interna do aro vermelho na metade inferior
// segue uma elipse de razão de aspecto fixa no quadro canônico 1380x710.
const ELIPSE_VERMELHA_REF = { cx: 692.7, cy: 365.0, a: 480.7, b: 208.8 };
const K_VERMELHA = ELIPSE_VERMELHA_REF.a / ELIPSE_VERMELHA_REF.b;

function ajustarArcoProporcional(pts, k) {
    if (pts.length < 40) return null;
    let mx = 0, my = 0;
    for (const [x, y] of pts) { mx += x; my += y; }
    mx /= pts.length; my /= pts.length;
    const S = 300;
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [0, 0, 0];
    for (const [x, y] of pts) {
        const u = (x - mx) / (k * S), w = (y - my) / S;
        const rhs = u * u + w * w;
        const f = [2 * u, 2 * w, 1];
        for (let i = 0; i < 3; i++) {
            v[i] += f[i] * rhs;
            for (let j = 0; j < 3; j++) M[i][j] += f[i] * f[j];
        }
    }
    for (let c = 0; c < 3; c++) {
        let p = c;
        for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
        [M[c], M[p]] = [M[p], M[c]]; [v[c], v[p]] = [v[p], v[c]];
        if (Math.abs(M[c][c]) < 1e-12) return null;
        for (let r = c + 1; r < 3; r++) {
            const f = M[r][c] / M[c][c];
            for (let j = c; j < 3; j++) M[r][j] -= f * M[c][j];
            v[r] -= f * v[c];
        }
    }
    const s = [0, 0, 0];
    for (let r = 2; r >= 0; r--) {
        let t = v[r];
        for (let j = r + 1; j < 3; j++) t -= M[r][j] * s[j];
        s[r] = t / M[r][r];
    }
    const [uc, wc, C] = s;
    const b2 = C + uc * uc + wc * wc;
    if (!(b2 > 0)) return null;
    const b = S * Math.sqrt(b2);
    return { cx: mx + k * S * uc, cy: my + S * wc, a: k * b, b };
}

function elipseAroVermelho(pixels, largura, altura, formato, feltro) {
    const canais = formato === 'rgb' ? 3 : 4;
    const iR = formato === 'bgra' ? 2 : 0, iB = formato === 'bgra' ? 0 : 2;
    const px = (x, y) => {
        const i = (y * largura + x) * canais;
        return [pixels[i + iR], pixels[i + 1], pixels[i + iB]];
    };
    const bw = feltro.x1 - feltro.x0, bh = feltro.y1 - feltro.y0;
    const x0 = Math.max(2, feltro.x0 - Math.round(bw * 0.12));
    const x1 = Math.min(largura - 3, feltro.x1 + Math.round(bw * 0.12));
    const y0 = Math.max(2, Math.round(feltro.y0 + bh * 0.45));
    const y1 = Math.min(altura - 4, feltro.y1 + Math.round(bh * 0.22));
    const maxThick = Math.max(10, Math.round(bh * 0.09));
    const minThick = Math.max(3, Math.round(bh * 0.018));
    const ptsIn = [];
    for (let x = x0; x <= x1; x++) {
        let yIn = -1, yOut = -1;
        for (let y = y1; y >= y0; y--) {
            const [r, g, b] = px(x, y);
            const ehBordaVermelha = yOut < 0
                ? (r >= 135 && g <= 42 && b <= 42)
                : (bh < 240 ? (r >= 90 && g <= 42 && b <= 42 && r >= g + 55) : (r >= 135 && g <= 42 && b <= 42));
            if (ehBordaVermelha) {
                if (yOut < 0) {
                    const [r2, g2, b2] = px(x, Math.min(altura - 1, y + 3));
                    const [r3, g3, b3] = px(x, Math.min(altura - 1, y + 5));
                    // Em mesas a ~50% (grade 2x2), y+3 cai na borda anti-aliased vermelho-escura (ex.: [46,8,2]):
                    // rejeita apenas se g/b forem claros ou se y+5 continuar claro.
                    if (g2 > 28 || b2 > 28 || Math.max(r3, g3, b3) > 32) break;
                    yOut = y;
                }
                yIn = y;
            } else if (yOut >= 0 && yIn - y > 2) break;
        }
        if (yOut >= 0 && yOut - yIn >= minThick && yOut - yIn <= maxThick) {
            const [r1, g1, b1] = px(x, Math.max(0, yIn - 2));
            if (r1 <= 55 && g1 <= 45 && b1 <= 45) ptsIn.push([x, yIn]);
        }
    }
    const tolFinal = bh < 240 ? 0.006 : 0.004;
    const minPontos = bh < 240 ? 45 : 60;
    let ativos = ptsIn, e = ajustarArcoProporcional(ativos, K_VERMELHA);
    for (const tol of [0.02, 0.008, tolFinal]) {
        if (!e) return null;
        ativos = ptsIn.filter(([x, y]) => Math.abs(Math.hypot((x - e.cx) / e.a, (y - e.cy) / e.b) - 1) < tol);
        e = ajustarArcoProporcional(ativos, K_VERMELHA);
    }
    if (!e || ativos.length < minPontos) return null;
    const s = e.b / ELIPSE_VERMELHA_REF.b;
    const rect = {
        x: e.cx - ELIPSE_VERMELHA_REF.cx * s,
        y: e.cy - ELIPSE_VERMELHA_REF.cy * s,
        width: L.LARGURA * s,
        height: L.ALTURA * s,
        escala: s
    };
    return { elipse: { ...e, pontos: ativos.length, ativos }, rect };
}

// Mesa com aro azul (Bounty Builder / Knockout Poker): a borda interna do aro azul segue uma elipse
// de geometria fixa no quadro canônico 1380x710 ao redor dos 4 lados do feltro escuro liso/texturizado.
const ELIPSE_AZUL_REF = { cx: 691.4, cy: 354.3, a: 493.0, b: 229.4 };

function elipsePorAro(pixels, largura, altura, formato, feltro, ehAro, ref, { tolRazao = [1.98, 2.32], checarFora = false } = {}) {
    const canais = formato === 'rgb' ? 3 : 4;
    const iR = formato === 'bgra' ? 2 : 0, iB = formato === 'bgra' ? 0 : 2;
    const px = (x, y) => {
        const i = (y * largura + x) * canais;
        return [pixels[i + iR], pixels[i + 1], pixels[i + iB]];
    };
    const ehFeltro = (r, g, b) => {
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        // Em mesas reduzidas (~50%, 3–4 telas), o anti-aliasing do aro colorido vaza 4..7 unidades no feltro vizinho.
        return mn >= 18 && mx <= 42 && mx - mn <= 8;
    };

    const bw = feltro.x1 - feltro.x0, bh = feltro.y1 - feltro.y0;
    const mx = Math.max(8, Math.round(bw * 0.04)), my = Math.max(8, Math.round(bh * 0.08));
    const padX = Math.round(bw * 0.16), padY = Math.round(bh * 0.16);
    const passoDentro = Math.max(4, Math.round(bh * 0.025));
    const pts = [];

    for (let x = feltro.x0 + mx; x <= feltro.x1 - mx; x += 2) {
        const yIniCima = Math.round(feltro.y0 + bh * 0.25);
        for (let y = yIniCima; y >= Math.max(2, feltro.y0 - padY); y--) {
            if (ehAro(...px(x, y))) {
                if (y + passoDentro < altura && ehFeltro(...px(x, y + passoDentro))) pts.push([x, y]);
                break;
            }
        }
        const yIniBaixo = Math.round(feltro.y1 - bh * 0.25);
        for (let y = yIniBaixo; y <= Math.min(altura - 3, feltro.y1 + padY); y++) {
            if (ehAro(...px(x, y))) {
                if (y - passoDentro >= 0 && ehFeltro(...px(x, y - passoDentro))) pts.push([x, y]);
                break;
            }
        }
    }
    for (let y = feltro.y0 + my; y <= feltro.y1 - my; y += 2) {
        const xIniEsq = Math.round(feltro.x0 + bw * 0.20);
        for (let x = xIniEsq; x >= Math.max(2, feltro.x0 - padX); x--) {
            if (ehAro(...px(x, y))) {
                if (x + passoDentro < largura && ehFeltro(...px(x + passoDentro, y))) pts.push([x, y]);
                break;
            }
        }
        const xIniDir = Math.round(feltro.x1 - bw * 0.20);
        for (let x = xIniDir; x <= Math.min(largura - 3, feltro.x1 + padX); x++) {
            if (ehAro(...px(x, y))) {
                if (x - passoDentro >= 0 && ehFeltro(...px(x - passoDentro, y))) pts.push([x, y]);
                break;
            }
        }
    }

    const tolFinal = bh < 240 ? 0.012 : 0.008;
    const minPontos = bh < 240 ? 36 : 60;
    let ativos = pts, e = ajustarElipse(ativos);
    for (const tol of [0.05, 0.02, tolFinal]) {
        if (!e) return null;
        ativos = pts.filter(([x, y]) => Math.abs(Math.hypot((x - e.cx) / e.a, (y - e.cy) / e.b) - 1) < tol);
        e = ajustarElipse(ativos);
    }
    if (!e || ativos.length < minPontos) return null;
    const razao = e.a / e.b;
    if (razao < tolRazao[0] || razao > tolRazao[1]) return null;
    if (checarFora) {
        let foraOk = 0, foraTot = 0;
        for (let k = 0; k < 24; k++) {
            const ang = (k / 24) * Math.PI * 2;
            const ox = Math.round(e.cx + e.a * 1.18 * Math.cos(ang));
            const oy = Math.round(e.cy + e.b * 1.18 * Math.sin(ang));
            if (ox < 0 || ox >= largura || oy < 0 || oy >= altura) continue;
            foraTot++;
            const [r, g, b] = px(ox, oy);
            if (Math.max(r, g, b) <= 75) foraOk++;
        }
        if (foraTot < 12 || foraOk < foraTot * 0.65) return null;
    }
    const s = (e.a / ref.a + e.b / ref.b) / 2;
    const rect = {
        x: e.cx - ref.cx * s,
        y: e.cy - ref.cy * s,
        width: L.LARGURA * s,
        height: L.ALTURA * s,
        escala: s
    };
    return { elipse: { ...e, pontos: ativos.length, ativos }, rect };
}

function elipseAroAzul(pixels, largura, altura, formato, feltro) {
    return elipsePorAro(pixels, largura, altura, formato, feltro, (r, g, b) => b >= 95 && r <= 35 && b >= g + 30, ELIPSE_AZUL_REF);
}

// Reserva para outros temas especiais de séries (SCOOP, WCOOP, Sunday Million, etc.) com aro colorido saturado
// ao redor do feltro escuro neutro (dourado, verde, roxo, laranja, ciano).
function elipseAroColorido(pixels, largura, altura, formato, feltro) {
    return elipsePorAro(pixels, largura, altura, formato, feltro, (r, g, b) => {
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        return mx >= 90 && mx - mn >= 45;
    }, ELIPSE_AZUL_REF, { tolRazao: [2.00, 2.28], checarFora: true });
}

// Mesa Power Path (feltro escuro pontilhado neutro com aro cinza-azulado e fundo externo bordô/escuro):
// a borda interna do aro cinza-azulado (b >= r + 3) segue uma elipse fixa no quadro canônico 1380x710.
const ELIPSE_SLATE_REF = { cx: 690.6, cy: 366.2, a: 489.3, b: 239.6 };

function elipseAroSlate(pixels, largura, altura, formato, feltro) {
    const canais = formato === 'rgb' ? 3 : 4;
    const iR = formato === 'bgra' ? 2 : 0, iB = formato === 'bgra' ? 0 : 2;
    const px = (x, y) => {
        const i = (y * largura + x) * canais;
        return [pixels[i + iR], pixels[i + 1], pixels[i + iB]];
    };
    const ehSlate = (r, g, b) => {
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        return b >= r + 3 && mn >= 20 && mx <= 85;
    };
    const bw = feltro.x1 - feltro.x0, bh = feltro.y1 - feltro.y0;
    const ehLiso = (r, g, b) => {
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        return mn >= 18 && mx <= 38 && mx - mn <= (bh < 240 ? 4 : 1);
    };
    const mx = Math.max(8, Math.round(bw * 0.04)), my = Math.max(8, Math.round(bh * 0.08));
    const padX = Math.round(bw * 0.16), padY = Math.round(bh * 0.16);
    const passoDentro = Math.max(3, Math.round(bh * 0.015));
    const passoFora = Math.max(2, Math.round(bh * 0.008));
    const pts = [];

    for (let x = feltro.x0 + mx; x <= feltro.x1 - mx; x += 2) {
        const yIniCima = Math.round(feltro.y0 + bh * 0.25);
        for (let y = yIniCima; y >= Math.max(passoFora + 1, feltro.y0 - padY); y--) {
            if (ehSlate(...px(x, y))) {
                if (ehSlate(...px(x, y - passoFora)) && y + passoDentro < altura && ehLiso(...px(x, y + passoDentro))) pts.push([x, y]);
                break;
            }
        }
        const yIniBaixo = Math.round(feltro.y1 - bh * 0.25);
        for (let y = yIniBaixo; y <= Math.min(altura - passoFora - 2, feltro.y1 + padY); y++) {
            if (ehSlate(...px(x, y))) {
                if (ehSlate(...px(x, y + passoFora)) && y - passoDentro >= 0 && ehLiso(...px(x, y - passoDentro))) pts.push([x, y]);
                break;
            }
        }
    }
    for (let y = feltro.y0 + my; y <= feltro.y1 - my; y += 2) {
        const xIniEsq = Math.round(feltro.x0 + bw * 0.20);
        for (let x = xIniEsq; x >= Math.max(passoFora + 1, feltro.x0 - padX); x--) {
            if (ehSlate(...px(x, y))) {
                if (ehSlate(...px(x - passoFora, y)) && x + passoDentro < largura && ehLiso(...px(x + passoDentro, y))) pts.push([x, y]);
                break;
            }
        }
        const xIniDir = Math.round(feltro.x1 - bw * 0.20);
        for (let x = xIniDir; x <= Math.min(largura - passoFora - 2, feltro.x1 + padX); x++) {
            if (ehSlate(...px(x, y))) {
                if (ehSlate(...px(x + passoFora, y)) && x - passoDentro >= 0 && ehLiso(...px(x - passoDentro, y))) pts.push([x, y]);
                break;
            }
        }
    }

    const tolFinal = bh < 240 ? 0.012 : 0.008;
    const minPontos = bh < 240 ? 36 : 60;
    let ativos = pts, e = ajustarElipse(ativos);
    for (const tol of [0.05, 0.02, tolFinal]) {
        if (!e) return null;
        ativos = pts.filter(([x, y]) => Math.abs(Math.hypot((x - e.cx) / e.a, (y - e.cy) / e.b) - 1) < tol);
        e = ajustarElipse(ativos);
    }
    if (!e || ativos.length < minPontos) return null;
    const razao = e.a / e.b;
    if (razao < 1.92 || razao > 2.16) return null;
    // Confirma que fora do aro cinza-azulado há fundo escuro/bordô (evita falso positivo em janelas cinzas).
    let foraOk = 0, foraTot = 0;
    for (let k = 0; k < 24; k++) {
        const ang = (k / 24) * Math.PI * 2;
        const ox = Math.round(e.cx + e.a * 1.15 * Math.cos(ang));
        const oy = Math.round(e.cy + e.b * 1.15 * Math.sin(ang));
        if (ox < 0 || ox >= largura || oy < 0 || oy >= altura) continue;
        foraTot++;
        const [r, g, b] = px(ox, oy);
        if (Math.max(r, g, b) <= 70) foraOk++;
    }
    if (foraTot < 12 || foraOk < foraTot * 0.65) return null;
    const s = (e.a / ELIPSE_SLATE_REF.a + e.b / ELIPSE_SLATE_REF.b) / 2;
    const rect = {
        x: e.cx - ELIPSE_SLATE_REF.cx * s,
        y: e.cy - ELIPSE_SLATE_REF.cy * s,
        width: L.LARGURA * s,
        height: L.ALTURA * s,
        escala: s
    };
    return { elipse: { ...e, pontos: ativos.length, ativos }, rect };
}

function tentarModo(pixels, largura, altura, formato, matiz) {
    const mesas = [];
    const cabe = (rect) => rect && rect.width >= largura * 0.25 && rect.height >= altura * 0.22;
    for (const feltro of acharFeltros(pixels, largura, altura, formato, matiz)) {
        if (matiz === 'escuro-liso') {
            // Temas especiais com feltro escuro neutro (Bounty Builder aro azul, Mystery Bounty aro vermelho,
            // Power Path aro cinza-azulado e reserva para outros aros coloridos de séries especiais).
            for (const fn of [elipseAroAzul, elipseAroVermelho, elipseAroSlate, elipseAroColorido]) {
                const esp = fn(pixels, largura, altura, formato, feltro);
                if (esp && cabe(esp.rect)) {
                    mesas.push({ feltro, elipse: esp.elipse, rect: esp.rect });
                    break;
                }
            }
            continue;
        }
        const elipse = ELIPSE_REF.a ? elipseDoFeltro(pixels, largura, altura, formato, feltro, matiz) : null;
        if (elipse && elipse.pontos >= 60) {
            const razao = elipse.a / elipse.b;
            const rect = retanguloPelaElipse(elipse);
            if (razao >= 2.05 && razao <= 2.30 && cabe(rect)) {
                mesas.push({ feltro, elipse, rect });
                continue;
            }
        }
        if (matiz === 'escuro') {
            for (const fn of [elipseAroVermelho, elipseAroAzul, elipseAroSlate]) {
                const esp = fn(pixels, largura, altura, formato, feltro);
                if (esp && cabe(esp.rect)) {
                    mesas.push({ feltro, elipse: esp.elipse, rect: esp.rect });
                    break;
                }
            }
        }
    }
    return mesas;
}

function sobrepoe(a, b) {
    const ca = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
    const cb = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    const dentro = (p, r) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
    return dentro(ca, b) || dentro(cb, a);
}

// Devolve todas as mesas encontradas na imagem (ex.: 2 mesas lado a lado na mesma tela, mesmo com temas diferentes).
function detectarMesas(pixels, largura, altura, formato = 'rgb') {
    const mesas = [];
    const adicionar = (lista) => {
        for (const m of lista) {
            if (!mesas.some(x => sobrepoe(x.rect, m.rect))) mesas.push(m);
        }
    };

    // 1. Feltro escuro padrão do PokerStars (validado pelo sulco elíptico ao redor) e tema Mystery Bounty (aro vermelho).
    adicionar(tentarModo(pixels, largura, altura, formato, 'escuro'));
    adicionar(tentarModo(pixels, largura, altura, formato, 'escuro-liso'));
    if (mesas.length >= 4) return mesas;

    // 2. Feltro verde ou de outra cor saturada (tema trocado, ou 2ª mesa com feltro colorido ao lado de uma escura).
    adicionar(tentarModo(pixels, largura, altura, formato, null));
    if (mesas.length) return mesas;

    for (const h of matizesCandidatas(pixels, largura, altura, formato)) {
        adicionar(tentarModo(pixels, largura, altura, formato, h));
        if (mesas.length) return mesas;
    }
    return mesas;
}

function detectarMesa(pixels, largura, altura, formato = 'rgb') {
    return detectarMesas(pixels, largura, altura, formato)[0] || null;
}

module.exports = { detectarMesa, detectarMesas, acharFeltro, acharFeltros, elipseDoFeltro, retanguloDaMesa, FELTRO_REF, ELIPSE_REF };
