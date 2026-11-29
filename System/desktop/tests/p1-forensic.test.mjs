// Auditoria Forense P1 — Validação Dupla (P1.6, P1.7, P1.8, P1.9)
// Roda: node --test tests/p1-forensic.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const Identidade = require('../public/identidade.js');
const FloorNet = require('../public/floor-net.js');
const VsAllinClamp = require('../public/vs-allin-clamp.js');
const SegundaCamada = require('../public/segunda-camada.js');
const ICMEngine = require('../public/icm-engine.js');
const AbasMesa = require('../public/abas-mesa.js');
const PotEngine = require('../public/pot-engine.js');
const PreflopEngine = require('../public/preflop-engine.js');
const { HHTracker, parsearNotasXml } = require('../electron/hh-tracker.js');

// ============================================================================
// P1.6 — Monotonicidade de betSizeSibling, overbet fora do BB e MAX_EV vs RNG
// ============================================================================

test('P1.6a: casar bloqueia empréstimo de CALL/RAISE para sizing >= 2 degraus maior ou overbet, mas permite FOLD dominante', () => {
  const dbCall = {
    ABSURDA: {
      'PREFLOP_40_CO_KJo_vs_Raise_UTG_1_Open - Padrão': [{ type: 'Call', freq: 1.0 }],
      'PREFLOP_40_BTN_AJo_vs_3Bet_SB_1_Baixo': [{ type: 'Call', freq: 1.0 }],
      'PREFLOP_40_BTN_QTs_vs_Raise_CO_1_Iso - Padrão': [{ type: 'Call', freq: 1.0 }]
    }
  };

  // 1) Open - Padrão (degrau 1) -> Open - Muito Alto (degrau 4): bloqueado quando a ação é Call!
  const candOpenOverbet = Identidade.gerarCandidatosPreflop({
    keyAbsurda: 'PREFLOP_40_CO_KJo_vs_Raise_UTG_1_Open - Muito Alto',
    keyPreStack: 'PREFLOP_40_CO_KJo_vs_Raise_UTG_Open - Muito Alto',
    keyAuxiliar: null,
    keyGen: null,
    keyIrmaosAposta: ['PREFLOP_40_CO_KJo_vs_Raise_UTG_1_Open - Padrão'],
    vizinhosStack: [],
    vizinhosVilao: []
  });
  const mOpenCall = Identidade.casar(candOpenOverbet, dbCall);
  assert.equal(mOpenCall.actionsList.length, 0, 'Não pode emprestar CALL de Open 2x para Open 4.5x+ (Open - Muito Alto)');

  // 2) Se já era FOLD dominante (>= 60%) contra Open 2x, continua sendo FOLD contra Open 4.5x+ (monotonicidade real)
  const dbFold = {
    ABSURDA: {
      'PREFLOP_40_CO_KJo_vs_Raise_UTG_1_Open - Padrão': [{ type: 'Fold', freq: 0.85 }, { type: 'Call', freq: 0.15 }]
    }
  };
  const mOpenFold = Identidade.casar(candOpenOverbet, dbFold);
  assert.equal(mOpenFold.matchType, 'VIZINHO', 'FOLD dominante em aposta menor vale monotonicamente contra aposta maior');
  assert.equal(mOpenFold.actionsList[0].type, 'Fold');
  assert.ok(mOpenFold.actionsList[0].freq >= 0.80);

  // 3) 3-bet Baixo (degrau 1) -> Alto (degrau 3): salto de 2 degraus com Call deve ser bloqueado
  const cand3betSalto = Identidade.gerarCandidatosPreflop({
    keyAbsurda: 'PREFLOP_40_BTN_AJo_vs_3Bet_SB_1_Alto',
    keyPreStack: 'PREFLOP_40_BTN_AJo_vs_3Bet_Alto',
    keyAuxiliar: null,
    keyGen: null,
    keyIrmaosAposta: ['PREFLOP_40_BTN_AJo_vs_3Bet_SB_1_Baixo'],
    vizinhosStack: [],
    vizinhosVilao: []
  });
  assert.equal(Identidade.casar(cand3betSalto, dbCall).actionsList.length, 0, 'Não pode emprestar CALL pulando 2 degraus de 3-bet (Baixo -> Alto)');

  // 4) Iso - Padrão -> Iso - Overbet com Call deve ser bloqueado
  const candIsoOverbet = Identidade.gerarCandidatosPreflop({
    keyAbsurda: 'PREFLOP_40_BTN_QTs_vs_Raise_CO_1_Iso - Overbet',
    keyPreStack: 'PREFLOP_40_BTN_QTs_vs_Raise_Iso - Overbet',
    keyAuxiliar: null,
    keyGen: null,
    keyIrmaosAposta: ['PREFLOP_40_BTN_QTs_vs_Raise_CO_1_Iso - Padrão'],
    vizinhosStack: [],
    vizinhosVilao: []
  });
  assert.equal(Identidade.casar(candIsoOverbet, dbCall).actionsList.length, 0, 'Não pode emprestar CALL de Iso - Padrão para Iso - Overbet');
});

test('P1.6b: SegundaCamada poda flat/jam marginal contra open overbet fora do BB, preservando defesa legítima do BB (#71)', () => {
  const baseCall = [{ type: 'Call', freq: 1.0, sizing: '-' }];

  // CO enfrentando open 4.5x em 22 BB sem NÓ com mão marginal e 44% de equidade -> FOLD
  const foraBB = SegundaCamada.ajustarAcoes({
    actionsList: baseCall,
    street: 'PREFLOP',
    acaoPre: 'vs_Raise',
    matchType: 'AUXILIAR',
    heroPos: 'CO',
    betVilao: 4.5,
    stackEfetivo: 22,
    potTotal: 6.0,
    paraPagar: 4.5,
    equity: 44,
    forcaPre: { regiao: 'MARGINAL', tier: 4 }
  });
  assert.equal(foraBB.aplicada, true);
  assert.equal(foraBB.actionsList[0].type, 'Fold', 'Fora do BB mão marginal com 44% eq não paga Open 4.5x+');

  // BB enfrentando Open 4.57 BB em 20 BB com 44% de equidade e mão jogável (CONTINUA) -> preserva Call (#71)
  const noBB = SegundaCamada.ajustarAcoes({
    actionsList: baseCall,
    street: 'PREFLOP',
    acaoPre: 'vs_Raise',
    matchType: 'AUXILIAR',
    heroPos: 'BB',
    betVilao: 4.57,
    stackEfetivo: 20,
    potTotal: 6.14,
    paraPagar: 3.57,
    equity: 44,
    forcaPre: { regiao: 'CONTINUA', tier: 3 }
  });
  assert.equal(noBB.actionsList[0].type, 'Call', 'No BB com 44% eq e mão CONTINUA preserva o Call');
});

test('P1.6c: FloorNet.escolherAcaoEV não força Call 100% (MAX_EV) quando a 2ª Camada puxou peso CONTRA o topo sem cruzar 50%', () => {
  // Mix de NÓ ChipEV: Call 65% / Fold 35% sob pressão ICM moderada (bfHeroi = 1.38 -> pressao ~0.15 -> Call ~55.3% / Fold ~44.7%)
  const icmMod = { ativo: true, bfHeroi: 1.38, bfVilao: 1.05, rotulo: 'ICM Pré-Bolha' };
  const mixNo = [
    { type: 'Call', freq: 0.65, sizing: '-' },
    { type: 'Fold', freq: 0.35, sizing: '-' }
  ];
  const resShrink = SegundaCamada.ajustarAcoes({
    actionsList: mixNo,
    street: 'PREFLOP',
    acaoPre: 'vs_Raise',
    matchType: 'NO',
    formatoDoEstudo: 'CHIP / EV',
    facingAllin: false,
    potTotal: 6.5,
    paraPagar: 2.2,
    betVilao: 2.2,
    stackEfetivo: 24,
    equity: 43,
    forcaPre: { regiao: 'MARGINAL', tier: 4 },
    icm: icmMod
  });
  assert.equal(resShrink.aplicada, true);
  assert.equal(resShrink.mudouTopo, false, 'Call ainda lidera ligeiramente (~52%), portanto mudouTopo=false');
  assert.equal(resShrink.reduziuTopo, true, '2ª camada deve sinalizar reduziuTopo=true quando encolheu a ação líder');

  const rngActions = resShrink.actionsList.map(a => ({ ...a, finalFreq: a.freq * 100 }));
  const escolha = FloorNet.escolherAcaoEV(rngActions, {
    matchType: 'NO',
    umLancamento: true,
    ajusteAplicado: resShrink.aplicada,
    mudouTopo: resShrink.mudouTopo,
    ajusteReduziuTopo: resShrink.reduziuTopo,
    roll: 90 // cai na fatia do Fold (~55..100) se respeitar RNG; daria Call 100% se forçasse MAX_EV!
  });
  assert.equal(escolha.modo, 'RNG');
  assert.equal(escolha.acao.type, 'Fold', 'Com roll=90 o mix encolhido precisa sortear Fold em vez de cravar Call 100%');

  // Quando a 2ª camada VIRA o topo (mudouTopo=true), MAX_EV crava a nova ação vencedora 100% das vezes
  const virou = [
    { type: 'Fold', freq: 0.62, finalFreq: 62, sizing: '-' },
    { type: 'Call', freq: 0.38, finalFreq: 38, sizing: '-' }
  ];
  const escolhaVirou = FloorNet.escolherAcaoEV(virou, {
    matchType: 'NO',
    umLancamento: true,
    ajusteAplicado: true,
    mudouTopo: true,
    ajusteReduziuTopo: false,
    roll: 99
  });
  assert.equal(escolhaVirou.modo, 'MAX_EV');
  assert.equal(escolhaVirou.acao.type, 'Fold');
});

// ============================================================================
// P1.7 — Heads-Up SB/BB, colisão UTG em 9-max e notas XML PokerStars
// ============================================================================

test('P1.7a: Heads-Up mapeia botão em SB (compatível com estado-mao.js) e pareia câmera <-> HH em 2-handed', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fckgto-p1-hu-'));
  try {
    const dirMaos = path.join(tmpRoot, 'MAOS', 'HeroUser');
    const dirNotas = path.join(tmpRoot, 'NOTAS');
    fs.mkdirSync(dirMaos, { recursive: true });
    fs.mkdirSync(dirNotas, { recursive: true });

    fs.writeFileSync(path.join(dirNotas, 'notes.HeroUser.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<notes version="1">
  <note player="ManiaHU" label="0" update="1795562580">Maniaco</note>
</notes>`, 'utf8');

    const hhHU = `PokerStars Hand #250000001: Tournament #999001, $2.40+$2.50+$0.60 USD Hold'em No Limit - Level XII (200/400) - 2026/11/20 20:00:00 BRT
Table '999001 1' 8-max Seat #1 is the button
Seat 1: ManiaHU (12000 in chips, $5 bounty)
Seat 2: HeroUser (14000 in chips, $5 bounty)
ManiaHU: posts the ante 50
HeroUser: posts the ante 50
ManiaHU: posts small blind 200
HeroUser: posts big blind 400
*** HOLE CARDS ***
Dealt to HeroUser [Ah Kd]
ManiaHU: raises 800 to 1200
HeroUser: calls 800
*** SUMMARY ***
Total pot 2500 | Rake 0

`;
    // Segunda mão onde HeroUser está no botão (Seat #2 is the button -> Hero é SB na câmera e SB no HH!)
    const hhHU2 = `PokerStars Hand #250000002: Tournament #999001, $2.40+$2.50+$0.60 USD Hold'em No Limit - Level XII (200/400) - 2026/11/20 20:01:00 BRT
Table '999001 1' 8-max Seat #2 is the button
Seat 1: ManiaHU (11000 in chips, $5 bounty)
Seat 2: HeroUser (15000 in chips, $5 bounty)
ManiaHU: posts the ante 50
HeroUser: posts the ante 50
HeroUser: posts small blind 200
ManiaHU: posts big blind 400
*** HOLE CARDS ***
Dealt to HeroUser [Qs Js]
HeroUser: raises 600 to 1000
ManiaHU: folds
*** SUMMARY ***
Total pot 900 | Rake 0

`;
    fs.writeFileSync(path.join(dirMaos, 'HH20261120 T999001.txt'), hhHU, 'utf8');
    const tracker = new HHTracker({ pasta: tmpRoot });
    tracker.escanear({ aoVivo: false });

    // Na mão 1 Hero é BB (Seat 2 -> cadeiraVisual 0), ManiaHU é Seat 1 -> (1 - 2 + 8) % 8 = 7 -> rotulado 'SB' por estado-mao.js!
    const ctx1 = tracker.contextoParaDecisao(0, {
      heroi: ['AC', 'KO'],
      heroiPos: 'BB',
      nAssentos: 8,
      posicoes: { 0: 'BB', 7: 'SB' }
    });
    assert.ok(ctx1, 'Deve parear mão 1 em Heads-Up');
    assert.equal(ctx1.porPosicao.SB.nick, 'ManiaHU');
    assert.equal(ctx1.porPosicao.SB.posHH, 'SB', 'POS_POR_MESA[2] deve mapear o botão HU para SB');
    assert.equal(ctx1.porPosicao.SB.perfil.tag, 'MANIACO');

    // Na mão 2 Hero é o botão em HU: estado-mao.js envia heroiPos='SB' — antes falhava porque HH rotulava Seat #2 como 'BTN'!
    fs.appendFileSync(path.join(dirMaos, 'HH20261120 T999001.txt'), hhHU2, 'utf8');
    tracker.escanear({ aoVivo: true });
    const ctx2 = tracker.contextoParaDecisao(0, {
      heroi: ['QE', 'JE'],
      heroiPos: 'SB',
      nAssentos: 8,
      posicoes: { 0: 'SB', 7: 'BB' }
    });
    assert.ok(ctx2, 'Deve parear mão 2 quando Hero está no botão em HU (heroiPos=SB)');
    assert.equal(ctx2.porPosicao.BB.nick, 'ManiaHU');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('P1.7b: 9-max com dois assentos rotulados UTG prioriza o jogador ativo na mão e expõe porCadeira sem colisão', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fckgto-p1-9max-'));
  try {
    const dirMaos = path.join(tmpRoot, 'MAOS', 'BbHero');
    const dirNotas = path.join(tmpRoot, 'NOTAS');
    fs.mkdirSync(dirMaos, { recursive: true });
    fs.mkdirSync(dirNotas, { recursive: true });

    fs.writeFileSync(path.join(dirNotas, 'notes.BbHero.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<notes version="1">
  <note player="UtgFoldedNit" label="3" update="1795562580">nit rock</note>
  <note player="Utg1OpenWhale" label="1" update="1795562581">calling station passivo</note>
</notes>`, 'utf8');

    const hh9Max = `PokerStars Hand #260000001: Tournament #999002, $0.50+$0.50+$0.10 USD Hold'em No Limit - Level IV (30/60) - 2026/11/20 21:00:00 BRT
Table '999002 15' 9-max Seat #1 is the button
Seat 1: BtnPlayer (5000 in chips, $0.50 bounty)
Seat 2: SbPlayer (5000 in chips, $0.50 bounty)
Seat 3: BbHero (5000 in chips, $0.50 bounty)
Seat 4: UtgFoldedNit (4800 in chips, $0.50 bounty)
Seat 5: Utg1OpenWhale (9600 in chips, $1.25 bounty)
Seat 6: LjPlayer (5000 in chips, $0.50 bounty)
Seat 7: HjPlayer (5000 in chips, $0.50 bounty)
Seat 8: CoPlayer (5000 in chips, $0.50 bounty)
Seat 9: MpPlayer (5000 in chips, $0.50 bounty)
SbPlayer: posts small blind 30
BbHero: posts big blind 60
*** HOLE CARDS ***
Dealt to BbHero [Qs Qh]
UtgFoldedNit: folds
Utg1OpenWhale: raises 120 to 180
LjPlayer: folds
HjPlayer: folds
CoPlayer: folds
MpPlayer: folds
BtnPlayer: folds
SbPlayer: folds
BbHero: calls 120
*** SUMMARY ***
Total pot 390 | Rake 0

`;
    fs.writeFileSync(path.join(dirMaos, 'HH20261120 T999002.txt'), hh9Max, 'utf8');
    const tracker = new HHTracker({ pasta: tmpRoot });
    tracker.escanear({ aoVivo: false });

    // BbHero = Seat 3 (cadeiraVisual 0). Seat 4 (UtgFoldedNit) -> cadeiraVisual 1 ('UTG'), Seat 5 (Utg1OpenWhale) -> cadeiraVisual 2 ('UTG' em 9-max!)
    const ctx = tracker.contextoParaDecisao(0, {
      heroi: ['QE', 'QC'],
      heroiPos: 'BB',
      nAssentos: 9,
      posicoes: { 0: 'BB', 1: 'UTG', 2: 'UTG', 3: 'UTG1', 4: 'LJ', 5: 'HJ', 6: 'CO', 7: 'BTN', 8: 'SB' },
      stacksAssentos: [
        { assento: 0, stack: 82.0, aposta: 1.0, naMao: true },
        { assento: 1, stack: 80.0, aposta: 0, naMao: false },   // UtgFoldedNit já largou!
        { assento: 2, stack: 157.0, aposta: 3.0, naMao: true }, // Utg1OpenWhale abriu 3 BB e está na mão!
        { assento: 7, stack: 83.3, aposta: 0, naMao: false },
        { assento: 8, stack: 82.8, aposta: 0.5, naMao: false }
      ]
    });

    assert.ok(ctx && ctx.porCadeira, 'Deve construir contexto 9-max com mapa porCadeira');
    assert.equal(ctx.porCadeira[1].nick, 'UtgFoldedNit');
    assert.equal(ctx.porCadeira[2].nick, 'Utg1OpenWhale');
    assert.equal(ctx.porPosicao.UTG.nick, 'Utg1OpenWhale', 'porPosicao.UTG deve priorizar o assento ativo na mão (Utg1OpenWhale)');
    assert.equal(ctx.porPosicao.UTG.bountyUSD, 1.25);
    assert.equal(ctx.porPosicao.UTG.perfil.tag, 'REC_PASSIVO');
    assert.equal(ctx.porPosicao.UTG_2.nick, 'UtgFoldedNit');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('P1.7c: parsearNotasXml extrai nomes customizados de <label id> e preserva fallback de cor quando texto da nota não tem palavras-chave', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<notes version="1">
  <labels>
    <label id="0" color="FF0000">Maniaco Agro</label>
    <label id="1" color="30FF30">Fish Calling Station</label>
    <label id="5" color="0080FF">Tag Cor 5</label>
  </labels>
  <note player="RecreationalOne" label="1" update="1700000000">pagou river 3x pot em nov/2026</note>
  <note player="SilentNitColor" label="5" update="1700000001">vs hero abriu 2.2x utg</note>
</notes>`;

  const mapa = parsearNotasXml(xml);
  const nRec = mapa.get('RecreationalOne');
  const nNit = mapa.get('SilentNitColor');
  assert.ok(nRec && nNit);
  assert.equal(nRec.usarCor, true, 'Nota com texto + label válido deve manter usarCor=true como fallback');
  assert.equal(nRec.labelTexto, 'Fish Calling Station');

  const p1 = SegundaCamada.perfilDaNota(nRec);
  assert.equal(p1, 'REC_PASSIVO', 'Deve reconhecer "Calling Station" via <label> customizado mesmo sem keyword no texto');
  assert.equal(SegundaCamada.classificarPerfil({ nick: 'RecreationalOne', maos: 3 }, nRec).tag, 'REC_PASSIVO');

  const p2 = SegundaCamada.perfilDaNota(nNit);
  assert.ok(p2, 'Nota cujo texto não tem keyword de perfil NÃO pode anular a cor do label');
  assert.equal(p2, 'NIT', 'Label 5 sem keyword cai no mapa de cor padrão (NIT)');
  assert.equal(SegundaCamada.classificarPerfil({ nick: 'SilentNitColor', maos: 2 }, nNit).tag, 'NIT');
});

// ============================================================================
// P1.8 — Starting Stack PKO blindado contra chip-up + Fator K dinâmico por estágio
// ============================================================================

test('P1.8a: HHTracker não contamina startingStack com 18.400 fichas em Level VIII e trava quando observa Level I', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fckgto-p1-ss-'));
  try {
    const dirMaos = path.join(tmpRoot, 'MAOS', 'HeroMid');
    fs.mkdirSync(dirMaos, { recursive: true });

    // Torneio 1 (999003): Entra direto no Level VIII com jogador de bounty inicial ($0.50) que já triplicou para 18.400 fichas
    const hhMid = `PokerStars Hand #270000001: Tournament #999003, $0.50+$0.50+$0.10 USD Hold'em No Limit - Level VIII (75/150) - 2026/11/20 22:00:00 BRT
Table '999003 4' 8-max Seat #1 is the button
Seat 1: ChipLeader1x (18400 in chips, $0.50 bounty)
Seat 2: HeroMid (14200 in chips, $0.50 bounty)
ChipLeader1x: posts small blind 75
HeroMid: posts big blind 150
*** HOLE CARDS ***
Dealt to HeroMid [As Ks]
ChipLeader1x: folds
*** SUMMARY ***
Total pot 150 | Rake 0

`;
    // Torneio 2 (999004): Observado no Level I com 5.000 fichas -> trava startingStack mesmo se no Level V aparecer 10.000 com bounty 1x
    const hhLvl1 = `PokerStars Hand #270000010: Tournament #999004, $1.00+$1.00+$0.20 USD Hold'em No Limit - Level I (10/20) - 2026/11/20 19:00:00 BRT
Table '999004 1' 8-max Seat #1 is the button
Seat 1: PlayerA (5000 in chips, $1 bounty)
Seat 2: HeroMid (5000 in chips, $1 bounty)
Seat 3: PlayerC (5000 in chips, $1 bounty)
Seat 4: PlayerD (5000 in chips, $1 bounty)
PlayerA: posts small blind 10
HeroMid: posts big blind 20
*** HOLE CARDS ***
Dealt to HeroMid [Tc Td]
PlayerC: folds
PlayerD: folds
PlayerA: folds
*** SUMMARY ***
Total pot 20 | Rake 0

PokerStars Hand #270000099: Tournament #999004, $1.00+$1.00+$0.20 USD Hold'em No Limit - Level V (40/80) - 2026/11/20 19:45:00 BRT
Table '999004 1' 8-max Seat #1 is the button
Seat 1: PlayerB1xDoubled (10000 in chips, $1 bounty)
Seat 2: HeroMid (9800 in chips, $1 bounty)
PlayerB1xDoubled: posts small blind 40
HeroMid: posts big blind 80
*** HOLE CARDS ***
Dealt to HeroMid [9s 9d]
PlayerB1xDoubled: folds
*** SUMMARY ***
Total pot 80 | Rake 0

`;
    fs.writeFileSync(path.join(dirMaos, 'HH20261120 T999003.txt'), hhMid, 'utf8');
    fs.writeFileSync(path.join(dirMaos, 'HH20261120 T999004.txt'), hhLvl1, 'utf8');

    const tracker = new HHTracker({ pasta: tmpRoot });
    tracker.escanear({ aoVivo: false });

    assert.equal(tracker.torneios.get('999003').startingStack, 5000, 'Em Level VIII micro-stakes não pode confundir stack chipado de 18.400 com startingStack de 20k');
    assert.equal(tracker.torneios.get('999004').startingStack, 5000, 'Trava do Level I impede que um 10.000 chipado no Level V mude startingStack de 5k para 10k');
    assert.equal(tracker.torneios.get('999004').startingStackConfirmado, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('P1.8b: calcularBountyPKO calibra fator K por estágio (Early > Mid > ITM/FT < Heads-Up) mantendo 0.30 como padrão sem estágio', () => {
  const baseArgs = {
    bountyUSD: 5.0,
    bountyInicialUSD: 2.5,
    startingStack: 5000,
    bb: 100,
    cobreVilao: true,
    potTotalBB: 25,
    paraPagarBB: 12
  };

  // Sem usarEstagioAutomatico -> retrocompatível 0.30
  const padrao = SegundaCamada.calcularBountyPKO(baseArgs);
  assert.equal(padrao.kPKO, 0.30);

  // Early stage (5000 / 25 = 200 BB iniciais) -> k = 0.32
  const early = SegundaCamada.calcularBountyPKO({ ...baseArgs, bb: 25, usarEstagioAutomatico: true });
  assert.ok(early.kPKO >= 0.31, `Early stage k esperado >= 0.31, veio ${early.kPKO}`);

  // ITM (restantes: 35, itm: 40 -> r = 0.875 <= 1.0) -> k reduzido (0.26)
  const itm = SegundaCamada.calcularBountyPKO({ ...baseArgs, itm: 40, restantes: 35, usarEstagioAutomatico: true });
  assert.ok(itm.kPKO <= 0.26, `ITM k esperado <= 0.26, veio ${itm.kPKO}`);

  // Final Table 5-handed (restantes: 5) -> k comprimido por ICM (<= 0.23) e queda de odds menor que em chipEV
  const ft = SegundaCamada.calcularBountyPKO({ ...baseArgs, restantes: 5, usarEstagioAutomatico: true });
  assert.ok(ft.kPKO <= 0.23, `FT 5p k esperado <= 0.23, veio ${ft.kPKO}`);
  assert.ok(ft.quedaOdds < padrao.quedaOdds, 'Desconto de pot odds por bounty na FT deve ser menor que em chipEV');

  // Heads-Up (restantes: 2) -> k = 0.40 (herói captura o próprio bounty + do vilão)
  const hu = SegundaCamada.calcularBountyPKO({ ...baseArgs, restantes: 2, usarEstagioAutomatico: true });
  assert.equal(hu.kPKO, 0.40);
  assert.ok(hu.quedaOdds > padrao.quedaOdds);
});

// ============================================================================
// P1.9 — Starvation de aba ociosa, trava Fase 2 no foco, remontar heroModo e MC All-in
// ============================================================================

test('P1.9a: AbasMesa elimina starvation quando decisão nova chega durante os 1,5 s de trava de clique em aba ociosa', () => {
  const est = AbasMesa.criar();
  AbasMesa.status(est, [{ estado: 'lendo', resumo: '' }, { estado: 'lendo', resumo: '' }], 0);
  AbasMesa.chegou(est, 0, { mao: 'AE KE', heroi: ['AE', 'KE'], board: [], rua: 'PREFLOP', pre: null, acao: null, vez: false, pote: 1.5 }, 10);
  AbasMesa.chegou(est, 1, { mao: '7C 7P', heroi: ['7C', '7P'], board: [], rua: 'PREFLOP', pre: null, acao: null, vez: false, pote: 1.5 }, 20);

  // Usuário clica na Mesa 2 ociosa em t=1000 (travaAte = 2500)
  assert.equal(AbasMesa.escolher(est, 1, 1000), 1);

  // Em t=1200 (DENTRO dos 1,5s!), chega SUA VEZ urgente na Mesa 1: respeita os 1,5s iniciais
  const suaVezM1 = { mao: 'AE KE', heroi: ['AE', 'KE'], board: [], rua: 'PREFLOP', pre: { acao: 'vs_Raise', vilao: 'UTG', bet: 2.5, heroBet: 0 }, acao: null, vez: true, pote: 4.0 };
  assert.equal(AbasMesa.chegou(est, 0, suaVezM1, 1200), 1);

  // Assim que o relógio de 1,5s expira (t=2550, reavaliarDepois), DEVE destravar e pular para a Mesa 1 (sem starvation!)
  assert.equal(AbasMesa.reavaliar(est, 2550), 0);
  assert.equal(est.fixada, false);

  // E se a Mesa 1 já esperava ANTES do clique (t=1200), o usuário clica na Mesa 2 ociosa em t=3000:
  // em t=5000 (2s depois) continua na Mesa 2, mas após FIXADA_OCIOSA_MS (8s -> t=11100) solta para não estourar timebank!
  assert.equal(AbasMesa.escolher(est, 1, 3000), 1);
  assert.equal(AbasMesa.reavaliar(est, 5000), 1);
  assert.equal(AbasMesa.reavaliar(est, 3000 + AbasMesa.FIXADA_OCIOSA_MS + 100), 0);
});

test('P1.9b: sintaxe íntegra em todos os scripts de index.html + contratos de Fase 2 foco, _entradaRadarPos (AGRESSOR em remontar) e MC All-in', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  const scriptBlocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptBlocks.length >= 1, 'Deve encontrar os blocos inline de index.html');
  scriptBlocks.forEach((m, idx) => {
    assert.doesNotThrow(() => new vm.Script(m[1], { filename: `index.html#script-${idx}` }));
  });

  const leituraSrc = fs.readFileSync(path.join(ROOT, 'public/leitura-mesa.js'), 'utf8');
  assert.ok(leituraSrc.includes('window.__fase2Pendente'), 'leitura-mesa.js deve aguardar window.__fase2Pendente antes de publicar foco');
  assert.ok(leituraSrc.includes('window.__aoConcluirFase2'), 'leitura-mesa.js deve expor callback __aoConcluirFase2');
  assert.ok(html.includes('window.__fase2Pendente = ativo;'), 'index.html _eqPendente deve sincronizar window.__fase2Pendente');

  const dbPath = path.join(ROOT, 'public/gto_data.bin');
  if (fs.existsSync(dbPath)) {
    const DbCodec = require('../public/db-codec.js');
    const buf = fs.readFileSync(dbPath);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const decoded = DbCodec.decode(ab);
    PreflopEngine.indexarDB(decoded.db || decoded);

    // Cenário remontar multi-mesa: UTG abriu, Hero BTN 3-betou (heroFlop = 'AGRESSOR', potFlop = '3BET', pre.heroAcao = null)
    const hole = [{ val: 14, valStr: 'A', suit: '♠' }, { val: 13, valStr: 'K', suit: '♠' }];
    const pre = { acao: 'vs_Raise', heroPos: 'BTN', villainPos: 'UTG', callers: [], qtd: 1, stack: 40, villainBet: 2.2, heroBet: 0, heroAcao: null };
    const heroFlop = 'AGRESSOR';
    const lido = PotEngine.lerAcaoHeroi(pre.heroAcao);
    assert.equal(lido.modo, 'nenhuma');

    const heroModoNovo = heroFlop === 'AGRESSOR' ? 'agride' : 'passa';
    const chegadaAntiga = PreflopEngine.rangesNoFlop({
      acao: pre.acao, heroPos: pre.heroPos, vilaoPos: pre.villainPos, callers: pre.callers, qtd: pre.qtd, stack: pre.stack,
      betVilao: pre.villainBet, heroBet: pre.heroBet, heroModo: 'passa', naMao: ['UTG'], cartas: hole
    });
    const chegadaNova = PreflopEngine.rangesNoFlop({
      acao: pre.acao, heroPos: pre.heroPos, vilaoPos: pre.villainPos, callers: pre.callers, qtd: pre.qtd, stack: pre.stack,
      betVilao: pre.villainBet, heroBet: pre.heroBet, heroModo: heroModoNovo, naMao: ['UTG'], cartas: hole
    });
    const largAntiga = PreflopEngine._interno.largura(chegadaAntiga.viloes[0].w);
    const largNova = PreflopEngine._interno.largura(chegadaNova.viloes[0].w);
    assert.ok(largNova < largAntiga * 0.75, `Range de UTG que pagou 3-bet (${(largNova * 100).toFixed(1)}%) deve ser bem mais estreito que open puro (${(largAntiga * 100).toFixed(1)}%)`);
  }

  // Re-clamp pós-Monte Carlo multiway pré-flop contra All-in em banda aproximada (GENERICA / HEURISTICA):
  const vrMC = VsAllinClamp.decideVsAllin({ equity: 21, potOdds: 31, facingAllin: true });
  assert.equal(vrMC.decision, 'FOLD');
  const clamped = VsAllinClamp.clampVsAllin([{ type: 'Call', freq: 1.0, sizing: '-' }], vrMC.decision, {
    reverHeuristica: true,
    reverAproximacao: true
  });
  assert.equal(clamped.length, 1);
  assert.equal(clamped[0].type, 'Fold', 'MC multiway com 21% eq vs 31% pot odds deve re-clampar GENERICA Call -> Fold');
});
