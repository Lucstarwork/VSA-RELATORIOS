// Auditoria Forense P2 — Validação Dupla (P2.10: Radar FE por Sizing, Bandas sem Textura & EV-Gate, ICM Unopened por Stacks Atrás)
// Roda: node --test tests/p2-forensic.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUB = path.join(ROOT, 'public');

const FloorNet = require('../public/floor-net.js');
const VsAllinClamp = require('../public/vs-allin-clamp.js');
const RangePostflop = require('../public/range-postflop.js');
const ICMEngine = require('../public/icm-engine.js');
const SegundaCamada = require('../public/segunda-camada.js');

// ============================================================================
// P2.10a — Fold Equity Pós-Flop por Sizing Real (RadarPos + RangePostflop + Mix Check/Bet)
// ============================================================================

test('P2.10a-1: RadarPos gera curva monotônica fePorSizing no worker, respeita ctx.enfrentou e perfil REC_PASSIVO reduz FE em toda a curva', async () => {
  const ctx = vm.createContext({ console, setTimeout, clearTimeout });
  ctx.self = ctx;
  ctx.importScripts = (...arqs) => {
    for (const a of arqs) vm.runInContext(fs.readFileSync(path.join(PUB, a), 'utf8'), ctx, { filename: a });
  };
  const enviados = [];
  ctx.postMessage = (m) => enviados.push(structuredClone(m));
  vm.runInContext(fs.readFileSync(path.join(PUB, 'equidade-worker.js'), 'utf8'), ctx, { filename: 'equidade-worker.js' });
  const mandar = (data) => ctx.onmessage({ data: structuredClone(data) });

  await mandar({ tipo: 'CALIBRACAO', tab: null });

  const NAIPE = { s: '♠', h: '♥', c: '♣', d: '♦' };
  const VAL = { A: 14, K: 13, Q: 12, J: 11, T: 10 };
  const cs = (txt) => txt.split(/\s+/).map(t => ({ val: VAL[t[0]] || Number(t[0]), suit: NAIPE[t[1]] }));
  const combo = (txt, w = 1) => ({ cards: cs(txt), w });

  const hole = cs('As Qs');
  const board = cs('Kd 8c 3h');
  const ruas = [board];
  const rangeVil = [
    combo('Kh Jh'), combo('8h 7h'), combo('6s 5s'), combo('Ac Tc'),
    combo('Qd Jd'), combo('9c 9d'), combo('5h 4h'), combo('Jh Th')
  ];
  const montarEntrada = (enfrentou, perfil = null) => ({
    hole, board, ruas,
    viloes: [{ combos: rangeVil, obs: [{ obs: [] }], pos: 'BB', papel: 'CALLER', fonte: 'teste', ip: false, agente: true, largura: 0.25, perfil }],
    heroi: null,
    ctx: { rua: 'TURN', heroRole: 'AGRESSOR', vilaoApostou: false, mw: false, enfrentou }
  });

  await mandar({ tipo: 'POS', id: 101, entrada: montarEntrada(0.25) });
  const resSmall = enviados.pop().res;
  await mandar({ tipo: 'POS', id: 102, entrada: montarEntrada(1.25) });
  const resOverbet = enviados.pop().res;

  // 1) ctx.enfrentou = 1.25 (overbet) gera FE estritamente maior que ctx.enfrentou = 0.25 (aposta 25% pot)
  assert.ok(resOverbet.lr.desiste.fe > resSmall.lr.desiste.fe + 0.08,
    `FE overbet 125% (${resOverbet.lr.desiste.fe}) deve superar FE 25% (${resSmall.lr.desiste.fe})`);

  // 2) Curva fePorSizing presente, atravessa structuredClone e é estritamente monotônica crescente
  const curva = resSmall.lr.desiste.fePorSizing;
  assert.ok(Array.isArray(curva) && curva.length === RangePostflop.ANCORAS_FE.length);
  for (let i = 1; i < curva.length; i++) {
    assert.ok(curva[i] >= curva[i - 1] - 1e-6, `Curva FE deve crescer com o sizing: idx ${i - 1}=${curva[i - 1]} -> idx ${i}=${curva[i]}`);
  }
  assert.ok(curva[curva.length - 1] > curva[0] + 0.12);

  // 3) Interpolação feParaSizing bate com os extremos e interpola suavemente no meio
  const fe33 = RangePostflop.feParaSizing(resSmall.lr.desiste, 0.33);
  const fe75 = RangePostflop.feParaSizing(resSmall.lr.desiste, 0.75);
  const fe150 = RangePostflop.feParaSizing(resSmall.lr.desiste, 1.50);
  assert.ok(fe33 < fe75 && fe75 < fe150, `Interpolação deve respeitar 33% (${fe33}) < 75% (${fe75}) < 150% (${fe150})`);

  // 4) Contra REC_PASSIVO confirmado, a curva inteira de Fold Equity cai (calling station paga mais em qualquer sizing)
  await mandar({ tipo: 'POS', id: 103, entrada: montarEntrada(0.75, { tag: 'REC_PASSIVO', confianca: 0.90 }) });
  const resStation = enviados.pop().res;
  const fe75Station = RangePostflop.feParaSizing(resStation.lr.desiste, 0.75);
  assert.ok(fe75Station < fe75 - 0.05, `FE contra REC_PASSIVO (${fe75Station}) deve ser menor que contra vilão padrão (${fe75})`);

  // 5) probAcoes em seq='RAISE' também responde ao tamanho enfrentado
  const ctxRaise = { rua: 'TURN', papel: 'AGRESSOR', pos: 'IP', seq: 'RAISE', mw: false };
  const pRSmall = RangePostflop.probAcoes('MEDIO', ctxRaise, 0.40);
  const pRBig = RangePostflop.probAcoes('MEDIO', ctxRaise, 1.60);
  assert.ok(pRBig.FOLD > pRSmall.FOLD + 0.08, `Fold vs raise grande (${pRBig.FOLD}) deve superar fold vs min-raise (${pRSmall.FOLD})`);
});

test('P2.10a-2: filtrarAcoesNegativoEV poda Bet blefe -EV mesmo quando Check lidera o mix (usando o sizing do próprio Bet na curva fePorSizing)', () => {
  // Check 55% / Bet 45% (sizing 1.25x overbet). Se usasse FE de 33% ou zerasse sizingPct por causa do Check no topo, deixaria passar!
  const mixCheckLider = [
    { type: 'Check', freq: 0.55, sizing: '-' },
    { type: 'Bet', freq: 0.45, sizing: '1.25' }
  ];
  const feDesiste = {
    fe: 0.26, // FE na referência 33%
    fePorSizing: [0.20, 0.26, 0.30, 0.34, 0.37, 0.41, 0.44, 0.46] // em 1.25x interpola ~0.39, enquanto BE(1.25) = 55.6%!
  };
  const res = FloorNet.filtrarAcoesNegativoEV(mixCheckLider, {
    matchType: 'VILAO_STACK',
    facingBet: false,
    facingAllin: false,
    equity: 6,
    tier: 6,
    drawStatus: 'CLEAN',
    feDesiste,
    feReal: feDesiste.fe,
    sizingPct: null // mesmo que a UI não passasse sizingPct, lê '1.25' direto do Bet secundário!
  });
  assert.equal(res.alterou, true, 'Deve podar o Bet secundário -EV mesmo com Check liderando o mix');
  assert.equal(res.actionsList.length, 1);
  assert.equal(res.actionsList[0].type, 'Check');
  assert.equal(res.actionsList[0].freq, 1);
});

// ============================================================================
// P2.10b — Bandas sem Textura (VILAO_STACK, STACK, VILAO) e Fim do Raise Residual -EV
// ============================================================================

test('P2.10b-1: deveSubstituirBandaGrossa preserva VILAO_STACK/STACK/VILAO em boards normais, mas substitui em VWET e vs Raise com <= 1 par', () => {
  const callList = [{ type: 'Call', freq: 0.80, sizing: '-' }, { type: 'Fold', freq: 0.20, sizing: '-' }];
  const betAirList = [{ type: 'Bet', freq: 0.85, sizing: '0.50' }, { type: 'Check', freq: 0.15, sizing: '-' }];

  // 1) Board normal (K-High Rainbow Dry) com TPTK enfrentando aposta normal: PRESERVA VILAO_STACK!
  assert.equal(FloorNet.deveSubstituirBandaGrossa('VILAO_STACK', callList, {
    isPreflop: false, street: 'FLOP', texture: 'K-High Rainbow Dry',
    tier: 2, forcaPos: 'TPTK', drawStatus: 'CLEAN',
    facingBet: true, facingAllin: false, acaoPos: 'PFR_Bet',
    potTotal: 10, betVilao: 4, paraPagar: 4, spr: 4.5
  }), false, 'Em board seco normal enfrentando c-bet única deve preservar VILAO_STACK');

  // 2) Board VWET (Q-High Monotone Dynamic) com OVP+/TPTK sem naipe enfrentando aposta >= 55% pot: SUBSTITUI nas 3 bandas sem textura!
  for (const mt of ['VILAO_STACK', 'STACK', 'VILAO']) {
    assert.equal(FloorNet.deveSubstituirBandaGrossa(mt, callList, {
      isPreflop: false, street: 'TURN', texture: 'Q-High Monotone Dynamic',
      tier: 2, forcaPos: 'OVP+', drawStatus: 'CLEAN',
      facingBet: true, facingAllin: false, acaoPos: 'PFR_Bet',
      potTotal: 17, betVilao: 7, paraPagar: 7, spr: 2.5
    }), true, `${mt} dropou textura e não pode defender OVP sem naipe cego em board Monotone`);
  }

  // 3) Board VWET sem aposta na frente: impede VILAO_STACK de copiar c-bet de ar puro de boards secos para board Monotone
  assert.equal(FloorNet.deveSubstituirBandaGrossa('VILAO_STACK', betAirList, {
    isPreflop: false, street: 'FLOP', texture: 'J-High Monotone Connected',
    tier: 6, forcaPos: 'Ace-High', drawStatus: 'CLEAN',
    facingBet: false, facingAllin: false, acaoPos: 'No_Action',
    potTotal: 6.5, betVilao: 0, paraPagar: 0, spr: 6.0
  }), true, 'VILAO_STACK não pode copiar c-bet de ar puro para board Monotone');

  // 4) Enfrentando Check-Raise (PFC_3bet) no Turn/Wet com TPTK sem draw: substitui VILAO_STACK, mas preserva Nut Set!
  assert.equal(FloorNet.deveSubstituirBandaGrossa('VILAO_STACK', callList, {
    isPreflop: false, street: 'TURN', texture: 'T-High Two-Tone Dynamic',
    tier: 2, forcaPos: 'TPTK', drawStatus: 'CLEAN',
    facingBet: true, facingAllin: false, acaoPos: 'PFC_3bet',
    potTotal: 26, betVilao: 14, paraPagar: 10, spr: 2.0
  }), true, 'Check-raise em board dinâmico com TPTK exige avaliação com textura/equidade real');

  assert.equal(FloorNet.deveSubstituirBandaGrossa('VILAO_STACK', callList, {
    isPreflop: false, street: 'TURN', texture: 'T-High Two-Tone Dynamic',
    tier: 1, forcaPos: 'Nut Set', drawStatus: 'CLEAN',
    facingBet: true, facingAllin: false, acaoPos: 'PFC_3bet',
    potTotal: 26, betVilao: 14, paraPagar: 10, spr: 2.0
  }), false, 'Monstro real (Nut Set) nunca é descartado');
});

test('P2.10b-2: filtrarAcoesNegativoEV não deixa Raise residual de 1-par virar Raise 100% quando EV(Call) < 0', () => {
  // Antes: com tier=2/3 (TPTK/TPGK) e eq=18% vs odds=32%, Call era removido mas Raise (25% ou 60%) ficava vivo e virava 100%!
  const mixPerigoso = [
    { type: 'Call', freq: 0.70, sizing: '-' },
    { type: 'Raise', freq: 0.30, sizing: '2.8x' }
  ];
  const podado = FloorNet.filtrarAcoesNegativoEV(mixPerigoso, {
    matchType: 'VILAO_STACK',
    facingBet: true,
    facingAllin: false,
    equity: 18,
    potOdds: 32,
    verdictDecision: 'FOLD',
    tier: 2,
    forcaPos: 'TPTK',
    drawStatus: 'CLEAN'
  });
  assert.equal(podado.alterou, true);
  assert.equal(podado.actionsList.length, 1);
  assert.equal(podado.actionsList[0].type, 'Fold', 'Tanto Call quanto Raise de 1-par sem draw com 18% eq devem virar Fold');

  // Mas se o herói tiver COMBO draw monstro, o semi-bluff Raise estudado é preservado
  const comComboDraw = FloorNet.filtrarAcoesNegativoEV(mixPerigoso, {
    matchType: 'VILAO_STACK',
    facingBet: true,
    facingAllin: false,
    equity: 24,
    potOdds: 33,
    verdictDecision: 'FOLD',
    tier: 4,
    forcaPos: 'Flush Draw',
    drawStatus: 'COMBO'
  });
  assert.ok(comComboDraw.actionsList.some(a => a.type === 'Raise'), 'Semi-bluff Raise com COMBO draw legítimo é preservado');

  // E em board 4-Flush + 4-Straight no Turn (Q♥ J♥ 9♥ 8♥), OVP++ sem naipe (tier=2, A♣ A♦) com 33% eq bruta vs 30% pot odds
  // sofre penalidade de EQR (reverse implied odds) e vira FOLD tanto no decideVsAllin quanto no refinarVsEquity!
  const vr4Flush = VsAllinClamp.decideVsAllin({
    equity: 33, potOdds: 30, outs: 0, isRiver: false, street: 'TURN', spr: 0.8,
    facingAllin: false, isIP: true, multiway: false, nViloes: 1,
    tier: 2, drawStatus: 'CLEAN', texture: 'Q-High 4-Flush 4-Straight', forcaPos: 'OVP++ [C]'
  });
  assert.equal(vr4Flush.decision, 'FOLD', 'OVP++ sem naipe em 4-Flush 4-Straight Turn com 33% eq bruta vs 30% odds tem EQR < 30% => FOLD');
  assert.equal(FloorNet.refinarVsEquity('Call', vr4Flush.decision, {
    equity: 33, potOdds: 30, tier: 2, drawStatus: 'CLEAN', texture: 'Q-High 4-Flush 4-Straight', street: 'TURN'
  }), 'FOLD');
});

// ============================================================================
// P2.10c — Bubble Factor ICM em Unopened considerando Todos os Stacks Atrás do Herói
// ============================================================================

test('P2.10c: ICMEngine.analisarICM em Unopened detecta Chip Leader no BTN/SB atrás do herói mesmo quando o BB é micro-stack', () => {
  // Mesa Final 5-handed Regular: HJ=14, CO(Herói)=22, BTN(CL)=55, SB=16, BB(micro)=5
  const stacksFT = [14, 22, 55, 16, 5];

  // Comportamento antigo (olhando só pro BB idx=4 com 5 BB): achava que Herói cobria o vilão (bfHeroi ~1.05, bfVilao alto)!
  const soBB = ICMEngine.analisarICM({
    restantes: 5, itm: 9, tipo: 'REGULAR',
    stacksMesa: stacksFT, idxHeroi: 1, idxVilao: 4
  });
  assert.ok(soBB.bfHeroi < 1.18, `Olhando só pro micro BB (5bb), bfHeroi seria baixo (${soBB.bfHeroi})`);

  // Novo comportamento (indicesViloesAtras = [BTN=2, SB=3, BB=4]): enxerga o CL de 55 BB no BTN!
  const todosAtras = ICMEngine.analisarICM({
    restantes: 5, itm: 9, tipo: 'REGULAR',
    stacksMesa: stacksFT, idxHeroi: 1, idxVilao: 4,
    indicesViloesAtras: [2, 3, 4]
  });
  assert.equal(todosAtras.ativo, true);
  assert.equal(todosAtras.exato, true);
  assert.ok(todosAtras.bfHeroi >= 1.40, `Com CL de 55 BB no BTN atrás do CO (22 BB), bfHeroi deve ser >= 1.40 (veio ${todosAtras.bfHeroi})`);

  // Impacto real na 2ª Camada: mão marginal em Unopened no CO é APERTADA para Fold (e NUNCA recebe boost de CL!)
  const ajCoberto = SegundaCamada.ajustarAcoes({
    actionsList: [{ type: 'Raise', freq: 0.65, sizing: '2,10x' }, { type: 'Fold', freq: 0.35 }],
    street: 'PREFLOP', acaoPre: 'Unopened', heroPos: 'CO', matchType: 'EXATO', formatoDoEstudo: 'CHIP / EV',
    stackEfetivo: 22, equity: 48, forcaPre: { regiao: 'MARGINAL', tier: 5 },
    icm: todosAtras
  });
  assert.equal(ajCoberto.aplicada, true);
  assert.ok(ajCoberto.reduziuTopo || ajCoberto.mudouTopo, 'Deve reduzir ou foldar abertura marginal quando há CL atrás na FT');

  // Inverso: quando o Herói no CO REALMENTE é o Chip Leader (55 BB) cobrindo BTN(24), SB(16), BB(5) -> bfHeroi <= 1.24, bfVilao >= 1.45 e 2ª Camada dá boost de pressão!
  const stacksHeroCL = [14, 55, 24, 16, 5];
  const heroCL = ICMEngine.analisarICM({
    restantes: 5, itm: 9, tipo: 'REGULAR',
    stacksMesa: stacksHeroCL, idxHeroi: 1, idxVilao: 4,
    indicesViloesAtras: [2, 3, 4]
  });
  assert.ok(heroCL.bfHeroi <= 1.24, `CL real cobrindo todos atrás deve ter bfHeroi <= 1.24 (veio ${heroCL.bfHeroi})`);
  assert.ok(heroCL.bfVilao >= 1.45, `Stack médio de 24 BB atrás sofre alta pressão ICM bfVilao >= 1.45 (veio ${heroCL.bfVilao})`);
  const ajCL = SegundaCamada.ajustarAcoes({
    actionsList: [{ type: 'Fold', freq: 0.65 }, { type: 'Raise', freq: 0.35, sizing: '2,10x' }],
    street: 'PREFLOP', acaoPre: 'Unopened', heroPos: 'CO', matchType: 'EXATO', formatoDoEstudo: 'CHIP / EV',
    stackEfetivo: 55, equity: 49, forcaPre: { regiao: 'MARGINAL', tier: 5 },
    icm: heroCL
  });
  assert.equal(ajCL.aplicada, true, 'CL real cobrindo todos atrás na FT deve receber boost de abertura ICM');
  assert.equal(ajCL.actionsList[0].type, 'Raise');

  // Pré-FT na Bolha (42 restantes / 41 ITM): BB tem 6 BB, mas BTN atrás tem 52 BB cobrindo Herói (25 BB)
  const bolhaAtras = ICMEngine.analisarICM({
    restantes: 42, itm: 41, mediaBB: 25, tipo: 'REGULAR',
    heroStackBB: 25, vilaoStackBB: 6, stacksViloesAtras: [52, 18, 6]
  });
  assert.ok(bolhaAtras.bfHeroi >= 1.40, `Na bolha pré-FT, stack de 52 BB atrás deve elevar bfHeroi >= 1.40 (veio ${bolhaAtras.bfHeroi})`);
});

test('P2.10d: sintaxe íntegra e wiring completo de P2 em index.html', () => {
  const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
  const scriptBlocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptBlocks.length >= 1);
  scriptBlocks.forEach((m, idx) => {
    assert.doesNotThrow(() => new vm.Script(m[1], { filename: `index.html#script-${idx}` }));
  });
  assert.ok(html.includes('indicesViloesAtras'), 'index.html deve passar indicesViloesAtras para analisarICM em Unopened');
  assert.ok(html.includes('stacksViloesAtras'), 'index.html deve passar stacksViloesAtras para analisarICM em Unopened');
  assert.ok(html.includes('RangePostflop.feParaSizing'), 'index.html deve interpolar FE no sizing exato via feParaSizing');
  assert.ok(html.includes('window.__ultimoDesistePos'), 'index.html deve preservar FE pronta em re-renders da Fase 2');
  assert.ok(html.includes('acaoPos: postFlopAction'), 'netInput deve carregar acaoPos para detecção de raises pós-flop');
});
