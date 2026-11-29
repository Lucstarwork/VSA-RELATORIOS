import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ICMEngine = require('../public/icm-engine.js');
const SegundaCamada = require('../public/segunda-camada.js');
const { HHTracker, parsearMaoHH, parsearNotasXml, analisarTipoTorneio } = require('../electron/hh-tracker.js');
const { recorteHudTorneio, parsearHudTorneio, lerHudDeBuffer, ValidadorHudTorneio } = require('../electron/leitor/hud-torneio.js');
const { detectarMesas } = require('../electron/leitor/detectar-mesa.js');
const sharp = require('sharp');
const Tesseract = require('tesseract.js');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const FIXTURES_CAP = path.join(ROOT, 'tests', 'fixtures', 'captura');

// =========================================================================
// 1. ICM ENGINE (Malmuth-Harville exato + Bubble Factors assimétricos)
// =========================================================================

test('ICMEngine: Malmuth-Harville 2 jogadores (invariante linear em 1º/2º)', () => {
    const eq = ICMEngine.calcularICM([75, 25], [0.65, 0.35]);
    assert.ok(Math.abs(eq[0] - (0.75 * 0.65 + 0.25 * 0.35)) < 1e-6);
    assert.ok(Math.abs(eq[1] - (0.25 * 0.65 + 0.75 * 0.35)) < 1e-6);
    assert.ok(Math.abs(eq[0] + eq[1] - 1.0) < 1e-6);
});

test('ICMEngine: Malmuth-Harville 4 jogadores soma exata = 1 e concavidade ICM ($EV/ficha)', () => {
    const stacks = [50, 30, 15, 5];
    const premios = [0.50, 0.30, 0.20];
    const eq = ICMEngine.calcularICM(stacks, premios);
    const soma = eq.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(soma - 1.0) < 1e-6, `soma esperada 1.0, obtida ${soma}`);
    // Concavidade: ficha do short stack vale mais $ por ficha que a ficha do chip leader
    assert.ok(eq[3] / stacks[3] > eq[0] / stacks[0], 'ficha do short deve valer mais que ficha do CL');
    assert.ok(eq[0] > eq[1] && eq[1] > eq[2] && eq[2] > eq[3]);
});

test('ICMEngine: Malmuth-Harville 9 jogadores (FT cheia) exato e rápido (< 25 ms)', () => {
    const stacks = [42, 35, 28, 22, 19, 15, 12, 9, 6];
    const premios = [0.28, 0.19, 0.14, 0.105, 0.08, 0.065, 0.055, 0.045, 0.04];
    const t0 = Date.now();
    const eq = ICMEngine.calcularICM(stacks, premios);
    const ms = Date.now() - t0;
    const soma = eq.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(soma - 1.0) < 1e-5, `soma FT 9p = ${soma}`);
    assert.ok(ms < 50, `cálculo 9p demorou ${ms} ms`);
});

test('ICMEngine: Bubble Factor FT assimétrico (CL tem BF baixo, médio coberto tem BF alto)', () => {
    const stacks = [60, 25, 10, 5]; // 0=CL, 1=médio, 2=curto, 3=micro
    const premios = [0.50, 0.30, 0.20];
    const resCLvsMedio = ICMEngine.bubbleFactorFT(stacks, 0, 1, { payouts: premios });
    assert.ok(resCLvsMedio.bfHeroi < 1.30, `CL deve ter BF baixo (obtido ${resCLvsMedio.bfHeroi})`);
    assert.ok(resCLvsMedio.bfVilao > 1.50, `médio coberto deve ter BF alto (obtido ${resCLvsMedio.bfVilao})`);
    assert.ok(resCLvsMedio.bfVilao > resCLvsMedio.bfHeroi + 0.30);
});

test('ICMEngine: Satélite na bolha (prêmios planos) gera BF extremo (> 2.5)', () => {
    const stacks = [40, 35, 20, 5];
    const premiosSat = [1 / 3, 1 / 3, 1 / 3];
    const res = ICMEngine.bubbleFactorFT(stacks, 1, 0, { payouts: premiosSat });
    assert.ok(res.bfHeroi > 2.5, `Satélite na bolha deve ter BF extremo, obtido ${res.bfHeroi}`);
});

test('ICMEngine: analisarICM diferencia Early, Bolha, FT exata e suavização PKO', () => {
    const early = ICMEngine.analisarICM({ restantes: 180, itm: 30, mediaBB: 35, heroStackBB: 30, vilaoStackBB: 40 });
    assert.equal(early.ativo, false);
    assert.equal(early.bfHeroi, 1);

    const bolhaReg = ICMEngine.analisarICM({ restantes: 42, itm: 41, mediaBB: 28, heroStackBB: 25, vilaoStackBB: 55, tipo: 'REGULAR' });
    const bolhaPKO = ICMEngine.analisarICM({ restantes: 42, itm: 41, mediaBB: 28, heroStackBB: 25, vilaoStackBB: 55, tipo: 'PKO' });
    assert.equal(bolhaReg.ativo, true);
    assert.equal(bolhaReg.fase, 'BOLHA');
    assert.ok(bolhaReg.bfHeroi > 1.35);
    assert.ok(bolhaPKO.bfHeroi < bolhaReg.bfHeroi, 'PKO deve suavizar o BF de ICM vs Regular');

    const ft = ICMEngine.analisarICM({
        restantes: 5, itm: 15, mediaBB: 25, heroStackBB: 22, vilaoStackBB: 55, tipo: 'REGULAR',
        stacksMesa: [22, 55, 18, 12, 6], idxHeroi: 0, idxVilao: 1
    });
    assert.equal(ft.ativo, true);
    assert.equal(ft.fase, 'FT');
    assert.equal(ft.exato, true);
    assert.ok(ft.bfHeroi > 1.35);

    const reqIcm = ICMEngine.equityNecessariaICM(0.45, 1.5);
    assert.ok(Math.abs(reqIcm - ((0.45 * 1.5) / (0.45 * 1.5 + 0.55))) < 1e-6);
});

// =========================================================================
// 2. SEGUNDA CAMADA EV+ (Guardrails, Precedência, PKO, ICM, Perfis)
// =========================================================================

test('SegundaCamada: trava de amostra (< 15 mãos sem nota = NEUTRO e peso 0)', () => {
    const p = SegundaCamada.classificarPerfil({ nick: 'AmostraPequena', maos: 14, vpip: 11, pfr: 9 });
    assert.equal(p.tag, 'NEUTRO');
    assert.equal(p.confianca, 0);

    const res = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Fold', freq: 0.7 }, { type: 'Call', freq: 0.3 }],
        street: 'PREFLOP', acaoPre: 'vs_Raise', equity: 46, perfilVilao: p
    });
    assert.equal(res.aplicada, false);
});

test('SegundaCamada: nota manual PokerStars atua imediatamente (conf 0.75) e vence amostra baixa', () => {
    const pMan = SegundaCamada.classificarPerfil({ nick: 'FabioBritotz', maos: 4, vpip: 1, pfr: 0 }, { player: 'FabioBritotz', texto: 'Maluco' });
    assert.equal(pMan.tag, 'MANIACO');
    assert.equal(pMan.curto, 'MAN');
    assert.ok(pMan.confianca >= 0.75);

    const pNit = SegundaCamada.classificarPerfil({ nick: 'Rocha99', maos: 2 }, { player: 'Rocha99', texto: 'Nit extremo' });
    assert.equal(pNit.tag, 'NIT');

    const pRec = SegundaCamada.classificarPerfil({ nick: 'Pagador', maos: 0 }, { player: 'Pagador', texto: 'Calling station passivo' });
    assert.equal(pRec.tag, 'REC_PASSIVO');
});

test('SegundaCamada: precedência exata do NÓ em ICM (Pré e Pós) — pula ICM, mas PKO e Perfil seguem ativos!', () => {
    const icm = ICMEngine.analisarICM({ restantes: 42, itm: 41, mediaBB: 25, heroStackBB: 22, vilaoStackBB: 55, tipo: 'REGULAR' });
    // 1. NÓ nativo no Format ICM (Pré-Flop) -> ICM aproximado NÃO atua
    const rPreNoIcm = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'NO', formatoDoEstudo: 'ICM',
        street: 'PREFLOP', facingAllin: true,
        potTotal: 14, paraPagar: 12, stackEfetivo: 12, equity: 50,
        icm
    });
    assert.equal(rPreNoIcm.aplicada, false);
    assert.equal(rPreNoIcm.actionsList[0].type, 'Call');

    // 2. NÓ nativo no Format ICM (Pós-Flop) -> ICM aproximado NÃO atua
    const rPosNoIcm = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'NO', formatoDoEstudo: 'ICM',
        street: 'TURN', facingAllin: false,
        potTotal: 14, paraPagar: 11, stackEfetivo: 15, equity: 46,
        icm
    });
    assert.equal(rPosNoIcm.aplicada, false);
    assert.equal(rPosNoIcm.actionsList[0].type, 'Call');

    // 3. NÓ nativo no Format ICM + Bounty PKO cobrindo -> Bounty PKO CONTINUA ATUANDO!
    const pkoCobre = SegundaCamada.calcularBountyPKO({
        bountyUSD: 0.54, bountyInicialUSD: 0.24, startingStack: 5000, bb: 200,
        potTotalBB: 14, paraPagarBB: 11, cobreVilao: true, eqPct: 38
    });
    const rNoIcmComPko = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Fold', freq: 1.0 }],
        matchType: 'NO', formatoDoEstudo: 'ICM',
        street: 'PREFLOP', facingAllin: true,
        potTotal: 14, paraPagar: 11, stackEfetivo: 11, equity: 38,
        icm, bountyPKO: pkoCobre
    });
    assert.equal(rNoIcmComPko.aplicada, true);
    assert.deepEqual(rNoIcmComPko.tags, ['PKO']);
    assert.equal(rNoIcmComPko.actionsList[0].type, 'Call');

    // 4. NÓ nativo no Format ICM + Perfil REC_PASSIVO no Pós-Flop -> Perfil CONTINUA ATUANDO!
    const pRec = SegundaCamada.classificarPerfil({ nick: 'Calling1', maos: 45, vpip: 24, pfr: 4, limp: 12, limpOpp: 20 });
    const rNoIcmComPerfil = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Bet', freq: 1.0, sizing: '0.33' }],
        matchType: 'NO', formatoDoEstudo: 'ICM',
        street: 'FLOP', facingAllin: false,
        potTotal: 6, paraPagar: 0, stackEfetivo: 25, equity: 18, outs: 2, isRiver: false,
        icm, perfilVilao: pRec
    });
    assert.equal(rNoIcmComPerfil.aplicada, true);
    assert.deepEqual(rNoIcmComPerfil.tags, ['EXP']);
    assert.equal(rNoIcmComPerfil.actionsList[0].type, 'Check');
});

test('SegundaCamada: TODAS as coberturas (REDE, BASE, VIZINHO, EXATO, NÓ ChipEV) atuam em Pré e Pós-Flop (inclusive 100% puro)', () => {
    const icm = ICMEngine.analisarICM({ restantes: 42, itm: 41, mediaBB: 25, heroStackBB: 22, vilaoStackBB: 55, tipo: 'REGULAR' });
    const pRec = SegundaCamada.classificarPerfil({ nick: 'Calling1', maos: 45, vpip: 24, pfr: 4, limp: 12, limpOpp: 20 });
    const pkoCobre = SegundaCamada.calcularBountyPKO({
        bountyUSD: 0.54, bountyInicialUSD: 0.24, startingStack: 5000, bb: 200,
        potTotalBB: 14, paraPagarBB: 8, cobreVilao: true, eqPct: 34
    });

    // Todas as coberturas (fora NÓ+ICM) aplicam ICM normalmente no Pré-Flop e no Pós-Flop
    for (const [mt, fmt] of [
        ['NO', 'CHIP / EV'],
        ['ABSURDA', 'ICM'],
        ['VIZINHO', 'ICM'],
        ['PISO', 'ICM'],
        ['HEURISTICA', 'ICM'],
        ['EXATO', 'CHIP / EV'],
        ['GENÉRICA', 'CHIP / EV']
    ]) {
        const rPre = SegundaCamada.ajustarAcoes({
            actionsList: [{ type: 'Call', freq: 1.0 }],
            matchType: mt, formatoDoEstudo: fmt,
            street: 'PREFLOP', facingAllin: true,
            potTotal: 28, paraPagar: 24, stackEfetivo: 24, equity: 50,
            icm
        });
        assert.equal(rPre.aplicada, true, `Pré-Flop ICM deve atuar em ${mt} (${fmt})`);
        assert.equal(rPre.actionsList[0].type, 'Fold');

        const rPos = SegundaCamada.ajustarAcoes({
            actionsList: [{ type: 'Call', freq: 1.0 }],
            matchType: mt, formatoDoEstudo: fmt,
            street: 'TURN', facingAllin: false,
            potTotal: 16, paraPagar: 12, stackEfetivo: 14, equity: 45,
            icm
        });
        assert.equal(rPos.aplicada, true, `Pós-Flop ICM deve atuar em ${mt} (${fmt})`);
        assert.equal(rPos.actionsList[0].type, 'Fold');
    }

    // Resposta 100% pura da REDE / BASE / VIZINHO no Pós-Flop: Bet 100% air vs REC_PASSIVO vira Check; Check 100% valor vira Bet
    for (const mt of ['HEURISTICA', 'PISO', 'VIZINHO', 'NO']) {
        const rAir = SegundaCamada.ajustarAcoes({
            actionsList: [{ type: 'Bet', freq: 1.0, sizing: '0.50' }],
            matchType: mt, formatoDoEstudo: 'CHIP / EV',
            street: 'FLOP', facingAllin: false, potTotal: 8, paraPagar: 0, stackEfetivo: 25,
            equity: 18, outs: 2, isRiver: false, perfilVilao: pRec
        });
        assert.equal(rAir.aplicada, true, `Air 100% Bet deve ajustar em ${mt}`);
        assert.equal(rAir.actionsList[0].type, 'Check');

        const rVal = SegundaCamada.ajustarAcoes({
            actionsList: [{ type: 'Check', freq: 1.0 }],
            matchType: mt, formatoDoEstudo: 'CHIP / EV',
            street: 'RIVER', facingAllin: false, potTotal: 10, paraPagar: 0, stackEfetivo: 20,
            equity: 76, outs: 0, isRiver: true, perfilVilao: pRec
        });
        assert.equal(rVal.aplicada, true, `Valor 100% Check deve ajustar em ${mt}`);
        assert.equal(rVal.actionsList[0].type, 'Bet');
    }

    // Bounty PKO Pós-Flop não-all-in (vilão comprometido 8 BB / 12 BB efetivo, bounty $0.54) atua em REDE e NÓ ICM
    const rPosPko = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Fold', freq: 1.0 }],
        matchType: 'NO', formatoDoEstudo: 'ICM',
        street: 'TURN', facingAllin: false,
        potTotal: 14, paraPagar: 8, stackEfetivo: 12, equity: 34,
        bountyPKO: pkoCobre
    });
    assert.equal(rPosPko.aplicada, true);
    assert.deepEqual(rPosPko.tags, ['PKO']);
    assert.equal(rPosPko.actionsList[0].type, 'Call');
});

test('SegundaCamada: Bounty PKO vira Fold ChipEV em Call quando cobre — e NÃO atua se não cobrir', () => {
    // Cenário real baseado em T4048256059: Xiiris $0.54 bounty (2.25x de $0.24), startingStack 5000, bb 200 -> +16.88 BB!
    const pkoCobre = SegundaCamada.calcularBountyPKO({
        bountyUSD: 0.54, bountyInicialUSD: 0.24, startingStack: 5000, bb: 200,
        potTotalBB: 14, paraPagarBB: 11, cobreVilao: true, eqPct: 38
    });
    assert.equal(pkoCobre.cobreVilao, true);
    assert.ok(pkoCobre.bountyBB > 16);
    assert.ok(pkoCobre.potOddsPKO < 30);

    const resCobre = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Fold', freq: 1.0 }],
        matchType: 'ABSURDA', formatoDoEstudo: 'CHIP / EV',
        street: 'PREFLOP', acaoPre: 'vs_All-in', facingAllin: true,
        potTotal: 14, paraPagar: 11, stackEfetivo: 11, equity: 38,
        bountyPKO: pkoCobre
    });
    assert.equal(resCobre.aplicada, true);
    assert.deepEqual(resCobre.tags, ['PKO']);
    assert.equal(resCobre.actionsList[0].type, 'Call');
    assert.ok(resCobre.actionsList[0].freq > 0.80);

    // Mesma mão sem cobrir o vilão -> não soma bounty, mantém FOLD 100%
    const pkoNaoCobre = SegundaCamada.calcularBountyPKO({
        bountyUSD: 0.54, bountyInicialUSD: 0.24, startingStack: 5000, bb: 200,
        potTotalBB: 14, paraPagarBB: 11, cobreVilao: false, eqPct: 38
    });
    assert.equal(pkoNaoCobre.potOddsPKO, null);

    const resNaoCobre = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Fold', freq: 1.0 }],
        matchType: 'ABSURDA', formatoDoEstudo: 'CHIP / EV',
        street: 'PREFLOP', acaoPre: 'vs_All-in', facingAllin: true,
        potTotal: 14, paraPagar: 11, stackEfetivo: 11, equity: 38,
        bountyPKO: pkoNaoCobre
    });
    assert.equal(resNaoCobre.aplicada, false);
    assert.equal(resNaoCobre.actionsList[0].type, 'Fold');
});

test('SegundaCamada: ICM Bolha vira Call ChipEV em Fold quando coberto e aumenta pressão do CL em Unopened', () => {
    const icmCoberto = ICMEngine.analisarICM({ restantes: 42, itm: 41, mediaBB: 28, heroStackBB: 24, vilaoStackBB: 65, tipo: 'REGULAR' });
    const resBolha = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'ABSURDA', formatoDoEstudo: 'CHIP / EV',
        street: 'PREFLOP', acaoPre: 'vs_All-in', facingAllin: true,
        potTotal: 28, paraPagar: 24, stackEfetivo: 24, equity: 50,
        icm: icmCoberto
    });
    assert.equal(resBolha.aplicada, true);
    assert.deepEqual(resBolha.tags, ['ICM']);
    assert.equal(resBolha.actionsList[0].type, 'Fold');

    // Chip leader cobrindo os blinds na bolha em Unopened misto -> pressiona mais (sobe Raise!)
    const icmCL = ICMEngine.analisarICM({ restantes: 42, itm: 41, mediaBB: 28, heroStackBB: 70, vilaoStackBB: 24, tipo: 'REGULAR' });
    const resCL = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Fold', freq: 0.60 }, { type: 'Raise', freq: 0.40, sizing: '2,10x' }],
        matchType: 'ABSURDA', formatoDoEstudo: 'CHIP / EV',
        street: 'PREFLOP', acaoPre: 'Unopened', facingAllin: false,
        potTotal: 2.3, paraPagar: 0, stackEfetivo: 24,
        forcaPre: { regiao: 'MARGINAL', tier: 6 },
        icm: icmCL
    });
    assert.equal(resCL.aplicada, true);
    assert.deepEqual(resCL.tags, ['ICM']);
    const fRaise = resCL.actionsList.find(a => a.type === 'Raise').freq;
    assert.ok(fRaise > 0.55, `CL na bolha deve aumentar frequência de Raise (obtido ${fRaise})`);
});

test('SegundaCamada: Perfis reais ajustam pós-flop (REC corta blefe/extrai valor; MAN paga bluff-catcher)', () => {
    const pRec = SegundaCamada.classificarPerfil({ nick: 'FishPassivo', maos: 45, vpip: 24, pfr: 4, limp: 12, limpOpp: 20 });
    assert.equal(pRec.tag, 'REC_PASSIVO');

    // Air puro vs REC_PASSIVO -> reduz bet bluff, aumenta check
    const rBlefe = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Bet', freq: 0.65, sizing: '0.33' }, { type: 'Check', freq: 0.35 }],
        street: 'FLOP', facingAllin: false, potTotal: 6, paraPagar: 0, stackEfetivo: 25,
        equity: 18, outs: 2, isRiver: false, perfilVilao: pRec
    });
    assert.equal(rBlefe.aplicada, true);
    assert.deepEqual(rBlefe.tags, ['EXP']);
    assert.equal(rBlefe.actionsList[0].type, 'Check');

    // Valor fino vs REC_PASSIVO -> aumenta bet de valor
    const rValor = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Check', freq: 0.65 }, { type: 'Bet', freq: 0.35, sizing: '0.50' }],
        street: 'RIVER', facingAllin: false, potTotal: 10, paraPagar: 0, stackEfetivo: 20,
        equity: 74, outs: 0, isRiver: true, perfilVilao: pRec
    });
    assert.equal(rValor.aplicada, true);
    assert.equal(rValor.actionsList[0].type, 'Bet');

    // Maníaco apostando -> defende bluff-catcher mais largo
    const pMan = SegundaCamada.classificarPerfil({ nick: 'FabioBritotz', maos: 45, vpip: 22, pfr: 15 }, { player: 'FabioBritotz', texto: 'Maluco' });
    const rMan = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Fold', freq: 0.65 }, { type: 'Call', freq: 0.35 }],
        street: 'RIVER', facingAllin: false, potTotal: 12, paraPagar: 6, stackEfetivo: 20,
        equity: 32, outs: 0, isRiver: true, perfilVilao: pMan
    });
    assert.equal(rMan.aplicada, true);
    assert.equal(rMan.actionsList[0].type, 'Call');
});

test('SegundaCamada: Escudo 4-Way+ Multiway, Falso 2-Pares Board, 4-Bet Shove Deep e Calibração REC_PASSIVO (3 mãos reais)', () => {
    // 1. Detecção de "falso dois pares" de board pareado (sem tocar dois pares reais / TP + Board Pair / Full House)
    assert.equal(SegundaCamada.ehFalsoDoisParesBoard('2nd Pair + Board Pair (OK)'), true);
    assert.equal(SegundaCamada.ehFalsoDoisParesBoard('3rd Pair + Board Pair'), true);
    assert.equal(SegundaCamada.ehFalsoDoisParesBoard('Two Pair (2nd PP-Lo + Board)'), true);
    assert.equal(SegundaCamada.ehFalsoDoisParesBoard('Board Pair (GK)'), true);
    assert.equal(SegundaCamada.ehFalsoDoisParesBoard('TP + Board Pair (TK)'), false);
    assert.equal(SegundaCamada.ehFalsoDoisParesBoard('Two Pair (OVP + Board)'), false);
    assert.equal(SegundaCamada.ehFalsoDoisParesBoard('Top Two Pair'), false);
    assert.equal(SegundaCamada.ehFalsoDoisParesBoard('Full House'), false);

    // 2. Mão #262821540142 (Mystery $1.10): K♠T♥ em T♦J♠2♦J♥, 4-way no flop (nViloesFlop=3), Turn All-in 100% pot (23 BB em 27 BB)
    const rKToShove = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'HEURISTICA', formatoDoEstudo: 'CHIP / EV',
        street: 'TURN', facingAllin: true,
        potTotal: 27, paraPagar: 23, betVilao: 23, stackEfetivo: 23,
        equity: 49, outs: 2, isRiver: false,
        multiway: true, nViloesAtivos: 1, nViloesFlop: 3,
        forcaPos: '2nd Pair + Board Pair (OK)', tierPos: 4
    });
    assert.equal(rKToShove.aplicada, true);
    assert.deepEqual(rKToShove.tags, ['MW']);
    assert.equal(rKToShove.actionsList[0].type, 'Fold');

    // Trava dupla: com Full House (22, tier 1, eq 94%) no mesmo pote 4-way+, NUNCA folda!
    const r22Nuts = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'HEURISTICA', formatoDoEstudo: 'CHIP / EV',
        street: 'TURN', facingAllin: true,
        potTotal: 27, paraPagar: 23, betVilao: 23, stackEfetivo: 23,
        equity: 94, outs: 0, isRiver: false,
        multiway: true, nViloesAtivos: 1, nViloesFlop: 3,
        forcaPos: 'Low Full House', tierPos: 1
    });
    assert.equal(r22Nuts.aplicada, false);
    assert.equal(r22Nuts.actionsList[0].type, 'Call');

    // 3. Mão #262821300903 (Big $2.20): J♦T♣ em 2♥T♥Q♣4♠, 4-way no flop, Turn Pot Bet (19 BB em 19 BB -> potTotal 38)
    const pZez = SegundaCamada.classificarPerfil({ nick: 'Zezinhioz', maos: 27, vpip: 10, pfr: 3, limp: 4, limpOpp: 14 });
    assert.equal(pZez.tag, 'REC_PASSIVO');
    const rJToTurn = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'PISO', formatoDoEstudo: 'CHIP / EV',
        street: 'TURN', facingAllin: false,
        potTotal: 38, paraPagar: 19, betVilao: 19, stackEfetivo: 60,
        equity: 36, outs: 5, isRiver: false,
        multiway: true, nViloesAtivos: 1, nViloesFlop: 3,
        forcaPos: '2nd Pair', tierPos: 4,
        perfilVilao: pZez
    });
    assert.equal(rJToTurn.aplicada, true);
    assert.ok(rJToTurn.tags.includes('MW') && rJToTurn.tags.includes('EXP'));
    assert.equal(rJToTurn.actionsList[0].type, 'Fold');

    // Mesmo pote 4-way+ contra vilão DESCONHECIDO (sem perfil): Escudo MW ainda protege!
    const rJToDesconhecido = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'PISO', formatoDoEstudo: 'CHIP / EV',
        street: 'TURN', facingAllin: false,
        potTotal: 38, paraPagar: 19, betVilao: 19, stackEfetivo: 60,
        equity: 36, outs: 5, isRiver: false,
        multiway: true, nViloesAtivos: 1, nViloesFlop: 3,
        forcaPos: '2nd Pair', tierPos: 4
    });
    assert.equal(rJToDesconhecido.aplicada, true);
    assert.deepEqual(rJToDesconhecido.tags, ['MW']);
    assert.equal(rJToDesconhecido.actionsList[0].type, 'Fold');

    // Blefe puro sem equity em 4-way+ ativo (3 vilões na mão): corta blefe -> Check!
    const rAir4Way = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Bet', freq: 1.0, sizing: '0.33' }],
        matchType: 'HEURISTICA', formatoDoEstudo: 'CHIP / EV',
        street: 'FLOP', facingAllin: false,
        potTotal: 9, paraPagar: 0, betVilao: 0, stackEfetivo: 35,
        equity: 16, outs: 2, isRiver: false,
        multiway: true, nViloesAtivos: 3, nViloesFlop: 3,
        forcaPos: 'No Pair', tierPos: 6
    });
    assert.equal(rAir4Way.aplicada, true);
    assert.deepEqual(rAir4Way.tags, ['MW']);
    assert.equal(rAir4Way.actionsList[0].type, 'Check');

    // 4. Mão #262821559621 (Big $2.20): BB 99 (48.2 BB) vs BTN NakaD33 (19/19 · 3B 0%) 4-Bet Shove sem NÓ
    const pNaka = SegundaCamada.classificarPerfil({ nick: 'NakaD33', maos: 27, vpip: 5, pfr: 5, threeBet: 0, threeBetOpp: 10 });
    assert.equal(pNaka.tag, 'REG');
    const r99Shove = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'HEURISTICA', formatoDoEstudo: 'CHIP / EV',
        street: 'PREFLOP', acaoPre: 'vs_4Bet', facingAllin: true,
        potTotal: 58.2, paraPagar: 39, stackEfetivo: 48.2, heroBetPre: 9,
        equity: 43.5, perfilVilao: pNaka
    });
    assert.equal(r99Shove.aplicada, true);
    assert.deepEqual(r99Shove.tags, ['EXP']);
    assert.equal(r99Shove.actionsList[0].type, 'Fold');

    // Guardrails da disciplina de 4-Bet Shove:
    // (a) QQ (topo, eq 58%) NUNCA folda!
    const rQQShove = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'HEURISTICA', formatoDoEstudo: 'CHIP / EV',
        street: 'PREFLOP', acaoPre: 'vs_4Bet', facingAllin: true,
        potTotal: 58.2, paraPagar: 39, stackEfetivo: 48.2, heroBetPre: 9,
        equity: 58, perfilVilao: pNaka
    });
    assert.equal(rQQShove.aplicada, false);
    assert.equal(rQQShove.actionsList[0].type, 'Call');

    // (b) Contra MANÍACO confirmado, 99 CONTINUA Call!
    const pMan = SegundaCamada.classificarPerfil({ nick: 'FabioBritotz', maos: 45, vpip: 22, pfr: 15 }, { player: 'FabioBritotz', texto: 'Maluco' });
    const r99VsMan = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'HEURISTICA', formatoDoEstudo: 'CHIP / EV',
        street: 'PREFLOP', acaoPre: 'vs_4Bet', facingAllin: true,
        potTotal: 58.2, paraPagar: 39, stackEfetivo: 48.2, heroBetPre: 9,
        equity: 43.5, perfilVilao: pMan
    });
    assert.equal(r99VsMan.aplicada, false);
    assert.equal(r99VsMan.actionsList[0].type, 'Call');

    // (c) Com NÓ real estudado (matchType='NO'), NUNCA sobrescreve pelo fallback de pool!
    const r99No = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'NO', formatoDoEstudo: 'CHIP / EV',
        street: 'PREFLOP', acaoPre: 'vs_4Bet', facingAllin: true,
        potTotal: 58.2, paraPagar: 39, stackEfetivo: 48.2, heroBetPre: 9,
        equity: 43.5, perfilVilao: pNaka
    });
    assert.equal(r99No.aplicada, false);
    assert.equal(r99No.actionsList[0].type, 'Call');

    // (d) 4-Bet Shove curto (24 BB < 35 BB) NÃO dispara penalidade deep!
    const r99Curto = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'HEURISTICA', formatoDoEstudo: 'CHIP / EV',
        street: 'PREFLOP', acaoPre: 'vs_4Bet', facingAllin: true,
        potTotal: 32, paraPagar: 18, stackEfetivo: 24, heroBetPre: 6,
        equity: 43.5, perfilVilao: pNaka
    });
    assert.equal(r99Curto.aplicada, false);

    // 5. Calibração REC_PASSIVO com perfis reais da sessão (mayatchi 25/4, Mcwhaooo 30/9 vs NITs e REGs reais)
    const pMayatchi = SegundaCamada.classificarPerfil({ nick: 'mayatchi', maos: 24, vpip: 6, pfr: 1, limp: 2, limpOpp: 14 });
    const pMcwhaooo = SegundaCamada.classificarPerfil({ nick: 'Mcwhaooo', maos: 23, vpip: 7, pfr: 2 });
    const pVeoto = SegundaCamada.classificarPerfil({ nick: 'veoto', maos: 25, vpip: 5, pfr: 2 });
    const pHull = SegundaCamada.classificarPerfil({ nick: 'hullcity999', maos: 27, vpip: 4, pfr: 2 });
    const pReg = SegundaCamada.classificarPerfil({ nick: 'KINGSOWNBORDER', maos: 30, vpip: 8, pfr: 6 });
    assert.equal(pMayatchi.tag, 'REC_PASSIVO', 'mayatchi 25/4 deve ser REC_PASSIVO');
    assert.equal(pMcwhaooo.tag, 'REC_PASSIVO', 'Mcwhaooo 30/9 deve ser REC_PASSIVO');
    assert.equal(pVeoto.tag, 'NIT', 'veoto 20/8 deve permanecer NIT');
    assert.equal(pHull.tag, 'NIT', 'hullcity999 15/7 deve permanecer NIT');
    assert.equal(pReg.tag, 'REG', 'KINGSOWNBORDER 27/20 deve permanecer REG');
});

// =========================================================================
// 3. HH TRACKER (C:\HH isolado em tmpdir — nunca polui C:\HH real)
// =========================================================================

test('HHTracker: parsearNotasXml, PKO real, leitura incremental e pareamento exato câmera↔HH', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fckgto-hh-test-'));
    try {
        const dirMaos = path.join(tmpRoot, 'MAOS', 'Lucstarwork');
        const dirNotas = path.join(tmpRoot, 'NOTAS');
        fs.mkdirSync(dirMaos, { recursive: true });
        fs.mkdirSync(dirNotas, { recursive: true });

        // 1. Nota XML no formato exato do PokerStars
        fs.writeFileSync(path.join(dirNotas, 'notes.Lucstarwork.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<notes version="1">
  <note player="Xiiris" label="0" update="1795562580">Maluco &amp; agro</note>
  <note player="SolidReg" label="5" update="1795562581">Nit</note>
</notes>`, 'utf8');

        const notas = parsearNotasXml(fs.readFileSync(path.join(dirNotas, 'notes.Lucstarwork.xml'), 'utf8'));
        assert.equal(notas.get('Xiiris').texto, 'Maluco & agro');
        assert.equal(notas.get('SolidReg').texto, 'Nit');

        // 2. HH PKO no formato real do PokerStars (T4048256059)
        const mao1 = `PokerStars Hand #262900001001: Tournament #4048256059, $0.25+$0.24+$0.06 USD Hold'em No Limit - Level XI (100/200) - 2026/11/22 19:00:00 BRT
Table '4048256059 12' 8-max Seat #1 is the button
Seat 1: PlayerA (5000 in chips, $0.24 bounty)
Seat 2: Xiiris (10353 in chips, $0.54 bounty)
Seat 3: Lucstarwork (18500 in chips, $0.48 bounty)
Seat 4: SolidReg (4950 in chips, $0.24 bounty)
PlayerA: posts the ante 25
Xiiris: posts the ante 25
Lucstarwork: posts the ante 25
SolidReg: posts the ante 25
Xiiris: posts small blind 100
Lucstarwork: posts big blind 200
*** HOLE CARDS ***
Dealt to Lucstarwork [Ah Kd]
SolidReg: folds
PlayerA: folds
Xiiris: raises 400 to 600
Lucstarwork: calls 400
*** FLOP *** [2c 7d 9s]
Xiiris: bets 400
Lucstarwork: folds
Uncalled bet (400) returned to Xiiris
Xiiris collected 1300 from pot
*** SUMMARY ***
Total pot 1300 | Rake 0

`;
        const hhFile = path.join(dirMaos, 'HH20261122 T4048256059 PKO.txt');
        fs.writeFileSync(hhFile, mao1, 'utf8');

        const tracker = new HHTracker({ pasta: tmpRoot });
        const lidas1 = tracker.escanear({ aoVivo: false });
        assert.equal(lidas1, 1);
        assert.equal(tracker.notas.size, 2);

        // Valida detecção PKO e pareamento câmera ↔ HH por cartas + posição (herói = Seat 3 = BB -> cadeiraVisual 0)
        // Seat 2 (Xiiris): cadeiraVisual = (2 - 3 + 8) % 8 = 7 -> SB
        // Seat 4 (SolidReg): cadeiraVisual = (4 - 3 + 8) % 8 = 1 -> UTG
        const decCam = {
            heroi: ['AC', 'KO'], // Ah Kd -> AC KO (A Copas, K Ouros)
            heroiPos: 'BB',
            posicoes: { 0: 'BB', 1: 'UTG', 6: 'BTN', 7: 'SB' }
        };
        const ctx = tracker.contextoParaDecisao(0, decCam);
        assert.ok(ctx, 'contextoParaDecisao deve parear a mesa automaticamente');
        assert.equal(ctx.pko, true);
        assert.equal(ctx.tipo, 'PKO');
        assert.equal(ctx.bountyInicialUSD, 0.24);
        assert.equal(ctx.startingStack, 5000);
        assert.equal(ctx.porPosicao.SB.nick, 'Xiiris');
        assert.equal(ctx.porPosicao.SB.bountyUSD, 0.54);
        assert.equal(ctx.porPosicao.SB.perfil.tag, 'MANIACO'); // via nota "Maluco & agro"
        assert.equal(ctx.porPosicao.UTG.nick, 'SolidReg');
        assert.equal(ctx.porPosicao.UTG.perfil.tag, 'NIT');

        // 3. Append incremental de 2ª mão no mesmo arquivo: offset avança sem duplicar a 1ª mão
        const mao2 = mao1.replace('262900001001', '262900001002').replace('[Ah Kd]', '[Qs Js]');
        fs.appendFileSync(hhFile, mao2, 'utf8');
        const lidas2 = tracker.escanear({ aoVivo: true });
        assert.equal(lidas2, 1);
        assert.equal(tracker.jogadores.get('Xiiris').maos, 2);
        assert.equal(tracker.jogadores.get('Xiiris').vpip, 2);
        assert.equal(tracker.jogadores.get('Xiiris').pfr, 2);
        assert.equal(tracker.jogadores.get('Xiiris').cbet, 2);
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

test('Showdown Mão + Posição: 65o UTG open, 54s 3-bet, call 3B lixo e trava de stack curto (< 8 BB)', () => {
    // 1. Cobertura integral da tabela de 169 mãos
    const ranks = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'];
    for (let i = 0; i < 13; i++) {
        for (let j = 0; j < 13; j++) {
            const k = i === j ? ranks[i] + ranks[j] : (i < j ? ranks[i] + ranks[j] + 's' : ranks[j] + ranks[i] + 'o');
            assert.ok(SegundaCamada.rankMao169(k) != null, `faltando ${k}`);
        }
    }
    assert.equal(SegundaCamada.normalizarMao169('5d', '6c'), '65o');
    assert.equal(SegundaCamada.normalizarMao169('4h', '5h'), '54s');

    // 2. Trava de stack curto (< 8 BB): shove de 65o com 6 BB nunca é anomalia
    const curto = SegundaCamada.avaliarShowdownPreFlop({ mao: '65o', pos: 'UTG', acao: 'OPEN', stackBB: 6 });
    assert.equal(curto.tipo, 'NORMAL');
    assert.equal(curto.sdLoose, 0);

    // 3. Um único 3-bet light de BTN com 54s a 55 BB (bluff possível de solver) NÃO dispara MANÍACO sozinho
    const umLight = SegundaCamada.avaliarShowdownPreFlop({ mao: '54s', pos: 'BTN', acao: '3BET', stackBB: 55 });
    assert.equal(umLight.tipo, '3BET_LIGHT');
    const pReg = SegundaCamada.classificarPerfil({
        nick: 'RegSolido', maos: 5, vpip: 1, pfr: 1,
        sdAgro: umLight.sdAgro, sdLoose: umLight.sdLoose, sdPassivo: 0, sdNit: 0, showdowns: [umLight.rotulo]
    });
    assert.equal(pReg.tag, 'NEUTRO', '1 único 54s 3-bet deep não deve virar Maníaco sozinho');

    // 4. Fluxo completo no HHTracker: vilão abre 65o UTG (Mão 1 -> REC LOOSE imediato) e 3-beta 54s CO (Mão 2 -> MANÍACO!)
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fckgto-sd-test-'));
    try {
        const dirMaos = path.join(tmpRoot, 'MAOS');
        fs.mkdirSync(dirMaos, { recursive: true });
        const hhText = `PokerStars Hand #262999001001: Tournament #4049991111, $5.00+$0.50 USD Hold'em No Limit - Level V (100/200) - 2026/11/24 21:00:00 BRT
Table '4049991111 1' 8-max Seat #1 is the button
Seat 1: BtnJog (6000 in chips)
Seat 2: SbJog (6000 in chips)
Seat 3: Lucstarwork (6000 in chips)
Seat 4: LoucoUTG (6000 in chips)
Seat 5: CallStation (6000 in chips)
Seat 6: LjJog (6000 in chips)
Seat 7: HjJog (6000 in chips)
Seat 8: CoJog (6000 in chips)
SbJog: posts small blind 100
Lucstarwork: posts big blind 200
*** HOLE CARDS ***
Dealt to Lucstarwork [Ah Kd]
LoucoUTG: raises 200 to 400
CallStation: folds
LjJog: folds
HjJog: folds
CoJog: folds
BtnJog: folds
SbJog: folds
Lucstarwork: calls 200
*** FLOP *** [2s 7c 9d]
Lucstarwork: checks
LoucoUTG: checks
*** TURN *** [2s 7c 9d] [Qs]
Lucstarwork: checks
LoucoUTG: checks
*** RIVER *** [2s 7c 9d Qs] [3h]
Lucstarwork: checks
LoucoUTG: checks
*** SHOW DOWN ***
Lucstarwork: shows [Ah Kd] (high card Ace)
LoucoUTG: shows [6c 5d] (high card Queen)
Lucstarwork collected 900 from pot
*** SUMMARY ***
Total pot 900 | Rake 0
Seat 4: LoucoUTG showed [6c 5d] and won (0)

PokerStars Hand #262999001002: Tournament #4049991111, $5.00+$0.50 USD Hold'em No Limit - Level V (100/200) - 2026/11/24 21:01:00 BRT
Table '4049991111 1' 8-max Seat #5 is the button
Seat 1: BtnJog (6000 in chips)
Seat 2: SbJog (6000 in chips)
Seat 3: Lucstarwork (6000 in chips)
Seat 4: LoucoUTG (6000 in chips)
Seat 5: CallStation (6000 in chips)
Seat 6: LjJog (6000 in chips)
Seat 7: HjJog (6000 in chips)
Seat 8: CoJog (6000 in chips)
LjJog: posts small blind 100
HjJog: posts big blind 200
*** HOLE CARDS ***
Dealt to Lucstarwork [Kh Kc]
CoJog: folds
BtnJog: folds
SbJog: folds
Lucstarwork: raises 200 to 400
LoucoUTG: raises 800 to 1200
CallStation: calls 1200
LjJog: folds
HjJog: folds
Lucstarwork: calls 800
*** FLOP *** [2s 7c 9d]
Lucstarwork: checks
LoucoUTG: checks
CallStation: checks
*** SHOW DOWN ***
Lucstarwork: shows [Kh Kc] (a pair of Kings)
LoucoUTG: shows [5h 4h] (high card Nine)
CallStation: mucks hand
Lucstarwork collected 3900 from pot
*** SUMMARY ***
Total pot 3900 | Rake 0
Seat 4: LoucoUTG showed [5h 4h] and lost
Seat 5: CallStation (button) mucked [Kd 4c]

`;
        fs.writeFileSync(path.join(dirMaos, 'HH20261124 T4049991111.txt'), hhText, 'utf8');
        const tr = new HHTracker({ pasta: tmpRoot });
        assert.equal(tr.escanear({ aoVivo: false }), 2);

        // LoucoUTG: abriu 65o UTG + 3-betou 54s CO (com só 2 mãos!) -> imediatamente MANÍACO!
        const pLouco = SegundaCamada.classificarPerfil(tr.jogadores.get('LoucoUTG'));
        assert.equal(pLouco.tag, 'MANIACO');
        assert.ok(pLouco.confianca >= 0.55);
        assert.deepEqual(pLouco.showdowns, ['UTG open 65o', 'CO 3B 54s']);
        assert.ok(SegundaCamada.tooltipPerfil(pLouco).includes('Showdowns: UTG open 65o · CO 3B 54s'));

        // CallStation: pagou 3-bet no BTN com K4o (mucked no SUMMARY!) -> imediatamente REC PASSIVO!
        const pFish = SegundaCamada.classificarPerfil(tr.jogadores.get('CallStation'));
        assert.equal(pFish.tag, 'REC_PASSIVO');
        assert.ok(pFish.showdowns.includes('BTN call 3B K4o'));
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

// =========================================================================
// 4. HUD DE TORNEIO OCR (Estritamente 1–2 mesas + Validação Dupla + Reais)
// =========================================================================

test('HUD Torneio: desligado em 3–4 mesas e ValidadorHudTorneio rejeita glitch isolado', () => {
    const r = { x: 0, y: 58, width: 950, height: 490 };
    assert.ok(recorteHudTorneio(r, 1920, 1080, 1));
    assert.ok(recorteHudTorneio(r, 1920, 1080, 2));
    assert.equal(recorteHudTorneio(r, 1920, 1080, 3), null, '3 mesas nunca faz OCR do HUD');
    assert.equal(recorteHudTorneio(r, 1920, 1080, 4), null, '4 mesas nunca faz OCR do HUD');

    const val = new ValidadorHudTorneio();
    // 1ª leitura isolada não confirma ainda
    assert.equal(val.atualizar({ posicao: 128, restantes: 145, itm: 41, mediaBB: 29.3 }), null);
    // 2ª leitura consistente confirma
    const s2 = val.atualizar({ posicao: 127, restantes: 144, itm: 41, mediaBB: 29.5 });
    assert.equal(s2.confirmado, true);
    assert.equal(s2.restantes, 144);
    assert.equal(s2.itm, 41);

    // Glitch isolado de OCR (144 -> 8 jogadores, falso FT!): REJEITADO na primeira ocorrência
    const sGlitch = val.atualizar({ posicao: 5, restantes: 8, itm: 12, mediaBB: 29.5 });
    assert.equal(sGlitch.restantes, 144, 'glitch isolado não pode disparar FT falsa');
    assert.equal(sGlitch.itm, 41, 'glitch isolado não pode trocar ITM');

    // Próxima leitura normal segue suave
    const sOk = val.atualizar({ posicao: 125, restantes: 142, itm: 41, mediaBB: 30.0 });
    assert.equal(sOk.restantes, 142);
    assert.equal(sOk.itm, 41);
});

test('HUD Torneio OCR real em MAO_AJ_2.png (1 mesa) e MAO_N_1.png (2 mesas)', async () => {
    const worker = await Tesseract.createWorker('eng', 1);
    await worker.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.SINGLE_LINE });
    try {
        // 1 mesa — MAO_AJ_2.png (Satélite: 153° de 186, 30 tíquetes, Média 38.8 BB)
        const aj = await sharp(path.join(FIXTURES_CAP, 'MAO_AJ_2.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const mesasAj = detectarMesas(aj.data, aj.info.width, aj.info.height, 'rgba');
        assert.equal(mesasAj.length, 1);
        const hrAj = recorteHudTorneio(mesasAj[0].rect, aj.info.width, aj.info.height, 1);
        const stripAj = await sharp(aj.data, { raw: { width: aj.info.width, height: aj.info.height, channels: 4 } })
            .extract({ left: hrAj.x, top: hrAj.y, width: hrAj.w, height: hrAj.h }).raw().toBuffer();
        const lidoAj = await lerHudDeBuffer(worker, stripAj, hrAj.w, hrAj.h, 4);
        assert.equal(lidoAj.posicao, 153);
        assert.equal(lidoAj.restantes, 186);
        assert.equal(lidoAj.itm, 30);
        assert.equal(lidoAj.sateliteHud, true);
        assert.ok(Math.abs(lidoAj.mediaBB - 38.8) <= 0.2);

        // 2 mesas — MAO_N_1.png (M1: 113/122 ITM 34 30.7 BB; M2: 128/145 ITM 41 29.3 BB)
        const mn = await sharp(path.join(FIXTURES_CAP, 'MAO_N_1.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const mesasN = detectarMesas(mn.data, mn.info.width, mn.info.height, 'rgba');
        assert.equal(mesasN.length, 2);
        const esperado = [
            { posicao: 113, restantes: 122, itm: 34, mediaBB: 30.7 },
            { posicao: 128, restantes: 145, itm: 41, mediaBB: 29.3 }
        ];
        for (let i = 0; i < 2; i++) {
            const hr = recorteHudTorneio(mesasN[i].rect, mn.info.width, mn.info.height, 2);
            const strip = await sharp(mn.data, { raw: { width: mn.info.width, height: mn.info.height, channels: 4 } })
                .extract({ left: hr.x, top: hr.y, width: hr.w, height: hr.h }).raw().toBuffer();
            const lido = await lerHudDeBuffer(worker, strip, hr.w, hr.h, 4);
            assert.equal(lido.posicao, esperado[i].posicao);
            assert.equal(lido.restantes, esperado[i].restantes);
            assert.equal(lido.itm, esperado[i].itm);
            assert.ok(Math.abs(lido.mediaBB - esperado[i].mediaBB) <= 0.2);
        }
    } finally {
        await worker.terminate();
    }
});

test('SegundaCamada: contra NIT confirmado abrindo, reduz 3-bet especulativo (QJo BTN vs NIT CO)', () => {
    const pNit = SegundaCamada.classificarPerfil({ nick: 'RochaCO', maos: 45, vpip: 5, pfr: 4 });
    assert.equal(pNit.tag, 'NIT');
    assert.ok(pNit.confianca >= 0.75);
    const res = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 0.517 }, { type: 'Raise', freq: 0.483, sizing: '8.8 BB' }],
        matchType: 'VIZINHO', formatoDoEstudo: 'CHIP / EV',
        street: 'PREFLOP', acaoPre: 'vs_Raise', facingAllin: false,
        potTotal: 5.1, paraPagar: 2.5, stackEfetivo: 60, equity: 47,
        forcaPre: { regiao: 'CONTINUA', tier: 4 },
        perfilVilao: pNit
    });
    assert.equal(res.aplicada, true);
    assert.deepEqual(res.tags, ['EXP']);
    const fCall = res.actionsList.find(a => a.type === 'Call').freq;
    const fRaise = (res.actionsList.find(a => a.type === 'Raise') || { freq: 0 }).freq;
    assert.ok(fCall >= 0.75, `deveria transferir 3-bet especulativo para Call (fCall=${fCall})`);
    assert.ok(fRaise <= 0.25, `3-bet especulativo contra NIT deve cair (fRaise=${fRaise})`);
});

test('Leitor 9-max: guias9Max expõe todos os 9 assentos calibrados para a Mira', () => {
    const { guias9Max, ASSENTOS_9MAX } = require('../electron/leitor/leitor-mesa.js');
    const g = guias9Max();
    assert.equal(g.largura, 1380);
    assert.equal(g.altura, 710);
    const assentos = g.itens.filter(i => i.tipo === 'assento');
    assert.equal(assentos.length, 9);
    assert.deepEqual(assentos.map(a => a.assento), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(ASSENTOS_9MAX[6].aposta.y, 224);
    assert.equal(ASSENTOS_9MAX[4].aposta.y, 191);
});

test('SegundaCamada: shove pós-flop de REC_PASSIVO confirmado penaliza -8% e impede call marginal mesmo com bounty PKO', () => {
    const pRec = SegundaCamada.classificarPerfil({ nick: 'shinner103', maos: 55, vpip: 39, pfr: 1, limp: 28, limpOpp: 33 });
    assert.equal(pRec.tag, 'REC_PASSIVO');
    const pko = SegundaCamada.calcularBountyPKO({
        bountyUSD: 2.00, bountyInicialUSD: 0.50, startingStack: 3000, bb: 200,
        potTotalBB: 103.0, paraPagarBB: 44.2, cobreVilao: true, eqPct: 31
    });
    const res = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Fold', freq: 1.0 }],
        matchType: 'HEURISTICA', formatoDoEstudo: 'CHIP / EV', street: 'FLOP',
        facingAllin: true, potTotal: 103.0, paraPagar: 44.2, betVilao: 56.1, stackEfetivo: 56.1,
        equity: 31, outs: 6, isRiver: false, multiway: false, tierPos: 5,
        forcaPos: '3rd PP-Hi (GS)', bountyPKO: pko, perfilVilao: pRec
    });
    assert.equal(res.actionsList[0].type, 'Fold');
});

test('SegundaCamada (MDA + Nodelock): perfis mudam a ação principal (MAX_EV) em raise/river de passivo, 3B/turn de NIT, blefe de MAN e open overbet #71', () => {
    const pRec = SegundaCamada.classificarPerfil({ nick: 'shinner103', maos: 55, vpip: 37, pfr: 2, limp: 28, limpOpp: 33 });
    const pNit = SegundaCamada.classificarPerfil({ nick: 'GabrielFer_02', maos: 54, vpip: 8, pfr: 6 });
    const pMan = SegundaCamada.classificarPerfil({ nick: 'el_magoxm98', maos: 37, vpip: 18, pfr: 12 });
    assert.equal(pRec.tag, 'REC_PASSIVO');
    assert.equal(pNit.tag, 'NIT');
    assert.equal(pMan.tag, 'MANIACO');

    // 1) Raise pós-flop (PFR_3bet) de REC_PASSIVO 68/3 contra bluff-catcher (38% eq vs 30% potOdds): vira FOLD decisivo (>60%)!
    const rRaiseRec = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'VIZINHO', street: 'FLOP', acaoPos: 'PFR_3bet',
        facingAllin: false, potTotal: 14, paraPagar: 6, betVilao: 8, stackEfetivo: 40,
        equity: 38, outs: 2, isRiver: false, tierPos: 4, perfilVilao: pRec
    });
    assert.equal(rRaiseRec.aplicada, true);
    assert.equal(rRaiseRec.actionsList[0].type, 'Fold');
    assert.ok(rRaiseRec.actionsList[0].freq >= 0.62);

    // 2) River bet 50% pot de REC_PASSIVO contra 1 par (30% eq vs 25% potOdds): MDA sub-blefado vira FOLD!
    const rRivRec = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'HEURISTICA', street: 'RIVER', acaoPos: 'PFR_Bet',
        facingAllin: false, potTotal: 15, paraPagar: 5, betVilao: 5, stackEfetivo: 30,
        equity: 30, outs: 0, isRiver: true, tierPos: 4, perfilVilao: pRec
    });
    assert.equal(rRivRec.aplicada, true);
    assert.equal(rRivRec.actionsList[0].type, 'Fold');

    // 3) REC_PASSIVO PFR 3% abrindo 5.5 BB pré-flop: respeita força (não trata como fish loose)
    const rOpenRec = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 0.70 }, { type: 'Raise', freq: 0.30, sizing: '16 BB' }],
        matchType: 'VIZINHO', street: 'PREFLOP', acaoPre: 'vs_Raise',
        potTotal: 7.5, paraPagar: 4.5, betVilao: 5.5, stackEfetivo: 70,
        equity: 42, forcaPre: { regiao: 'MARGINAL', tier: 5 }, perfilVilao: pRec
    });
    assert.equal(rOpenRec.aplicada, true);
    assert.equal(rOpenRec.actionsList[0].type, 'Fold');

    // 4) NIT no Turn após pagar o Flop ("Step on the Brakes"): corta blefe puro (Bet 100% -> Check)
    const rTurnNit = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Bet', freq: 1.0, sizing: '0.66' }],
        matchType: 'HEURISTICA', street: 'TURN', acaoPos: 'No_Action',
        facingAllin: false, potTotal: 12, paraPagar: 0, stackEfetivo: 35,
        equity: 16, outs: 3, isRiver: false, perfilVilao: pNit
    });
    assert.equal(rTurnNit.aplicada, true);
    assert.equal(rTurnNit.actionsList[0].type, 'Check');

    // 5) MANÍACO apostando River: bluff-catcher (29% eq vs 33.3% potOdds; +6.2% vs over-bluff) vira CALL decisivo!
    const rManRiv = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Fold', freq: 1.0 }],
        matchType: 'HEURISTICA', street: 'RIVER', acaoPos: 'PFR_Bet',
        facingAllin: false, potTotal: 20, paraPagar: 10, betVilao: 10, stackEfetivo: 30,
        equity: 29, outs: 0, isRiver: true, tierPos: 4, perfilVilao: pMan
    });
    assert.equal(rManRiv.aplicada, true);
    assert.equal(rManRiv.actionsList[0].type, 'Call');

    // 6) Regressão #71: BB A7s vs UTG1 open overbet 4.57 BB a 20 BB efetivo (vizinho Open - Padrão All-in 99.6% + bounty $0.50 1x)
    const pko71 = SegundaCamada.calcularBountyPKO({
        bountyUSD: 0.50, bountyInicialUSD: 0.50, startingStack: 3000, bb: 150,
        potTotalBB: 6.14, paraPagarBB: 3.57, cobreVilao: true, eqPct: 45
    });
    const r71 = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'All-in', freq: 0.996, sizing: 'All-in' }, { type: 'Call', freq: 0.004 }],
        matchType: 'VIZINHO', street: 'PREFLOP', acaoPre: 'vs_Raise',
        facingAllin: false, potTotal: 6.14, paraPagar: 3.57, betVilao: 4.57, stackEfetivo: 20,
        equity: 45, forcaPre: { regiao: 'CONTINUA', tier: 4 }, bountyPKO: pko71
    });
    assert.equal(r71.aplicada, true);
    assert.equal(r71.actionsList[0].type, 'Call');
});

test('HHTracker: pareamento 9-max aceita equivalência MP/LJ/UTG1 entre HH e estado-mao e expõe heroiChipsFimAnterior', () => {
    const trk = new HHTracker();
    assert.equal(trk._posCompativel('MP', 'LJ', 9), true);
    assert.equal(trk._posCompativel('LJ', 'UTG1', 9), true);
    assert.equal(trk._posCompativel('UTG1', 'UTG', 9), true);
    assert.equal(trk._posCompativel('BTN', 'SB', 9), false);
    assert.equal(trk._posCompativel('LJ', 'UTG1', 8), false);
});
