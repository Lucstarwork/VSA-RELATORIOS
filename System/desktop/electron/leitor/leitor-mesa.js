// Leitor de quadro: recebe a mesa já recortada e normalizada para o quadro canônico (RGB 1380x710)
// e devolve um retrato do que está desenhado nela — cartas, board, potes, dealer e, por cadeira,
// se está ocupada, se segue na mão, quanto tem apostado na rua e o stack.
//
// Não interpreta a mão (isso é o estado-mao.js): só lê. Roda no processo do leitor, longe do
// processo principal do Electron, porque OCR e varredura de pixels custam CPU.

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const Tesseract = require('tesseract.js');
const L = require('./layout-opengto');
const { detectarMesa } = require('./detectar-mesa');

const W = L.LARGURA;
const H = L.ALTURA;

// Perfil aditivo de assentos para mesas 9-max do PokerStars (ex.: KO Progressivo 9-max e Final Tables),
// calibrado pixel a pixel nos prints reais de 1 e 2 mesas no quadro canônico 1380x710. Só é ativado quando
// detectar9Max(rgb) confirma o layout 9-max — 100% das mesas 8-max seguem usando L.ASSENTOS sem alteração.
const ASSENTOS_9MAX = [
    { id: 0, nome: 'herói',          placa: { x: 551,  y: 606, w: 278, h: 86 }, stack: { x: 568,  y: 646, w: 170, h: 42 }, cartas: null,                           aposta: { x: 597,  y: 509, lado: 'dir' }, dealer: [561, 546] },
    { id: 1, nome: 'baixo-esq',      placa: { x: 158,  y: 518, w: 278, h: 86 }, stack: { x: 170,  y: 560, w: 170, h: 40 }, cartas: [[245, 499], [335, 499]],     cartasZona: { x: 194,  y: 472, w: 204, h: 52 }, aposta: { x: 392,  y: 465, lado: 'dir' }, dealer: [450, 517] },
    { id: 2, nome: 'meio-baixo-esq', placa: { x: 24,   y: 325, w: 278, h: 90 }, stack: { x: 35,   y: 368, w: 175, h: 42 }, cartas: [[110, 304], [200, 304]],     cartasZona: { x: 60,   y: 275, w: 204, h: 52 }, aposta: { x: 300,  y: 399, lado: 'dir' }, dealer: [315, 428] },
    { id: 3, nome: 'meio-cima-esq',  placa: { x: 78,   y: 140, w: 278, h: 90 }, stack: { x: 90,   y: 182, w: 175, h: 42 }, cartas: [[165, 121], [255, 121]],     cartasZona: { x: 118,  y: 95,  w: 204, h: 52 }, aposta: { x: 335,  y: 248, lado: 'dir' }, dealer: [355, 255], rotuloEmbaixo: true },
    { id: 4, nome: 'topo-esq',       placa: { x: 332,  y: 52,  w: 278, h: 86 }, stack: { x: 348,  y: 95,  w: 142, h: 36 }, cartas: [[422, 32],  [512, 32]],      cartasZona: { x: 372,  y: 0,   w: 204, h: 56 }, aposta: { x: 520,  y: 191, lado: 'dir' }, dealer: [530, 195], rotuloEmbaixo: true },
    { id: 5, nome: 'topo-dir',       placa: { x: 770,  y: 52,  w: 278, h: 86 }, stack: { x: 874,  y: 95,  w: 145, h: 36 }, cartas: [[870, 32],  [960, 32]],      cartasZona: { x: 814,  y: 0,   w: 204, h: 56 }, aposta: { x: 895,  y: 176, lado: 'esq' }, dealer: [850, 195], rotuloEmbaixo: true },
    { id: 6, nome: 'meio-cima-dir',  placa: { x: 1024, y: 140, w: 278, h: 90 }, stack: { x: 1118, y: 182, w: 175, h: 42 }, cartas: [[1120, 121], [1210, 121]],   cartasZona: { x: 1062, y: 95,  w: 204, h: 52 }, aposta: { x: 1030, y: 224, lado: 'esq' }, dealer: [1025, 255], rotuloEmbaixo: true },
    { id: 7, nome: 'meio-baixo-dir', placa: { x: 1078, y: 325, w: 278, h: 90 }, stack: { x: 1170, y: 368, w: 175, h: 42 }, cartas: [[1180, 304], [1270, 304]],   cartasZona: { x: 1116, y: 275, w: 204, h: 52 }, aposta: { x: 1080, y: 399, lado: 'esq' }, dealer: [1065, 428] },
    { id: 8, nome: 'baixo-dir',      placa: { x: 944,  y: 518, w: 278, h: 86 }, stack: { x: 1040, y: 560, w: 170, h: 40 }, cartas: [[1045, 499], [1135, 499]],   cartasZona: { x: 982,  y: 472, w: 204, h: 52 }, aposta: { x: 980,  y: 465, lado: 'esq' }, dealer: [930, 517] }
];
const PLACAS_9MAX = ASSENTOS_9MAX.map(a => a.placa);
const ZONAS_CARTAS_9MAX = ASSENTOS_9MAX.filter(a => a.cartasZona).map(a => a.cartasZona);
const EXCLUSOES_ROTULO_9MAX = [
    L.ZONA_CARTAS_HEROI, L.ZONA_BOARD,
    { x: 600, y: 232, w: 180, h: 35 }, { x: 600, y: 412, w: 180, h: 62 },
    ...PLACAS_9MAX, ...ZONAS_CARTAS_9MAX
];
const EXCLUSOES_DEALER_9MAX = [L.ZONA_CARTAS_HEROI, L.ZONA_BOARD, ...PLACAS_9MAX, ...ZONAS_CARTAS_9MAX];

function guias9Max() {
    const r = (q) => ({ x: q.x, y: q.y, w: q.w, h: q.h });
    return {
        largura: W,
        altura: H,
        itens: [
            { tipo: 'cartas', rotulo: 'Mão', x: 604, y: 537, w: 174, h: 71 },
            { tipo: 'board', rotulo: 'Board', x: 461, y: 265, w: 460, h: 121 },
            { tipo: 'pote', rotulo: 'Pot', x: 625, y: 237, w: 145, h: 26 },
            ...ASSENTOS_9MAX.map(a => ({ tipo: 'assento', assento: a.id, rotulo: a.id === 0 ? 'Você' : '', rotuloEmbaixo: a.id === 0 || !!a.rotuloEmbaixo, ...r(a.placa) }))
        ]
    };
}

// ---------------------------------------------------------------- entrada do quadro

// Em grade 2x2 (3–4 mesas estreitas ~725px), o PokerStars corta ~5px de margem lateral preta vazia do quadro
// canônico (1380x710 -> ~736px), fazendo os 10px externos capturarem papel de parede claro fora da janela.
// Se logo dentro da janela (x=28 e x=56 na base y=H-16..H-4, zona sem nenhum elemento de UI) o fundo for preto
// real do PokerStars (<= 26), propaga esse interior escuro para a borda externa de 18px nos cantos inferiores.
function suprimirPapelDeParedeLateral(rgb) {
    const escuroEm = (x, y) => {
        const i = (y * W + x) * 3;
        return Math.max(rgb[i], rgb[i + 1], rgb[i + 2]) <= 30;
    };
    // Em y=600..620 (entre a placa lateral e o rodapé de checkboxes), x=28 / W-29 é fundo escuro real do PokerStars
    // (<= 30, inclusive vinheta Mystery Bounty ~28), enquanto janelas cinzas/claras reprovam. Propaga esse fundo caso
    // os 18px externos vazem papel de parede da área de trabalho em janelas estreitas (grade 2x2).
    if (escuroEm(28, 600) && escuroEm(28, 620)) {
        const ref = (600 * W + 28) * 3;
        for (let y = H - 16; y <= H - 4; y++) {
            for (let x = 0; x <= 18; x++) {
                const k = (y * W + x) * 3;
                if (Math.max(rgb[k], rgb[k + 1], rgb[k + 2]) > 28) {
                    rgb[k] = rgb[ref]; rgb[k + 1] = rgb[ref + 1]; rgb[k + 2] = rgb[ref + 2];
                }
            }
        }
    }
    if (escuroEm(W - 29, 600) && escuroEm(W - 29, 620)) {
        const ref = (600 * W + (W - 29)) * 3;
        for (let y = H - 16; y <= H - 4; y++) {
            for (let x = W - 19; x < W; x++) {
                const k = (y * W + x) * 3;
                if (Math.max(rgb[k], rgb[k + 1], rgb[k + 2]) > 28) {
                    rgb[k] = rgb[ref]; rgb[k + 1] = rgb[ref + 1]; rgb[k + 2] = rgb[ref + 2];
                }
            }
        }
    }
    return rgb;
}

// PNG/JPEG (testes, prints) -> RGB canônico. Se a imagem for a janela/tela inteira (maior que o
// recorte da mesa), acha a mesa primeiro e extrai o recorte antes de normalizar para WxH.
async function quadroDeImagem(entrada) {
    const { data, info } = await sharp(entrada).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let src = sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });
    if (Math.abs(info.width - W) > info.width * 0.05 || Math.abs(info.height - H) > info.height * 0.05) {
        const d = detectarMesa(data, info.width, info.height, 'rgb');
        if (d && d.rect && (Math.abs(d.rect.width - info.width) > info.width * 0.05 || Math.abs(d.rect.height - info.height) > info.height * 0.05)) {
            const left = Math.max(0, Math.round(d.rect.x));
            const top = Math.max(0, Math.round(d.rect.y));
            const width = Math.min(info.width - left, Math.round(d.rect.width));
            const height = Math.min(info.height - top, Math.round(d.rect.height));
            if (width >= 200 && height >= 100) {
                src = sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).extract({ left, top, width, height });
            }
        }
    }
    const { data: out } = await src.resize({ width: W, height: H, fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
    return suprimirPapelDeParedeLateral(out);
}

// Pixels crus de 4 canais -> RGB canônico. 'rgba' = getImageData do canvas (janela de captura);
// 'bgra' = toBitmap() do NativeImage no Windows.
async function quadroDePixels(pixels, largura, altura, ordem = 'rgba') {
    if (ordem === 'rgba') {
        // Remove o canal alpha no próprio libvips (C++/SIMD) antes do resize: corta ~25% do trabalho
        // de redimensionamento e elimina o loop JS + alocação extra de ~3 MB por quadro.
        const { data } = await sharp(pixels, { raw: { width: largura, height: altura, channels: 4 } })
            .removeAlpha()
            .resize({ width: W, height: H, fit: 'fill' })
            .raw()
            .toBuffer({ resolveWithObject: true });
        return suprimirPapelDeParedeLateral(data);
    }
    const { data } = await sharp(pixels, { raw: { width: largura, height: altura, channels: 4 } })
        .resize({ width: W, height: H, fit: 'fill' })
        .raw()
        .toBuffer({ resolveWithObject: true });
    const rgb = Buffer.allocUnsafe(W * H * 3);
    for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
        rgb[j] = data[i + 2];
        rgb[j + 1] = data[i + 1];
        rgb[j + 2] = data[i];
    }
    return suprimirPapelDeParedeLateral(rgb);
}

// ---------------------------------------------------------------- helpers de pixel

function fnv(buf) {
    let h = 0x811c9dc5;
    for (let i = 0; i < buf.length; i++) {
        h ^= buf[i];
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
}

function media3x3(rgb, x, y) {
    const cx = Math.floor(x), cy = Math.floor(y);
    let r = 0, g = 0, b = 0;
    for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
            const px = Math.min(Math.max(cx + dx, 0), W - 1);
            const py = Math.min(Math.max(cy + dy, 0), H - 1);
            const i = (py * W + px) * 3;
            r += rgb[i]; g += rgb[i + 1]; b += rgb[i + 2];
        }
    }
    return { r: r / 9, g: g / 9, b: b / 9 };
}

// Naipe pela cor de fundo da carta no baralho de 4 cores do PokerStars (ou tradicional):
// C copas (vermelho), P paus (verde), O ouros (azul), E espadas (cinza na carta preenchida ou preto).
function naipePorCor({ r, g, b }) {
    if (r > 165 && g < 125 && b < 105) return 'C';
    if (g > 125 && r < 95 && g > b + 15) return 'P';
    if (b > 155 && b > r + 35 && g < 175) return 'O';
    if (r >= 105 && r <= 170 && g >= 105 && g <= 170 && b >= 100 && b <= 165 && Math.abs(r - g) <= 20 && Math.abs(r - b) <= 25) return 'E';
    if (r < 85 && g < 85 && b < 85) return 'E';
    return null;
}

function naipeNaRegiao(rgb, x, y, raio = 5) {
    const votos = { C: 0, P: 0, O: 0, E: 0 };
    const cx = Math.floor(x), cy = Math.floor(y);
    for (let dy = -raio; dy <= raio; dy++) {
        for (let dx = -raio; dx <= raio; dx++) {
            const px = Math.min(Math.max(cx + dx, 0), W - 1);
            const py = Math.min(Math.max(cy + dy, 0), H - 1);
            const i = (py * W + px) * 3;
            const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
            if (Math.min(r, g, b) >= 180) continue; // ignora a tinta branca do símbolo
            const n = naipePorCor({ r, g, b });
            if (n) votos[n]++;
        }
    }
    let melhor = null, max = 3;
    for (const k of Object.keys(votos)) if (votos[k] > max) { max = votos[k]; melhor = k; }
    return melhor;
}

// Slot do board ocupado: fundo colorido/cinza da carta (max >= 115); slot vazio é o feltro escuro (<= 55).
const temCartaNoSlot = ({ r, g, b }) => Math.max(r, g, b) >= 115;

// Matiz (0..360), saturação e brilho (0..1).
function hsv({ r, g, b }) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 0) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s: mx ? d / mx : 0, v: mx / 255 };
}
const distMatiz = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

// Carta virada do vilão: retângulo claro prateado/branco (padrão do PokerStars) ou verso colorido saturado.
const ehVersoCarta = (c) => {
    if (Math.min(c.r, c.g, c.b) >= 145) return true;
    const x = hsv(c);
    return x.s >= 0.45 && x.v >= 0.45;
};

function recortar(rgb, rect) {
    const x = Math.max(0, Math.floor(rect.x));
    const y = Math.max(0, Math.floor(rect.y));
    const w = Math.min(W - x, Math.floor(rect.w));
    const h = Math.min(H - y, Math.floor(rect.h));
    if (w <= 0 || h <= 0) return null;
    const buf = Buffer.allocUnsafe(w * h * 3);
    for (let r = 0; r < h; r++) {
        const ini = ((y + r) * W + x) * 3;
        rgb.copy(buf, r * w * 3, ini, ini + w * 3);
    }
    return { buf, x, y, w, h };
}

// Componentes 8-conexos de uma máscara binária (w x h). Devolve caixas e área.
function componentes(mask, w, h) {
    const out = [];
    const pilha = [];
    for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        let x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0;
        mask[i] = 0;
        pilha.push(i);
        while (pilha.length) {
            const p = pilha.pop();
            const x = p % w, y = (p - x) / w;
            area++;
            if (x < x0) x0 = x; if (x > x1) x1 = x;
            if (y < y0) y0 = y; if (y > y1) y1 = y;
            for (let dy = -1; dy <= 1; dy++) {
                const yy = y + dy;
                if (yy < 0 || yy >= h) continue;
                for (let dx = -1; dx <= 1; dx++) {
                    const xx = x + dx;
                    if (xx < 0 || xx >= w) continue;
                    const q = yy * w + xx;
                    if (mask[q]) { mask[q] = 0; pilha.push(q); }
                }
            }
        }
        out.push({ x0, y0, x1, y1, area, w: x1 - x0 + 1, h: y1 - y0 + 1 });
    }
    return out;
}

function lerNumeroDoTexto(texto, exigeBB) {
    // Em mesa reduzida (~50%) ou deslocamento leve, o "BB" pequeno no fim pode ser lido pelo OCR como "88", "68",
    // "66", "86", "B8" ou "8B" ("0.568", "21,288", "166", "188", "0,788", "1 88", "0788", "Pote: 80388").
    const bruto = String(texto).trim();
    const temPotePrefixo = /^pot/i.test(bruto);
    const limpoIni = bruto.replace(/^[^0-9]+/, '');
    let norm = limpoIni
        .replace(/(\d[.,]\d+?)\s*[B86]{2}\s*$/i, '$1 BB')
        .replace(/(\d+)\s+[B86]{2}\s*$/i, '$1 BB')
        .replace(/^0(\d{1,2})[B86]{2}\s*$/i, '0.$1 BB');
    if ((exigeBB || temPotePrefixo) && /^[1-9][86]{2}$/.test(norm)) {
        norm = norm[0] + ' BB';
    } else if ((exigeBB || temPotePrefixo) && /^\d{3,4}(88|68|86|B8|8B)$/i.test(norm)) {
        // Ex.: "8,03 BB" em 50% sem vírgula e sem espaço -> "80388": separa o sufixo "BB" borrado ("88").
        norm = norm.slice(0, -2) + ' BB';
    }
    if (exigeBB && !/B/i.test(norm) && !/All/i.test(norm)) return null;
    let limpo = norm.replace(/,/g, '.');
    // Espaço entre dígitos é a vírgula que o OCR perdeu ("2 55" -> 2.55); já havendo decimal, é só ruído.
    // Em BB não existe separador de milhar, então juntar os dígitos antes matava o caso da vírgula.
    limpo = /\d\.\d/.test(limpo) ? limpo.replace(/(\d)\s+(\d)/g, '$1$2') : limpo.replace(/(\d)\s+(\d)/, '$1.$2');
    const m = limpo.match(/(\d+(\.\d+)?)/);
    if (!m) return null;
    // Zero à esquerda sem separador ("07 BB", "075 BB"): em BB não existe inteiro começando com 0; o OCR perdeu a vírgula.
    const tok = /^0\d+$/.test(m[1]) ? '0.' + m[1].slice(1) : m[1];
    return parseFloat(tok);
}

// ---------------------------------------------------------------- glifo do valor da carta

// Isola o valor (A K Q J 10 9..2) na carta do PokerStars: tinta branca (min(R,G,B) >= 180) sobre
// o fundo colorido/cinza da carta. Quando o herói folda ou está ausente, a carta escurece pela metade
// e não há pixels >= 180 (devolve null).
function segmentarGlifo(rgb, rect, limiar = 180, tolerarLinhaFina = false) {
    const r = recortar(rgb, rect);
    if (!r) return null;
    const { buf: data, w, h } = r;
    const escuro = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
        const k = i * 3;
        if (Math.min(data[k], data[k + 1], data[k + 2]) >= limiar) escuro[i] = 1;
    }
    let r0 = -1, r1 = -1, vaziasSeguidas = 0;
    for (let y = 0; y < h; y++) {
        let tinta = 0;
        for (let x = 0; x < w; x++) if (escuro[y * w + x]) tinta++;
        if (tinta >= 2 && r0 === -1) {
            r0 = y;
            vaziasSeguidas = 0;
        } else if (r0 !== -1) {
            if (tinta === 0) {
                vaziasSeguidas++;
                if ((y - r0) >= 8 && vaziasSeguidas >= (tolerarLinhaFina ? 3 : 1)) {
                    r1 = y - vaziasSeguidas;
                    break;
                }
            } else {
                vaziasSeguidas = 0;
            }
        }
    }
    if (r0 === -1) return null;
    if (r1 === -1) r1 = h - 1 - vaziasSeguidas;
    let c0 = -1, c1 = -1;
    for (let x = 0; x < w; x++) {
        let tinta = 0;
        for (let y = r0; y <= r1; y++) if (escuro[y * w + x]) tinta++;
        if (tinta > 0) { if (c0 === -1) c0 = x; c1 = x; }
    }
    if (c0 === -1 || (c1 - c0 + 1) < 2 || (r1 - r0 + 1) < 8) return null;
    return { data, w, h, escuro, r0, r1, c0, c1 };
}

// Segmentação adaptativa para mesas a ~50% (3–4 telas):
//  - Em cartas cinzas de Espadas (bgMin ≈ 135..160), o limiar fixo 180 fica a só ~25 unidades do fundo e engorda o glifo
//    ('3♠' -> '5♠', 'Q♠' -> '4♠'); subir o limiar para ~198..204 remove o halo cinza e devolve o traço real.
//  - Em cartas coloridas ♥/♣/♦ (bgMin ≈ 50..85), traços finos em 50% caem para min ≈ 162..176 (< 180); descer para ~160
//    evita cortar '2♥'/'3♥' ao meio sem jamais ativar cartas foldadas/escurecidas (cujo topo branco nunca passa de 155).
function inspecionarFundoCarta(rgb, rect) {
    const r = recortar(rgb, rect);
    if (!r) return null;
    const mins = [];
    let maxBrilho = 0, cinzas = 0, amostras = 0;
    for (let i = 0; i < r.w * r.h; i++) {
        const k = i * 3;
        const mn = Math.min(r.buf[k], r.buf[k + 1], r.buf[k + 2]);
        const mx = Math.max(r.buf[k], r.buf[k + 1], r.buf[k + 2]);
        if (mn > maxBrilho) maxBrilho = mn;
        // Ignora sombra/borda escura entre as cartas (mn < 38) para medir apenas a face real da carta.
        if (mn >= 38 && mn < 178) {
            mins.push(mn);
            amostras++;
            if (mn >= 112 && mx <= 178 && (mx - mn) <= 28) cinzas++;
        }
    }
    if (maxBrilho < 175 || !mins.length) return null; // carta escurecida (fold/ausente): exige pelo menos núcleo branco real
    mins.sort((a, b) => a - b);
    const bgMin = mins[Math.floor(mins.length * 0.25)];
    if (maxBrilho - bgMin < 50) return null;
    const ehCinzaEspadas = amostras > 10 && cinzas >= amostras * 0.45 && bgMin >= 112;
    const limiar = ehCinzaEspadas
        ? Math.min(210, Math.max(182, Math.round(bgMin + (maxBrilho - bgMin) * 0.48)))
        : Math.max(125, Math.min(176, Math.round(bgMin + (maxBrilho - bgMin) * 0.46)));
    return { bgMin, topMin: maxBrilho, ehCinzaEspadas, limiar };
}

// Desambiguação topológica invariante a escala para pares confundíveis em 50% ('Q' vs '4'/'0', 'K' vs '|<'/null, '3' vs '5').
function refinarSimboloTopologico(simbolo, g) {
    if (!g) return simbolo;
    const { w, escuro, r0, r1, c0, c1 } = g;
    const bw = c1 - c0 + 1, bh = r1 - r0 + 1;
    if (bw < 6 || bh < 10) return simbolo;

    const largFaixa = (f0, f1) => {
        let xMin = c1 + 1, xMax = c0 - 1;
        const yIni = r0 + Math.floor(bh * f0), yFim = r0 + Math.floor(bh * f1);
        for (let y = yIni; y <= yFim; y++) {
            for (let x = c0; x <= c1; x++) {
                if (escuro[y * w + x]) { if (x < xMin) xMin = x; if (x > xMax) xMax = x; }
            }
        }
        return xMax >= xMin ? (xMax - xMin + 1) / bw : 0;
    };
    const contarTrechos = (f0, f1) => {
        const yIni = r0 + Math.floor(bh * f0), yFim = r0 + Math.floor(bh * f1);
        let dois = 0, um = 0, tot = Math.max(1, yFim - yIni + 1);
        for (let y = yIni; y <= yFim; y++) {
            let t = 0, em = false;
            for (let x = c0; x <= c1; x++) {
                if (escuro[y * w + x] && !em) { t++; em = true; }
                else if (!escuro[y * w + x] && em) em = false;
            }
            if (t === 2) dois++;
            else if (t === 1) um++;
        }
        return { dois, um, tot };
    };

    // 1) 'Q' vs '4' / '0' / null: no PokerStars o 'Q' tem arco superior largo, metade superior oca (2 paredes em 20%..54%)
    //    e base larga com cauda (>= 58% da largura em 80%..96%), enquanto o '4' termina em haste única estreita embaixo!
    if (!simbolo || simbolo === '4' || simbolo === '0') {
        const meioSup = contarTrechos(0.20, 0.54);
        const largTopo = largFaixa(0.08, 0.24);
        const largBase = largFaixa(0.80, 0.96);
        if (meioSup.dois >= meioSup.tot * 0.55 && largTopo >= 0.48 && largBase >= 0.55) return 'Q';
    }

    // 2) 'K' quando o Tesseract lê '|<' / 'X' / null em 50%: haste esquerda contínua (>= 85% das linhas), 2 pernas no topo
    //    e na base, e cintura estreita encostada na esquerda no meio (40%..60%).
    if (!simbolo) {
        let hasteEsq = 0;
        const xHaste = Math.min(c1, c0 + Math.max(2, Math.floor(bw * 0.32)));
        for (let y = r0 + 1; y <= r1 - 1; y++) {
            let tem = false;
            for (let x = c0; x <= xHaste; x++) if (escuro[y * w + x]) { tem = true; break; }
            if (tem) hasteEsq++;
        }
        const topoK = contarTrechos(0.08, 0.30);
        const baseK = contarTrechos(0.70, 0.94);
        const meioK = contarTrechos(0.42, 0.58);
        const largMeio = largFaixa(0.44, 0.56);
        if (hasteEsq >= (bh - 2) * 0.85 && topoK.dois >= 2 && baseK.dois >= 2 && meioK.um >= meioK.tot * 0.5 && largMeio <= 0.78) {
            return 'K';
        }
    }

        // 3) '3' vs '5' (e '5' quando o OCR devolve vazio em 50%): na faixa 20%..42% o '5' tem haste na ESQUERDA e vazio
        //    na direita (e barriga na direita embaixo 60%..80%), enquanto o '3' tem arco fechado na DIREITA em cima!
        if (!simbolo || simbolo === '3' || simbolo === '5') {
            const y0 = r0 + Math.floor(bh * 0.20), y1 = r0 + Math.floor(bh * 0.42);
            const xEsqFim = c0 + Math.max(1, Math.floor(bw * 0.34));
            const xDirIni = c1 - Math.max(1, Math.floor(bw * 0.34));
            let esq = 0, dir = 0;
            for (let y = y0; y <= y1; y++) {
                for (let x = c0; x <= xEsqFim; x++) if (escuro[y * w + x]) esq++;
                for (let x = xDirIni; x <= c1; x++) if (escuro[y * w + x]) dir++;
            }
            if (!simbolo) {
                const largTopo5 = largFaixa(0.02, 0.18);
                const largMeio5 = largFaixa(0.40, 0.58);
                const yb0 = r0 + Math.floor(bh * 0.60), yb1 = r0 + Math.floor(bh * 0.82);
                let dirBaixo = 0;
                for (let y = yb0; y <= yb1; y++) for (let x = xDirIni; x <= c1; x++) if (escuro[y * w + x]) dirBaixo++;
                if (largTopo5 >= 0.65 && largMeio5 >= 0.65 && esq >= 4 && dir <= 2 && dirBaixo >= 4) return '5';
            } else if (simbolo === '5' && dir > esq * 1.45 + 2) {
                return '3';
            } else if (simbolo === '3' && esq > dir * 1.45 + 2) {
                return '5';
            }
        }

    return simbolo;
}

// Assinatura do glifo: grade 14x20 com a intensidade da tinta branca de cada célula (0..1) + proporção da caixa.
const GW = 14, GH = 20;
function gradeDoGlifo(g) {
    const grade = new Float32Array(GW * GH);
    const bw = g.c1 - g.c0 + 1, bh = g.r1 - g.r0 + 1;
    for (let cy = 0; cy < GH; cy++) {
        const y0 = g.r0 + Math.floor(cy * bh / GH), y1 = g.r0 + Math.max(Math.floor((cy + 1) * bh / GH), Math.floor(cy * bh / GH) + 1);
        for (let cx = 0; cx < GW; cx++) {
            const x0 = g.c0 + Math.floor(cx * bw / GW), x1 = g.c0 + Math.max(Math.floor((cx + 1) * bw / GW), Math.floor(cx * bw / GW) + 1);
            let soma = 0, n = 0;
            for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) {
                    const p = y * g.w + x;
                    if (g.escuro[p]) {
                        const k = p * 3;
                        const mn = Math.min(g.data[k], g.data[k + 1], g.data[k + 2]);
                        soma += Math.min(1, Math.max(0, (mn - 150) / 105));
                    }
                    n++;
                }
            }
            grade[cy * GW + cx] = n ? soma / n : 0;
        }
    }
    return { grade, aspecto: bw / bh };
}

function distanciaGlifo(a, b) {
    let s = 0;
    for (let i = 0; i < a.grade.length; i++) s += Math.abs(a.grade[i] - b.grade[i]);
    return s / a.grade.length + 0.5 * Math.abs(a.aspecto - b.aspecto);
}

// Gabarito: exemplos rotulados tirados dos frames reais (tools/gerar-glifos.mjs).
const GABARITO = (() => {
    try {
        const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'glifos-opengto.json'), 'utf8'));
        return j.exemplos.map(e => ({
            valor: e.valor,
            aspecto: e.aspecto,
            grade: Float32Array.from(e.grade.match(/../g).map(h => parseInt(h, 16) / 255))
        }));
    } catch (_) {
        return [];
    }
})();
const GABARITO_ACEITA = 0.12;
const GABARITO_FOLGA = 0.04;

function classificarGlifo(assinatura, gabarito = GABARITO, aceita = GABARITO_ACEITA, folga = GABARITO_FOLGA) {
    let melhor = null, dMelhor = Infinity, dOutro = Infinity;
    for (const e of gabarito) {
        const d = distanciaGlifo(assinatura, e);
        if (d < dMelhor) {
            if (melhor && e.valor !== melhor) dOutro = Math.min(dOutro, dMelhor);
            dMelhor = d;
            melhor = e.valor;
        } else if (e.valor !== melhor && d < dOutro) {
            dOutro = d;
        }
    }
    if (melhor && dMelhor <= aceita && dOutro - dMelhor >= folga) return { valor: melhor, distancia: dMelhor };
    return null;
}

// ---------------------------------------------------------------- símbolo do naipe

// Símbolo branco do naipe (♠ ♥ ♦ ♣) sobre o fundo da carta.
// Lê pela FORMA (grade 12x12), com a cor de fundo da carta como reserva.
const NG = 12;
function segmentarNaipe(rgb, x, y) {
    const R = 21, cx = Math.floor(x), cy = Math.floor(y);
    const x0 = Math.max(0, cx - R), y0 = Math.max(0, cy - R);
    const w = Math.min(W - x0, 2 * R + 1), h = Math.min(H - y0, 2 * R + 1);
    const tinta = (px, py) => { const i = ((y0 + py) * W + x0 + px) * 3; return (rgb[i] + rgb[i + 1] + rgb[i + 2]) >= 525; };
    let semente = -1;
    for (let r = 0; r <= 6 && semente < 0; r++) {
        for (let dy = -r; dy <= r && semente < 0; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                const px = cx - x0 + dx, py = cy - y0 + dy;
                if (px >= 0 && py >= 0 && px < w && py < h && tinta(px, py)) { semente = py * w + px; break; }
            }
        }
    }
    if (semente < 0) return null;
    const marca = new Uint8Array(w * h);
    const pilha = [semente];
    marca[semente] = 1;
    let bx0 = w, by0 = h, bx1 = -1, by1 = -1, n = 0;
    while (pilha.length) {
        const p = pilha.pop(), px = p % w, py = (p - px) / w;
        n++;
        if (px < bx0) bx0 = px; if (px > bx1) bx1 = px; if (py < by0) by0 = py; if (py > by1) by1 = py;
        for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
                if (!dx && !dy) continue;
                const qx = px + dx, qy = py + dy;
                if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
                const q = qy * w + qx;
                if (!marca[q] && tinta(qx, qy)) { marca[q] = 1; pilha.push(q); }
            }
        }
    }
    const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
    if (n < 15 || bw < 5 || bh < 5 || bw >= w || bh >= h) return null;
    const grade = new Float32Array(NG * NG);
    for (let gy = 0; gy < NG; gy++) {
        for (let gx = 0; gx < NG; gx++) {
            let soma = 0, k = 0;
            for (let py = by0 + Math.floor(gy * bh / NG); py < by0 + Math.max(Math.floor((gy + 1) * bh / NG), Math.floor(gy * bh / NG) + 1); py++) {
                for (let px = bx0 + Math.floor(gx * bw / NG); px < bx0 + Math.max(Math.floor((gx + 1) * bw / NG), Math.floor(gx * bw / NG) + 1); px++) {
                    soma += marca[py * w + px]; k++;
                }
            }
            grade[gy * NG + gx] = k ? soma / k : 0;
        }
    }
    return { grade, aspecto: bw / bh };
}

const NAIPES = (() => {
    try {
        const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'glifos-opengto.json'), 'utf8'));
        return (j.naipes || []).map(e => ({ valor: e.valor, aspecto: e.aspecto, grade: Float32Array.from(e.grade.match(/../g).map(h => parseInt(h, 16) / 255)) }));
    } catch (_) {
        return [];
    }
})();

// ---------------------------------------------------------------- leitor

class LeitorMesa {
    constructor({ cacheDir } = {}) {
        this.cacheDir = cacheDir;
        this.wSimbolo = null;
        this.agendaNumeros = null;
        this.cache = new Map();
        this.ocrChamadas = 0;
        this.iniciando = null;
    }

    iniciar() {
        if (!this.iniciando) this.iniciando = this._iniciar();
        return this.iniciando;
    }

    async _iniciar() {
        const opts = this.cacheDir ? { cachePath: this.cacheDir } : {};
        this.wSimbolo = await Tesseract.createWorker('eng', 1, opts);
        await this.wSimbolo.setParameters({
            tessedit_char_whitelist: '0123456789AKQJT',
            tessedit_pageseg_mode: Tesseract.PSM.SINGLE_WORD
        });
        this.agendaNumeros = Tesseract.createScheduler();
        for (let i = 0; i < 2; i++) {
            const w = await Tesseract.createWorker('eng', 1, opts);
            await w.setParameters({
                tessedit_char_whitelist: '0123456789.,B ',
                tessedit_pageseg_mode: Tesseract.PSM.SINGLE_LINE
            });
            this.agendaNumeros.addWorker(w);
        }
    }

    async encerrar() {
        if (this.wSimbolo) { await this.wSimbolo.terminate(); this.wSimbolo = null; }
        if (this.agendaNumeros) { await this.agendaNumeros.terminate(); this.agendaNumeros = null; }
        if (this.wNomes) { await (await this.wNomes).terminate(); this.wNomes = null; }
        this.iniciando = null;
    }

    _analisarLinha(r, temPrefixo = false) {
        let sum = 0, cnt = 0;
        const xIni = Math.floor(r.w * 0.15), xFim = Math.floor(r.w * 0.85);
        const yIni = Math.floor(r.h * 0.15), yFim = Math.floor(r.h * 0.85);
        for (let y = yIni; y < yFim; y++) {
            for (let x = xIni; x < xFim; x++) {
                const i = (y * r.w + x) * 3;
                sum += (r.buf[i] + r.buf[i + 1] + r.buf[i + 2]) / 3;
                cnt++;
            }
        }
        const claro = cnt > 0 && (sum / cnt) >= 120;
        const gray = Buffer.alloc(r.w * r.h, 255);
        const mask = new Uint8Array(r.w * r.h);
        const rowCount = new Array(r.h).fill(0);
        const mxX0 = Math.min(15, Math.floor(r.w * 0.08));
        const mxX1 = r.w - Math.max(18, Math.floor(r.w * 0.12));

        const rowAll = new Array(r.h).fill(0);
        for (let y = 0; y < r.h; y++) {
            for (let x = 0; x < r.w; x++) {
                const i = (y * r.w + x) * 3;
                const rv = r.buf[i], gv = r.buf[i + 1], bv = r.buf[i + 2];
                if (claro) {
                    // Placa ativa (fundo claro amarelado/branco e texto escuro): ignora os cantos escuros fora da placa.
                    const iTop = (Math.min(2, r.h - 1) * r.w + x) * 3;
                    if (r.buf[iTop] < 120) continue;
                    const lum = (rv + gv + bv) / 3;
                    gray[y * r.w + x] = Math.round(Math.min(255, Math.max(0, (lum - 50) * 255 / 120)));
                    if (x >= mxX0 && x < mxX1 && lum < 110) { mask[y * r.w + x] = 1; rowCount[y]++; }
                } else {
                    const mx = Math.max(rv, gv, bv);
                    gray[y * r.w + x] = 255 - mx;
                    if (mx >= 105) {
                        rowAll[y]++;
                        if (x >= mxX0 && x < mxX1) { mask[y * r.w + x] = 1; rowCount[y]++; }
                    }
                }
            }
        }

        // Bordas coloridas de etiquetas/notas do PokerStars (verde, amarelo, ciano, roxo, vermelho):
        // se uma das 3 linhas de borda superior/inferior do recorte de stack tiver traço horizontal saturado
        // contínuo (>= 40% da largura da caixa), limpa essa borda para não atrapalhar o OCR nem a vírgula.
        if (!claro) {
            const minRunBorda = Math.max(24, Math.floor(r.w * 0.40));
            for (let y = 0; y < r.h; y++) {
                if (y > 2 && y < r.h - 3) continue;
                let run = 0, bestRun = 0;
                for (let x = 0; x < r.w; x++) {
                    const i = (y * r.w + x) * 3;
                    const rv = r.buf[i], gv = r.buf[i + 1], bv = r.buf[i + 2];
                    const mx = Math.max(rv, gv, bv), mn = Math.min(rv, gv, bv);
                    if (mx >= 110 && (mx - mn) / mx >= 0.45) { run++; if (run > bestRun) bestRun = run; }
                    else run = 0;
                }
                if (bestRun >= minRunBorda) {
                    gray.fill(255, y * r.w, (y + 1) * r.w);
                    mask.fill(0, y * r.w, (y + 1) * r.w);
                    rowCount[y] = 0;
                    rowAll[y] = 0;
                }
            }
        }

        // Fundo escuro com base de fichas entrando no topo do recorte (ex.: pilhas centrais sobre "0,7 BB" em
        // POTE_CENTRO): se houver uma faixa clara no topo separada por >= 2 linhas vazias da linha de texto
        // principal abaixo (>= 8 px de altura), limpa esse topo para não distorcer contraste nem vírgula.
        if (!claro) {
            const bandas = [];
            let cur = null;
            for (let y = 0; y < r.h; y++) {
                if (rowAll[y] >= 2) {
                    if (!cur) { cur = { y0: y, y1: y }; bandas.push(cur); }
                    else cur.y1 = y;
                } else if (cur && y - cur.y1 >= 2) {
                    cur = null;
                }
            }
            const textoBanda = bandas.slice().reverse().find(b => (b.y1 - b.y0 + 1) >= 8);
            if (textoBanda && bandas.length >= 2 && textoBanda.y0 >= 4 && bandas[0].y1 < textoBanda.y0 - 1) {
                for (let y = 0; y < textoBanda.y0 - 1; y++) {
                    gray.fill(255, y * r.w, (y + 1) * r.w);
                    mask.fill(0, y * r.w, (y + 1) * r.w);
                    rowCount[y] = 0;
                }
            }
        }

        // Cauda da vírgula: na fonte do PokerStars só a vírgula desce 1..3 px abaixo da linha de base dos dígitos.
        // Em mesas reduzidas (2 telas a 50%), a vírgula pode encostar na base do dígito seguinte ("34,2" -> "342").
        let yTop = -1, yBase = -1;
        for (let y = 0; y < r.h; y++) {
            if (rowCount[y] >= 8) { if (yTop < 0) yTop = y; yBase = y; }
        }
        let temVirgula = false, digitosAntes = null;
        if (yTop >= 0 && yBase > yTop) {
            let descPixels = 0, descXSum = 0, descX0 = r.w, descX1 = -1;
            for (let y = yBase + 1; y <= Math.min(r.h - 1, yBase + 3); y++) {
                if (rowCount[y] >= 1 && rowCount[y] <= 5) {
                    for (let x = mxX0; x < mxX1; x++) {
                        if (mask[y * r.w + x]) {
                            descPixels++; descXSum += x;
                            if (x < descX0) descX0 = x;
                            if (x > descX1) descX1 = x;
                        }
                    }
                }
            }
            if (descPixels >= 2 && (descX1 - descX0) <= 5) {
                const xVirg = descXSum / descPixels;
                let xFirst = -1;
                if (temPrefixo) {
                    // Em L.POTE_TOTAL ("Pote: 3,43 BB" / "Pot: 3,43 BB"), há um espaço largo (>= 6 cols vazias)
                    // entre o "Pote:" e o primeiro dígito do número. Escaneamos para a esquerda a partir da vírgula
                    // para não medir `xFirst` lá no "P" de "Pote:" (o que inflava `digitosAntes` para 5..6 em 3–4 mesas!).
                    let colsVazias = 0;
                    for (let x = Math.floor(xVirg) - 1; x >= mxX0; x--) {
                        let temTinta = false;
                        for (let y = yTop; y <= yBase; y++) {
                            if (mask[y * r.w + x]) { temTinta = true; break; }
                        }
                        if (temTinta) {
                            xFirst = x;
                            colsVazias = 0;
                        } else if (xFirst >= 0) {
                            colsVazias++;
                            if (colsVazias >= 6) break;
                        }
                    }
                } else {
                    for (let x = mxX0; x < mxX1 && xFirst < 0; x++) {
                        for (let y = yTop; y <= yBase; y++) {
                            if (mask[y * r.w + x]) { xFirst = x; break; }
                        }
                    }
                }
                if (xFirst >= 0 && xVirg > xFirst + 4) {
                    temVirgula = true;
                    digitosAntes = Math.max(1, Math.round((xVirg - xFirst) / 13.3));
                }
            }
        }
        return { gray, temVirgula, digitosAntes };
    }

    _prepararLinha(r, info = null) {
        const { gray } = info || this._analisarLinha(r);
        return sharp(gray, { raw: { width: r.w, height: r.h, channels: 1 } })
            .resize({ width: r.w * 3, height: r.h * 3 })
            .normalize()
            .withMetadata({ density: 300 })
            .png()
            .toBuffer();
    }

    // OCR genérico de uma linha de texto (ex.: distinguir "All In" de "Ausente" na placa).
    // Worker próprio, sem lista de caracteres, criado na primeira vez que precisa.
    async _obterWorkerTexto() {
        if (!this.wNomes) {
            const opts = this.cacheDir ? { cachePath: this.cacheDir } : {};
            this.wNomes = Tesseract.createWorker('eng', 1, opts).then(async (w) => {
                await w.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.SINGLE_LINE });
                return w;
            });
        }
        return this.wNomes;
    }

    async lerTexto(rgb, rect) {
        const r = recortar(rgb, rect);
        if (!r || r.w < 4 || r.h < 4) return '';
        const chave = `T${r.w}x${r.h}:${fnv(r.buf)}`;
        if (this.cache.has(chave)) return this.cache.get(chave);
        const worker = await this._obterWorkerTexto();
        const png = await this._prepararLinha(r);
        this.ocrChamadas++;
        const { data: { text } } = await worker.recognize(png);
        const texto = text.trim();
        this.lembrar(chave, texto);
        return texto;
    }

    // Lê o painel superior direito do torneio (Restantes, ITM e Média BB) apenas quando o olho envia
    // recorte `hud` (estritamente 1 ou 2 mesas). Reutiliza `wNomes` para zero custo extra de memória.
    async lerHudTorneio(rawRgba, w, h) {
        const { lerHudDeBuffer } = require('./hud-torneio');
        const worker = await this._obterWorkerTexto();
        return lerHudDeBuffer(worker, rawRgba, w, h, 4);
    }

    lembrar(chave, valor) {
        if (this.cache.size > 3000) this.cache.delete(this.cache.keys().next().value);
        this.cache.set(chave, valor);
    }

    // ------------------------------------------------ OCR

    async lerNumero(rgb, rect, exigeBB = false) {
        const r = recortar(rgb, rect);
        if (!r || r.w < 4 || r.h < 4) return null;
        const chave = `N${exigeBB ? 'b' : ''}${r.w}x${r.h}:${fnv(r.buf)}`;
        if (this.cache.has(chave)) return this.cache.get(chave);
        const info = this._analisarLinha(r, !exigeBB);
        const png = await this._prepararLinha(r, info);
        this.ocrChamadas++;
        const { data: { text } } = await this.agendaNumeros.addJob('recognize', png);
        let valor = lerNumeroDoTexto(text, exigeBB);
        if (valor != null && Number.isInteger(valor) && info.temVirgula && info.digitosAntes) {
            const str = String(valor);
            // No PokerStars todo decimal tem no máximo 2 casas (< 10 BB) ou 1 casa (>= 10 BB, 4+ dígitos no total).
            const dAntes = str.length >= 4
                ? str.length - 1
                : Math.max(str.length - 2, Math.min(str.length - 1, info.digitosAntes));
            if (dAntes >= 1 && str.length > dAntes) {
                valor = parseFloat(str.slice(0, dAntes) + '.' + str.slice(dAntes));
            }
        }
        this.lembrar(chave, valor);
        return valor;
    }

    // Valor da carta: gabarito primeiro (determinístico, sem OCR), com segunda passagem adaptativa para cartas em 50%
    // (especialmente Espadas de fundo cinza e traços finos em ♥/♣/♦) + verificação topológica invariante ('Q'/'4', '3'/'5').
    async lerSimbolo(rgb, rect) {
        const fundo = inspecionarFundoCarta(rgb, rect);
        let g = segmentarGlifo(rgb, rect);
        // Em cartas cinzas de Espadas em escala reduzida (~50%), o limiar 180 engorda o traço: prepara já o glifo sem halo.
        const gAdap = fundo ? segmentarGlifo(rgb, rect, fundo.limiar, !fundo.ehCinzaEspadas) : null;

        if (g) {
            const porGabarito = classificarGlifo(gradeDoGlifo(g));
            if (porGabarito) {
                // Se for carta cinza de Espadas e caiu em '5' ou '4' (alvos clássicos de halo cinza sobre '3' e 'Q'),
                // confere no glifo desengordurado antes de aceitar.
                if (fundo && fundo.ehCinzaEspadas && gAdap && (porGabarito.valor === '5' || porGabarito.valor === '4')) {
                    const porAdap = classificarGlifo(gradeDoGlifo(gAdap));
                    if (porAdap) return refinarSimboloTopologico(porAdap.valor, gAdap);
                    return refinarSimboloTopologico(porGabarito.valor, gAdap);
                }
                return porGabarito.valor;
            }
        }

        if (gAdap) {
            const porGabaritoAdap = classificarGlifo(gradeDoGlifo(gAdap));
            if (porGabaritoAdap) return refinarSimboloTopologico(porGabaritoAdap.valor, gAdap);
            g = gAdap;
        }
        if (!g) return null;

        const { data, w, escuro, r0, r1, c0, c1 } = g;
        const pad = 8;
        const gw = (c1 - c0 + 1) + pad * 2;
        const gh = (r1 - r0 + 1) + pad * 2;
        const limpo = Buffer.alloc(gw * gh, 255);
        const bgBase = fundo ? fundo.bgMin : 90;
        const topBase = fundo ? fundo.topMin : 245;
        const pisoSuave = bgBase + (topBase - bgBase) * 0.26;
        const faixaSuave = Math.max(25, (topBase - pisoSuave) * 0.76);
        for (let y = r0; y <= r1; y++) {
            for (let x = c0; x <= c1; x++) {
                const k = (y * w + x) * 3;
                const mn = Math.min(data[k], data[k + 1], data[k + 2]);
                if (mn <= pisoSuave) continue;
                // Subtração suave do fundo real da carta (remove halo cinza de ♠ e preserva curvas finas em ♥/♣/♦).
                const t = Math.min(1, (mn - pisoSuave) / faixaSuave);
                limpo[(y - r0 + pad) * gw + (x - c0 + pad)] = Math.round(255 * (1 - t));
            }
        }
        const chave = `S${gw}x${gh}:${fnv(limpo)}`;
        if (this.cache.has(chave)) return this.cache.get(chave);

        const png = await sharp(limpo, { raw: { width: gw, height: gh, channels: 1 } })
            .resize({ width: gw * 3, height: gh * 3 })
            .withMetadata({ density: 300 })
            .png()
            .toBuffer();
        this.ocrChamadas++;
        const { data: { text } } = await this.wSimbolo.recognize(png);
        const txt = text.trim().replace(/\s+/g, '');
        let simbolo = null;
        if (/10/.test(txt)) simbolo = 'T';
        else {
            const m = txt.match(/[2-9AKQJT]/i);
            simbolo = m ? m[0].toUpperCase() : null;
        }
        simbolo = refinarSimboloTopologico(simbolo, g);
        this.lembrar(chave, simbolo);
        return simbolo;
    }

    // ------------------------------------------------ partes da mesa

    async lerCarta(rgb, slot) {
        const simbolo = await this.lerSimbolo(rgb, slot.simbolo);
        if (!simbolo) return null;
        const forma = segmentarNaipe(rgb, slot.cor[0], slot.cor[1]);
        const porForma = forma ? classificarGlifo(forma, NAIPES, 0.145, 0.02) : null;
        const ptCor = slot.fundo || slot.cor;
        const naipe = porForma ? porForma.valor : (naipeNaRegiao(rgb, ptCor[0], ptCor[1]) || naipeNaRegiao(rgb, slot.cor[0], slot.cor[1], 8));
        return naipe ? simbolo + naipe : null;
    }

    async lerBoard(rgb) {
        const board = [];
        for (const slot of L.BOARD) {
            if (!temCartaNoSlot(media3x3(rgb, slot.presenca[0], slot.presenca[1]))) break;
            const carta = await this.lerCarta(rgb, slot);
            if (!carta) break;
            board.push(carta);
        }
        return board;
    }

    // ================================================================================================
    // [BARREIRA — NÃO MODIFICAR: CALIBRADO PARA REPLAYER]
    // Há mesa no recorte se a maioria dos pontos do feltro tem o cinza-escuro neutro do PokerStars (com pelo
    // menos 2 dos 4 cantos externos escuros
    // ================================================================================================
    mesaVisivel(rgb) {
        const am = L.FELTRO_PONTOS.map(([x, y]) => media3x3(rgb, x, y));
        const neutros = am.filter(({ r, g, b }) => {
            const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
            return mn >= 20 && mx <= 45 && mx - mn <= 8;
        });
        if (neutros.length > L.FELTRO_PONTOS.length / 2) {
            // Pelo menos 2 dos 4 cantos externos seguem escuros (preto ou bordô/azul-marinho bem escuro de temas
            // especiais como Power Path em 1 ou 2 telas), enquanto janela sólida cinza neutra (r≈g≈b>30) reprova.
            const cantos = [[10, 10], [W - 10, 10], [10, H - 10], [W - 10, H - 10]].map(([x, y]) => media3x3(rgb, x, y));
            const ehEscuro = (c) => {
                const mx = Math.max(c.r, c.g, c.b), mn = Math.min(c.r, c.g, c.b);
                return mx <= 30 || ((c.r + c.g + c.b) / 3 <= 32 && (mx - mn) >= 8);
            };
            if (cantos.filter(ehEscuro).length >= 2) return true;
        }
        const cores = am.map(hsv).filter(c => c.s >= 0.45 && c.v >= 0.07);
        if (cores.length <= L.FELTRO_PONTOS.length / 2) return false;
        const matizes = cores.map(c => c.h).sort((a, b) => a - b);
        const mediana = matizes[matizes.length >> 1];
        return cores.filter(c => distMatiz(c.h, mediana) <= 25).length > L.FELTRO_PONTOS.length / 2;
    }

    // Detecta mesa 9-max do PokerStars: no 9-max a placa do herói tem o texto à ESQUERDA (x=580..650) e o
    // avatar à direita, enquanto no 8-max o avatar fica à esquerda e o texto à DIREITA (x=720..790) — além
    // de o topo central (cadeira 4 do 8-max) ficar vazio com duas placas laterais (topo-esq e topo-dir).
    detectar9Max(rgb) {
        const contarTexto = (x0, x1, y0, y1) => {
            let n = 0;
            for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) {
                    const i = (y * W + x) * 3;
                    const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
                    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
                    if (mx >= 85 && mx - mn <= 55) n++;
                }
            }
            return n;
        };
        const centro = contarTexto(625, 755, 55, 112);
        if (centro >= 110) return false;
        const heroEsq = contarTexto(580, 650, 618, 645);
        const heroDir = contarTexto(720, 790, 618, 645);
        if (heroDir > heroEsq + 60) return false;
        // Quando os vilões do topo foldam e escurecem, o stack do próprio herói (y=648..680) segue aceso à esquerda no 9-max!
        const stackEsq = contarTexto(575, 665, 648, 682);
        const stackDir = contarTexto(725, 815, 648, 682);
        const esq = contarTexto(360, 515, 55, 118);
        const dir = contarTexto(865, 1020, 55, 118);
        return (heroEsq > heroDir + 65) || ((heroEsq + stackEsq) > (heroDir + stackDir) + 110) || (esq >= 150 && dir >= 150);
    }

    // Rótulos "N BB" soltos no feltro: segmenta linhas de texto claro (fora de placas, cartas e dos
    // rótulos de pote) e só depois passa no OCR.
    detectarRotulos(rgb, exclusoes = L.EXCLUSOES_ROTULO) {
        const z = L.FELTRO;
        const mask = new Uint8Array(z.w * z.h);
        for (let y = 0; y < z.h; y++) {
            for (let x = 0; x < z.w; x++) {
                const i = ((z.y + y) * W + (z.x + x)) * 3;
                const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
                const mn = Math.min(r, g, b), mx = Math.max(r, g, b);
                if (mn >= 120 && mx - mn <= 55) mask[y * z.w + x] = 1;
            }
        }
        for (const e of exclusoes) {
            const x0 = Math.max(0, e.x - z.x), x1 = Math.min(z.w, e.x + e.w - z.x);
            const y0 = Math.max(0, e.y - z.y), y1 = Math.min(z.h, e.y + e.h - z.y);
            for (let y = y0; y < y1; y++) mask.fill(0, y * z.w + x0, y * z.w + Math.max(x0, x1));
        }

        const glifos = componentes(mask, z.w, z.h)
            .filter(c => c.h >= 4 && c.h <= 22 && c.w <= 22 && c.area >= 3)
            .sort((a, b) => a.x0 - b.x0);

        const linhas = [];
        for (const c of glifos) {
            let alvo = null;
            for (const l of linhas) {
                const sobre = Math.min(l.y1, c.y1) - Math.max(l.y0, c.y0);
                const vao = c.x0 - l.x1;
                if (sobre >= 0.4 * Math.min(l.y1 - l.y0 + 1, c.h) && vao >= -2 && vao <= 18) { alvo = l; break; }
            }
            if (alvo) {
                alvo.x1 = Math.max(alvo.x1, c.x1);
                alvo.y0 = Math.min(alvo.y0, c.y0);
                alvo.y1 = Math.max(alvo.y1, c.y1);
                alvo.glifos.push(c);
            } else {
                linhas.push({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, glifos: [c] });
            }
        }

        // O rótulo é a sequência de glifos altos (dígitos e o "BB"). O valor impresso na ficha encostada
        // ("500", "25") é baixo e colava na linha: "500 2 BB" virava 5002. Os baixos só valem dentro da
        // faixa dos altos, que é onde fica a vírgula.
        return linhas
            .map(l => {
                const altos = l.glifos.filter(c => c.h >= 12);
                if (altos.length < 3) return null;
                const x0 = Math.min(...altos.map(c => c.x0)), x1 = Math.max(...altos.map(c => c.x1));
                const y0 = Math.min(...altos.map(c => c.y0)), y1 = Math.max(...altos.map(c => c.y1));
                const lw = x1 - x0 + 1, lh = y1 - y0 + 1;
                if (lh < 11 || lh > 22 || lw < 32 || lw > 150) return null;
                return { x: z.x + x0, y: z.y + y0, w: lw, h: lh };
            })
            .filter(Boolean);
    }

    // De quem é o rótulo "N BB": tem que estar na linha da cadeira e do lado certo das fichas, a uma distância
    // que cabe de 1 a 4 pilhas (as fichas crescem para o lado do centro e empurram o rótulo).
    donoDoRotulo(rot, assentos = L.ASSENTOS) {
        const cy = rot.y + rot.h / 2;
        let melhor = null, dMin = Infinity;
        for (const a of assentos) {
            const ap = a.aposta;
            if (Math.abs(cy - ap.y) > 14) continue;
            const d = ap.lado === 'dir' ? rot.x - ap.x : ap.x - (rot.x + rot.w);
            if (d < 20 || d > 200) continue;
            if (d < dMin) { dMin = d; melhor = a.id; }
        }
        return melhor == null ? null : { id: melhor, d: dMin };
    }

    _pixelsClaros(rgb, x0, x1, y0, y1) {
        let n = 0;
        const ya = Math.max(0, y0), yb = Math.min(H - 1, y1);
        const xa = Math.max(0, x0), xb = Math.min(W - 1, x1);
        for (let y = ya; y <= yb; y++) {
            for (let x = xa; x <= xb; x++) {
                const i = (y * W + x) * 3;
                if (Math.max(rgb[i], rgb[i + 1], rgb[i + 2]) >= 100) n++;
            }
        }
        return n;
    }

    // Potes laterais (side pots quando há jogador all-in): o PokerStars desenha 2+ pilhas lado a lado sob o board
    // (y ~ 395..450, x ~ 410..970) com os rótulos do lado de FORA das fichas (espelho das apostas das cadeiras 2 e 6).
    ehPoteLateral(rgb, rot, dono) {
        const cy = rot.y + rot.h / 2;
        if (cy < 385 || cy > 455 || rot.x < 410 || rot.x + rot.w > 970) return false;
        const y0 = Math.round(cy - 16), y1 = Math.round(cy + 16);
        const esq = this._pixelsClaros(rgb, rot.x - 42, rot.x - 5, y0, y1);
        const dir = this._pixelsClaros(rgb, rot.x + rot.w + 5, rot.x + rot.w + 42, y0, y1);
        if (!dono) return esq >= 80 || dir >= 80;
        if (dono.id === 2 && dono.d >= 90 && esq < 40 && dir >= 100) return true;
        if (dono.id === 6 && dono.d >= 90 && dir < 40 && esq >= 100) return true;
        return false;
    }

    temFichaNoCentro(rgb) {
        return this._pixelsClaros(rgb, 620, 760, 388, 425) >= 120;
    }

    async lerApostas(rgb, assentos = L.ASSENTOS, exclusoes = L.EXCLUSOES_ROTULO) {
        const rotulos = this.detectarRotulos(rgb, exclusoes);
        const valores = await Promise.all(rotulos.map(rot =>
            this.lerNumero(rgb, { x: rot.x - 5, y: rot.y - 5, w: rot.w + 10, h: rot.h + 10 }, true)));
        const porAssento = new Map();
        let poteLateral = 0;
        rotulos.forEach((rot, i) => {
            const valor = valores[i];
            if (valor == null || !(valor > 0)) return;
            const dono = this.donoDoRotulo(rot, assentos);
            if (this.ehPoteLateral(rgb, rot, dono)) {
                poteLateral += valor;
                return;
            }
            if (!dono) return;
            const atual = porAssento.get(dono.id);
            if (!atual || dono.d < atual.d) porAssento.set(dono.id, { valor, d: dono.d });
        });
        porAssento.poteLateral = Math.round(poteLateral * 100) / 100;
        return porAssento;
    }

    detectarDealer(rgb, assentos = L.ASSENTOS, exclusoes = L.EXCLUSOES_DEALER) {
        const z = L.BUSCA_DEALER;
        const maskBranco = new Uint8Array(z.w * z.h);
        const maskDourado = new Uint8Array(z.w * z.h);
        for (let y = 0; y < z.h; y++) {
            for (let x = 0; x < z.w; x++) {
                const i = ((z.y + y) * W + (z.x + x)) * 3;
                const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
                // Disco branco padrão (r,g,b > 180) ou creme/dourado do Mystery Bounty (r >= 175, g >= 150, b >= 95),
                // unido à espada vermelha central para que a espada encostada na borda nunca parta o disco em dois.
                if ((r >= 175 && g >= 150 && b >= 95 && r >= b - 15) || (r >= 165 && g < 90 && b < 90)) maskBranco[y * z.w + x] = 1;
                if (r > 175 && g > 120 && g < 200 && b < 110 && r - b > 80) maskDourado[y * z.w + x] = 1;
            }
        }
        for (const e of exclusoes) {
            const x0 = Math.max(0, e.x - z.x), x1 = Math.min(z.w, e.x + e.w - z.x);
            const y0 = Math.max(0, e.y - z.y), y1 = Math.min(z.h, e.y + e.h - z.y);
            for (let y = y0; y < y1; y++) {
                maskBranco.fill(0, y * z.w + x0, y * z.w + Math.max(x0, x1));
                maskDourado.fill(0, y * z.w + x0, y * z.w + Math.max(x0, x1));
            }
        }

        // Botão do PokerStars: disco branco/creme (41x32) com a espada vermelha no centro.
        const discos = componentes(maskBranco, z.w, z.h)
            .filter(c => c.area >= 220 && c.area <= 1600 && c.w >= 24 && c.w <= 62 && c.h >= 18 && c.h <= 52)
            .map(c => {
                let vermelho = 0, branco = 0;
                for (let y = c.y0; y <= c.y1; y++) {
                    for (let x = c.x0; x <= c.x1; x++) {
                        const i = ((z.y + y) * W + (z.x + x)) * 3;
                        const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
                        if (r >= 165 && g < 90 && b < 90) vermelho++;
                        else if (r >= 175 && g >= 150 && b >= 95 && r >= b - 15) branco++;
                    }
                }
                return { ...c, vermelho, branco };
            })
            .filter(c => c.vermelho >= 70 && c.branco >= 160)
            .sort((a, b) => b.vermelho - a.vermelho);

        let m = discos[0] || null;
        if (!m) {
            const moedas = componentes(maskDourado, z.w, z.h)
                .filter(c => c.area >= 250 && c.area <= 1600 && c.w >= 20 && c.w <= 70 && c.h >= 18 && c.h <= 70)
                .sort((a, b) => b.area - a.area);
            m = moedas[0] || null;
        }
        if (!m) return -1;

        const cx = z.x + (m.x0 + m.x1) / 2, cy = z.y + (m.y0 + m.y1) / 2;
        let dono = -1, dMin = Infinity;
        for (const a of assentos) {
            let d;
            if (a.dealer) {
                d = Math.hypot(cx - a.dealer[0], cy - a.dealer[1]);
            } else {
                const p = a.placa;
                const dx = Math.max(p.x - cx, 0, cx - (p.x + p.w));
                const dy = Math.max(p.y - cy, 0, cy - (p.y + p.h));
                d = Math.hypot(dx, dy) + 20;
            }
            if (d < dMin) { dMin = d; dono = a.id; }
        }
        return dMin <= 160 ? dono : -1;
    }

    // Barra de tempo (verde/amarela/laranja) logo abaixo da placa da cadeira que está com a vez.
    // Imunidade contra bordas coloridas de notas (verde/amarela/limão/vermelha ao redor da placa do vilão):
    //   1) Se o herói (id=0) tem barra de tempo acesa, vence sempre (herói nunca tem nota sobre si mesmo).
    //   2) Se um vilão tem borda colorida também na aresta SUPERIOR da placa (anel de nota), ignora os primeiros
    //      5 px encostados no fundo da placa (onde a borda da nota passa) e lê só a faixa da barra real abaixo.
    detectarTurno(rgb, assentos = L.ASSENTOS) {
        const medirRun = (x0, x1, y0, y1, minY) => {
            let run = 0, bestRun = 0;
            for (let x = x0; x <= x1; x++) {
                let hit = 0;
                for (let y = y0; y <= y1; y++) {
                    const i = (y * W + x) * 3;
                    const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
                    const mx = Math.max(r, g, b);
                    if (mx >= 120 && b <= 90 && mx - b >= 60) hit++;
                }
                if (hit >= minY) { run++; if (run > bestRun) bestRun = run; }
                else run = 0;
            }
            return bestRun;
        };
        let melhor = null, maxRun = 14;
        for (const a of assentos) {
            const p = a.placa;
            const x0 = Math.max(0, p.x + 30), x1 = Math.min(W - 1, p.x + p.w - 25);
            let y0 = p.y + p.h;
            const y1 = Math.min(H - 1, p.y + p.h + 13);
            if (a.id !== 0) {
                const topRun = medirRun(x0, x1, Math.max(0, p.y - 3), Math.min(H - 1, p.y + 3), 1);
                if (topRun >= 25) y0 = Math.min(y1, p.y + p.h + 5);
            }
            const bestRun = medirRun(x0, x1, y0, y1, 3);
            if (a.id === 0 && bestRun > 14) return 0;
            if (bestRun > maxRun) { maxRun = bestRun; melhor = a.id; }
        }
        return melhor;
    }

    // Quando você dá check, a linha do seu nome na placa (topo da placa 0) muda do nome branco para "Passo" em azul.
    detectarHeroiPasso(rgb, eh9Max = false) {
        const x0 = eh9Max ? 565 : 640, x1 = eh9Max ? 735 : 815;
        let azuis = 0, brancos = 0;
        for (let y = 615; y <= 646; y++) {
            for (let x = x0; x <= x1; x++) {
                const i = (y * W + x) * 3;
                const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
                if (b >= 140 && b >= r + 50 && g >= r + 20) azuis++;
                else if (r >= 140 && g >= 140 && b >= 140 && Math.abs(r - b) <= 25) brancos++;
            }
        }
        return azuis >= 40 && brancos < 30;
    }

    // Pilha de fichas desenhada na âncora de aposta da cadeira (quando a ficha já caiu na mesa e o pote já
    // somou, mas o rótulo "N BB" ainda está aparecendo ou ficou sob o cursor).
    temFichaNaFrente(rgb, assento) {
        const ap = assento.aposta;
        const x0 = Math.max(0, ap.lado === 'dir' ? ap.x - 5 : ap.x - 35);
        const x1 = Math.min(W - 1, ap.lado === 'dir' ? ap.x + 35 : ap.x + 5);
        const yMinPlaca = assento.placa.y + assento.placa.h < ap.y ? assento.placa.y + assento.placa.h + 15 : 0;
        const y0 = Math.max(0, ap.y - 14, yMinPlaca);
        const y1 = Math.min(H - 1, ap.y + 16);
        let claros = 0;
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                const i = (y * W + x) * 3;
                if (Math.max(rgb[i], rgb[i + 1], rgb[i + 2]) >= 110) claros++;
            }
        }
        return claros >= 95;
    }

    // ================================================================================================
    // [BARREIRA — NÃO MODIFICAR: DETECÇÃO DE CADEIRA OCUPADA E CARTAS NA MÃO]
    // Calibrado nos prints reais (1 tela e 2 telas a 50%, incluindo subamostragem NV12 4:2:0 do stream):
    // pega stacks brancos, cinzas, verdes, vermelhos, esmaecidos no fold (em 2 telas o verde esmaecido
    // cai abaixo de 90 no stream NV12, mas fica >= 75 e o nome cinza neutro acima do stack mantém > 100),
    // placas ativas amarelas/brancas e "Ausente"/"Desconectado", enquanto cadeiras vazias ficam no fundo
    // escuro (stack <= 14 px, nome = 0 px). Não volte a exigir cor neutra (mx - mn).
    // ================================================================================================
    ocupado(rgb, assento) {
        if (assento.id === 0) return true;
        const s = assento.stack, pl = assento.placa;
        let textoNome = 0;
        const ny0 = Math.max(0, pl.y + 4), ny1 = Math.min(H, s.y);
        for (let y = ny0; y < ny1; y++) {
            for (let x = s.x; x < s.x + s.w; x++) {
                const i = (y * W + x) * 3;
                if (Math.max(rgb[i], rgb[i + 1], rgb[i + 2]) >= 75) textoNome++;
            }
        }
        if (textoNome >= 45) return true;
        if (textoNome < 20) return false; // aro colorido/claro passando pela caixa de stack em cadeira vazia (Power Path / Bounty)
        let textoStack = 0;
        for (let y = s.y; y < s.y + s.h; y++) {
            for (let x = s.x; x < s.x + s.w; x++) {
                const i = (y * W + x) * 3;
                if (Math.max(rgb[i], rgb[i + 1], rgb[i + 2]) >= 75) textoStack++;
            }
        }
        return textoStack >= 45;
    }

    naMao(rgb, assento) {
        if (!assento.cartas) return false;
        return assento.cartas.every(([x, y]) => ehVersoCarta(media3x3(rgb, x, y)));
    }

    // ------------------------------------------------ quadro inteiro

    async ler(rgb) {
        await this.iniciar();
        if (!this.mesaVisivel(rgb)) return null;

        const eh9Max = this.detectar9Max(rgb);
        const layoutAssentos = eh9Max ? ASSENTOS_9MAX : L.ASSENTOS;
        const excRotulo = eh9Max ? EXCLUSOES_ROTULO_9MAX : L.EXCLUSOES_ROTULO;
        const excDealer = eh9Max ? EXCLUSOES_DEALER_9MAX : L.EXCLUSOES_DEALER;
        const heroStackRect = layoutAssentos[0].stack;

        const heroi = [];
        for (const slot of L.HEROI_CARTAS) {
            const c = await this.lerCarta(rgb, slot);
            if (c) heroi.push(c);
        }
        // Duas cartas idênticas na mão é fisicamente impossível num baralho de 52 cartas (frame em transição/borrão).
        if (heroi.length < 2 || heroi[0] === heroi[1]) heroi.length = 0;

        let [boardBruto, pote, poteCentro, heroiStack, apostas] = await Promise.all([
            this.lerBoard(rgb),
            this.lerNumero(rgb, L.POTE_TOTAL, false),
            this.lerNumero(rgb, L.POTE_CENTRO, true),
            this.lerNumero(rgb, heroStackRect, true),
            this.lerApostas(rgb, layoutAssentos, excRotulo)
        ]);
        // Impede carta duplicada no board (ou repetindo carta da mão do herói) por artefato de transição.
        const vistas = new Set(heroi);
        const board = [];
        for (const c of boardBruto) {
            if (vistas.has(c)) break;
            vistas.add(c);
            board.push(c);
        }
        if (apostas.poteLateral > 0) {
            poteCentro = Math.round(((poteCentro || 0) + apostas.poteLateral) * 100) / 100;
        }
        // Você all-in: a sua placa diz "All In" no lugar do número. Mesma regra das cadeiras dos vilões (abaixo): só o
        // texto da placa marca o all-in; número que não leu por outro motivo segue null.
        if (heroiStack == null && heroi.length === 2 && /all/i.test(await this.lerTexto(rgb, heroStackRect))) heroiStack = 0;
        const rua = ['PREFLOP', null, null, 'FLOP', 'TURN', 'RIVER'][board.length] || null;
        const dealer = this.detectarDealer(rgb, layoutAssentos, excDealer);
        let turno = this.detectarTurno(rgb, layoutAssentos);
        const heroiPasso = heroi.length === 2 && this.detectarHeroiPasso(rgb, eh9Max);

        const assentos = layoutAssentos.map(a => {
            const ap = apostas.get(a.id);
            const ocupado = !!(ap && ap.valor > 0) || this.ocupado(rgb, a);
            const naMao = a.id === 0 ? heroi.length === 2 : (ocupado && this.naMao(rgb, a));
            return { id: a.id, ocupado, naMao, aposta: ap ? ap.valor : 0, stack: a.id === 0 ? heroiStack : null };
        });

        // [BARREIRA — NÃO MODIFICAR]: só marca stack = 0 (all-in) quando o texto da placa realmente diz "All In".
        // Jogador "Ausente" ou "Desconectado" no blind também retorna lerNumero = null, mas NÃO está all-in.
        // Lê o stack de todo vilão com cartas, não só o de quem tem aposta na frente: o stack efetivo (estado-mao.js)
        // conta também quem ainda vai falar. Placa parada cai no cache do OCR; só número novo custa leitura.
        await Promise.all(assentos.filter(a => a.id !== 0 && a.naMao).map(async (a) => {
            const rect = layoutAssentos[a.id].stack;
            a.stack = await this.lerNumero(rgb, rect, true);
            if (a.stack == null && /all/i.test(await this.lerTexto(rgb, rect))) a.stack = 0;
        }));
        // Cadeira que já largou ou já está all-in nunca está pensando (pilha alta de fichas coloridas sob a placa 4).
        if (turno != null && (!assentos[turno].naMao || assentos[turno].stack === 0)) turno = null;

        let consistente = null;
        if (pote != null) {
            const somar = () => (poteCentro || 0) + assentos.reduce((s, a) => s + a.aposta, 0);
            // O PokerStars arredonda cada BB exibido para 3 algarismos significativos (±0,005 abaixo de 10;
            // ±0,05 entre 10 e 99,9; ±0,5 a partir de 100). Ex.: 0,96 + 0,5 + 1 + 23,5 = 25,96 vs Pote 25,9.
            const erroArred = (v) => v >= 100 ? 0.51 : v >= 10 ? 0.055 : 0.01;
            const tolPote = () => {
                let tol = erroArred(pote);
                if (poteCentro > 0) tol += erroArred(poteCentro);
                for (const a of assentos) if (a.aposta > 0) tol += erroArred(a.aposta);
                return Math.max(0.06, tol);
            };
            consistente = Math.abs(pote - somar()) <= tolPote();
            if (!consistente) {
                // Vírgula perdida no OCR (59,4 -> 594, 3,43 -> 343 ou 2,7 -> 27): testa cada parcela — inclusive o
                // próprio `pote` ("Pote: 3,43 BB" em fonte menor nas 3–4 mesas a 50%!) — dividida por 10 ou 100.
                const parcelas = assentos.filter(a => a.aposta >= 1).map(a => ({ tipo: 'aposta', valor: a.aposta, aplicar: (v) => { a.aposta = v; } }));
                if (poteCentro >= 1) parcelas.push({ tipo: 'centro', valor: poteCentro, aplicar: (v) => { poteCentro = v; } });
                const consertos = [];
                for (const p of parcelas) {
                    for (const div of [10, 100]) {
                        const novo = p.valor / div;
                        const tol = Math.max(0.06, tolPote() - erroArred(p.valor) + erroArred(novo));
                        if (Math.abs(pote - (somar() - p.valor + novo)) <= tol) consertos.push({ aplicar: () => p.aplicar(Math.round(novo * 100) / 100) });
                    }
                }
                // Quando as fichas na mesa (centro + apostas) fecharam certas e só o rótulo "Pote: N BB" perdeu a vírgula
                if (pote >= 5 && somar() > 0) {
                    for (const div of [10, 100]) {
                        const novoPote = pote / div;
                        const tol = Math.max(0.06, tolPote() - erroArred(pote) + erroArred(novoPote));
                        if (Math.abs(novoPote - somar()) <= tol) {
                            consertos.push({ aplicar: () => { pote = Math.round(novoPote * 100) / 100; } });
                        }
                    }
                }
                if (consertos.length === 1) {
                    consertos[0].aplicar();
                    consistente = true;
                } else if (!consertos.length && pote >= 10 && parcelas.length >= 1) {
                    // Dupla perda simultânea de vírgula em 50% (ex.: "Pote: 4,93 BB" -> 493 e "2,3 BB" -> 23, ou "Pote: 8,03" -> 803 e centro -> 803):
                    // exige solução ÚNICA exata dentro da tolerância quando `pote` e exatamente 1 parcela perderam a vírgula juntos.
                    const duplos = [];
                    for (const divP of [10, 100]) {
                        const novoPote = pote / divP;
                        if (novoPote < 0.5) continue;
                        for (const p of parcelas) {
                            // Só corrige ambos se houver pelo menos outra parcela âncora > 0 OU se o valor sem vírgula exceder o stack plausível
                            const temAncora = (somar() - p.valor) > 0.25 || p.valor >= 100;
                            if (!temAncora) continue;
                            for (const divA of [10, 100]) {
                                const novoA = p.valor / divA;
                                const novaSoma = somar() - p.valor + novoA;
                                const tol = Math.max(0.06, erroArred(novoPote) + erroArred(novoA) + 0.02);
                                if (Math.abs(novoPote - novaSoma) <= tol) {
                                    duplos.push({
                                        aplicar: () => {
                                            pote = Math.round(novoPote * 100) / 100;
                                            p.aplicar(Math.round(novoA * 100) / 100);
                                        }
                                    });
                                }
                            }
                        }
                    }
                    if (duplos.length === 1) {
                        duplos[0].aplicar();
                        consistente = true;
                    }
                }
            }
            if (!consistente) {
                // Ficha já na mesa e somada ao pote antes de o rótulo "N BB" aparecer (ou com o rótulo coberto): se há
                // exatamente uma cadeira sem aposta lida mas com pilha de fichas na frente, a diferença do pote é dela.
                const falta = Math.round((pote - somar()) * 100) / 100;
                if (falta > tolPote()) {
                    const comFicha = assentos.filter(a => a.ocupado && a.aposta === 0 && this.temFichaNaFrente(rgb, layoutAssentos[a.id]));
                    const comFichaNaMao = comFicha.filter(a => a.naMao);
                    const alvoFicha = comFichaNaMao.length === 1 ? comFichaNaMao : comFicha;
                    if (alvoFicha.length === 1) {
                        const naoAllin = alvoFicha[0].stack != null && alvoFicha[0].stack > 0;
                        // Trava anti-explosão em 3–4 mesas: se "Pote: 4,77 BB" perdeu a vírgula (477) e o rótulo da aposta
                        // falhou (0), `falta` viraria ~474 BB e forjaria VS ALL-IN falso em vilão que ainda tem stack > 0.
                        if (!naoAllin || falta <= Math.max(30, somar() * 5)) {
                            alvoFicha[0].aposta = falta;
                            consistente = true;
                        }
                    } else if (comFicha.length === 0 && poteCentro == null && rua === 'PREFLOP' && falta <= 2.5 && this.temFichaNoCentro(rgb)) {
                        // Rótulo do ante no centro ilegível/coberto (ex.: 0,7 BB sob marca d'água ou deslocamento leve)
                        // sem nenhuma cadeira com ficha não lida: a diferença fecha exatamente o pote central do ante.
                        poteCentro = falta;
                        consistente = true;
                    }
                }
            }
        } else if ((poteCentro || 0) > 0 || assentos.some(a => a.aposta > 0)) {
            // Sempre que há fichas na mesa o PokerStars exibe "Pote: N BB": se `pote` veio null, o rótulo falhou/estava
            // coberto neste frame. Marca `consistente = false` para nunca registrar níveis fantasmas (vs_5Bet / VS ALL-IN)!
            consistente = false;
        }

        return { heroi, board, rua, pote, poteCentro, heroiStack, dealer, turno, heroiPasso, assentos, consistente };
    }
}

module.exports = {
    LeitorMesa, quadroDeImagem, quadroDePixels, naipePorCor, lerNumeroDoTexto,
    segmentarGlifo, gradeDoGlifo, distanciaGlifo, classificarGlifo, segmentarNaipe,
    ASSENTOS_9MAX, guias9Max, W, H
};
