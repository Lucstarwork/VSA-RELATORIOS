// Detecção da mesa na tela (electron/leitor/detectar-mesa.js) nos prints reais do PokerStars (8-max,
// 1920x1032) e em telas montadas com a mesa em outra escala, posição e cor de feltro.
// Roda: node --test tests/detectar-mesa.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { detectarMesa, detectarMesas } = require('../electron/leitor/detectar-mesa.js');
const { LeitorMesa, quadroDeImagem } = require('../electron/leitor/leitor-mesa.js');
const { EstadoMao } = require('../electron/leitor/estado-mao.js');

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const CAPTURA = path.join(__dirname, 'fixtures', 'captura');
const TELA = path.join(__dirname, 'fixtures', 'tela');

// Recorte do quadro canônico 1380x710 nos prints de 1920x1032 (escala 1,073). Os prints foram tirados à
// mão e a janela do replayer anda 1-5 px entre eles. As capturas de 1920x1080 (MAO11, MAO22, MAO2222...)
// na mesma pasta são prints da janela do próprio fckGTO e não têm mesa.
const REF = { x: 218, y: 63, width: 1480, height: 762 };
const ARQS = fs.existsSync(CAPTURA) ? fs.readdirSync(CAPTURA).filter(f => f.endsWith('.png')).map(f => path.join(CAPTURA, f)) : [];
const TEM_CAPTURAS = ARQS.length > 0;

let leitor;
before(() => { leitor = new LeitorMesa({ cacheDir: path.join(__dirname, '..') }); });
after(async () => { if (leitor) await leitor.encerrar(); });

async function pixels(buf) {
    const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data, w: info.width, h: info.height };
}

function perto(r, e, tol) {
    for (const k of ['x', 'y', 'width', 'height']) {
        assert.ok(Math.abs(r[k] - e[k]) <= tol, `${k}: ${r[k].toFixed(1)} longe de ${e[k].toFixed(1)} (tolerância ${tol})`);
    }
}

async function lerRecorte(tela, r) {
    const recorte = await sharp(tela).extract({
        left: Math.round(r.x), top: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height)
    }).png().toBuffer();
    return leitor.ler(await quadroDeImagem(recorte));
}

test('acha a mesa nos prints reais do PokerStars (1920x1032)', { skip: !TEM_CAPTURAS }, async () => {
    let vistos = 0;
    for (const arq of ARQS) {
        const { data, w, h } = await pixels(arq);
        if (h !== 1032) continue;
        vistos++;
        const d = detectarMesa(data, w, h, 'rgb');
        assert.ok(d && d.elipse, `${path.basename(arq)}: não achou a elipse da mesa`);
        perto(d.rect, REF, 6);
    }
    assert.ok(vistos >= 17);
});

const FONTE_ESCALA = ['MAO_A_1.png', 'exemple16.png'].map(f => path.join(CAPTURA, f)).find(p => fs.existsSync(p));
const CASOS = [
    { nome: 'mesa a 75% no meio da tela', esc: 0.75, ox: 200, oy: 150 },
    { nome: 'mesa a 50% (metade da tela)', esc: 0.5, ox: 10, oy: 120 },
    { nome: 'mesa a 120% (zoom)', esc: 1.2, ox: -180, oy: -40 }
];
for (const c of CASOS) {
    test(`escala: ${c.nome} — acha e lê a mesa inteira`, { skip: !FONTE_ESCALA }, async () => {
        const m = await sharp(FONTE_ESCALA).metadata();
        const esc = await sharp(FONTE_ESCALA).removeAlpha().resize(Math.round(m.width * c.esc), Math.round(m.height * c.esc)).png().toBuffer();
        const tela = c.esc <= 1
            ? await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#050505' } })
                .composite([{ input: esc, left: c.ox, top: c.oy }]).png().toBuffer()
            : await sharp(esc).extract({ left: -c.ox, top: -c.oy, width: 1920, height: 1080 }).png().toBuffer();
        const { data, w, h } = await pixels(tela);
        const d = detectarMesa(data, w, h, 'rgb');
        assert.ok(d, 'não achou');
        perto(d.rect, { x: REF.x * c.esc + c.ox, y: REF.y * c.esc + c.oy, width: REF.width * c.esc, height: REF.height * c.esc }, 6);
        const s = await lerRecorte(tela, d.rect);
        assert.ok(s, 'leitura nula no recorte detectado');
        assert.deepEqual(s.heroi, path.basename(FONTE_ESCALA) === 'MAO_A_1.png' ? ['8P', '2E'] : ['8P', '3P']);
        assert.equal(s.dealer, 0);
        assert.equal(s.consistente, true);
    });
}

test('não confunde a tela do fckGTO com mesa', async () => {
    const telas = [];
    if (fs.existsSync(path.join(TELA, 'fckgto-app.png'))) telas.push(path.join(TELA, 'fckgto-app.png'));
    for (const arq of ARQS) {
        const m = await sharp(arq).metadata();
        if (m.height === 1080) telas.push(arq);
    }
    for (const arq of telas) {
        const { data, w, h } = await pixels(arq);
        assert.equal(detectarMesa(data, w, h, 'rgb'), null, path.basename(arq));
    }
});

async function recolorir(arq, troca) {
    const { data, info } = await sharp(arq).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    for (let i = 0; i < data.length; i += 3) troca(data, i, info.width);
    return sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toBuffer();
}

const FONTE_VERDE = ['MAO_B_5.png', 'exemple22.png'].map(f => path.join(CAPTURA, f)).find(p => fs.existsSync(p));
test('feltro verde (tema clássico) e paus recolorido: acha a mesa e lê o naipe pela forma branca', { skip: !FONTE_VERDE }, async () => {
    // Elipse do feltro (quadro em 217,63 com escala 1,073): centro (958, 458), semi-eixos 492 x 226.
    const tela = await recolorir(FONTE_VERDE, (d, i, largura) => {
        const idx = i / 3, x = idx % largura, y = (idx - x) / largura;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const noFeltro = Math.hypot((x - 958) / 492, (y - 458) / 226) <= 1.02;
        if (noFeltro && mn >= 17 && mx <= 40 && mx - mn <= 6) {
            d[i] = 10; d[i + 1] = Math.min(255, g * 3); d[i + 2] = 15;
        } else if (g > 125 && r < 95 && g > b + 15) {
            d[i] = 119; d[i + 1] = 152; d[i + 2] = 202;
        }
    });
    const { data, w, h } = await pixels(tela);
    const d = detectarMesa(data, w, h, 'rgb');
    assert.ok(d, 'não achou a mesa de feltro verde');
    perto(d.rect, REF, 6);
    const s = await lerRecorte(tela, d.rect);
    assert.deepEqual(s.board, path.basename(FONTE_VERDE) === 'MAO_B_5.png' ? ['6E', 'TE', '8P', 'JO', 'QC'] : ['QC', '3P', 'KO', '8O', 'TP']);
});

const FONTE_ESQ = ['MAO_A_1.png', 'MAO1.png'].map(f => path.join(CAPTURA, f)).find(p => fs.existsSync(p));
const FONTE_DIR = ['MAO_D_1.png', 'MAO4.png'].map(f => path.join(CAPTURA, f)).find(p => fs.existsSync(p));
test('2 mesas lado a lado a 50% na mesma tela (1920x1080): acha e lê as duas com posições exatas', { skip: !(FONTE_ESQ && FONTE_DIR) }, async () => {
    const esc = 0.5;
    const m1 = await sharp(FONTE_ESQ).metadata();
    const esq = await sharp(FONTE_ESQ).removeAlpha().resize(Math.round(m1.width * esc), Math.round(m1.height * esc)).png().toBuffer();
    const dir = await sharp(FONTE_DIR).removeAlpha().resize(Math.round(m1.width * esc), Math.round(m1.height * esc)).png().toBuffer();
    const tela = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#050505' } })
        .composite([
            { input: esq, left: 0, top: 120 },
            { input: dir, left: 960, top: 120 }
        ])
        .removeAlpha()
        .png()
        .toBuffer();

    const { data, w, h } = await pixels(tela);
    const mesas = detectarMesas(data, w, h, 'rgb').sort((a, b) => a.rect.x - b.rect.x);
    assert.equal(mesas.length, 2, 'deveria achar as 2 mesas lado a lado');
    perto(mesas[0].rect, { x: REF.x * esc, y: REF.y * esc + 120, width: REF.width * esc, height: REF.height * esc }, 6);
    perto(mesas[1].rect, { x: REF.x * esc + 960, y: REF.y * esc + 120, width: REF.width * esc, height: REF.height * esc }, 6);

    const s1 = await lerRecorte(tela, mesas[0].rect);
    const d1 = new EstadoMao().atualizar(s1);
    assert.deepEqual(s1.heroi, ['8P', '2E']);
    assert.equal(d1.heroiPos, 'BTN');
    assert.equal(s1.consistente, true);

    const s2 = await lerRecorte(tela, mesas[1].rect);
    const d2 = new EstadoMao().atualizar(s2);
    assert.deepEqual(s2.heroi, ['KE', '8E']);
    assert.equal(d2.heroiPos, 'BB');
    assert.deepEqual(d2.pre, { acao: 'Squeeze_Opp', vilao: 'UTG1', qtd: 2, callers: ['CO'], bet: 2, heroBet: 0 });
    assert.equal(s2.consistente, true);
});

test('prints reais com 2 telas lado a lado (MAO_N_1 e MAO_O_1, mesa padrão + Mystery Bounty): acha e lê as duas mesas', { skip: !fs.existsSync(path.join(CAPTURA, 'MAO_N_1.png')) }, async () => {
    const nBuf = fs.readFileSync(path.join(CAPTURA, 'MAO_N_1.png'));
    const nPx = await pixels(nBuf);
    const nMesas = detectarMesas(nPx.data, nPx.w, nPx.h, 'rgb').sort((a, b) => a.rect.x - b.rect.x);
    assert.equal(nMesas.length, 2, 'MAO_N_1 deve achar 2 mesas');
    perto(nMesas[0].rect, { x: 1, y: 58, width: 951, height: 490 }, 6);
    perto(nMesas[1].rect, { x: 961, y: 58, width: 952, height: 490 }, 6);

    const ns0 = await lerRecorte(nBuf, nMesas[0].rect);
    const nd0 = new EstadoMao().atualizar(ns0);
    assert.deepEqual(ns0.heroi, ['KO', '8P']);
    assert.equal(nd0.heroiPos, 'CO');
    assert.equal(nd0.vez, false);
    assert.equal(nd0.stackEfetivo, 9.75);

    const ns1 = await lerRecorte(nBuf, nMesas[1].rect);
    const nd1 = new EstadoMao().atualizar(ns1);
    assert.deepEqual(ns1.heroi, ['9C', '6P']);
    assert.equal(nd1.heroiPos, 'LJ');
    assert.deepEqual(nd1.pre, { acao: 'vs_Raise_and_3Bet', vilao: 'UTG1', qtd: 2, callers: ['UTG'], bet: 9.69, heroBet: 0, allin: true });
    assert.equal(nd1.vez, true);
    assert.equal(nd1.stackEfetivo, 10.3);

    const oBuf = fs.readFileSync(path.join(CAPTURA, 'MAO_O_1.png'));
    const oPx = await pixels(oBuf);
    const oMesas = detectarMesas(oPx.data, oPx.w, oPx.h, 'rgb').sort((a, b) => a.rect.x - b.rect.x);
    assert.equal(oMesas.length, 2, 'MAO_O_1 deve achar 2 mesas');
    perto(oMesas[0].rect, { x: 1, y: 58, width: 951, height: 490 }, 6);
    perto(oMesas[1].rect, { x: 961, y: 58, width: 952, height: 490 }, 6);

    const os0 = await lerRecorte(oBuf, oMesas[0].rect);
    const od0 = new EstadoMao().atualizar(os0);
    assert.deepEqual(os0.heroi, ['JC', '6O']);
    assert.deepEqual(os0.board, ['6E', '9C', 'TC']);
    assert.equal(od0.heroiPos, 'BB');
    assert.equal(od0.vez, false);
    assert.equal(od0.jaAgiu, true);

    const os1 = await lerRecorte(oBuf, oMesas[1].rect);
    assert.deepEqual(os1.heroi, []);
    assert.equal(os1.dealer, 0);
    assert.equal(os1.consistente, true);

    for (const [arq, esp] of [
        ['MAO_P_1.png', 2], ['MAO_R_1.png', 2], ['MAO_S_1.png', 2], ['MAO_T_1.png', 2],
        ['MAO_U_1.png', 1], ['MAO_V_1.png', 1], ['MAO_W_1.png', 1], ['MAO_X_1.png', 1],
        ['MAO_Y_1.png', 1], ['MAO_Z_1.png', 2], ['MAO_AA_1.png', 2], ['MAO_AB_1.png', 2], ['MAO_AC_1.png', 1],
        ['MAO_AD_1.png', 2], ['MAO_AE_1.png', 2], ['MAO_AF2.png', 2], ['MAO_AG2.png', 1], ['MAO_AH_2.png', 1], ['MAO_AI_2.png', 1]
    ]) {
        const p = path.join(CAPTURA, arq);
        if (!fs.existsSync(p)) continue;
        const px = await pixels(fs.readFileSync(p));
        const ms = detectarMesas(px.data, px.w, px.h, 'rgb').sort((a, b) => a.rect.x - b.rect.x);
        assert.equal(ms.length, esp, `${arq} deve achar ${esp} mesa(s)`);
        if (['MAO_Y_1.png', 'MAO_AC_1.png', 'MAO_AG2.png', 'MAO_AH_2.png', 'MAO_AI_2.png'].includes(arq)) perto(ms[0].rect, REF, 6);
        if (['MAO_Z_1.png', 'MAO_AA_1.png', 'MAO_AB_1.png', 'MAO_AD_1.png', 'MAO_AE_1.png', 'MAO_AF2.png'].includes(arq)) {
            perto(ms[0].rect, { x: 2, y: 58, width: 953, height: 491 }, 6);
            perto(ms[1].rect, { x: 962, y: 58, width: 953, height: 491 }, 6);
        }
    }
});

const FONTES_4 = ['MAO_A_1.png', 'MAO_D_1.png', 'MAO_AJ_2.png', 'MAO_AK_1.png'].map(f => path.join(CAPTURA, f));
test('4 mesas simultâneas em grade 2x2 (1920x1032, 50% cada): detecta as 4 e lê todas com 100% de precisão', { skip: !FONTES_4.every(p => fs.existsSync(p)) }, async () => {
    const esc = 0.5;
    const quadros = await Promise.all(FONTES_4.map(async (p) => {
        const m = await sharp(p).metadata();
        return sharp(p).removeAlpha().resize(Math.round(m.width * esc), Math.round(m.height * esc)).png().toBuffer();
    }));
    const tela = await sharp({ create: { width: 1920, height: 1032, channels: 3, background: '#050505' } })
        .composite([
            { input: quadros[0], left: 0, top: 0 },
            { input: quadros[1], left: 960, top: 0 },
            { input: quadros[2], left: 0, top: 516 },
            { input: quadros[3], left: 960, top: 516 }
        ])
        .removeAlpha()
        .png()
        .toBuffer();

    const { data, w, h } = await pixels(tela);
    const mesas = detectarMesas(data, w, h, 'rgb').sort((a, b) => {
        const dy = (a.rect.y + a.rect.height / 2) - (b.rect.y + b.rect.height / 2);
        return Math.abs(dy) > 150 ? dy : a.rect.x - b.rect.x;
    });
    assert.equal(mesas.length, 4, 'deveria detectar todas as 4 mesas na grade 2x2');

    const esperadas = [
        { heroi: ['8P', '2E'], pos: 'BTN', pre: null },
        { heroi: ['KE', '8E'], pos: 'BB', pre: { acao: 'Squeeze_Opp', vilao: 'UTG1', qtd: 2, callers: ['CO'], bet: 2, heroBet: 0 } },
        { heroi: ['AE', '3C'], pos: 'SB', pre: { acao: 'vs_All-in', vilao: 'BB', qtd: 2, callers: ['HJ'], bet: 13.3, heroBet: 0, allin: true } },
        { heroi: ['6O', '3E'], pos: 'BB', pre: { acao: 'vs_Raise_and_3Bet', vilao: 'CO', qtd: 3, callers: ['LJ', 'HJ'], bet: 6.03, heroBet: 0 } }
    ];
    for (let i = 0; i < 4; i++) {
        const s = await lerRecorte(tela, mesas[i].rect);
        const d = new EstadoMao().atualizar(s);
        assert.equal(s.consistente, true, `mesa ${i + 1} deve fechar consistente`);
        assert.deepEqual(s.heroi, esperadas[i].heroi, `mesa ${i + 1} cartas do herói`);
        assert.equal(d.heroiPos, esperadas[i].pos, `mesa ${i + 1} posição`);
        if (esperadas[i].pre) assert.deepEqual(d.pre, esperadas[i].pre, `mesa ${i + 1} pré-flop`);
    }
});
