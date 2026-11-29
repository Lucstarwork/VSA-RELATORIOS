// Estado da mão (electron/leitor/estado-mao.js): a sequência de retratos vira o spot do app.
// Parte 1: as mãos reais dos prints do PokerStars (8-max), lidas pelo leitor de verdade.
// Parte 2: cenários sintéticos para cobrir todos os nós (squeeze, 3-bet, limp, 4-bet frio,
// raise e re-raise no pós-flop, multiway, all-in, heads-up, 9-max -> 8-max, troca de mão).
// Roda: node --test tests/estado-mao.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { detectarMesas } = require('../electron/leitor/detectar-mesa.js');
const { EstadoMao, calcularPosicoes } = require('../electron/leitor/estado-mao.js');
const { LeitorMesa, quadroDeImagem, W, H } = require('../electron/leitor/leitor-mesa.js');

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, 'fixtures', 'captura');
const TEM_EXEMPLES = fs.existsSync(path.join(DIR, 'exemple1.png'));
const TEM_MAOS = fs.existsSync(path.join(DIR, 'MAO_A_1.png'));
const TEM_CAPTURAS = TEM_EXEMPLES || TEM_MAOS;

// ---------------------------------------------------------------- parte 1: mãos reais (PokerStars 8-max)
// Cadeiras: 0 você, 1 baixo-esq, 2 esq, 3 cima-esq, 4 topo, 5 cima-dir, 6 dir, 7 baixo-dir.

let leitor;
before(async () => {
    if (!TEM_CAPTURAS) return;
    leitor = new LeitorMesa({ cacheDir: path.join(__dirname, '..') });
    await leitor.iniciar();
});
after(async () => { if (leitor) await leitor.encerrar(); });

async function lerFrame(i, mesa = null) {
    const f = typeof i === 'number' ? `exemple${i}.png` : i;
    const buf = fs.readFileSync(path.join(DIR, f));
    if (mesa == null) return leitor.ler(await quadroDeImagem(buf));
    const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const mesas = detectarMesas(data, info.width, info.height, 'rgb').sort((a, b) => a.rect.x - b.rect.x);
    const d = mesas[mesa];
    assert.ok(d, `não detectou a mesa ${mesa} em ${f}`);
    const left = Math.max(0, Math.round(d.rect.x)), top = Math.max(0, Math.round(d.rect.y));
    const width = Math.min(info.width - left, Math.round(d.rect.width)), height = Math.min(info.height - top, Math.round(d.rect.height));
    const raw = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } })
        .extract({ left, top, width, height })
        .resize({ width: W, height: H, fit: 'fill' })
        .raw()
        .toBuffer();
    return leitor.ler(raw);
}

const UNOPENED = { acao: 'Unopened', vilao: null, qtd: 0, callers: [], bet: 0, heroBet: 0 };

test('mão real A (F1..F8): 7 na mesa, dealer no 4, SB=5, BB=6, o UTG1 limpa e você no LJ tem 8♥A♣', { skip: !TEM_EXEMPLES }, async () => {
    const estado = new EstadoMao();
    const d = estado.atualizar(await lerFrame(1));
    assert.ok(d);
    assert.deepEqual(d.heroi, ['8C', 'AP']);
    assert.equal(d.heroiPos, 'LJ');
    assert.deepEqual(d.posicoes, { 4: 'BTN', 5: 'SB', 6: 'BB', 7: 'UTG1', 0: 'LJ', 1: 'HJ', 2: 'CO' });
    assert.equal(d.stackInicio, 49.9);
    assert.deepEqual(d.pre, { acao: 'vs_Limp', vilao: 'UTG1', qtd: 1, callers: [], bet: 0, heroBet: 0 });
    // Depois do seu fold (F2..F8), suas cartas escurecem e não há mais decisão sua.
    assert.equal(estado.atualizar(await lerFrame(2)), null);
    assert.equal(estado.atualizar(await lerFrame(4)), null);
});

test('mão real B (F9..F13): 7 na mesa, dealer no 5, você no UTG1 com J♠8♣ (Unopened) e folda', { skip: !TEM_EXEMPLES }, async () => {
    const estado = new EstadoMao();
    const d = estado.atualizar(await lerFrame(9));
    assert.ok(d);
    assert.deepEqual(d.heroi, ['JE', '8P']);
    assert.equal(d.heroiPos, 'UTG1');
    assert.deepEqual(d.posicoes, { 5: 'BTN', 6: 'SB', 7: 'BB', 0: 'UTG1', 1: 'LJ', 2: 'HJ', 4: 'CO' });
    assert.equal(d.stackInicio, 39.8);
    assert.deepEqual(d.pre, UNOPENED);
    assert.equal(estado.atualizar(await lerFrame('Sem título.png')), null);
    assert.equal(estado.atualizar(await lerFrame(12)), null);
});

test('mão real C (F14..F15): 6 na mesa, você no SB com 9♣Q♠; o LJ abre 2 e HJ, CO e BTN pagam (squeeze)', { skip: !TEM_EXEMPLES }, async () => {
    const estado = new EstadoMao();
    const d14 = estado.atualizar(await lerFrame(14));
    assert.ok(d14);
    assert.deepEqual(d14.heroi, ['9P', 'QE']);
    assert.equal(d14.heroiPos, 'SB');
    assert.deepEqual(d14.posicoes, { 7: 'BTN', 0: 'SB', 1: 'BB', 2: 'LJ', 4: 'HJ', 5: 'CO' });
    assert.equal(d14.stackInicio, 39.2);
    assert.deepEqual(d14.pre, { acao: 'vs_Raise', vilao: 'LJ', qtd: 1, callers: [], bet: 2, heroBet: 0 });
    const d15 = estado.atualizar(await lerFrame(15));
    assert.deepEqual(d15.pre, { acao: 'Squeeze_Opp', vilao: 'LJ', qtd: 4, callers: ['HJ', 'CO', 'BTN'], bet: 2, heroBet: 0 });
    assert.equal(d15.pote, 10.1);
});

test('mão real D (F16): 8 na mesa, você no BTN com 8♣3♣, ninguém falou', { skip: !TEM_EXEMPLES }, async () => {
    const d = new EstadoMao().atualizar(await lerFrame(16));
    assert.equal(d.heroiPos, 'BTN');
    assert.deepEqual(d.posicoes, { 0: 'BTN', 1: 'SB', 2: 'BB', 3: 'UTG', 4: 'UTG1', 5: 'LJ', 6: 'HJ', 7: 'CO' });
    assert.equal(d.stackInicio, 39.1);
    assert.deepEqual(d.pre, UNOPENED);
});

test('mão real E (F17..F18): 8 na mesa, você no CO com J♥6♣; o LJ abre 4,3', { skip: !TEM_EXEMPLES }, async () => {
    const estado = new EstadoMao();
    const d17 = estado.atualizar(await lerFrame(17));
    assert.equal(d17.heroiPos, 'CO');
    assert.deepEqual(d17.posicoes, { 1: 'BTN', 2: 'SB', 3: 'BB', 4: 'UTG', 5: 'UTG1', 6: 'LJ', 7: 'HJ', 0: 'CO' });
    assert.equal(d17.stackInicio, 39);
    assert.deepEqual(d17.pre, UNOPENED);
    const d18 = estado.atualizar(await lerFrame(18));
    assert.deepEqual(d18.pre, { acao: 'vs_Raise', vilao: 'LJ', qtd: 1, callers: [], bet: 4.3, heroBet: 0 });
});

test('mão real F (F19..F22): 8 na mesa, você no HJ com 7♣3♠; UTG1 abre 4,3 e o LJ paga; você folda', { skip: !TEM_EXEMPLES }, async () => {
    const estado = new EstadoMao();
    const d19 = estado.atualizar(await lerFrame(19));
    assert.equal(d19.heroiPos, 'HJ');
    assert.deepEqual(d19.posicoes, { 2: 'BTN', 3: 'SB', 4: 'BB', 5: 'UTG', 6: 'UTG1', 7: 'LJ', 0: 'HJ', 1: 'CO' });
    assert.equal(d19.stackInicio, 38.9);
    assert.deepEqual(d19.pre, UNOPENED);
    const d20 = estado.atualizar(await lerFrame(20));
    assert.deepEqual(d20.pre, { acao: 'Squeeze_Opp', vilao: 'UTG1', qtd: 2, callers: ['LJ'], bet: 4.3, heroBet: 0 });
    assert.equal(estado.atualizar(await lerFrame(21)), null);
});

test('mão real G (F23, print do Lucas): 7 na mesa, você no SB com 7♠7♥; UTG1 e LJ limpam, o CO abre 4 => squeeze contra o CO', { skip: !TEM_EXEMPLES }, async () => {
    // Histórico da mão 262734826664: worldboss28 (UTG1) e yannis7765 (LJ) calls 300, giannis252 (CO) raises to 1200.
    const d = new EstadoMao().atualizar(await lerFrame(23));
    assert.equal(d.heroiPos, 'SB');
    assert.deepEqual(d.posicoes, { 7: 'BTN', 0: 'SB', 2: 'BB', 3: 'UTG1', 4: 'LJ', 5: 'HJ', 6: 'CO' });
    assert.equal(d.stackInicio, 30.4);
    assert.deepEqual(d.pre, { acao: 'Squeeze_Opp', vilao: 'CO', qtd: 3, callers: ['UTG1', 'LJ'], bet: 4, heroBet: 0 });
});

// ---------------------------------------------------------------- parte 2: cenários montados

function snap({ heroi = ['AE', 'KE'], board = [], dealer, ocupados, naMao, apostas = {}, stacks = {}, pote = null, totalAssentos = 8, heroiStack = 100 }) {
    return {
        heroi,
        board,
        rua: ['PREFLOP', null, null, 'FLOP', 'TURN', 'RIVER'][board.length],
        pote,
        poteCentro: null,
        heroiStack,
        dealer,
        assentos: Array.from({ length: totalAssentos }, (_, id) => ({
            id,
            ocupado: id === 0 || ocupados.includes(id),
            naMao: id === 0 || naMao.includes(id),
            aposta: apostas[id] || 0,
            stack: id in stacks ? stacks[id] : 50
        })),
        consistente: true
    };
}

const OITO = [1, 2, 3, 4, 5, 6, 7];
const FLOP = ['2O', '7P', 'KC'];

test('mesa 8-max com 7 e com 6: some primeiro o UTG, depois o UTG1 (convenção da planilha)', () => {
    assert.deepEqual(calcularPosicoes(7, [0, 2, 3, 4, 5, 6, 7], 8).pos, { 7: 'BTN', 0: 'SB', 2: 'BB', 3: 'UTG1', 4: 'LJ', 5: 'HJ', 6: 'CO' });
    assert.deepEqual(calcularPosicoes(7, [0, 2, 3, 5, 6, 7], 8).pos, { 7: 'BTN', 0: 'SB', 2: 'BB', 3: 'LJ', 5: 'HJ', 6: 'CO' });
});

test('posições 8-max: 8 na mesa, dealer no 3 => você (0) é o LJ', () => {
    const p = calcularPosicoes(3, [0, ...OITO], 8).pos;
    assert.deepEqual(p, { 3: 'BTN', 4: 'SB', 5: 'BB', 6: 'UTG', 7: 'UTG1', 0: 'LJ', 1: 'HJ', 2: 'CO' });
});

test('posições: heads-up, o botão é o SB', () => {
    assert.deepEqual(calcularPosicoes(4, [0, 4], 8).pos, { 4: 'SB', 0: 'BB' });
});

test('squeeze: UTG abre 2.2, UTG1 paga, você no LJ', () => {
    const e = new EstadoMao();
    const d = e.atualizar(snap({ dealer: 3, ocupados: OITO, naMao: OITO, apostas: { 4: 0.5, 5: 1, 6: 2.2, 7: 2.2 }, totalAssentos: 8 }));
    assert.deepEqual(d.pre, { acao: 'Squeeze_Opp', vilao: 'UTG', qtd: 2, callers: ['UTG1'], bet: 2.2, heroBet: 0 });
});

test('vs 3-bet: você abre 2.5 no LJ, CO dá 3-bet para 7', () => {
    const e = new EstadoMao();
    const d = e.atualizar(snap({ dealer: 3, ocupados: OITO, naMao: [2, 4, 5], apostas: { 4: 0.5, 5: 1, 0: 2.5, 2: 7 }, totalAssentos: 8 }));
    assert.deepEqual(d.pre, { acao: 'vs_3Bet', vilao: 'CO', qtd: 1, callers: [], bet: 7, heroBet: 2.5 });
});

test('vs limp: UTG limpa 1 BB, você no LJ', () => {
    const e = new EstadoMao();
    const d = e.atualizar(snap({ dealer: 3, ocupados: OITO, naMao: OITO, apostas: { 4: 0.5, 5: 1, 6: 1 }, totalAssentos: 8 }));
    assert.deepEqual(d.pre, { acao: 'vs_Limp', vilao: 'UTG', qtd: 1, callers: [], bet: 0, heroBet: 0 });
});

test('4-bet frio: UTG abre 2.2, UTG1 dá 3-bet 6.5, você no LJ', () => {
    const e = new EstadoMao();
    const d = e.atualizar(snap({ dealer: 3, ocupados: OITO, naMao: OITO, apostas: { 4: 0.5, 5: 1, 6: 2.2, 7: 6.5 }, totalAssentos: 8 }));
    assert.deepEqual(d.pre, { acao: 'vs_Raise_and_3Bet', vilao: 'UTG1', qtd: 2, callers: ['UTG'], bet: 6.5, heroBet: 0 });
});

test('vs all-in: o raise de quem ficou sem stack', () => {
    const e = new EstadoMao();
    const d = e.atualizar(snap({ dealer: 3, ocupados: OITO, naMao: OITO, apostas: { 4: 0.5, 5: 1, 6: 18 }, stacks: { 6: 0 }, totalAssentos: 8 }));
    assert.equal(d.pre.acao, 'vs_All-in');
    assert.equal(d.pre.vilao, 'UTG');
    assert.equal(d.pre.bet, 18);
});

test('pós-flop: você aposta 3 e o vilão aumenta para 9 => Vilão 3B (raise)', () => {
    const e = new EstadoMao();
    const base = { dealer: 6, ocupados: [1, 2, 3, 5, 6, 7], naMao: [6], totalAssentos: 8 };
    e.atualizar(snap({ ...base, apostas: { 7: 0.5, 6: 2, 0: 2 } }));
    assert.equal(e.atualizar(snap({ ...base, board: FLOP, apostas: { 0: 3 } })).acao, null);
    const d = e.atualizar(snap({ ...base, board: FLOP, apostas: { 0: 3, 6: 9 } }));
    assert.deepEqual(d.acao, { acao: '3bet', bet: 9, heroBet: 3, apostador: 'BTN', outroCaller: false });
});

test('pós-flop: vilão aposta 3, você aumenta 9, ele volta 25 => Vilão 4B (re-raise)', () => {
    const e = new EstadoMao();
    const base = { dealer: 6, ocupados: [1, 2, 3, 5, 6, 7], naMao: [6], totalAssentos: 8 };
    e.atualizar(snap({ ...base, apostas: { 7: 0.5, 6: 2, 0: 2 } }));
    assert.equal(e.atualizar(snap({ ...base, board: FLOP, apostas: { 6: 3 } })).acao.acao, 'Bet');
    assert.equal(e.atualizar(snap({ ...base, board: FLOP, apostas: { 6: 3, 0: 9 } })).acao, null);
    const d = e.atualizar(snap({ ...base, board: FLOP, apostas: { 6: 25, 0: 9 } }));
    assert.equal(d.acao.acao, '4bet');
    assert.equal(d.acao.bet, 25);
    assert.equal(d.acao.heroBet, 9);
});

test('multiway: BTN abre, SB paga, você paga no BB; no flop o SB (não o agressor) dá donk', () => {
    const e = new EstadoMao();
    const base = { dealer: 6, ocupados: [1, 2, 3, 5, 6, 7], naMao: [6, 7], totalAssentos: 8 };
    e.atualizar(snap({ ...base, apostas: { 7: 2, 6: 2, 0: 2 } }));
    const d = e.atualizar(snap({ ...base, board: FLOP, apostas: { 7: 4 } }));
    assert.deepEqual(d.contexto, { potType: 'SRP', papel: 'DEFENSOR', agressor: 6 });
    assert.deepEqual(d.viloes, { multiway: true, vilao: 'SB', lista: ['SB', 'BTN'], agressor: 'BTN' });
    assert.equal(d.acao.acao, 'Bet');
    assert.equal(d.acao.outroCaller, true);
});

test('em posição sem aposta na rua => Vilão Check', () => {
    const e = new EstadoMao();
    const base = { dealer: 0, ocupados: [1, 2, 3, 5, 6, 7], naMao: [2], totalAssentos: 8 };
    e.atualizar(snap({ ...base, apostas: { 1: 0.5, 2: 2.5, 0: 2.5 } }));
    const d = e.atualizar(snap({ ...base, board: FLOP }));
    assert.equal(d.heroiPos, 'BTN');
    assert.deepEqual(d.contexto, { potType: 'SRP', papel: 'AGRESSOR', agressor: 0 });
    assert.equal(d.acao.acao, 'Check');
});

test('cartas trocaram => mão nova, sem herdar a rua anterior', () => {
    const e = new EstadoMao();
    const base = { dealer: 6, ocupados: [1, 2, 3, 5, 6, 7], naMao: [6], totalAssentos: 8 };
    e.atualizar(snap({ ...base, apostas: { 6: 2, 0: 2 } }));
    const d = e.atualizar(snap({ ...base, heroi: ['QC', 'QO'], board: FLOP }));
    assert.equal(d.contexto, null);
});

test('nomes das posições pela distância até o botão: 6, 5, 4 e 3 na mesa', () => {
    assert.deepEqual(Object.values(calcularPosicoes(0, [0, 1, 2, 3, 4, 5], 8).pos), ['BTN', 'SB', 'BB', 'LJ', 'HJ', 'CO']);
    assert.deepEqual(Object.values(calcularPosicoes(0, [0, 1, 2, 3, 4], 8).pos), ['BTN', 'SB', 'BB', 'HJ', 'CO']);
    assert.deepEqual(Object.values(calcularPosicoes(0, [0, 1, 2, 3], 8).pos), ['BTN', 'SB', 'BB', 'CO']);
    assert.deepEqual(Object.values(calcularPosicoes(0, [0, 1, 2], 8).pos), ['BTN', 'SB', 'BB']);
});

test('botão oculto => dealer deduzido pelos blinds (0.5 SB e 1 BB)', () => {
    const e = new EstadoMao();
    const d = e.atualizar(snap({ dealer: -1, ocupados: OITO, naMao: OITO, apostas: { 6: 0.5, 7: 1 } }));
    assert.equal(d.heroiPos, 'UTG');
    assert.equal(d.posicoes[5], 'BTN');
});

// ---------------------------------------------------------------- parte 3: regras do spots.py, posição e replayer
// Mesa cheia com o dealer no 7: 7 BTN, 0 você no SB, 1 BB, 2 UTG, 3 UTG1, 4 LJ, 5 HJ, 6 CO.
const SB = { dealer: 7, ocupados: OITO };

test('limp + all-in: vs_All-in contra quem empurrou, com o limper no pote (spots.py)', () => {
    const e = new EstadoMao();
    const d = e.atualizar(snap({ ...SB, naMao: [1, 2, 6], apostas: { 0: 0.5, 1: 1, 2: 1, 6: 25 }, stacks: { 6: 0 } }));
    assert.deepEqual(d.pre, { acao: 'vs_All-in', vilao: 'CO', qtd: 2, callers: ['UTG'], bet: 25, heroBet: 0, allin: true });
});

test('raise do tamanho do seu stack inteiro conta como all-in', () => {
    const e = new EstadoMao();
    const d = e.atualizar(snap({ ...SB, naMao: [1, 6], apostas: { 0: 0.5, 1: 1, 6: 101 }, stacks: { 6: 40 } }));
    assert.equal(d.pre.acao, 'vs_All-in');
});

test('SB completa e o BB aumenta: vs_Raise contra o BB', () => {
    const e = new EstadoMao();
    const d = e.atualizar(snap({ ...SB, naMao: [1], apostas: { 0: 1, 1: 4 } }));
    assert.deepEqual(d.pre, { acao: 'vs_Raise', vilao: 'BB', qtd: 1, callers: [], bet: 4, heroBet: 0 });
});

test('você pagou o open e levou 3-bet de trás: vs_3Bet com quem abriu (squeeze em cima do seu call, 20/11/2026)', () => {
    // Dealer no 2: 2 BTN, 3 SB, 4 BB, 5 UTG, 6 UTG1, 7 LJ, 0 você no HJ, 1 CO.
    const e = new EstadoMao();
    const base = { dealer: 2, ocupados: OITO, naMao: [2, 3, 4, 5] };
    e.atualizar(snap({ ...base, apostas: { 3: 0.5, 4: 1, 5: 2.2 } }));
    e.atualizar(snap({ ...base, apostas: { 3: 0.5, 4: 1, 5: 2.2, 0: 2.2 } }));
    const d = e.atualizar(snap({ ...base, apostas: { 3: 0.5, 4: 1, 5: 2.2, 0: 2.2, 2: 7 } }));
    assert.deepEqual(d.pre, { acao: 'vs_3Bet', vilao: 'BTN', qtd: 1, callers: [], bet: 7, heroBet: 2.2, abridor: 'UTG' });
    // Os blinds largam e o UTG paga o squeeze: ele entra no pote e segue sendo quem abriu.
    const d2 = e.atualizar(snap({ ...base, naMao: [2, 5], apostas: { 3: 0.5, 4: 1, 5: 7, 0: 2.2, 2: 7 } }));
    assert.deepEqual(d2.pre, { acao: 'vs_3Bet', vilao: 'BTN', qtd: 2, callers: ['UTG'], bet: 7, heroBet: 2.2, abridor: 'UTG' });
});

test('você abriu, o CO pagou e o BB squeezou: o flat que ainda fala está no pote (2 no pote, Villains CO)', () => {
    // Dealer no 2: 2 BTN, 3 SB, 4 BB, 5 UTG, 6 UTG1, 7 LJ, 0 você no HJ, 1 CO.
    const e = new EstadoMao();
    const base = { dealer: 2, ocupados: OITO, naMao: [1, 4] };
    e.atualizar(snap({ ...base, apostas: { 3: 0.5, 4: 1, 0: 2 } }));
    e.atualizar(snap({ ...base, apostas: { 3: 0.5, 4: 1, 0: 2, 1: 2 } }));
    const d = e.atualizar(snap({ ...base, apostas: { 3: 0.5, 4: 8, 0: 2, 1: 2 } }));
    assert.deepEqual(d.pre, { acao: 'vs_3Bet', vilao: 'BB', qtd: 2, callers: ['CO'], bet: 8, heroBet: 2 });
});

test('aumento por cima de um all-in que abriu o pote: vs_All-in contra quem aumentou', () => {
    const e = new EstadoMao();
    const base = { ...SB, naMao: [1, 2, 6], stacks: { 2: 0 } };
    e.atualizar(snap({ ...base, apostas: { 0: 0.5, 1: 1, 2: 10 } }));
    const d = e.atualizar(snap({ ...base, apostas: { 0: 0.5, 1: 1, 2: 10, 6: 25 } }));
    assert.deepEqual(d.pre, { acao: 'vs_All-in', vilao: 'CO', qtd: 2, callers: ['UTG'], bet: 25, heroBet: 0 });
});

test('posição: o botão lido no meio da animação não engana; os blinds à vista mandam e seguram a mão', () => {
    const e = new EstadoMao();
    // O botão ainda está chegando na cadeira 2, mas o 0,5 é da cadeira 7 e o 1 é seu: você é o BB e o BTN é a 6.
    const d1 = e.atualizar(snap({ dealer: 2, ocupados: OITO, naMao: OITO, apostas: { 7: 0.5, 0: 1 } }));
    assert.equal(d1.heroiPos, 'BB');
    assert.equal(d1.posicoes[6], 'BTN');
    // O SB completa: não há mais 0,5 na mesa e o botão continua mal lido. A posição dos blinds fica.
    const d2 = e.atualizar(snap({ dealer: 2, ocupados: OITO, naMao: [7], apostas: { 7: 1, 0: 1 } }));
    assert.equal(d2.heroiPos, 'BB');
    assert.deepEqual(d2.pre, { acao: 'vs_Limp', vilao: 'SB', qtd: 1, callers: [], bet: 0, heroBet: 0 });
});

test('botão morto (cadeira do botão vazia): quem fala por último é a cadeira ocupada antes dele', () => {
    assert.deepEqual(calcularPosicoes(4, [0, 1, 2, 3, 5, 6, 7], 8).pos,
        { 3: 'BTN', 5: 'SB', 6: 'BB', 7: 'UTG1', 0: 'LJ', 1: 'HJ', 2: 'CO' });
});

test('replayer voltou no pré-flop: o raise que ainda não aconteceu sai', () => {
    const e = new EstadoMao();
    const base = { ...SB, naMao: OITO };
    assert.equal(e.atualizar(snap({ ...base, apostas: { 0: 0.5, 1: 1, 2: 2.2, 3: 2.2 } })).pre.acao, 'Squeeze_Opp');
    assert.deepEqual(e.atualizar(snap({ ...base, apostas: { 0: 0.5, 1: 1 } })).pre, { acao: 'Unopened', vilao: null, qtd: 0, callers: [], bet: 0, heroBet: 0 });
});

// Você no BTN (dealer 0), abre 2,5 e o BB paga.
function srpDoBtn(e) {
    const base = { dealer: 0, ocupados: OITO, naMao: [2] };
    e.atualizar(snap({ ...base, apostas: { 1: 0.5, 2: 1, 0: 2.5 } }));
    e.atualizar(snap({ ...base, apostas: { 1: 0.5, 2: 2.5, 0: 2.5 } }));
    return base;
}

test('fichas indo para o pote no fim do pré (mesa sem aposta) não apagam o raise: o flop sai SRP', () => {
    const e = new EstadoMao();
    const base = srpDoBtn(e);
    e.atualizar(snap({ ...base, apostas: {} }));
    const d = e.atualizar(snap({ ...base, board: FLOP }));
    assert.deepEqual(d.contexto, { potType: 'SRP', papel: 'AGRESSOR', agressor: 0 });
});

test('replayer voltou do turn para o flop: o tipo de pote e o papel do pré continuam', () => {
    const e = new EstadoMao();
    const base = srpDoBtn(e);
    e.atualizar(snap({ ...base, board: FLOP }));
    e.atualizar(snap({ ...base, board: [...FLOP, 'QE'], apostas: { 2: 3 } }));
    const d = e.atualizar(snap({ ...base, board: FLOP }));
    assert.deepEqual(d.contexto, { potType: 'SRP', papel: 'AGRESSOR', agressor: 0 });
    assert.equal(d.acao.acao, 'Check');
});

test('multiway, você no BB defensor: o SB (outro defensor) passa e o agressor BTN fala depois => Nenhuma', () => {
    // Dealer no 6: 6 BTN, 7 SB, 0 você no BB. BTN abre 2,5, SB paga, você paga.
    const e = new EstadoMao();
    const base = { dealer: 6, ocupados: OITO, naMao: [6, 7] };
    e.atualizar(snap({ ...base, apostas: { 7: 0.5, 0: 1, 6: 2.5 } }));
    e.atualizar(snap({ ...base, apostas: { 7: 2.5, 0: 2.5, 6: 2.5 } }));
    const d = e.atualizar(snap({ ...base, board: FLOP }));
    assert.equal(d.contexto.papel, 'DEFENSOR');
    assert.equal(d.acao.acao, 'No_Action');
});

test('multiway, você no BTN defensor: o BB e o agressor UTG passaram => Check (PFR_Check)', () => {
    // Dealer no 0: você BTN, 1 SB, 2 BB, 3 UTG. UTG abre 2,2, você paga, o BB paga.
    const e = new EstadoMao();
    const base = { dealer: 0, ocupados: OITO, naMao: [2, 3] };
    e.atualizar(snap({ ...base, apostas: { 1: 0.5, 2: 1, 3: 2.2 } }));
    e.atualizar(snap({ ...base, apostas: { 1: 0.5, 2: 2.2, 3: 2.2, 0: 2.2 } }));
    const d = e.atualizar(snap({ ...base, board: FLOP }));
    assert.deepEqual(d.contexto, { potType: 'SRP', papel: 'DEFENSOR', agressor: 3 });
    assert.equal(d.acao.acao, 'Check');
});

test('multiway, você agressor no CO: o BB passou e o BTN fala depois => Check (PFC_Check)', () => {
    // Dealer no 1: 1 BTN, 2 SB, 3 BB, ..., 0 você no CO. Você abre 2,2, o BTN e o BB pagam.
    const e = new EstadoMao();
    const base = { dealer: 1, ocupados: OITO, naMao: [1, 3] };
    e.atualizar(snap({ ...base, apostas: { 2: 0.5, 3: 1, 0: 2.2 } }));
    e.atualizar(snap({ ...base, apostas: { 2: 0.5, 3: 2.2, 0: 2.2, 1: 2.2 } }));
    const d = e.atualizar(snap({ ...base, board: FLOP }));
    assert.deepEqual(d.contexto, { potType: 'SRP', papel: 'AGRESSOR', agressor: 0 });
    assert.equal(d.acao.acao, 'Check');
});

test('rótulo do raise que não foi lido (conta do pote aberta) não apaga o raise', () => {
    const e = new EstadoMao();
    const base = { ...SB, naMao: OITO };
    e.atualizar(snap({ ...base, apostas: { 0: 0.5, 1: 1, 2: 2.2 } }));
    const s = snap({ ...base, apostas: { 0: 0.5, 1: 1 } });
    s.consistente = false;
    e.atualizar(s);
    assert.deepEqual(e.ruas.PREFLOP.niveis, [{ valor: 2.2, cadeira: 2 }]);
});

test('pote que chegou multiway no flop segue multiway no turn com um vilão só (regra de 12/10/2026)', () => {
    // Dealer no 0: você BTN. UTG abre 2,2, você paga, o BB paga; no turn o UTG larga.
    const e = new EstadoMao();
    const base = { dealer: 0, ocupados: OITO };
    e.atualizar(snap({ ...base, naMao: [2, 3], apostas: { 1: 0.5, 2: 1, 3: 2.2 } }));
    e.atualizar(snap({ ...base, naMao: [2, 3], apostas: { 1: 0.5, 2: 2.2, 3: 2.2, 0: 2.2 } }));
    e.atualizar(snap({ ...base, naMao: [2, 3], board: FLOP }));
    const d = e.atualizar(snap({ ...base, naMao: [2], board: [...FLOP, 'QE'] }));
    assert.deepEqual(d.viloes, { multiway: true, vilao: 'BB', lista: ['BB'], agressor: null });
});

test('mão real H (prints mulheres, torneio 4046790355): quem sentou sem cartas não tem posição; limp do CO e você completa no SB, o BB aumenta 4 => vs_Raise com o CO no pote', { skip: !TEM_EXEMPLES }, async () => {
    // Histórico 262736990245: Kissmyace601 "out of hand", coolidge94 (CO) calls 20, você calls 10, SpitfireWpg (BB) raises to 80.
    const estado = new EstadoMao();
    const d5 = estado.atualizar(await lerFrame('mulheres5.png'));
    assert.deepEqual(d5.posicoes, { 4: 'BTN', 0: 'SB', 1: 'BB', 2: 'CO' });
    assert.deepEqual(estado.atualizar(await lerFrame('mulheres7.png')).pre, { acao: 'vs_Limp', vilao: 'CO', qtd: 1, callers: [], bet: 0, heroBet: 0 });
    assert.deepEqual(estado.atualizar(await lerFrame('mulheres9.png')).pre, { acao: 'vs_Raise', vilao: 'BB', qtd: 2, callers: ['CO'], bet: 4, heroBet: 0 });
    const d11 = estado.atualizar(await lerFrame('mulheres11.png'));
    assert.equal(d11.heroiPos, 'SB');
    assert.deepEqual(d11.viloes, { multiway: true, vilao: 'BB', lista: ['BB', 'CO'], agressor: 'BB' });
    assert.equal(d11.acao.acao, 'No_Action');
});

test('quadro pego no meio de uma animação (modo rápido) não apaga o raise, mesmo com a conta do pote fechando', () => {
    const e = new EstadoMao();
    const base = { ...SB, naMao: OITO };
    e.atualizar(snap({ ...base, apostas: { 0: 0.5, 1: 1, 2: 2.2 } }));
    const s = snap({ ...base, apostas: { 0: 0.5, 1: 1 } });
    s.assentado = false;
    e.atualizar(s);
    assert.deepEqual(e.ruas.PREFLOP.niveis, [{ valor: 2.2, cadeira: 2 }]);
});

test('mãos (prints MAO_A..MAO_O): 1 tela e 2 telas com stacks coloridos, barra de tempo, Passo, Ausente e out of hand', { skip: !TEM_MAOS }, async () => {
    // MAO_A_1: 7 na mesa (2 vazia), você no BTN (dealer 0), 1 SB, 3 BB; barra de tempo no UTG1 (4) => vez: false
    const d1 = new EstadoMao().atualizar(await lerFrame('MAO_A_1.png'));
    assert.equal(d1.heroiPos, 'BTN');
    assert.equal(d1.vez, false);
    assert.deepEqual(d1.posicoes, { 0: 'BTN', 1: 'SB', 3: 'BB', 4: 'UTG1', 5: 'LJ', 6: 'HJ', 7: 'CO' });

    // MAO_B_1 -> MAO_B_3 -> MAO_B_5: você no LJ (AO KP), flop pulou a captura do raise pré-flop mas pagou 3 BB (memoryPFR: SRP), river all-in do UTG
    const eb = new EstadoMao();
    const db1 = eb.atualizar(await lerFrame('MAO_B_1.png'));
    assert.equal(db1.heroiPos, 'LJ');
    assert.equal(db1.vez, false);
    const db3 = eb.atualizar(await lerFrame('MAO_B_3.png'));
    assert.equal(db3.memoryPFR, 'SRP');
    assert.equal(db3.vez, false);
    const db5 = eb.atualizar(await lerFrame('MAO_B_5.png'));
    assert.deepEqual(db5.acao, { acao: 'Allin', bet: 36.7, heroBet: 0, apostador: 'UTG', outroCaller: false, allin: true });
    assert.equal(db5.vez, true);

    // MAO_D_1 -> MAO_D_3: 7 na mesa (6 vazia), você no BB; UTG1 (1) abre 2, CO (4) paga => Squeeze; no flop são UTG1 e CO
    const e4 = new EstadoMao();
    const d4 = e4.atualizar(await lerFrame('MAO_D_1.png'));
    assert.equal(d4.heroiPos, 'BB');
    assert.equal(d4.vez, true);
    assert.deepEqual(d4.pre, { acao: 'Squeeze_Opp', vilao: 'UTG1', qtd: 2, callers: ['CO'], bet: 2, heroBet: 0 });
    const d444 = e4.atualizar(await lerFrame('MAO_D_3.png'));
    assert.deepEqual(d444.contexto, { potType: 'SRP', papel: 'DEFENSOR', agressor: 1 });
    assert.equal(d444.memoryPFR, 'SRP');
    assert.deepEqual(d444.viloes, { multiway: true, vilao: 'UTG1', lista: ['UTG1', 'CO'], agressor: 'UTG1' });

    // MAO_G_1: 7 na mesa (6 vazia), você no CO (8E 8P), UTG1 (4) limpou com ficha na frente sem rótulo ainda
    const dg = new EstadoMao().atualizar(await lerFrame('MAO_G_1.png'));
    assert.equal(dg.heroiPos, 'CO');
    assert.deepEqual(dg.pre, { acao: 'vs_Limp', vilao: 'UTG1', qtd: 1, callers: [], bet: 0, heroBet: 0 });

    // MAO_H_1: 7 na mesa (1 vazia), cadeira 7 está "Ausente" e já foldou, você no CO com a barra de tempo em você
    const d8 = new EstadoMao().atualizar(await lerFrame('MAO_H_1.png'));
    assert.equal(d8.heroiPos, 'CO');
    assert.equal(d8.vez, true);
    assert.deepEqual(d8.posicoes, { 2: 'BTN', 3: 'SB', 4: 'BB', 5: 'UTG1', 6: 'LJ', 7: 'HJ', 0: 'CO' });

    // MAO_K_1 -> MAO_K_3 -> MAO_K_5: pote limped multiway (BB), no turn UTG1 aposta 3,1 e CO aumenta para 10 => 3bet com heroBet 0
    const ek = new EstadoMao();
    const dk1 = ek.atualizar(await lerFrame('MAO_K_1.png'));
    assert.equal(dk1.heroiPos, 'BB');
    assert.deepEqual(dk1.pre, { acao: 'vs_Limp', vilao: 'UTG1', qtd: 4, callers: ['HJ', 'CO', 'BTN'], bet: 0, heroBet: 0 });
    const dk3 = ek.atualizar(await lerFrame('MAO_K_3.png'));
    assert.equal(dk3.memoryPFR, 'LIMP');
    assert.deepEqual(dk3.acao, { acao: 'No_Action', bet: 0, heroBet: 0, apostador: null, outroCaller: false });
    const dk5 = ek.atualizar(await lerFrame('MAO_K_5.png'));
    assert.deepEqual(dk5.acao, { acao: '3bet', bet: 10, heroBet: 0, apostador: 'CO', outroCaller: false });
    assert.equal(dk5.vez, true);

    // MAO_L_1: cadeira 1 sentou sem cartas entre o BTN (0) e o SB (2) -> fora da mão, 7 posições
    const d13 = new EstadoMao().atualizar(await lerFrame('MAO_L_1.png'));
    assert.equal(d13.heroiPos, 'BTN');
    assert.equal(d13.posicoes[1], undefined);
    assert.deepEqual(d13.posicoes, { 0: 'BTN', 2: 'SB', 3: 'BB', 4: 'UTG1', 5: 'LJ', 6: 'HJ', 7: 'CO' });

    // MAO_N_1 (2 telas): esquerda esperando UTG1 falar (vez: false); direita Mystery Bounty com open de 3 BB do UTG e 3-bet shove de 9,69 BB do UTG1 (vez: true)
    const dn0 = new EstadoMao().atualizar(await lerFrame('MAO_N_1.png', 0));
    assert.equal(dn0.heroiPos, 'CO');
    assert.deepEqual(dn0.pre, UNOPENED);
    assert.equal(dn0.vez, false);
    const dn1 = new EstadoMao().atualizar(await lerFrame('MAO_N_1.png', 1));
    assert.equal(dn1.heroiPos, 'LJ');
    assert.deepEqual(dn1.pre, { acao: 'vs_Raise_and_3Bet', vilao: 'UTG1', qtd: 2, callers: ['UTG'], bet: 9.69, heroBet: 0, allin: true });
    assert.equal(dn1.vez, true);

    // MAO_O_1 (2 telas): esquerda flop heads-up BB vs BTN onde você deu "Passo" e o turno foi para o BTN => vez: false, jaAgiu: true
    const do0 = new EstadoMao().atualizar(await lerFrame('MAO_O_1.png', 0));
    assert.equal(do0.heroiPos, 'BB');
    assert.deepEqual(do0.acao, { acao: 'No_Action', bet: 0, heroBet: 0, apostador: null, outroCaller: false });
    assert.equal(do0.vez, false);
    assert.equal(do0.jaAgiu, true);
    const do1 = new EstadoMao().atualizar(await lerFrame('MAO_O_1.png', 1));
    assert.equal(do1, null);

    // MAO_P_1 (2 telas): direita Mystery Bounty, UTG1 vai all-in 11,1 BB, você no BB com 7,79 BB => vs_All-in UTG1 8,79 (nunca vs_Raise_and_3Bet)
    const dp1 = new EstadoMao().atualizar(await lerFrame('MAO_P_1.png', 1));
    assert.equal(dp1.heroiPos, 'BB');
    assert.deepEqual(dp1.pre, { acao: 'vs_All-in', vilao: 'UTG1', qtd: 1, callers: [], bet: 8.79, heroBet: 0, allin: true });
    assert.equal(dp1.vez, true);
    assert.equal(dp1.stackEfetivo, 7.79);

    // MAO_R_1 (2 telas): esquerda 50%, stacks verdes esmaecidos no fold continuam ocupados => open de 2 BB é do HJ (não do BTN)
    const dr0 = new EstadoMao().atualizar(await lerFrame('MAO_R_1.png', 0));
    assert.equal(dr0.heroiPos, 'BB');
    assert.deepEqual(dr0.pre, { acao: 'vs_Raise', vilao: 'HJ', qtd: 1, callers: [], bet: 2, heroBet: 0 });
    assert.equal(dr0.vez, true);

    // MAO_S_1 (2 telas): cadeira 4 (saiajeans) sem cartas após s.turno=0 na 1ª volta => excluída, 6 na mão, você no LJ (não UTG1)
    const ds0 = new EstadoMao().atualizar(await lerFrame('MAO_S_1.png', 0));
    assert.equal(ds0.heroiPos, 'LJ');
    assert.equal(ds0.posicoes[4], undefined);
    assert.deepEqual(ds0.posicoes, { 0: 'LJ', 2: 'HJ', 3: 'CO', 5: 'BTN', 6: 'SB', 7: 'BB' });
    assert.deepEqual(ds0.pre, UNOPENED);
    assert.equal(ds0.vez, true);

    // MAO_U_1 e MAO_V_1 (janela a 50%): você no BTN, stacks verdes esmaecidos seguem ocupados => shove da cadeira 4 é do UTG1 (não CO)
    const du = new EstadoMao().atualizar(await lerFrame('MAO_U_1.png', 0));
    assert.equal(du.heroiPos, 'BTN');
    assert.deepEqual(du.pre, { acao: 'vs_All-in', vilao: 'UTG1', qtd: 1, callers: [], bet: 16.1, heroBet: 0, allin: true });
    const dv = new EstadoMao().atualizar(await lerFrame('MAO_V_1.png', 0));
    assert.equal(dv.heroiPos, 'BTN');
    assert.deepEqual(dv.pre, { acao: 'vs_All-in', vilao: 'UTG1', qtd: 1, callers: [], bet: 3.5, heroBet: 0, allin: true });

    // MAO_W_1 (arredondamento do pote 29,6 vs 29,53): UTG all-in 9,37 e HJ aumenta 17,7 => vs_All-in HJ 17,7 (qtd 2, caller UTG)
    const dw = new EstadoMao().atualizar(await lerFrame('MAO_W_1.png', 0));
    assert.equal(dw.heroiPos, 'CO');
    assert.equal(dw.consistente, true);
    assert.deepEqual(dw.pre, { acao: 'vs_All-in', vilao: 'HJ', qtd: 2, callers: ['UTG'], bet: 17.7, heroBet: 0 });
    assert.equal(dw.vez, true);

    // MAO_X_1 (arredondamento do pote 25,9 vs 25,96): CO all-in 23,5 BB, você no BB com 49,2 => vs_All-in CO 23,5 e efetivo 22,5
    const dx = new EstadoMao().atualizar(await lerFrame('MAO_X_1.png', 0));
    assert.equal(dx.heroiPos, 'BB');
    assert.equal(dx.consistente, true);
    assert.deepEqual(dx.pre, { acao: 'vs_All-in', vilao: 'CO', qtd: 1, callers: [], bet: 23.5, heroBet: 0, allin: true });
    assert.equal(dx.stackEfetivo, 22.5);
    assert.equal(dx.vez, true);

    // Temas especiais (Bounty Builder / Knockout Poker + Power Path), tela cheia e 2 telas:
    const dy = new EstadoMao().atualizar(await lerFrame('MAO_Y_1.png', 0));
    assert.deepEqual(dy.heroi, ['AP', '8O']);
    assert.equal(dy.heroiPos, 'LJ');
    assert.deepEqual(dy.pre, UNOPENED);
    assert.equal(dy.vez, true);

    const dz1 = new EstadoMao().atualizar(await lerFrame('MAO_Z_1.png', 1));
    assert.deepEqual(dz1.heroi, ['KP', '3C']);
    assert.equal(dz1.heroiPos, 'SB');
    assert.deepEqual(dz1.pre, { acao: 'Squeeze_Opp', vilao: 'UTG1', qtd: 2, callers: ['HJ'], bet: 2, heroBet: 0 });
    assert.equal(dz1.vez, true);

    const daa0 = new EstadoMao().atualizar(await lerFrame('MAO_AA_1.png', 0));
    assert.equal(daa0.heroiPos, 'CO');
    assert.equal(daa0.vez, false);

    const dab1 = new EstadoMao().atualizar(await lerFrame('MAO_AB_1.png', 1));
    assert.equal(dab1.heroiPos, 'BTN');
    assert.deepEqual(dab1.pre, { acao: 'vs_All-in', vilao: 'LJ', qtd: 3, callers: ['UTG', 'UTG1'], bet: 56.8, heroBet: 0, allin: true });
    assert.equal(dab1.vez, false);

    const dac = new EstadoMao().atualizar(await lerFrame('MAO_AC_1.png', 0));
    assert.deepEqual(dac.heroi, ['TE', '2C']);
    assert.equal(dac.heroiPos, 'CO');
    assert.deepEqual(dac.pre, { acao: 'vs_All-in', vilao: 'UTG', qtd: 1, callers: [], bet: 22.7, heroBet: 0, allin: true });
    assert.equal(dac.vez, false);
});

test('jogador que entra na mesa no meio da mão sem cartas não muda as posições (caso amable52 em MAO_T_1)', () => {
    const e = new EstadoMao();
    // Começo da mão: cadeira 7 vazia (7 na mesa -> 1 BTN, 2 SB, 3 BB, 4 UTG1, 5 LJ, 6 HJ, 0 você no CO).
    const inicio = snap({ dealer: 1, ocupados: [1, 2, 3, 4, 5, 6], naMao: [1, 2, 3, 4, 5, 6], apostas: { 2: 0.5, 3: 1 } });
    const d1 = e.atualizar(inicio);
    assert.equal(d1.heroiPos, 'CO');
    assert.equal(d1.posicoes[6], 'HJ');
    // No meio da mão, cadeira 7 senta sem cartas (amable52) enquanto cadeira 6 (romaniru) abre 2 BB: 6 segue HJ, não vira LJ.
    const meio = snap({ dealer: 1, ocupados: OITO, naMao: [1, 2, 3, 6], apostas: { 2: 0.5, 3: 1, 6: 2 } });
    const d2 = e.atualizar(meio);
    assert.equal(d2.heroiPos, 'CO');
    assert.equal(d2.posicoes[7], undefined);
    assert.deepEqual(d2.pre, { acao: 'vs_Raise', vilao: 'HJ', qtd: 1, callers: [], bet: 2, heroBet: 0 });
});

test('quadro ruidoso ou correção do OCR na mesma cadeira não cria raise + 3-bet fantasma (caso MAO_P_1)', () => {
    const e = new EstadoMao();
    const base = { dealer: 5, ocupados: [1, 2, 3, 4, 5, 7], naMao: [1], heroiStack: 7.79 };
    // Quadro ruidoso (conta do pote aberta) lê 1,1 na cadeira 1 antes de assentar o 11,1.
    const ruidoso = snap({ ...base, apostas: { 0: 1, 7: 0.5, 1: 1.1 } });
    ruidoso.consistente = false;
    e.atualizar(ruidoso);
    // Mesmo que dois valores diferentes cheguem na mesma cadeira 1, mesma cadeira nunca dá 3-bet sobre si mesma.
    e.atualizar(snap({ ...base, apostas: { 0: 1, 7: 0.5, 1: 2.1 } }));
    const d = e.atualizar(snap({ ...base, apostas: { 0: 1, 7: 0.5, 1: 11.1 }, stacks: { 1: 0 } }));
    assert.deepEqual(d.pre, { acao: 'vs_All-in', vilao: 'UTG1', qtd: 1, callers: [], bet: 8.79, heroBet: 0, allin: true });
});

test('quadro não assentado no meio da distribuição não trava cadeira em foraDaMao', () => {
    const e = new EstadoMao();
    // Quadro animado com botão ainda no 7 e cadeiras 0/1 ainda sem cartas; só o SB (2) tem cartas.
    const anim = snap({ dealer: 7, ocupados: OITO, naMao: [2], apostas: { 2: 0.5, 3: 1 } });
    anim.assentado = false;
    e.atualizar(anim);
    // Quadro assentado: botão real no 1, 0 e 1 estão na mão normalmente.
    const real = snap({ dealer: 1, ocupados: OITO, naMao: OITO, apostas: { 2: 0.5, 3: 1 } });
    const d = e.atualizar(real);
    assert.equal(d.heroiPos, 'CO');
    assert.equal(Object.keys(d.posicoes).length, 8);
});

// ---------------------------------------------------------------- parte 4: all-in, stacks diferentes, sua vez
// Dealer no 3: 3 BTN, 4 SB, 5 BB, 6 UTG, 7 UTG1, 0 você no LJ, 1 HJ, 2 CO.
const LJ = { dealer: 3, ocupados: OITO };

test('3-bet all-in de quem tem menos que você: vs_3Bet all-in com a aposta dele (10), não um 3-bet Alto', () => {
    // Você abre 2,5 com 20; o CO tinha 10 e empurrou tudo. A base tem esse nó como All-in Total (regra de 08/10/2026).
    const d = new EstadoMao().atualizar(snap({ ...LJ, naMao: [2], apostas: { 4: 0.5, 5: 1, 0: 2.5, 2: 10 }, stacks: { 2: 0 }, heroiStack: 17.5 }));
    assert.deepEqual(d.pre, { acao: 'vs_3Bet', vilao: 'CO', qtd: 1, callers: [], bet: 10, heroBet: 2.5, allin: true });
});

test('3-bet all-in frio de quem tem menos: open do UTG e shove de 9 do UTG1 => vs_Raise_and_3Bet all-in', () => {
    const d = new EstadoMao().atualizar(snap({ ...LJ, naMao: [6, 7], apostas: { 4: 0.5, 5: 1, 6: 2.2, 7: 9 }, stacks: { 7: 0 }, heroiStack: 30 }));
    assert.deepEqual(d.pre, { acao: 'vs_Raise_and_3Bet', vilao: 'UTG1', qtd: 2, callers: ['UTG'], bet: 9, heroBet: 0, allin: true });
});

test('open all-in de quem tem menos (10 contra os seus 20): vs_All-in com a aposta dele, não o seu stack', () => {
    const d = new EstadoMao().atualizar(snap({ ...LJ, naMao: [6], apostas: { 4: 0.5, 5: 1, 6: 10 }, stacks: { 6: 0 }, heroiStack: 20 }));
    assert.deepEqual(d.pre, { acao: 'vs_All-in', vilao: 'UTG', qtd: 1, callers: [], bet: 10, heroBet: 0, allin: true });
});

test('all-in que cobre o seu stack: a aposta é o que você cobre (o resto volta para ele)', () => {
    const d = new EstadoMao().atualizar(snap({ ...LJ, naMao: [6], apostas: { 4: 0.5, 5: 1, 6: 35 }, stacks: { 6: 0 }, heroiStack: 20 }));
    assert.equal(d.pre.acao, 'vs_All-in');
    assert.equal(d.pre.bet, 20);
    assert.equal(d.pre.allin, true);
});

test('placa "All In" que pisca no OCR: o shove já visto segue all-in no quadro seguinte', () => {
    const e = new EstadoMao();
    const base = { ...LJ, naMao: [6], apostas: { 4: 0.5, 5: 1, 6: 10 }, heroiStack: 20 };
    assert.equal(e.atualizar(snap({ ...base, stacks: { 6: 0 } })).pre.acao, 'vs_All-in');
    const d = e.atualizar(snap({ ...base, stacks: { 6: null } }));
    assert.deepEqual(d.pre, { acao: 'vs_All-in', vilao: 'UTG', qtd: 1, callers: [], bet: 10, heroBet: 0, allin: true });
});

test('all-in curto pagando o seu open (1,9 contra 2,5) não é raise: depois do 3-bet do BB o nó é vs_3Bet, não vs_4Bet', () => {
    const e = new EstadoMao();
    const base = { ...LJ, heroiStack: 37.5 };
    assert.equal(e.atualizar(snap({ ...base, naMao: [3, 4, 5], apostas: { 4: 0.5, 5: 1, 0: 2.5 } })).pre, null);
    assert.equal(e.atualizar(snap({ ...base, naMao: [3, 4, 5], apostas: { 4: 0.5, 5: 1, 0: 2.5, 3: 1.9 }, stacks: { 3: 0 } })).pre, null);
    const d = e.atualizar(snap({ ...base, naMao: [3, 5], apostas: { 4: 0.5, 5: 9, 0: 2.5, 3: 1.9 }, stacks: { 3: 0 } }));
    assert.deepEqual(d.pre, { acao: 'vs_3Bet', vilao: 'BB', qtd: 1, callers: [], bet: 9, heroBet: 2.5 });
});

test('pós-flop: você aposta 3 e o vilão vai all-in por cima com 15 => Vilão 3B com all-in na categoria (spots.py), não shove direto', () => {
    const e = new EstadoMao();
    const base = { dealer: 6, ocupados: [1, 2, 3, 5, 6, 7], naMao: [6], totalAssentos: 8 };
    e.atualizar(snap({ ...base, apostas: { 7: 0.5, 6: 2, 0: 2 } }));
    assert.equal(e.atualizar(snap({ ...base, board: FLOP, apostas: { 0: 3 } })).acao, null);
    const d = e.atualizar(snap({ ...base, board: FLOP, apostas: { 0: 3, 6: 15 }, stacks: { 6: 0 } }));
    assert.deepEqual(d.acao, { acao: '3bet', bet: 15, heroBet: 3, apostador: 'BTN', outroCaller: false, allin: true });
});

test('pós-flop: all-in que abre a rua => Allin, com a aposta real dele (8), não o seu stack', () => {
    const e = new EstadoMao();
    const base = { dealer: 6, ocupados: [1, 2, 3, 5, 6, 7], naMao: [6], totalAssentos: 8 };
    e.atualizar(snap({ ...base, apostas: { 7: 0.5, 6: 2, 0: 2 } }));
    const d = e.atualizar(snap({ ...base, board: FLOP, apostas: { 6: 8 }, stacks: { 6: 0 } }));
    assert.deepEqual(d.acao, { acao: 'Allin', bet: 8, heroBet: 0, apostador: 'BTN', outroCaller: false, allin: true });
});

test('pós-flop multiway: aposta de um vilão e all-in do outro por cima, sem ficha sua na rua => shove direto (Allin)', () => {
    // Você no BTN (dealer 0) abre 2,5; SB e BB pagam. No flop o SB aposta 4 e o BB empurra 30 por cima.
    const e = new EstadoMao();
    const base = { dealer: 0, ocupados: OITO, naMao: [1, 2] };
    e.atualizar(snap({ ...base, apostas: { 1: 0.5, 2: 1, 0: 2.5 } }));
    e.atualizar(snap({ ...base, apostas: { 1: 2.5, 2: 2.5, 0: 2.5 } }));
    e.atualizar(snap({ ...base, board: FLOP, apostas: { 1: 4 } }));
    const d = e.atualizar(snap({ ...base, board: FLOP, apostas: { 1: 4, 2: 30 }, stacks: { 2: 0 } }));
    assert.equal(d.acao.acao, 'Allin');
    assert.equal(d.acao.bet, 30);
    assert.equal(d.acao.apostador, 'BB');
});

test('all-in no pré e você pagou: no flop não há decisão sua (mão encerrada), nem Check inventado', () => {
    const e = new EstadoMao();
    e.atualizar(snap({ ...LJ, naMao: [6], apostas: { 4: 0.5, 5: 1, 6: 10 }, stacks: { 6: 0 }, heroiStack: 20 }));
    assert.equal(e.atualizar(snap({ ...LJ, naMao: [6], apostas: { 4: 0.5, 5: 1, 6: 10, 0: 10 }, stacks: { 6: 0 }, heroiStack: 10 })).pre, null);
    const d = e.atualizar(snap({ ...LJ, naMao: [6], board: FLOP, stacks: { 6: null }, heroiStack: 10 }));
    assert.equal(d.encerrada, true);
    assert.equal(d.acao, null);
    assert.equal(d.vez, false);
});

test('all-in no pré com um terceiro que ainda tem fichas: o pós-flop segue entre você e ele (o all-in não fala mais)', () => {
    // O UTG empurra 10, o UTG1 paga com fichas atrás, você paga. No flop o UTG1 fala antes de você e o UTG (o agressor)
    // não fala mais: o check do UTG1 é de outro defensor, Nenhuma pela regra de 21/10/2026 (antes saía PFC_Check, como
    // se o agressor all-in tivesse passado).
    const e = new EstadoMao();
    e.atualizar(snap({ ...LJ, naMao: [6, 7], apostas: { 4: 0.5, 5: 1, 6: 10, 7: 10 }, stacks: { 6: 0, 7: 40 }, heroiStack: 50 }));
    e.atualizar(snap({ ...LJ, naMao: [6, 7], apostas: { 4: 0.5, 5: 1, 6: 10, 7: 10, 0: 10 }, stacks: { 6: 0, 7: 40 }, heroiStack: 40 }));
    const d = e.atualizar(snap({ ...LJ, naMao: [6, 7], board: FLOP, stacks: { 6: null, 7: null }, heroiStack: 40 }));
    assert.ok(!d.encerrada);
    assert.equal(d.acao.acao, 'No_Action');
    assert.equal(d.vez, true);
});

test('você all-in no pré (o seu stack inteiro na mesa, placa sem número): no flop não há decisão', () => {
    const e = new EstadoMao();
    e.atualizar(snap({ ...LJ, naMao: [3], apostas: { 4: 0.5, 5: 1 }, heroiStack: 20 }));
    assert.equal(e.atualizar(snap({ ...LJ, naMao: [3], apostas: { 4: 0.5, 5: 1, 0: 20 }, heroiStack: null })).pre, null);
    e.atualizar(snap({ ...LJ, naMao: [3], apostas: { 4: 0.5, 5: 1, 0: 20, 3: 20 }, heroiStack: null }));
    const d = e.atualizar(snap({ ...LJ, naMao: [3], board: FLOP, stacks: { 3: null }, heroiStack: null }));
    assert.equal(d.encerrada, true);
    assert.equal(d.acao, null);
});

test('sua vez no pré: o UTG abriu e o UTG1 ainda tem cartas para falar antes de você', () => {
    const e = new EstadoMao();
    const d1 = e.atualizar(snap({ ...LJ, naMao: OITO, apostas: { 4: 0.5, 5: 1, 6: 2.2 } }));
    assert.equal(d1.pre.acao, 'vs_Raise');
    assert.equal(d1.vez, false);
    const d2 = e.atualizar(snap({ ...LJ, naMao: [1, 2, 3, 4, 5, 6], apostas: { 4: 0.5, 5: 1, 6: 2.2 } }));
    assert.equal(d2.vez, true);
});

test('sua vez no pré: você abriu, o CO deu 3-bet e o SB e o BB ainda falam antes de você', () => {
    const e = new EstadoMao();
    const ap = { 4: 0.5, 5: 1, 0: 2.5, 2: 7.5 };
    assert.equal(e.atualizar(snap({ ...LJ, naMao: [2, 4, 5], apostas: ap })).vez, false);
    assert.equal(e.atualizar(snap({ ...LJ, naMao: [2], apostas: ap })).vez, true);
});

test('sua vez no pré: ninguém abriu e quem fala antes de você ainda não largou', () => {
    const e = new EstadoMao();
    assert.equal(e.atualizar(snap({ ...LJ, naMao: OITO, apostas: { 4: 0.5, 5: 1 } })).vez, false);
    const d = e.atualizar(snap({ ...LJ, naMao: [1, 2, 3, 4, 5], apostas: { 4: 0.5, 5: 1 } }));
    assert.equal(d.pre.acao, 'Unopened');
    assert.equal(d.vez, true);
});

test('BB com todo mundo largado: sem decisão até o SB completar', () => {
    // Dealer no 6: 6 BTN, 7 SB, 0 você no BB.
    const e = new EstadoMao();
    const base = { dealer: 6, ocupados: OITO };
    assert.equal(e.atualizar(snap({ ...base, naMao: [7], apostas: { 7: 0.5, 0: 1 } })).vez, false);
    assert.equal(e.atualizar(snap({ ...base, naMao: [], apostas: { 7: 0.5, 0: 1 } })).vez, false);
    const d = new EstadoMao().atualizar(snap({ ...base, naMao: [7], apostas: { 7: 1, 0: 1 } }));
    assert.equal(d.pre.acao, 'vs_Limp');
    assert.equal(d.vez, true);
});

test('pote do começo da rua (o campo POT do app): o "Pote" da mesa já inclui as apostas vivas, não somam de novo', () => {
    // Flop com 10 no centro; o vilão aposta 5: a mesa mostra "Pote: 15". O app soma a aposta por cima do campo, então
    // o campo é 10 (antes ia 15: a aposta de 5 virava 33% do pote, Bet_Small, em vez de 50%, Bet_Medium).
    const e = new EstadoMao();
    const base = { dealer: 6, ocupados: [1, 2, 3, 5, 6, 7], naMao: [6], totalAssentos: 8 };
    e.atualizar(snap({ ...base, apostas: { 7: 0.5, 6: 2, 0: 2 } }));
    const s = snap({ ...base, board: FLOP, apostas: { 6: 5 }, pote: 15 });
    s.poteCentro = null;
    assert.equal(e.atualizar(s).poteRua, 10);
    const comCentro = snap({ ...base, board: FLOP, apostas: { 6: 5 }, pote: 15 });
    comCentro.poteCentro = 10;
    assert.equal(e.atualizar(comCentro).poteRua, 10);
    const aberta = snap({ ...base, board: FLOP, apostas: { 6: 5 }, pote: 15 });
    aberta.consistente = false;
    assert.equal(e.atualizar(aberta).poteRua, null);
});

test('sua vez no pós-flop multiway: o SB apostou e o BB ainda fala antes de você', () => {
    // Você no BTN (dealer 0) abre 2,5; SB e BB pagam.
    const e = new EstadoMao();
    const base = { dealer: 0, ocupados: OITO, naMao: [1, 2] };
    e.atualizar(snap({ ...base, apostas: { 1: 0.5, 2: 1, 0: 2.5 } }));
    e.atualizar(snap({ ...base, apostas: { 1: 2.5, 2: 2.5, 0: 2.5 } }));
    const d1 = e.atualizar(snap({ ...base, board: FLOP, apostas: { 1: 3 } }));
    assert.equal(d1.acao.acao, 'Bet');
    assert.equal(d1.vez, false);
    const d2 = e.atualizar(snap({ ...base, board: FLOP, apostas: { 1: 3, 2: 3 } }));
    assert.equal(d2.vez, true);
});

// ---------------------------------------------------------------- parte 5: stack efetivo (pedido do Lucas, 20/11/2026)
// O menor entre o seu e o do maior vilão que ainda joga a mão, quem já agiu e quem ainda vai falar. Os stacks dos
// cenários são o número da placa no quadro (depois do blind e da aposta na frente).
// Dealer no 0: você BTN, 1 SB, 2 BB, 3 UTG, 4 UTG1, 5 LJ, 6 HJ, 7 CO.
const BTN = { dealer: 0, ocupados: OITO };

test('efetivo: o UTG com 90 abre e você paga com 34 => o seu 34', () => {
    const d = new EstadoMao().atualizar(snap({ ...LJ, naMao: [1, 2, 3, 4, 5, 6], apostas: { 4: 0.5, 5: 1, 6: 2 }, stacks: { 6: 88 }, heroiStack: 34 }));
    assert.equal(d.pre.acao, 'vs_Raise');
    assert.equal(d.stackEfetivo, 34);
});

test('efetivo: o UTG que tinha 10 abre 2 e você no BB com 70 => 9 na chave (o seu blind é parte dos 10 dele), 8 atrás no flop', () => {
    // Dealer no 6: 6 BTN, 7 SB (largou), 0 você no BB, 1 UTG.
    const base = { dealer: 6, ocupados: OITO, naMao: [1] };
    const e = new EstadoMao();
    const d = e.atualizar(snap({ ...base, apostas: { 7: 0.5, 0: 1, 1: 2 }, stacks: { 1: 8 }, heroiStack: 70 }));
    assert.equal(d.heroiPos, 'BB');
    assert.equal(d.pre.acao, 'vs_Raise');
    assert.equal(d.vez, true);
    assert.equal(d.stackInicio, 70);
    assert.equal(d.stackEfetivo, 9);
    e.atualizar(snap({ ...base, apostas: { 7: 0.5, 0: 2, 1: 2 }, stacks: { 1: 8 }, heroiStack: 69 }));
    const f = e.atualizar(snap({ ...base, board: FLOP, stacks: { 1: 8 }, heroiStack: 69 }));
    assert.equal(f.acao.acao, 'No_Action');
    assert.equal(f.stackEfetivo, 9);
    assert.equal(f.atrasEfetivo, 8);
});

test('efetivo: o UTG que tinha 10 abre, você no BTN com 30 e os blinds com 32 ainda falam => o seu 30 (eles cobrem você)', () => {
    const d = new EstadoMao().atualizar(snap({ ...BTN, naMao: [1, 2, 3], apostas: { 1: 0.5, 2: 1, 3: 2 }, stacks: { 1: 32, 2: 32, 3: 8 }, heroiStack: 30 }));
    assert.equal(d.pre.acao, 'vs_Raise');
    assert.equal(d.vez, true);
    assert.equal(d.stackEfetivo, 30);
});

test('efetivo no flop: com o UTG de 10 e os blinds de 32, segue 30 se os blinds pagam e cai para 10 se eles largam', () => {
    const abre = snap({ ...BTN, naMao: [1, 2, 3], apostas: { 1: 0.5, 2: 1, 3: 2 }, stacks: { 1: 32, 2: 32, 3: 8 }, heroiStack: 30 });

    const pagam = new EstadoMao();
    pagam.atualizar(abre);
    pagam.atualizar(snap({ ...BTN, naMao: [1, 2, 3], apostas: { 1: 2, 2: 2, 3: 2, 0: 2 }, stacks: { 1: 30.5, 2: 31, 3: 8 }, heroiStack: 28 }));
    const f1 = pagam.atualizar(snap({ ...BTN, naMao: [1, 2, 3], board: FLOP, stacks: { 1: 30.5, 2: 31, 3: 8 }, heroiStack: 28 }));
    assert.equal(f1.stackEfetivo, 30);
    assert.equal(f1.atrasEfetivo, 28);

    const largam = new EstadoMao();
    largam.atualizar(abre);
    // Você já pagou quando os blinds largam: o spot do pré que você jogou (a 30) não muda.
    const p2 = largam.atualizar(snap({ ...BTN, naMao: [3], apostas: { 1: 0.5, 2: 1, 3: 2, 0: 2 }, stacks: { 3: 8 }, heroiStack: 28 }));
    assert.equal(p2.pre, null);
    assert.equal(p2.stackEfetivo, 30);
    const f2 = largam.atualizar(snap({ ...BTN, naMao: [3], board: FLOP, stacks: { 3: 8 }, heroiStack: 28 }));
    assert.equal(f2.stackEfetivo, 10);
    assert.equal(f2.atrasEfetivo, 8);
});

test('efetivo: o SB com 35 ainda fala e cobre você => o seu 30, com o UTG1 de 10 e o BB de 6', () => {
    const d = new EstadoMao().atualizar(snap({ ...BTN, naMao: [1, 2, 4], apostas: { 1: 0.5, 2: 1, 4: 2 }, stacks: { 1: 35, 2: 6, 4: 8 }, heroiStack: 30 }));
    assert.equal(d.pre.acao, 'vs_Raise');
    assert.equal(d.vez, true);
    assert.equal(d.stackEfetivo, 30);
});

test('efetivo: quem ainda vai falar entra na conta e o blind dele também (largam até você no CO com 40: BTN 15, SB 12, BB 8 => 15)', () => {
    // Dealer no 1: 1 BTN, 2 SB, 3 BB, 0 você no CO.
    const d = new EstadoMao().atualizar(snap({ dealer: 1, ocupados: OITO, naMao: [1, 2, 3], apostas: { 2: 0.5, 3: 1 }, stacks: { 1: 15, 2: 12, 3: 8 }, heroiStack: 40 }));
    assert.equal(d.heroiPos, 'CO');
    assert.equal(d.pre.acao, 'Unopened');
    assert.equal(d.vez, true);
    assert.equal(d.stackEfetivo, 15);
    // O BTN larga: os blinds têm 12,5 e 9 com o que já puseram.
    const d2 = new EstadoMao().atualizar(snap({ dealer: 1, ocupados: OITO, naMao: [2, 3], apostas: { 2: 0.5, 3: 1 }, stacks: { 2: 12, 3: 8 }, heroiStack: 40 }));
    assert.equal(d2.stackEfetivo, 12.5);
});

test('efetivo: vilão com cartas sem stack lido conta como quem cobre você (fica o seu); lido uma vez, vale na rua', () => {
    const base = { ...BTN, naMao: [1, 2, 3], apostas: { 1: 0.5, 2: 1, 3: 2 }, heroiStack: 30 };
    assert.equal(new EstadoMao().atualizar(snap({ ...base, stacks: { 1: 3, 2: 3, 3: null } })).stackEfetivo, 30);
    const e = new EstadoMao();
    assert.equal(e.atualizar(snap({ ...base, stacks: { 1: 3, 2: 3, 3: 8 } })).stackEfetivo, 10);
    // A placa do UTG some do OCR (cursor em cima): o 10 dele já visto segue valendo.
    assert.equal(e.atualizar(snap({ ...base, stacks: { 1: 3, 2: 3, 3: null } })).stackEfetivo, 10);
});

test('fichas indo para o pote no fim do pré não baixam o seu stack do começo da mão (a chave do pós-flop inteiro)', () => {
    // Você no BTN com 30 paga o open de 2 do UTG, que tinha 50; a mesa fica sem aposta antes de o flop sair.
    const base = { ...BTN, naMao: [3] };
    const e = new EstadoMao();
    e.atualizar(snap({ ...base, apostas: { 1: 0.5, 2: 1, 3: 2 }, stacks: { 3: 48 }, heroiStack: 30 }));
    e.atualizar(snap({ ...base, apostas: { 1: 0.5, 2: 1, 3: 2, 0: 2 }, stacks: { 3: 48 }, heroiStack: 28 }));
    assert.equal(e.atualizar(snap({ ...base, stacks: { 3: 48 }, heroiStack: 28 })).stackInicio, 30);
    const f = e.atualizar(snap({ ...base, board: FLOP, stacks: { 3: 48 }, heroiStack: 28 }));
    assert.equal(f.stackInicio, 30);
    assert.equal(f.stackEfetivo, 30);
    assert.equal(f.atrasEfetivo, 28);
});

test('efetivo: quadro com a conta do pote aberta ou no meio de uma animação não muda as fichas de ninguém', () => {
    const base = { ...BTN, naMao: [3], apostas: { 1: 0.5, 2: 1, 3: 2 }, heroiStack: 30 };
    const e = new EstadoMao();
    assert.equal(e.atualizar(snap({ ...base, stacks: { 3: 8 } })).stackEfetivo, 10);
    const aberta = snap({ ...base, stacks: { 3: 80 } });
    aberta.consistente = false;
    assert.equal(e.atualizar(aberta).stackEfetivo, 10);
    const animando = snap({ ...base, stacks: { 3: 80 } });
    animando.assentado = false;
    assert.equal(e.atualizar(animando).stackEfetivo, 10);
});

test('fast-fold após ver cartas na mão não expulsa CO/BTN para foraDaMao (caso Bedis123 HJ em MAO_AD)', () => {
    // 8-max com dealer na cadeira 6 (BTN), 7 SB, 0 você BB, 4 Bedis123 HJ, 5 petshop38 CO, 6 tagDaddy1 BTN.
    const e = new EstadoMao();
    // Quadro 1: todos receberam cartas.
    const q1 = snap({ dealer: 6, ocupados: OITO, naMao: [1, 2, 3, 4, 5, 6, 7], apostas: { 7: 0.5, 0: 1 }, heroiStack: 55 });
    q1.turno = 1;
    assert.equal(e.atualizar(q1).posicoes[4], 'HJ');
    // Quadro 2: Bedis123 (4) abriu, CO (5) e BTN (6) deram fast-fold enquanto a barra ainda piscava no 4 em quadro inconsistente.
    const q2 = snap({ dealer: 6, ocupados: OITO, naMao: [4, 7], apostas: { 7: 0.5, 0: 1 }, heroiStack: 55 });
    q2.turno = 4;
    q2.consistente = false;
    assert.equal(e.atualizar(q2).posicoes[4], 'HJ');
    // Mesmo em quadro consistente com barra atrasada no 4, cadeiras 5 e 6 já foram vistas na mão e o 6 é o dealer.
    const q3 = snap({ dealer: 6, ocupados: OITO, naMao: [4], apostas: { 7: 0.5, 0: 1, 4: 2 }, heroiStack: 55 });
    q3.turno = 4;
    assert.equal(e.atualizar(q3).posicoes[4], 'HJ');
    // Flop contra Bedis123 (4): segue HJ, nunca BTN.
    const f = e.atualizar(snap({ dealer: 6, ocupados: OITO, naMao: [4], board: ['5P', '2P', 'AC'], pote: 23.3, heroiStack: 55 }));
    assert.equal(f.heroiPos, 'BB');
    assert.equal(f.viloes.vilao, 'HJ');
});

test('semRaise: all-in que cobre o seu stack marca semRaise (Pago vai pro slot direito), shove menor deixa raise livre', () => {
    // Shove de 11,1 cobrindo o seu 7,79 + 1 BB (= 8,79) => semRaise: true.
    const d1 = new EstadoMao().atualizar(snap({
        dealer: 5, ocupados: OITO, naMao: [1], apostas: { 7: 0.5, 0: 1, 1: 11.1 },
        stacks: { 1: 0 }, heroiStack: 7.79
    }));
    assert.equal(d1.pre.acao, 'vs_All-in');
    assert.equal(d1.semRaise, true);

    // Shove de 9,69 menor que o seu stack de 10,3 => ainda há botão de Aumento (semRaise ausente).
    const d2 = new EstadoMao().atualizar(snap({
        dealer: 3, ocupados: OITO, naMao: [1, 2, 3, 4, 5, 6, 7], apostas: { 4: 0.5, 5: 1, 6: 3, 7: 9.69 },
        stacks: { 7: 0 }, heroiStack: 10.3
    }));
    assert.equal(d2.pre.allin, true);
    assert.equal(d2.semRaise, undefined);
});

test('mãos reais MAO_AD..MAO_AI: HJ no pós-flop (MAO_AD), side pots sem aposta falsa (MAO_AG), SB open e SB limp no BB (MAO_AH/AI)', {
    skip: !fs.existsSync(path.join(DIR, 'MAO_AD_1.png')) || !fs.existsSync(path.join(DIR, 'MAO_AG2.png'))
}, async () => {
    const dAD = new EstadoMao().atualizar(await lerFrame('MAO_AD_1.png', 1));
    assert.equal(dAD.heroiPos, 'BB');
    assert.equal(dAD.viloes.vilao, 'HJ');
    assert.equal(dAD.poteRua, 23.3);
    assert.equal(dAD.vez, true);

    const dAG = new EstadoMao().atualizar(await lerFrame('MAO_AG2.png', 0));
    assert.equal(dAG.heroiPos, 'HJ');
    assert.equal(dAG.poteRua, 7.38);
    assert.equal(dAG.acao.acao, 'Check');
    assert.equal(dAG.acao.bet, 0);
    assert.deepEqual(dAG.viloes.lista, ['SB', 'BB', 'UTG1']);
    assert.equal(dAG.vez, true);

    const dAH = new EstadoMao().atualizar(await lerFrame('MAO_AH_2.png', 0));
    assert.equal(dAH.heroiPos, 'BB');
    assert.deepEqual(dAH.pre, { acao: 'vs_Raise', vilao: 'SB', qtd: 1, callers: [], bet: 3.7, heroBet: 0 });
    assert.equal(dAH.vez, true);

    const dAI = new EstadoMao().atualizar(await lerFrame('MAO_AI_2.png', 0));
    assert.equal(dAI.heroiPos, 'BB');
    assert.deepEqual(dAI.pre, { acao: 'vs_Limp', vilao: 'SB', qtd: 1, callers: [], bet: 0, heroBet: 0 });
    assert.equal(dAI.vez, true);

    if (fs.existsSync(path.join(DIR, 'MAO_AJ_2.png'))) {
        // MAO_AJ_2: você no SB completou (1 BB), HJ limpou e pagou o all-in de 13,3 BB do BB => vs_All-in BB + caller HJ (2 vilões).
        const dAJ = new EstadoMao().atualizar(await lerFrame('MAO_AJ_2.png', 0));
        assert.equal(dAJ.heroiPos, 'SB');
        assert.deepEqual(dAJ.pre, { acao: 'vs_All-in', vilao: 'BB', qtd: 2, callers: ['HJ'], bet: 13.3, heroBet: 0, allin: true });
        assert.equal(dAJ.vez, true);
    }

    if (fs.existsSync(path.join(DIR, 'MAO_AK_1.png'))) {
        // MAO_AK_1: você no BB; LJ abre 2,02, HJ paga, CO dá 3-bet 6,03 => vs_Raise_and_3Bet CO com LJ e HJ (3 vilões).
        const dAK = new EstadoMao().atualizar(await lerFrame('MAO_AK_1.png', 0));
        assert.equal(dAK.heroiPos, 'BB');
        assert.deepEqual(dAK.pre, { acao: 'vs_Raise_and_3Bet', vilao: 'CO', qtd: 3, callers: ['LJ', 'HJ'], bet: 6.03, heroBet: 0 });
        assert.equal(dAK.vez, true);
    }
});

test('MAO_AJ sequência ao vivo: HJ limpa, você completa no SB, BB vai all-in 13,3 e HJ paga => vs_All-in BB + caller HJ', () => {
    const e = new EstadoMao();
    // Quadro 1: HJ (5) limpou 1, você SB (0) completou 1, BB (1) tem 1.
    e.atualizar(snap({ ...SB, naMao: [1, 5], apostas: { 0: 1, 1: 1, 5: 1 }, stacks: { 1: 12.3, 5: 33.8 }, heroiStack: 24.1 }));
    // Quadro 2: BB vai all-in 13,3 (HJ ainda por falar).
    const d1 = e.atualizar(snap({ ...SB, naMao: [1, 5], apostas: { 0: 1, 1: 13.3, 5: 1 }, stacks: { 1: 0, 5: 33.8 }, heroiStack: 24.1 }));
    assert.deepEqual(d1.pre, { acao: 'vs_All-in', vilao: 'BB', qtd: 2, callers: ['HJ'], bet: 13.3, heroBet: 0, allin: true });
    assert.equal(d1.vez, false);
    // Quadro 3: HJ paga o all-in de 13,3; a vez chega em você no SB.
    const d2 = e.atualizar(snap({ ...SB, naMao: [1, 5], apostas: { 0: 1, 1: 13.3, 5: 13.3 }, stacks: { 1: 0, 5: 21.5 }, heroiStack: 24.1 }));
    assert.deepEqual(d2.pre, { acao: 'vs_All-in', vilao: 'BB', qtd: 2, callers: ['HJ'], bet: 13.3, heroBet: 0, allin: true });
    assert.equal(d2.vez, true);
});

test('multiway OOP no BB com SB e CO: check do SB neutro ou defensor vira No_Action; check do SB agressor vira Check; bet do SB defensor marca outroCaller (PFC_Bet)', () => {
    // Dealer no 6: 6 BTN, 7 SB, 0 você BB, 5 CO.
    const base = { dealer: 6, ocupados: OITO, naMao: [5, 7] };

    // 1) Pote LIMP (NEUTRO): CO limpa, SB completa, você BB checa. No flop SB passa e CO fala depois => No_Action!
    const eLimp = new EstadoMao();
    eLimp.atualizar(snap({ ...base, apostas: { 7: 1, 0: 1, 5: 1 } }));
    const fLimp = eLimp.atualizar(snap({ ...base, board: FLOP }));
    assert.equal(fLimp.contexto.papel, 'NEUTRO');
    assert.equal(fLimp.acao.acao, 'No_Action');
    // Se SB neutro apostar no flop => Bet (leitura-mesa aplica PFCC_Bet pela linhagem NEUTRO).
    const fLimpBet = eLimp.atualizar(snap({ ...base, board: FLOP, apostas: { 7: 2 } }));
    assert.equal(fLimpBet.acao.acao, 'Bet');
    assert.equal(fLimpBet.acao.outroCaller, false);

    // 2) Turn após flop CHECK-CHECK (NEUTRO): SB passa com CO atrás => No_Action!
    const eTurn = new EstadoMao();
    eTurn.atualizar(snap({ ...base, apostas: { 7: 0.5, 0: 1, 5: 2.2 } }));
    eTurn.atualizar(snap({ ...base, apostas: { 7: 2.2, 0: 2.2, 5: 2.2 } }));
    eTurn.atualizar(snap({ ...base, board: FLOP }));
    const tCheck = eTurn.atualizar(snap({ ...base, board: [...FLOP, '2P'] }));
    assert.equal(tCheck.contexto.papel, 'NEUTRO');
    assert.equal(tCheck.acao.acao, 'No_Action');

    // 3) Pote SRP com CO agressor: SB (defensor) checa => No_Action; SB aposta => Bet com outroCaller:true (PFC_Bet).
    const eDef = new EstadoMao();
    eDef.atualizar(snap({ ...base, apostas: { 7: 0.5, 0: 1, 5: 2.2 } }));
    eDef.atualizar(snap({ ...base, apostas: { 7: 2.2, 0: 2.2, 5: 2.2 } }));
    const fDefCheck = eDef.atualizar(snap({ ...base, board: FLOP }));
    assert.equal(fDefCheck.contexto.papel, 'DEFENSOR');
    assert.equal(fDefCheck.acao.acao, 'No_Action');
    const fDefBet = eDef.atualizar(snap({ ...base, board: FLOP, apostas: { 7: 3 } }));
    assert.equal(fDefBet.acao.acao, 'Bet');
    assert.equal(fDefBet.acao.outroCaller, true);

    // 4) Pote SRP com SB AGRESSOR (ex: CO limpou, SB deu iso 4, você BB e CO pagaram): SB passa => Check (PFR_Check)!
    const eSbAgg = new EstadoMao();
    eSbAgg.atualizar(snap({ ...base, apostas: { 5: 1, 7: 4, 0: 1 } }));
    eSbAgg.atualizar(snap({ ...base, apostas: { 5: 4, 7: 4, 0: 4 } }));
    const fSbAgg = eSbAgg.atualizar(snap({ ...base, board: FLOP }));
    assert.equal(fSbAgg.contexto.papel, 'DEFENSOR');
    assert.equal(fSbAgg.contexto.agressor, 7);
    assert.equal(fSbAgg.acao.acao, 'Check');
});

test('all-in pré-flop confirmado (stack === 0) é registrado mesmo se outro rótulo da mesa falhou (consistente:false)', () => {
    const e = new EstadoMao();
    // 9-max simplificado: dealer=0 (herói BTN), SB=1 (0.5), BB=2 (1), vilão LJ=6 all-in 21.2 BB com stack=0
    const s = snap({
        dealer: 0,
        ocupados: [1, 2, 4, 6],
        naMao: [1, 2, 4, 6],
        apostas: { 1: 0.5, 2: 1, 6: 21.2 },
        stacks: { 6: 0 },
        heroiStack: 10.4,
        pote: 25.8
    });
    s.consistente = false;
    const d = e.atualizar(s);
    assert.equal(d.pre.acao, 'vs_All-in');
    assert.equal(d.pre.allin, true);
    assert.equal(d.pre.bet, 10.4);
});
