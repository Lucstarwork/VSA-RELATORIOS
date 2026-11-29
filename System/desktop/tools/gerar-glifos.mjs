// Gera electron/leitor/glifos-opengto.json: o gabarito do valor (A K Q J 10 9..2) e do naipe das cartas,
// tirado dos frames reais do PokerStars em tests/fixtures/captura, com as cartas conferidas à mão em cada frame.
// Mede o leave-one-out (amostra contra as de OUTROS slots/frames) para calibrar os limiares do leitor-mesa.js.
//
// Roda: node tools/gerar-glifos.mjs   (depois de pôr frames novos rotulados na lista ROTULOS)
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const L = require('../electron/leitor/layout-opengto.js');
const { detectarMesas } = require('../electron/leitor/detectar-mesa.js');
const { quadroDeImagem, segmentarGlifo, gradeDoGlifo, distanciaGlifo, segmentarNaipe } = require('../electron/leitor/leitor-mesa.js');

const RAIZ = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const DIR = path.join(RAIZ, 'tests', 'fixtures', 'captura');
const nome = (i) => typeof i === 'number' ? `exemple${i}.png` : i;

// Carta = valor + naipe (E espadas, C copas, P paus, O ouros). Prints 8-max (1 tela e 2 telas lado a lado).
const ROTULOS = [
    { i: 1,  heroi: ['8C', 'AP'], board: [] },
    { i: 3,  heroi: [],           board: ['JC', '5E', 'KC'] },
    { i: 5,  heroi: [],           board: ['JC', '5E', 'KC', '9O'] },
    { i: 7,  heroi: [],           board: ['JC', '5E', 'KC', '9O', '3C'] },
    { i: 9,  heroi: ['JE', '8P'], board: [] },
    { i: 'Sem título.png', heroi: [], board: ['KC', 'TC', '3E'] },
    { i: 12, heroi: [],           board: ['KC', 'TC', '3E', '9O', 'JO'] },
    { i: 14, heroi: ['9P', 'QE'], board: [] },
    { i: 16, heroi: ['8P', '3P'], board: [] },
    { i: 17, heroi: ['JC', '6P'], board: [] },
    { i: 19, heroi: ['7P', '3E'], board: [] },
    { i: 21, heroi: [],           board: ['QC', '3P', 'KO'] },
    { i: 22, heroi: [],           board: ['QC', '3P', 'KO', '8O', 'TP'] },
    { i: 'MAO_A_1.png', heroi: ['8P', '2E'], board: [] },
    { i: 'MAO_B_1.png', heroi: ['AO', 'KP'], board: [] },
    { i: 'MAO_B_3.png', heroi: ['AO', 'KP'], board: ['6E', 'TE', '8P'] },
    { i: 'MAO_B_5.png', heroi: ['AO', 'KP'], board: ['6E', 'TE', '8P', 'JO', 'QC'] },
    { i: 'MAO_C_1.png', heroi: ['QO', '9C'], board: [] },
    { i: 'MAO_D_1.png', heroi: ['KE', '8E'], board: [] },
    { i: 'MAO_D_3.png', heroi: ['KE', '8E'], board: ['6E', '4E', '5P'] },
    { i: 'MAO_E_1.png', heroi: ['8C', '7E'], board: [] },
    { i: 'MAO_F_1.png', heroi: ['3E', '3C'], board: [] },
    { i: 'MAO_G_1.png', heroi: ['8E', '8P'], board: [] },
    { i: 'MAO_H_1.png', heroi: ['8P', '4P'], board: [] },
    { i: 'MAO_I_1.png', heroi: ['KO', '3P'], board: [] },
    { i: 'MAO_J_1.png', heroi: ['KP', '9E'], board: [] },
    { i: 'MAO_K_1.png', heroi: ['KC', '2O'], board: [] },
    { i: 'MAO_K_3.png', heroi: ['KC', '2O'], board: ['JP', 'QO', '4O', '3O'] },
    { i: 'MAO_L_1.png', heroi: ['AO', 'KP'], board: [] },
    { i: 'MAO_M_1.png', heroi: ['4O', '2O'], board: [] },
    { i: 'MAO_N_1.png', mesa: 0, heroi: ['KO', '8P'], board: [] },
    { i: 'MAO_N_1.png', mesa: 1, heroi: ['9C', '6P'], board: [] },
    { i: 'MAO_O_1.png', mesa: 0, heroi: ['JC', '6O'], board: ['6E', '9C', 'TC'] },
    { i: 'MAO_P_1.png', mesa: 1, heroi: ['AP', 'TP'], board: [] },
    { i: 'MAO_R_1.png', mesa: 0, heroi: ['KE', '8P'], board: [] },
    { i: 'MAO_R_1.png', mesa: 1, heroi: [],           board: ['8O', 'AC', 'KE', '3O', '2E'] },
    { i: 'MAO_S_1.png', mesa: 0, heroi: ['JC', '4C'], board: [] },
    { i: 'MAO_S_1.png', mesa: 1, heroi: [],           board: ['JP', '2C', '4E'] },
    { i: 'MAO_T_1.png', mesa: 0, heroi: ['QO', '7E'], board: [] },
    { i: 'MAO_T_1.png', mesa: 1, heroi: ['7O', '6P'], board: [] },
    { i: 'MAO_U_1.png', mesa: 0, heroi: ['9O', '5P'], board: [] },
    { i: 'MAO_V_1.png', mesa: 0, heroi: ['9C', '5E'], board: [] },
    { i: 'MAO_W_1.png', heroi: ['8E', '5C'], board: [] },
    { i: 'MAO_X_1.png', heroi: ['TC', '9P'], board: [] }
];

async function carregarQuadro(arq, mesa) {
    const buf = fs.readFileSync(arq);
    if (mesa == null) return quadroDeImagem(buf);
    const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const mesas = detectarMesas(data, info.width, info.height, 'rgb').sort((a, b) => a.rect.x - b.rect.x);
    const d = mesas[mesa];
    if (!d) return null;
    const left = Math.max(0, Math.round(d.rect.x)), top = Math.max(0, Math.round(d.rect.y));
    const width = Math.min(info.width - left, Math.round(d.rect.width)), height = Math.min(info.height - top, Math.round(d.rect.height));
    return sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } })
        .extract({ left, top, width, height })
        .resize({ width: L.LARGURA, height: L.ALTURA, fit: 'fill' })
        .raw()
        .toBuffer();
}

const valores = [], naipes = [];
for (const r of ROTULOS) {
    const arq = path.join(DIR, nome(r.i));
    if (!fs.existsSync(arq)) continue;
    const rgb = await carregarQuadro(arq, r.mesa);
    if (!rgb) continue;
    const idFrame = r.mesa != null ? `${r.i}#${r.mesa}` : r.i;
    const slots = [
        ...r.heroi.map((c, k) => ({ c, slot: L.HEROI_CARTAS[k], onde: 'heroi' + k })),
        ...r.board.map((c, k) => ({ c, slot: L.BOARD[k], onde: 'board' + k }))
    ];
    for (const s of slots) {
        const g = segmentarGlifo(rgb, s.slot.simbolo);
        if (!g) console.warn(`F${idFrame} ${s.onde}: valor não segmentou`);
        else valores.push({ frame: idFrame, onde: s.onde, valor: s.c[0], ...gradeDoGlifo(g) });
        const n = segmentarNaipe(rgb, s.slot.cor[0], s.slot.cor[1]);
        if (!n) console.warn(`F${idFrame} ${s.onde}: naipe não segmentou`);
        else naipes.push({ frame: idFrame, onde: s.onde, valor: s.c[1], ...n });
    }
}

function avaliar(rotulo, amostras) {
    let maxMesmo = 0, minOutro = Infinity, erros = 0;
    for (const a of amostras) {
        let dMesmo = Infinity, dOutro = Infinity;
        for (const b of amostras) {
            if (b.frame === a.frame && b.onde === a.onde) continue;
            const d = distanciaGlifo(a, b);
            if (b.valor === a.valor) dMesmo = Math.min(dMesmo, d); else dOutro = Math.min(dOutro, d);
        }
        if (dMesmo !== Infinity) maxMesmo = Math.max(maxMesmo, dMesmo);
        minOutro = Math.min(minOutro, dOutro);
        if (dMesmo !== Infinity && dMesmo >= dOutro) { erros++; console.warn(`${rotulo}: confunde F${a.frame} ${a.onde} (${a.valor}): mesmo ${dMesmo.toFixed(3)} outro ${dOutro.toFixed(3)}`); }
    }
    const por = {};
    for (const a of amostras) por[a.valor] = (por[a.valor] || 0) + 1;
    console.log(`${rotulo}: ${amostras.length} amostras (${Object.entries(por).map(([v, n]) => v + '=' + n).join(' ')}) · mesmo <= ${maxMesmo.toFixed(3)} · diferente >= ${minOutro.toFixed(3)} · erros ${erros}`);
}
avaliar('valores', valores);
avaliar('naipes', naipes);

// Até 4 exemplos por classe, espalhados pelos frames/posições (herói e board).
function escolher(amostras) {
    const por = {};
    for (const a of amostras) (por[a.valor] = por[a.valor] || []).push(a);
    const out = [];
    for (const [valor, lista] of Object.entries(por)) {
        const passo = Math.max(1, Math.floor(lista.length / 4));
        for (let k = 0, n = 0; k < lista.length && n < 4; k += passo, n++) {
            const a = lista[k];
            out.push({
                valor,
                origem: `F${a.frame} ${a.onde}`,
                aspecto: Math.round(a.aspecto * 1000) / 1000,
                grade: Array.from(a.grade, v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')
            });
        }
    }
    return out;
}
const saida = path.join(RAIZ, 'electron', 'leitor', 'glifos-opengto.json');

// Classe ou posição (heroi vs board) que não aparece nos frames presentes fica com os exemplos do gabarito
// anterior, senão a carta volta a depender do Tesseract.
function completar(novos, antigos) {
    const deHex = (e) => ({
        valor: e.valor,
        aspecto: e.aspecto,
        grade: Float32Array.from(e.grade.match(/../g).map(h => parseInt(h, 16) / 255))
    });
    const out = [...novos];
    const decodificados = out.map(deHex);
    for (const a of (antigos || [])) {
        const da = deHex(a);
        const minDist = decodificados
            .filter(b => b.valor === da.valor)
            .reduce((m, b) => Math.min(m, distanciaGlifo(da, b)), Infinity);
        if (minDist > 0.035) {
            out.push(a);
            decodificados.push(da);
        }
    }
    return out;
}
let anterior = { exemplos: [], naipes: [] };
try { anterior = JSON.parse(fs.readFileSync(saida, 'utf8')); } catch (_) { }
const json = {
    gerado: new Date().toISOString().slice(0, 10),
    grade: 'valor 14x20, naipe 12x12',
    exemplos: completar(escolher(valores), anterior.exemplos),
    naipes: completar(escolher(naipes), anterior.naipes)
};
fs.writeFileSync(saida, JSON.stringify(json, null, 1));
console.log(`gravado ${json.exemplos.length} exemplos de valor e ${json.naipes.length} de naipe em ${path.relative(RAIZ, saida)}`);
