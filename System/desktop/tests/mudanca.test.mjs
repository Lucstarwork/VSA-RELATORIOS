// Detecção de mudança da janela de captura (electron/leitor/mudanca.js) com miniaturas dos prints reais.
// A janela de captura gera a miniatura no Chromium (drawImage com imageSmoothingQuality 'high'); aqui a
// redução é do sharp, que também faz média de área. Os limiares têm folga larga: ação isolada 30+ células,
// mesma cena 0.
// Roda: node --test tests/mudanca.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { VigiaMudanca, SIG_W, SIG_H } = require('../electron/leitor/mudanca.js');

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, 'fixtures', 'captura');
const TEM_EXEMPLES = fs.existsSync(path.join(DIR, 'exemple19.png'));
const TEM_MAOS = fs.existsSync(path.join(DIR, 'MAO_K_3.png')) && fs.existsSync(path.join(DIR, 'MAO_K_5.png'));
const TEM_CAPTURAS = TEM_EXEMPLES || TEM_MAOS;
const ARQ_BASE = TEM_EXEMPLES ? 'exemple19.png' : 'MAO_K_3.png';
const ARQ_ACAO = TEM_EXEMPLES ? 'exemple20.png' : 'MAO_K_5.png';
const AREA = { left: 216, top: 63, width: 1482, height: 762 };  // área da Mira nesses prints

async function miniatura(img) {
    const { data } = await sharp(img).ensureAlpha().extract(AREA).resize(SIG_W, SIG_H, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
    return new Uint8ClampedArray(data);
}

// O quadro A com só as regiões de B coladas: uma ação isolada entre dois quadros.
async function colar(arqA, arqB, regioes) {
    const b = sharp(path.join(DIR, arqB));
    const pedacos = await Promise.all(regioes.map(async ([left, top, width, height]) => ({
        input: await b.clone().extract({ left, top, width, height }).png().toBuffer(), left, top
    })));
    return sharp(path.join(DIR, arqA)).composite(pedacos).png().toBuffer();
}

const ACOES = TEM_EXEMPLES ? [
    ['open do UTG1 (fichas + "Aumento" na placa)', 'exemple19.png', 'exemple20.png', [[1185, 455, 190, 60], [1365, 390, 300, 95]]],
    ['call do LJ (fichas + rótulo)', 'exemple19.png', 'exemple20.png', [[1080, 520, 190, 65]]],
    ['aposta no flop do cima-dir', 'exemple3.png', 'exemple4.png', [[1050, 260, 290, 60]]]
] : [
    ['aposta de 3,1 BB do UTG1 no turn (fichas + placa + pote)', 'MAO_K_3.png', 'MAO_K_5.png', [[240, 360, 420, 120], [750, 180, 380, 65]]],
    ['raise de 10 BB do CO no turn (fichas + rótulo)', 'MAO_K_3.png', 'MAO_K_5.png', [[1050, 220, 340, 100]]]
];

for (const [nome, a, b, regioes] of ACOES) {
    test(`ação isolada é mudança: ${nome}`, { skip: !TEM_CAPTURAS }, async () => {
        const v = new VigiaMudanca();
        const antes = await miniatura(path.join(DIR, a));
        const depois = await miniatura(await colar(a, b, regioes));
        v.amostra(antes);
        assert.equal(v.amostra(antes), false, 'mesa parada não mexe');
        v.marcarEnviada(antes);
        assert.equal(v.amostra(depois), true, 'a ação faz a imagem mexer');
        assert.equal(v.amostra(depois), false, 'e assenta na amostra seguinte');
        assert.equal(v.novaDesdeEnvio(depois), true, 'é outra mesa: vai para o leitor');
        assert.ok(v.contar(antes, depois) >= 20, `células alteradas: ${v.contar(antes, depois)}`);
    });
}

test('mesma cena em dois prints de sessões diferentes não é mudança', { skip: !TEM_EXEMPLES }, async () => {
    const v = new VigiaMudanca();
    const a = await miniatura(path.join(DIR, 'exemple20.png'));
    const b = await miniatura(path.join(DIR, 'exemple24.png'));
    assert.equal(v.contar(a, b), 0);
    v.marcarEnviada(a);
    assert.equal(v.novaDesdeEnvio(b), false);
});

test('animação contínua num canto para de segurar a leitura, e a ficha que chega depois ainda conta', { skip: !TEM_CAPTURAS }, async () => {
    const v = new VigiaMudanca();
    const base = await miniatura(path.join(DIR, ARQ_BASE));
    // Um bloco de 6x6 células que pisca a cada amostra (um anel de tempo, um brilho).
    const piscando = (liga) => {
        const s = new Uint8ClampedArray(base);
        for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) {
            const i = (y * SIG_W + x) * 4;
            s[i] = s[i + 1] = s[i + 2] = liga ? 255 : 0;
        }
        return s;
    };
    let mexendo = [];
    for (let k = 0; k < 8; k++) mexendo.push(v.amostra(piscando(k % 2)));
    assert.deepEqual(mexendo.slice(0, 2), [true, true], 'no começo a animação conta como mexendo');
    assert.equal(mexendo[mexendo.length - 1], false, 'depois de algumas amostras ela fica de fora');
    v.marcarEnviada(piscando(0));
    assert.equal(v.novaDesdeEnvio(piscando(1)), false, 'o pisca sozinho não manda quadro novo');

    // Com o canto ainda piscando, chega a aposta na mesa: isso é mudança.
    const regiao = TEM_EXEMPLES ? [[1080, 520, 190, 65]] : [[1050, 220, 340, 100]];
    const comAposta = await miniatura(await colar(ARQ_BASE, ARQ_ACAO, regiao));
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) {
        const i = (y * SIG_W + x) * 4;
        comAposta[i] = comAposta[i + 1] = comAposta[i + 2] = 255;
    }
    assert.equal(v.novaDesdeEnvio(comAposta), true);
});

test('releitura de segurança: uma célula diferente basta quando o mínimo é 1', { skip: !TEM_CAPTURAS }, async () => {
    const v = new VigiaMudanca();
    const a = await miniatura(path.join(DIR, ARQ_BASE));
    const b = new Uint8ClampedArray(a);
    b[(40 * SIG_W + 80) * 4] = a[(40 * SIG_W + 80) * 4] > 128 ? 0 : 255;
    v.marcarEnviada(a);
    assert.equal(v.novaDesdeEnvio(b), false);
    assert.equal(v.novaDesdeEnvio(b, 1), true);
    assert.equal(v.novaDesdeEnvio(a, 1), false, 'quadro idêntico não sai nem na releitura');
});
