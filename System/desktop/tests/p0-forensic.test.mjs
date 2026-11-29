// Suíte Forense de Validação Dupla — P0 (Itens 1 a 5 da Auditoria)
// Cobre:
//   P0.1: Desbloqueio de 1-par (TPTK/OVP+/OVP++) em tierPos=2 + ehAir Flop/Turn + REC_LOOSE + 3-bet/4-bet vs NIT/REC_PASSIVO + FloorNet 1-par
//   P0.2: Realização de Equidade (EQR) pós-flop + bloqueio de implied odds reversas + proteção de guardrails em refinarVsEquity/clampVsAllin
//   P0.3: Blindagem de ABSURDA_VA/PERFEITA_VA em potes Multiway + Escudo 3-Way sem estudo _MW_ nativo
//   P0.4: Polarização de RAISE/BET grande + Nodelocking Bayesiano por perfil ao vivo no RangePostflop/RadarPos + anti-dupla-contagem
//   P0.5: Ranges nunca vazios em cold-call/3-bet/min-raise fora da árvore + estreitamento por sizing tell de open alto (>= 3.0 BB)

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const PUB = path.join(__dirname, '..', 'public');

const SegundaCamada = require('../public/segunda-camada.js');
const FloorNet = require('../public/floor-net.js');
const VsAllinClamp = require('../public/vs-allin-clamp.js');
const LimpExploit = require('../public/limp-exploit.js');
const RangePostflop = require('../public/range-postflop.js');
const PreflopEngine = require('../public/preflop-engine.js');

// =========================================================================
// P0.1 — 1-PAR (tierPos=2) NUNCA É MONSTRO INVENCÍVEL + PERFIS MDA
// =========================================================================

test('P0.1a: TPTK e OVP++ (tierPos=2 em BTN vs BB / SPR curto) foldam contra check-raise, river bet e shove de REC_PASSIVO/NIT, preservando Set real', () => {
    const pPassivo = SegundaCamada.classificarPerfil({ nick: 'Station68_3', maos: 50, vpip: 34, pfr: 2, limp: 25, limpOpp: 32 });
    const pNit = SegundaCamada.classificarPerfil({ nick: 'Nit12_9', maos: 50, vpip: 6, pfr: 4 });
    assert.equal(pPassivo.tag, 'REC_PASSIVO');
    assert.equal(pNit.tag, 'NIT');

    // Classificação estrutural de 1 par vs monstro real
    assert.equal(SegundaCamada.ehUmParOuMenosPos('TPTK'), true);
    assert.equal(SegundaCamada.ehUmParOuMenosPos('TPTK (C)'), true);
    assert.equal(SegundaCamada.ehUmParOuMenosPos('OVP++'), true);
    assert.equal(SegundaCamada.ehUmParOuMenosPos('OVP+'), true);
    assert.equal(SegundaCamada.ehUmParOuMenosPos('TP + Board Pair (TK)'), true);
    assert.equal(SegundaCamada.ehUmParOuMenosPos('Two Pair (OVP + Board)'), true);
    assert.equal(SegundaCamada.ehUmParOuMenosPos('Nut Set'), false);
    assert.equal(SegundaCamada.ehUmParOuMenosPos('Top Two Pair'), false);
    assert.equal(SegundaCamada.ehUmParOuMenosPos('Nut Flush'), false);

    assert.equal(SegundaCamada.ehMonstroRealPos('TPTK', 2, 41, 72), false);
    assert.equal(SegundaCamada.ehMonstroRealPos('OVP++', 2, 39, 72), false);
    assert.equal(SegundaCamada.ehMonstroRealPos('Nut Set', 2, 41, 72), true);
    assert.equal(SegundaCamada.ehMonstroRealPos('Top Two Pair', 2, 55, 72), true);

    // 1) TPTK (tierPos=2) enfrentando check-raise no Flop de REC_PASSIVO (eq=39% vs potOdds=30%): antes ficava Call/Raise 100%, agora FOLD!
    const rXrTptk = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'VIZINHO', street: 'FLOP', acaoPos: 'PFR_3bet',
        facingAllin: false, potTotal: 14, paraPagar: 6, betVilao: 8, stackEfetivo: 40,
        equity: 39, outs: 5, isRiver: false, forcaPos: 'TPTK', tierPos: 2, perfilVilao: pPassivo
    });
    assert.equal(rXrTptk.aplicada, true);
    assert.equal(rXrTptk.actionsList[0].type, 'Fold');

    // 2) OVP++ (AA, tierPos=2) enfrentando River bet 75% pot de REC_PASSIVO em board assustador (eq=36% vs potOdds=30%): FOLD!
    const rRivAA = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'HEURISTICA', street: 'RIVER', acaoPos: 'FC_Bet',
        facingAllin: false, potTotal: 35, paraPagar: 15, betVilao: 15, stackEfetivo: 30,
        equity: 36, outs: 0, isRiver: true, forcaPos: 'OVP++', tierPos: 2, perfilVilao: pPassivo
    });
    assert.equal(rRivAA.aplicada, true);
    assert.equal(rRivAA.actionsList[0].type, 'Fold');

    // 3) TPTK (tierPos=2) enfrentando All-in pós-flop de NIT (eq=40% vs potOdds=35%): penalidade -10.5% atua e vira FOLD!
    const rShoveNit = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'HEURISTICA', street: 'TURN', acaoPos: 'PFR_Allin',
        facingAllin: true, potTotal: 37, paraPagar: 20, betVilao: 20, stackEfetivo: 20,
        equity: 40, outs: 5, isRiver: false, forcaPos: 'TPTK', tierPos: 2, perfilVilao: pNit
    });
    assert.equal(rShoveNit.aplicada, true);
    assert.equal(rShoveNit.actionsList[0].type, 'Fold');

    // 4) Guardrail: Set real (tierPos=2) no mesmo spot NUNCA é derrubado!
    const rSet = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'VIZINHO', street: 'FLOP', acaoPos: 'PFR_3bet',
        facingAllin: false, potTotal: 14, paraPagar: 6, betVilao: 8, stackEfetivo: 40,
        equity: 66, outs: 7, isRiver: false, forcaPos: 'Nut Set', tierPos: 2, perfilVilao: pPassivo
    });
    assert.equal(rSet.aplicada, false);
    assert.equal(rSet.actionsList[0].type, 'Call');
});

test('P0.1b: ehAir corta blefe sem par no Flop/Turn (Ace-High eq=36%) vs REC_PASSIVO e NIT, e REC_LOOSE defende vs Raise/River grande', () => {
    const pPassivo = SegundaCamada.classificarPerfil({ nick: 'Station', maos: 50, vpip: 35, pfr: 3, limp: 22, limpOpp: 30 });
    const pNit = SegundaCamada.classificarPerfil({ nick: 'Nit', maos: 50, vpip: 7, pfr: 5 });
    const pLoose = SegundaCamada.classificarPerfil({ nick: 'FishLoose', maos: 50, vpip: 19, pfr: 10 });
    assert.equal(pLoose.tag, 'REC_LOOSE');

    // Ace-High com 36% de equidade bruta no Flop contra calling station: corta c-bet blefe -> Check!
    const rFlopStation = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Bet', freq: 0.75, sizing: '0.33' }, { type: 'Check', freq: 0.25 }],
        matchType: 'VIZINHO', street: 'FLOP', acaoPos: 'No_Action',
        facingAllin: false, potTotal: 6.5, paraPagar: 0, stackEfetivo: 35,
        equity: 36, outs: 3, isRiver: false, forcaPos: 'Ace-High (BDFD)', tierPos: 5, perfilVilao: pPassivo
    });
    assert.equal(rFlopStation.aplicada, true);
    assert.equal(rFlopStation.actionsList[0].type, 'Check');

    // Ace-High com 34% eq no Turn após NIT pagar o Flop ("Step on the Brakes"): corta 2nd barrel -> Check!
    const rTurnNit = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Bet', freq: 0.80, sizing: '0.66' }, { type: 'Check', freq: 0.20 }],
        matchType: 'VIZINHO', street: 'TURN', acaoPos: 'No_Action',
        facingAllin: false, potTotal: 13, paraPagar: 0, stackEfetivo: 32,
        equity: 34, outs: 3, isRiver: false, forcaPos: 'Ace-High', tierPos: 6, perfilVilao: pNit
    });
    assert.equal(rTurnNit.aplicada, true);
    assert.equal(rTurnNit.actionsList[0].type, 'Check');

    // OESD (8 outs) com 35% eq NÃO é tratado como ehAir puro -> preserva semi-blefe!
    const rOesd = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Bet', freq: 0.80, sizing: '0.66' }, { type: 'Check', freq: 0.20 }],
        matchType: 'VIZINHO', street: 'FLOP', acaoPos: 'No_Action',
        facingAllin: false, potTotal: 6.5, paraPagar: 0, stackEfetivo: 35,
        equity: 35, outs: 8, isRiver: false, forcaPos: 'No Pair (OESD)', tierPos: 4, perfilVilao: pPassivo
    });
    assert.equal(rOesd.aplicada, false);

    // REC_LOOSE dando check-raise no Turn: bluff-catcher marginal (36% eq vs 30% potOdds) vira FOLD!
    const rLooseRaise = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'HEURISTICA', street: 'TURN', acaoPos: 'PFR_3bet',
        facingAllin: false, potTotal: 28, paraPagar: 12, betVilao: 18, stackEfetivo: 45,
        equity: 36, outs: 2, isRiver: false, forcaPos: 'TPGK', tierPos: 3, perfilVilao: pLoose
    });
    assert.equal(rLooseRaise.aplicada, true);
    assert.equal(rLooseRaise.actionsList[0].type, 'Fold');
});

test('P0.1c: Pré-Flop vs_3Bet / vs_4Bet contra NIT e REC_PASSIVO folda AQo/AJs/99 mesmo com regiao=VALOR, flat JJ deep, e preserva QQ+/AK', () => {
    const pNit = SegundaCamada.classificarPerfil({ nick: 'Nit3B', maos: 50, vpip: 6, pfr: 5 });
    const pPassivo = SegundaCamada.classificarPerfil({ nick: 'Pass3B', maos: 50, vpip: 32, pfr: 2, limp: 20, limpOpp: 28 });

    // AQo CO vs BTN NIT 3-bet a 25bb (no GTO eq=53%, regiao='VALOR', All-in 70% / Call 30%): contra NIT <3.5% vira FOLD!
    const rAQo = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'All-in', freq: 0.70 }, { type: 'Call', freq: 0.30 }],
        matchType: 'VIZINHO', street: 'PREFLOP', acaoPre: 'vs_3Bet', maoPre: 'AQo',
        potTotal: 9.5, paraPagar: 5.5, betVilao: 7.5, stackEfetivo: 25,
        equity: 53, forcaPre: { regiao: 'VALOR', tier: 2 }, perfilVilao: pNit
    });
    assert.equal(rAQo.aplicada, true);
    assert.equal(rAQo.actionsList[0].type, 'Fold');

    // 99 vs REC_PASSIVO 3-bet a 24bb: FOLD!
    const r99 = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 0.80 }, { type: 'All-in', freq: 0.20 }],
        matchType: 'VIZINHO', street: 'PREFLOP', acaoPre: 'vs_3Bet', maoPre: '99',
        potTotal: 10, paraPagar: 6, betVilao: 8, stackEfetivo: 24,
        equity: 54, forcaPre: { regiao: 'CONTINUA', tier: 3 }, perfilVilao: pPassivo
    });
    assert.equal(r99.aplicada, true);
    assert.equal(r99.actionsList[0].type, 'Fold');

    // JJ a 50bb vs 3-bet pequeno (7.5bb, paga 5bb = 10% do stack) de NIT: nunca 4-beta, controla pote em Call!
    const rJJDeep = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Raise', freq: 0.55, sizing: '18 BB' }, { type: 'Call', freq: 0.45 }],
        matchType: 'VIZINHO', street: 'PREFLOP', acaoPre: 'vs_3Bet', maoPre: 'JJ',
        potTotal: 11, paraPagar: 5.3, betVilao: 7.5, stackEfetivo: 50,
        equity: 57, forcaPre: { regiao: 'VALOR', tier: 2 }, perfilVilao: pNit
    });
    assert.equal(rJJDeep.aplicada, true);
    assert.equal(rJJDeep.actionsList[0].type, 'Call');

    // QQ e AKs (PREMIUM_TOPO) NUNCA foldam!
    for (const m of ['QQ', 'AKs']) {
        const rPrem = SegundaCamada.ajustarAcoes({
            actionsList: [{ type: 'All-in', freq: 0.75 }, { type: 'Call', freq: 0.25 }],
            matchType: 'VIZINHO', street: 'PREFLOP', acaoPre: 'vs_3Bet', maoPre: m,
            potTotal: 10, paraPagar: 6, betVilao: 8, stackEfetivo: 25,
            equity: 61, forcaPre: { regiao: 'VALOR', tier: 1 }, perfilVilao: pNit
        });
        assert.equal(rPrem.aplicada, false, `${m} nunca deve foldar contra 3-bet`);
    }
});

test('P0.1d: FloorNet não dá spew-raise cego com 1-par (tier=2, forcaPos=TPTK/OVP+) no Turn/MW/3BET e valida Flop via THIN_VALUE', () => {
    // Turn enfrentando aposta com TPTK promovido a tier 2 -> Call (pot control), não Raise!
    const turnTptk = FloorNet.computeNet({
        isPreflop: false, facingBet: true, street: 'TURN', tier: 2, forcaPos: 'TPTK',
        potTotal: 20, betVilao: 8, paraPagar: 8, spr: 3.5, texture: 'K-High Rainbow Dry', potType: 'SRP'
    });
    assert.equal(turnTptk[0].type, 'Call');

    // Flop HU SRP enfrentando aposta pequena com TPTK (tier 2) -> Raise com marginal='THIN_VALUE', que refinarVsEquity rebaixa se eq < 50%
    const flopTptk = FloorNet.computeNet({
        isPreflop: false, facingBet: true, street: 'FLOP', tier: 2, forcaPos: 'TPTK',
        potTotal: 8, betVilao: 2.5, paraPagar: 2.5, spr: 5, texture: 'K-High Rainbow Dry', potType: 'SRP'
    });
    assert.equal(flopTptk[0].type, 'Raise');
    assert.equal(flopTptk[0].marginal, 'THIN_VALUE');
    assert.equal(FloorNet.refinarVsEquity('Raise', 'CALL', { marginal: flopTptk[0].marginal, equity: 42 }), 'CALL');
});

// =========================================================================
// P0.2 — REALIZAÇÃO DE EQUIDADE (EQR) & PROTEÇÃO DE GUARDRAILS NA FASE 2
// =========================================================================

test('P0.2: EQR pós-flop impede calls -EV OOP/MW/sem-par, bloqueia implied odds reversas em LFD/pareado/3-Flush e preserva Folds estruturais', () => {
    // 1) K-High OOP no Flop com 34% eq bruta vs potOdds 29%: eqRealizada < 29% -> FOLD!
    const vOopAir = VsAllinClamp.decideVsAllin({
        equity: 34, potOdds: 29, outs: 6, isRiver: false, street: 'FLOP', spr: 4, facingAllin: false,
        isIP: false, multiway: false, tier: 6, drawStatus: 'CLEAN', texture: 'Q-High Two-Tone Dynamic', forcaPos: 'K-High'
    });
    assert.deepEqual(vOopAir, { decision: 'FOLD', reason: 'EV' });

    // 2) River e All-in sempre têm EQR exato = 1.0
    assert.equal(VsAllinClamp.calcularEQR({ equity: 34, potOdds: 33, isRiver: true, street: 'RIVER', facingAllin: false, isIP: false, tier: 5 }), 1.0);
    assert.equal(VsAllinClamp.calcularEQR({ equity: 34, potOdds: 33, isRiver: false, street: 'FLOP', facingAllin: true, isIP: false, tier: 6 }), 1.0);

    // 3) Implied odds BLOQUEADOS em LFD (flush draw dominado) ou board pareado / 3-Flush sem NFD
    const vLfd = VsAllinClamp.decideVsAllin({
        equity: 33, potOdds: 38, outs: 9, isRiver: false, street: 'FLOP', spr: 5, facingAllin: false,
        isIP: true, tier: 5, drawStatus: 'FD', texture: 'A-High Two-Tone Dynamic', forcaPos: 'No Pair (LFD)'
    });
    assert.equal(vLfd.decision, 'FOLD');

    const vPaired = VsAllinClamp.decideVsAllin({
        equity: 33, potOdds: 38, outs: 9, isRiver: false, street: 'FLOP', spr: 5, facingAllin: false,
        isIP: true, tier: 5, drawStatus: 'FD', texture: 'K-High Low-Paired Two-Tone', forcaPos: 'No Pair (MFD)'
    });
    assert.equal(vPaired.decision, 'FOLD');

    // 4) Guardrail de Fold estrutural: LimpExploit Fold 100% e FloorNet tier=6/VWET NUNCA viram Call na Fase 2!
    assert.equal(FloorNet.refinarVsEquity('Fold', 'CALL', {
        matchType: 'EXPLOIT', equity: 36, potOdds: 32, tier: 4, drawStatus: 'CLEAN', street: 'FLOP'
    }), null);
    assert.equal(FloorNet.refinarVsEquity('Fold', 'CALL', {
        matchType: 'HEURISTICA', equity: 38, potOdds: 30, tier: 6, drawStatus: 'CLEAN', street: 'FLOP'
    }), null);
    assert.equal(FloorNet.refinarVsEquity('Fold', 'CALL', {
        matchType: 'HEURISTICA', equity: 38, potOdds: 30, tier: 5, drawStatus: 'GSSD', street: 'TURN', texture: 'A-High 3-Flush Connected'
    }), null);

    // 5) clampVsAllin com preservarFoldGuardrail não promove Fold 100% estrutural para Call vs All-in
    const foldLimp = LimpExploit.compute({
        isPreflop: false, isLimp: true, facingBet: true, facingAllin: true, multiway: true,
        falsoDoisPares: true, tier: 3, potTotal: 25, betVilao: 15, paraPagar: 15, street: 'TURN'
    });
    assert.equal(foldLimp[0].type, 'Fold');
    const clamped = VsAllinClamp.clampVsAllin(foldLimp, 'CALL', { reverHeuristica: true, preservarFoldGuardrail: true });
    assert.equal(clamped[0].type, 'Fold');
});

// =========================================================================
// P0.3 — MULTIWAY: ABSURDA_VA / PERFEITA_VA & ESCUDO 3-WAY SEM ESTUDO _MW_
// =========================================================================

test('P0.3: ABSURDA_VA/PERFEITA_VA em Multiway desliga RNG, ativa EV-Gate/bandaGrossa, e 2ª Camada protege 3-Way sem _MW_', () => {
    const mixHU = [{ type: 'Check', finalFreq: 60, freq: 0.60 }, { type: 'Bet', finalFreq: 40, freq: 0.40, sizing: '33%' }];
    const keyHU = 'FLOP_SRP_AGRESSOR_IP_K-High Rainbow Dry_Ace-High_Ac5d_No_Action_40_N/A';
    const keyMW = 'FLOP_SRP_AGRESSOR_IP_K-High Rainbow Dry_Ace-High_Ac5d_No_Action_MW_40_N/A';

    // 1) ABSURDA_VA em pote Multiway usa MAX_EV (sem RNG), enquanto ABSURDA-MW real mantém RNG
    const selVA = FloorNet.escolherAcaoEV(mixHU, {
        matchType: 'ABSURDA', dict: 'ABSURDA_VA', matchedKey: keyHU, multiway: true, umLancamento: true, ajusteAplicado: false, roll: 95
    });
    assert.equal(selVA.modo, 'MAX_EV');
    assert.equal(selVA.acao.type, 'Check');

    const selMWReal = FloorNet.escolherAcaoEV(mixHU, {
        matchType: 'ABSURDA', dict: 'ABSURDA', matchedKey: keyMW, multiway: true, umLancamento: true, ajusteAplicado: false, roll: 95
    });
    assert.equal(selMWReal.modo, 'RNG');

    // 2) filtrarAcoesNegativoEV poda Call -EV de ABSURDA_VA em pote Multiway, mas preserva ABSURDA-MW real
    const evVA = FloorNet.filtrarAcoesNegativoEV([{ type: 'Call', freq: 0.70 }, { type: 'Fold', freq: 0.30 }], {
        matchType: 'ABSURDA', dict: 'ABSURDA_VA', matchedKey: keyHU, multiway: true,
        facingBet: true, facingAllin: false, equity: 18, potOdds: 33, verdictDecision: 'FOLD', tier: 5
    });
    assert.equal(evVA.alterou, true);
    assert.equal(evVA.actionsList[0].type, 'Fold');

    const evMWReal = FloorNet.filtrarAcoesNegativoEV([{ type: 'Call', freq: 0.70 }, { type: 'Fold', freq: 0.30 }], {
        matchType: 'ABSURDA', dict: 'ABSURDA', matchedKey: keyMW, multiway: true,
        facingBet: true, facingAllin: false, equity: 18, potOdds: 33, verdictDecision: 'FOLD', tier: 5
    });
    assert.equal(evMWReal.alterou, false);

    // 3) deveSubstituirBandaGrossa intercepta c-bet de ar puro (tier 6) vindo de ABSURDA_VA em pote 3-way
    assert.equal(FloorNet.deveSubstituirBandaGrossa(
        'ABSURDA',
        [{ type: 'Bet', freq: 1.0, sizing: '33%' }],
        { isPreflop: false, multiway: true, nViloes: 2, facingBet: false, tier: 6, drawStatus: 'CLEAN', street: 'FLOP', texture: 'K-High Rainbow Dry' },
        { dict: 'ABSURDA_VA', matchedKey: keyHU }
    ), true);

    // 4) SegundaCamada protege pote 3-Way (nViloesFlop=2) sem estudo _MW_, mas NÃO toca estudo _MW_ nativo!
    const r3WaySemMW = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'ABSURDA', matchedKey: keyHU, street: 'TURN',
        facingAllin: false, potTotal: 30, paraPagar: 15, betVilao: 15, stackEfetivo: 40,
        equity: 35, outs: 4, isRiver: false,
        multiway: true, nViloesAtivos: 2, nViloesFlop: 2,
        forcaPos: '2nd Pair', tierPos: 4
    });
    assert.equal(r3WaySemMW.aplicada, true);
    assert.ok(r3WaySemMW.tags.includes('MW'));
    assert.equal(r3WaySemMW.actionsList[0].type, 'Fold');

    const r3WayComMW = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'ABSURDA', matchedKey: keyMW, street: 'TURN',
        facingAllin: false, potTotal: 30, paraPagar: 15, betVilao: 15, stackEfetivo: 40,
        equity: 35, outs: 4, isRiver: false,
        multiway: true, nViloesAtivos: 2, nViloesFlop: 2,
        forcaPos: '2nd Pair', tierPos: 4
    });
    assert.equal(r3WayComMW.aplicada, false);
});

// =========================================================================
// P0.4 — POLARIZAÇÃO E NODELOCKING BAYESIANO POR PERFIL NO RADAR PÓS-FLOP
// =========================================================================

test('P0.4: RangePostflop polariza check-raise/river bet grande e equidade-worker aplica nodelocking por perfil ao vivo sem dupla contagem', async () => {
    RangePostflop.carregarCalibracao(null, null);

    // 1) observacoesDaLinha propaga tam no check-raise (3BET) e 4BET
    const ob = RangePostflop.observacoesDaLinha(
        [{ rua: 'RIVER', acao: 'PFC_3bet', bet: 18, heroBet: 6, pote: 15, seguinte: null }],
        [{ pos: 'BB', ip: false, papelFlop: 'DEFENSOR', agente: true }],
        true,
        false
    )[0];
    const rObs = ob[0].obs.find(o => o.acao === 'RAISE');
    assert.ok(rObs && Math.abs(rObs.tam - 18 / 15) < 1e-9, `tam esperado 1.2, obtido ${rObs && rObs.tam}`);

    // 2) River RAISE grande derruba FRACO para o piso polarizado (< 0.01) e preserva MONSTRO
    const ctxRiv = { rua: 'RIVER', papel: 'DEFENSOR', pos: 'OPP', seq: 'BET', mw: false };
    const vFracoRaise = RangePostflop.verossimilhanca({ acao: 'RAISE', tam: 1.2, ctx: ctxRiv, enfrentou: 0.4 }, 'FRACO');
    const vMonstroRaise = RangePostflop.verossimilhanca({ acao: 'RAISE', tam: 1.2, ctx: ctxRiv, enfrentou: 0.4 }, 'MONSTRO');
    assert.ok(vFracoRaise < 0.01, `FRACO em river raise deve cair < 0.01 (obtido ${vFracoRaise})`);
    assert.ok(vMonstroRaise > 0.20);

    // 3) Worker real (equidade-worker.js): TPTK enfrentando check-raise no Turn contra REC_PASSIVO vs NEUTRO vs MANIACO
    const ctx = vm.createContext({ console, setTimeout, clearTimeout });
    ctx.self = ctx;
    ctx.importScripts = (...arqs) => { for (const a of arqs) vm.runInContext(fs.readFileSync(path.join(PUB, a), 'utf8'), ctx, { filename: a }); };
    const outMsgs = [];
    ctx.postMessage = (m) => outMsgs.push(structuredClone(m));
    vm.runInContext(fs.readFileSync(path.join(PUB, 'equidade-worker.js'), 'utf8'), ctx, { filename: 'equidade-worker.js' });

    const NAIPE = { s: '♠', h: '♥', c: '♣', d: '♦' };
    const VAL = { A: 14, K: 13, Q: 12, J: 11, T: 10 };
    const cs = (txt) => txt.split(/\s+/).map(t => ({ val: VAL[t[0]] || Number(t[0]), suit: NAIPE[t[1]] }));
    const combo = (txt, w = 1) => ({ cards: cs(txt), w });

    const hole = cs('As Kc');
    const flop = cs('Kd 8c 3h');
    const turn = cs('Kd 8c 3h 2s');
    const rangeBB = [
        combo('8s 8h', 1), combo('3s 3d', 1), combo('Kh 8d', 1),               // monstros (sets + 2p)
        combo('Ks Qh', 1), combo('Kh Jd', 1),                                  // top pairs piores
        combo('8d 7d', 1), combo('7s 7c', 1), combo('6h 6d', 1), combo('5s 3s', 1), // pares fracos
        combo('Qh Jh', 1), combo('Jd Td', 1), combo('9s 7s', 1), combo('6c 5c', 1)  // ar puro
    ];
    const obsTurnXR = [
        { obs: [{ acao: 'CALL', ctx: { rua: 'FLOP', papel: 'DEFENSOR', pos: 'OPP', seq: 'BET', mw: false }, enfrentou: 0.33 }] },
        { obs: [
            { acao: 'CHECK', ctx: { rua: 'TURN', papel: 'DEFENSOR', pos: 'OPP', seq: 'PRIMEIRO', mw: false } },
            { acao: 'RAISE', tam: 1.1, ctx: { rua: 'TURN', papel: 'DEFENSOR', pos: 'OPP', seq: 'BET', mw: false }, enfrentou: 0.66 }
        ] }
    ];

    const rodarComPerfil = async (id, perfil) => {
        await ctx.onmessage({
            data: structuredClone({
                tipo: 'POS', id,
                entrada: {
                    hole, board: turn, ruas: [flop, turn],
                    viloes: [{ combos: rangeBB, obs: obsTurnXR, pos: 'BB', papel: 'CALLER', fonte: 'solver', ip: false, agente: true, largura: 0.35, perfil }],
                    heroi: null,
                    ctx: { rua: 'TURN', heroRole: 'AGRESSOR', vilaoApostou: true, mw: false }
                }
            })
        });
        return outMsgs.pop().res;
    };

    const resNeutro = await rodarComPerfil(10, null);
    const resPassivo = await rodarComPerfil(11, { tag: 'REC_PASSIVO', confianca: 0.85 });
    const resManiaco = await rodarComPerfil(12, { tag: 'MANIACO', confianca: 0.85 });

    assert.equal(resNeutro.perfilNodelockAplicado, undefined);
    assert.equal(resPassivo.perfilNodelockAplicado, true);
    assert.equal(resManiaco.perfilNodelockAplicado, true);
    assert.ok(resPassivo.equity.equity < resNeutro.equity.equity - 4,
        `REC_PASSIVO check-raise deve derrubar equity vs GTO (${resPassivo.equity.equity.toFixed(1)}% vs ${resNeutro.equity.equity.toFixed(1)}%)`);
    assert.ok(resManiaco.equity.equity > resNeutro.equity.equity + 4,
        `MANIACO check-raise deve subir equity vs GTO (${resManiaco.equity.equity.toFixed(1)}% vs ${resNeutro.equity.equity.toFixed(1)}%)`);

    // Anti-dupla-contagem: quando equityNodelocked=true e a mão AINDA tem folga real sobre potOdds (ex.: 42% vs 30%),
    // o fator residual 0.35x (-4.2% em vez de -11.9%) mantém o Call legítimo!
    const pPass = SegundaCamada.classificarPerfil({ nick: 'Station', maos: 55, vpip: 36, pfr: 2, limp: 25, limpOpp: 32 });
    const scSemFlag = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'HEURISTICA', street: 'TURN', acaoPos: 'PFR_3bet',
        potTotal: 28, paraPagar: 12, betVilao: 18, stackEfetivo: 40,
        equity: 41, equityNodelocked: false, outs: 2, forcaPos: 'Top Two Pair', tierPos: 3, perfilVilao: pPass
    });
    const scComFlag = SegundaCamada.ajustarAcoes({
        actionsList: [{ type: 'Call', freq: 1.0 }],
        matchType: 'HEURISTICA', street: 'TURN', acaoPos: 'PFR_3bet',
        potTotal: 28, paraPagar: 12, betVilao: 18, stackEfetivo: 40,
        equity: 41, equityNodelocked: true, outs: 2, forcaPos: 'Top Two Pair', tierPos: 3, perfilVilao: pPass
    });
    assert.equal(scSemFlag.actionsList[0].type, 'Fold'); // sem nodelock (equity GTO inflada): penalidade cheia 14% -> 41-14 = 27% < 30% -> Fold
    assert.equal(scComFlag.actionsList[0].type, 'Call'); // já nodelocked: residual 4.9% -> 41-4.9 = 36.1% > 30% -> preserva Call!
});

// =========================================================================
// P0.5 — RANGES NUNCA VAZIOS FORA DA ÁRVORE & SIZING TELL DE OPEN ALTO
// =========================================================================

test('P0.5: PreflopEngine nunca devolve range vazio em flat/min-raise fora da árvore e estreita opens altos (>= 3.0 BB)', () => {
    const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'preflop-db-mini.json'), 'utf8'));
    const TIPOS = { R: 'RAISE', A: 'ALL-IN', L: 'LIMP', C: 'CALL', F: 'FOLD' };
    const db = { ABSURDA: {} };
    for (const [k, lista] of Object.entries(fx.ABSURDA)) db.ABSURDA['PREFLOP_' + k] = lista.map(([t, f]) => ({ type: TIPOS[t], freq: f }));

    // Simula nó completo (>400 combos estudados) onde o solver joga 100% 3-bet/fold (0% CALL), ex.: SB vs UTG 18bb
    for (const cl of PreflopEngine._interno.CLASSES) {
        const eh3B = cl === 'AA' || cl === 'KK' || cl === 'QQ' || cl === 'AKs';
        db.ABSURDA[`PREFLOP_18_SB_${cl.replace(/T/g, '10')}_vs_Raise_UTG_1_Open - Padrão`] = [
            { type: eh3B ? 'ALL-IN' : 'FOLD', freq: 1 }
        ];
        // Simula nó 10bb UTG Unopened 100% Push/Fold (0% RAISE normal)
        const ehPush = ['AA', 'KK', 'QQ', 'JJ', 'TT', '99', 'AKs', 'AQs', 'AJs', 'AKo'].includes(cl);
        db.ABSURDA[`PREFLOP_10_UTG_${cl.replace(/T/g, '10')}_Unopened_-_0_`] = [
            { type: ehPush ? 'ALL-IN' : 'FOLD', freq: 1 }
        ];
    }
    PreflopEngine.indexarDB(db);

    const S = { s: '♠', h: '♥', c: '♣', d: '♦' };
    const RV = { A: 14, K: 13, Q: 12, J: 11, T: 10 };
    const c = (x) => ({ val: RV[x[0]] || +x[0], suit: S[x[1]] });

    // 1) SB pagou frio o open de UTG a 18bb (0% call no solver): rangesNoFlop mantém SB com range realista (>8%), nunca 0!
    const rfOffTree = PreflopEngine.rangesNoFlop({
        acao: 'vs_Raise', heroPos: 'BB', vilaoPos: 'UTG', callers: ['SB'], qtd: 2, stack: 18,
        betVilao: 2, heroModo: 'passa', naMao: ['UTG', 'SB'], cartas: [c('Ks'), c('Qd')]
    });
    assert.equal(rfOffTree.viloes.length, 2, 'ambos UTG e SB devem chegar ao flop com range válido');
    const sbVil = rfOffTree.viloes.find(v => v.pos === 'SB');
    assert.ok(sbVil && PreflopEngine._interno.largura(sbVil.w) >= 0.08, 'SB cold-call fora da árvore deve usar modelo >= 8%');

    // 2) Recreativo dá min-open 2x do UTG a 10bb (onde solver tem 0% RAISE e 100% ALL-IN/FOLD de 60 combos = 4.5%): range não zera!
    const anMin10 = PreflopEngine.analisar({
        acao: 'vs_Raise', heroPos: 'BB', vilaoPos: 'UTG', qtd: 1, stack: 10,
        betVilao: 2, betCat: 'Min-Open', cartas: [c('As'), c('Jh')]
    });
    assert.ok(anMin10 && anMin10.spot.viloes[0].largura >= 0.04, `largura UTG 10bb min-open = ${anMin10 && anMin10.spot.viloes[0].largura}`);
    assert.ok(isFinite(anMin10.equity.valor) && anMin10.equity.valor > 0);

    // 3) Sizing tell de Open Alto: BTN abrindo 4.5 BB estreita significativamente vs 2.0 BB, aumentando cautela do herói!
    const btnPadrao = PreflopEngine.analisar({
        acao: 'vs_Raise', heroPos: 'BB', vilaoPos: 'BTN', qtd: 1, stack: 40,
        betVilao: 2.0, betCat: 'Open - Padrão', cartas: [c('Ks'), c('Th')]
    });
    const btnMuitoAlto = PreflopEngine.analisar({
        acao: 'vs_Raise', heroPos: 'BB', vilaoPos: 'BTN', qtd: 1, stack: 40,
        betVilao: 4.5, betCat: 'Open - Muito Alto', cartas: [c('Ks'), c('Th')]
    });
    assert.ok(btnMuitoAlto.spot.viloes[0].largura < btnPadrao.spot.viloes[0].largura * 0.78,
        `open 4.5x (${btnMuitoAlto.spot.viloes[0].largura.toFixed(3)}) deve ser bem mais estreito que 2.0x (${btnPadrao.spot.viloes[0].largura.toFixed(3)})`);
    assert.ok(btnMuitoAlto.equity.valor < btnPadrao.equity.valor,
        'equidade de KTo contra open 4.5x deve cair em relação ao min-open 2x');

    // Guardrail: open padrão de 3.0 BB do SB NÃO é penalizado como open alto!
    const sb3x = PreflopEngine._interno.rangeAbridor('SB', 35, 3.0, 'SB - Curto');
    const sbRfi = PreflopEngine._interno.rangeRFI('SB', 35, [0]);
    assert.equal(PreflopEngine._interno.largura(sb3x.w), PreflopEngine._interno.largura(sbRfi.w));
});
