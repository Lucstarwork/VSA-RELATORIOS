// desktop/tests/pot-engine.mjs
// Testa a contabilidade do pote em pot-engine.js: leitura da ação exibida, pote pré-flop antes da
// decisão, carry pré->flop (blinds + antes + dead money + nº de vilões), tipo de pote/papel,
// crescimento por rua e os gatilhos do alerta vermelho (estimado).
// Todo valor esperado é conta à mão com ANTE = 1.1 (soma dos antes da mesa).
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import assert from 'node:assert/strict';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'pot-engine.js'), 'utf8');

const globalObj = {};
// O vs_All-in lê o papel de cada Villains (limper ou caller) em viloes-mao.js.
new Function('window', fs.readFileSync(path.join(__dirname, '..', 'public', 'viloes-mao.js'), 'utf8'))(globalObj);
new Function('window', src)(globalObj);
const PE = globalObj.PotEngine;

let passes = 0;
function check(desc, fn) {
  try { fn(); passes++; }
  catch (e) { console.error('FALHOU:', desc); throw e; }
}

const raise = (bb) => ({ tipo: 'RAISE', bb });
const CALL = { tipo: 'Call', bb: null };
const LIMP = { tipo: 'Limp', bb: null };
const FOLD = { tipo: 'Fold', bb: null };
const ALLIN = { tipo: 'All-in', bb: null };

assert.equal(PE.ANTE, 1.1);
assert.equal(PE.OPEN_PADRAO, 2.0); // a Bet Vilão do vs Raise / Squeeze começa nele (index.html)

// ---------- lerAcaoHeroi: a ação que o painel exibiu ----------
check('raise com sizing = agride no nível', () => {
  assert.deepEqual(PE.lerAcaoHeroi(raise(6.5)), { modo: 'agride', nivel: 6.5, allin: false });
});
check('Bet/Overbet/Check-Raise da REDE (capitalizados) agridem', () => {
  assert.equal(PE.lerAcaoHeroi({ tipo: 'Bet', bb: 3.3 }).modo, 'agride');
  assert.equal(PE.lerAcaoHeroi({ tipo: 'Overbet', bb: 10 }).modo, 'agride');
  assert.equal(PE.lerAcaoHeroi({ tipo: 'Check-Raise', bb: 9 }).modo, 'agride');
});
check('call/check/limp passam', () => {
  assert.equal(PE.lerAcaoHeroi(CALL).modo, 'passa');
  assert.equal(PE.lerAcaoHeroi({ tipo: 'CHECK' }).modo, 'passa');
  assert.equal(PE.lerAcaoHeroi(LIMP).modo, 'passa');
});
check('fold = desiste; sem ação = nenhuma', () => {
  assert.equal(PE.lerAcaoHeroi(FOLD).modo, 'desiste');
  assert.equal(PE.lerAcaoHeroi(null).modo, 'nenhuma');
});
check('all-in sem número e sizing clampado "(ALL-IN)" viram all-in', () => {
  assert.deepEqual(PE.lerAcaoHeroi(ALLIN), { modo: 'agride', nivel: 0, allin: true });
  assert.deepEqual(PE.lerAcaoHeroi({ tipo: 'BET', bb: 11, allin: true }), { modo: 'agride', nivel: 11, allin: true });
});
check('agressão sem sizing convertível não chuta tamanho', () => {
  assert.equal(PE.lerAcaoHeroi({ tipo: 'Raise', bb: null }).modo, 'nenhuma');
});

// ---------- potePreFlop: o que está na mesa antes da sua decisão ----------
check('Unopened = blinds + antes (2.6), nada a pagar', () => {
  assert.deepEqual(PE.potePreFlop({ acao: 'Unopened', heroPos: 'CO' }), { pot: 2.6, paraPagar: 0 });
});
check('BB vs open 2.0 do CO: 0.5 + 1 + 2 + 1.1 = 4.6, paga 1.0', () => {
  assert.deepEqual(PE.potePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'BB', villainPos: 'CO', villainBet: 2 }), { pot: 4.6, paraPagar: 1 });
});
check('vs 3bet 6.5 do BTN (seu open ~2.0 no pote): 1.5 + 2 + 6.5 + 1.1 = 11.1, paga 4.5', () => {
  assert.deepEqual(PE.potePreFlop({ acao: 'vs_3Bet', qtd: 1, heroPos: 'CO', villainPos: 'BTN', villainBet: 6.5 }), { pot: 11.1, paraPagar: 4.5 });
});
check('BB vs 2 limpers: 0.5 + 1 + 2 + 1.1 = 4.6, blind não é aposta a pagar', () => {
  assert.deepEqual(PE.potePreFlop({ acao: 'vs_Limp', qtd: 2, heroPos: 'BB', villainPos: 'UTG' }), { pot: 4.6, paraPagar: 0 });
});
check('vs all-in maior que o seu stack: paga só o que tem', () => {
  const r = PE.potePreFlop({ acao: 'vs_All-in', qtd: 1, heroPos: 'BB', villainPos: 'BTN', villainBet: 40, stack: 15 });
  assert.equal(r.paraPagar, 14); // 15 de stack - 1 do BB já postado
});
// Limp + all-in é open all-in com 2 no pote (Lucas, 24/10/2026): o limper deixou 1bb, não pagou o shove.
check('UTG1 limpa, CO shova 17, BTN decide: 1.1 + 17 + 1 + 0.5 + 1 = 20.6, paga 17', () => {
  assert.deepEqual(PE.potePreFlop({ acao: 'vs_All-in', qtd: 2, heroPos: 'BTN', villainPos: 'CO', villainBet: 17, stack: 17, callers: ['UTG1'] }), { pot: 20.6, paraPagar: 17 });
});
check('BTN shova 20, SB paga, BB decide: 1.1 + 1 + 20 + 20 = 42.1, paga 19 (o caller pôs o shove)', () => {
  assert.deepEqual(PE.potePreFlop({ acao: 'vs_All-in', qtd: 2, heroPos: 'BB', villainPos: 'BTN', villainBet: 20, stack: 20, callers: ['SB'] }), { pot: 42.1, paraPagar: 19 });
});
check('MAO_AJ: HJ limpa, SB completa, BB shova 13.3 e HJ paga => 1.1 + 1 + 13.3 + 13.3 = 28.7, paga 12.3', () => {
  assert.deepEqual(PE.potePreFlop({ acao: 'vs_All-in', qtd: 2, heroPos: 'SB', villainPos: 'BB', villainBet: 13.3, stack: 24.6, callers: ['HJ'] }), { pot: 28.7, paraPagar: 12.3 });
});
check('sem marcar: ninguém cabe entre o CO e o BTN, então o outro limpou (20.6)', () => {
  assert.equal(PE.potePreFlop({ acao: 'vs_All-in', qtd: 2, heroPos: 'BTN', villainPos: 'CO', villainBet: 17, stack: 17 }).pot, 20.6);
});
check('sem marcar: ninguém fala antes do UTG, então o outro pagou o shove (1.1 + 1 + 15 + 15 + 0.5 = 32.6)', () => {
  assert.equal(PE.potePreFlop({ acao: 'vs_All-in', qtd: 2, heroPos: 'BB', villainPos: 'UTG', villainBet: 15, stack: 15 }).pot, 32.6);
});

// ---------- estimarPotePreFlop: RFI ----------
check('open 2.0 do CO, BB paga: 2x2 + SB morto 0.5 + 1.1 = 5.6 verde', () => {
  const r = PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'CO', heroAcao: raise(2) });
  assert.equal(r.pot, 5.6);
  assert.equal(r.jogadores, 2);
  assert.equal(r.estimado, false);
});
check('open 3.0 do SB, BB paga: 2x3 + 1.1 = 7.1 (sem dead money)', () => {
  const r = PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'SB', heroAcao: raise(3) });
  assert.equal(r.pot, 7.1);
  assert.equal(r.estimado, false);
});
check('limp do SB, BB passa: 2x1 + 1.1 = 3.1 verde (antes virava 5.5)', () => {
  const r = PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'SB', heroAcao: LIMP });
  assert.equal(r.pot, 3.1);
  assert.equal(r.estimado, false);
});
check('open-shove 12bb do BTN pago: 2x12 + 0.5 + 1.1 = 25.6 vermelho', () => {
  const r = PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'BTN', stack: 12, heroAcao: ALLIN });
  assert.equal(r.pot, 25.6);
  assert.equal(r.estimado, true);
  assert.match(r.motivo, /all-in/);
});
check('RFI ignora vilão velho da UI (selectedInimigo "BB" não some com o blind)', () => {
  const r = PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'CO', villainPos: 'BB', heroAcao: raise(2) });
  assert.equal(r.pot, 5.6);
  assert.equal(PE.potePreFlop({ acao: 'Unopened', heroPos: 'CO', villainPos: 'SB' }).pot, 2.6);
});
check('RFI sem recomendação exibida: supõe open padrão e marca', () => {
  const r = PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'CO', heroAcao: null });
  assert.equal(r.pot, 5.6);
  assert.equal(r.estimado, true);
  assert.match(r.motivo, /sem recomenda/);
});

// ---------- vilão que pagou o SEU raise (flop) e multiway ----------
check('chamador BTN no open do CO: blinds mortos, 2x2 + 1.5 + 1.1 = 6.6', () => {
  const r = PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'CO', heroAcao: raise(2), chamador: 'BTN' });
  assert.equal(r.pot, 6.6);
  assert.equal(r.estimado, false);
});
check('chamador BB = o padrão (5.6)', () => {
  const r = PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'CO', heroAcao: raise(2), chamador: 'BB' });
  assert.equal(r.pot, 5.6);
});
check('MW no open: SB completa como 3º, 3x2 + 1.1 = 7.1 vermelho', () => {
  const r = PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'CO', heroAcao: raise(2), multiway: true });
  assert.equal(r.pot, 7.1);
  assert.equal(r.jogadores, 3);
  assert.equal(r.estimado, true);
  assert.match(r.motivo, /multiway \(3 jogadores\)/);
});
check('MW no call do BTN vs CO: BB entra, 3x2 + 0.5 + 1.1 = 7.6', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'BTN', villainPos: 'CO', villainBet: 2, heroAcao: CALL, multiway: true });
  assert.equal(r.pot, 7.6);
  assert.equal(r.jogadores, 3);
});
check('chamador não mexe numa linha passiva (quem continua já é conhecido)', () => {
  const base = PE.estimarPotePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'BB', villainPos: 'CO', villainBet: 2, heroAcao: CALL });
  const outro = PE.estimarPotePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'BB', villainPos: 'CO', villainBet: 2, heroAcao: CALL, chamador: 'BTN' });
  assert.equal(outro.pot, base.pot);
});

// ---------- vs_Raise ----------
check('BB paga open 2.0 do CO: 2x2 + 0.5 + 1.1 = 5.6 verde', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'BB', villainPos: 'CO', villainBet: 2, heroAcao: CALL });
  assert.equal(r.pot, 5.6);
  assert.equal(r.estimado, false);
});
check('3bet do BTN pra 6.5 vs CO, pago: 2x6.5 + 1.5 + 1.1 = 15.6 verde', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'BTN', villainPos: 'CO', villainBet: 2, heroAcao: raise(6.5) });
  assert.equal(r.pot, 15.6);
  assert.equal(r.estimado, false);
});
check('BB paga open 3.0 do SB: 2x3 + 1.1 = 7.1', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'BB', villainPos: 'SB', villainBet: 3, heroAcao: CALL });
  assert.equal(r.pot, 7.1);
});
check('SB limpou, BB isolou pra 3.5, SB paga: 2x3.5 + 1.1 = 8.1', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'SB', villainPos: 'BB', villainBet: 3.5, heroAcao: CALL });
  assert.equal(r.pot, 8.1);
});
check('limp do UTG isolado pelo BTN pra 4: seu 1 BB já está no pote (1.1 + 1 + 4 + 0.5 + 1 = 7.6), falta 3', () => {
  const r = PE.potePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'UTG', villainPos: 'BTN', villainBet: 4 });
  assert.equal(r.pot, 7.6);
  assert.equal(r.paraPagar, 3);
});
check('raise de quem agiu ANTES de você não é isolamento: SB vs open 2.5 do BTN paga 2.0', () => {
  assert.equal(PE.potePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'SB', villainPos: 'BTN', villainBet: 2.5 }).paraPagar, 2);
});
check('vs_Raise sem Bet Vilão = vermelho "aposta do vilão não informada"', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'BB', villainPos: 'CO', heroAcao: CALL });
  assert.equal(r.estimado, true);
  assert.match(r.motivo, /aposta do vil/);
});
check('recomendação era fold e você foi pro flop: supõe call e marca', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'BB', villainPos: 'CO', villainBet: 2, heroAcao: FOLD });
  assert.equal(r.pot, 5.6);
  assert.equal(r.estimado, true);
  assert.match(r.motivo, /fold/);
});

// ---------- vs_Limp ----------
check('BB vs limp do SB, check: 2x1 + 1.1 = 3.1 verde', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Limp', qtd: 1, heroPos: 'BB', villainPos: 'SB', heroAcao: LIMP });
  assert.equal(r.pot, 3.1);
  assert.equal(r.jogadores, 2);
  assert.equal(r.estimado, false);
});
check('BB isola limp do SB pra 3.0, pago: 2x3 + 1.1 = 7.1 verde', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Limp', qtd: 1, heroPos: 'BB', villainPos: 'SB', heroAcao: raise(3) });
  assert.equal(r.pot, 7.1);
  assert.equal(r.estimado, false);
});
check('overlimp do BTN atrás de 1 limper: UTG + você + BB (opção), SB morto: 3 + 0.5 + 1.1 = 4.6', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Limp', qtd: 1, heroPos: 'BTN', villainPos: 'UTG', heroAcao: LIMP });
  assert.equal(r.pot, 4.6);
  assert.equal(r.jogadores, 3);
  assert.equal(r.estimado, true);
});
check('SB completa o limp do BTN: o BB tem a opção e fica, 3 na mão, 3x1 + 1.1 = 4.1', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Limp', qtd: 1, heroPos: 'SB', villainPos: 'BTN', heroAcao: LIMP });
  assert.equal(r.pot, 4.1);
  assert.equal(r.jogadores, 3);
});
check('BB check vs 3 limpers: 4 na mão, 4x1 + 0.5 + 1.1 = 5.6', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Limp', qtd: 3, heroPos: 'BB', villainPos: 'UTG', heroAcao: LIMP });
  assert.equal(r.pot, 5.6);
  assert.equal(r.jogadores, 4);
  assert.match(r.motivo, /4 jogadores/);
});
check('BB check vs 1 limper de UTG: SB pode ter completado (vermelho)', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Limp', qtd: 1, heroPos: 'BB', villainPos: 'UTG', heroAcao: LIMP });
  assert.equal(r.pot, 3.6); // UTG + BB + SB morto 0.5 + 1.1
  assert.equal(r.estimado, true);
  assert.match(r.motivo, /SB pode ter completado/);
});
check('iso 4.0 do BTN vs 2 limpers: 1 paga, 1 limp morto + blinds: 2x4 + 1 + 1.5 + 1.1 = 11.6', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Limp', qtd: 2, heroPos: 'BTN', villainPos: 'UTG', heroAcao: raise(4) });
  assert.equal(r.pot, 11.6);
  assert.equal(r.jogadores, 2);
  assert.equal(r.estimado, true);
  assert.match(r.motivo, /1 caller/);
});

// ---------- squeeze ----------
check('BB overcall vs open 2.0 + 1 caller: 3x2 + 0.5 + 1.1 = 7.6, 3 jogadores', () => {
  const r = PE.estimarPotePreFlop({ acao: 'Squeeze_Opp', qtd: 2, heroPos: 'BB', villainPos: 'CO', villainBet: 2, heroAcao: CALL });
  assert.equal(r.pot, 7.6);
  assert.equal(r.jogadores, 3);
  assert.equal(r.estimado, true);
});
check('squeeze do BB pra 10, 1 paga: 2x10 + call morto 2 + 0.5 + 1.1 = 23.6', () => {
  const r = PE.estimarPotePreFlop({ acao: 'Squeeze_Opp', qtd: 2, heroPos: 'BB', villainPos: 'CO', villainBet: 2, heroAcao: raise(10) });
  assert.equal(r.pot, 23.6);
  assert.equal(r.jogadores, 2);
  assert.match(r.motivo, /1 caller/);
});

// ---------- 3bet / 4bet / all-in ----------
check('CO paga 3bet 6.5 do BTN: 2x6.5 + 1.5 + 1.1 = 15.6 verde (seu open some no nível)', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_3Bet', qtd: 1, heroPos: 'CO', villainPos: 'BTN', villainBet: 6.5, heroAcao: CALL });
  assert.equal(r.pot, 15.6);
  assert.equal(r.estimado, false);
});
check('CO 4beta pra 14 e é pago: 2x14 + 1.5 + 1.1 = 30.6', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_3Bet', qtd: 1, heroPos: 'CO', villainPos: 'BTN', villainBet: 6.5, heroAcao: raise(14) });
  assert.equal(r.pot, 30.6);
});
check('BTN paga 4bet 15 do CO: 2x15 + 1.5 + 1.1 = 32.6', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_4Bet', qtd: 1, heroPos: 'BTN', villainPos: 'CO', villainBet: 15, heroAcao: CALL });
  assert.equal(r.pot, 32.6);
});
check('BB paga all-in de 20 (stack 20): 2x20 + 0.5 + 1.1 = 41.6 vermelho', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_All-in', qtd: 1, heroPos: 'BB', villainPos: 'BTN', villainBet: 20, stack: 20, heroAcao: CALL });
  assert.equal(r.pot, 41.6);
  assert.equal(r.estimado, true);
  assert.match(r.motivo, /all-in/);
});
check('all-in do vilão maior que o seu stack: só vale até onde você cobre', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_All-in', qtd: 1, heroPos: 'BB', villainPos: 'BTN', villainBet: 40, stack: 15, heroAcao: CALL });
  assert.equal(r.pot, 31.6); // 2x15 + 0.5 + 1.1
});
check('cold call de 3bet 7: open anterior (2.0 estimado) morto: 2x7 + 2 + 1.5 + 1.1 = 18.6', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_Raise_and_3Bet', qtd: 2, heroPos: 'BTN', villainPos: 'CO', villainBet: 7, heroAcao: CALL });
  assert.equal(r.pot, 18.6);
  assert.equal(r.estimado, true);
});

// ---------- classificarPotePre: tipo de pote e papel pelo que você fez ----------
check('open (RFI raise) = SRP/AGRESSOR', () => {
  assert.deepEqual(PE.classificarPotePre('Unopened', raise(2)), { potType: 'SRP', papel: 'AGRESSOR', memoryPFR: 'SRP' });
});
check('limp do SB = LIMP/NEUTRO', () => {
  assert.deepEqual(PE.classificarPotePre('Unopened', LIMP), { potType: 'LIMP', papel: 'NEUTRO', memoryPFR: 'LIMP' });
});
check('vs_Raise + call = SRP/DEFENSOR', () => {
  assert.deepEqual(PE.classificarPotePre('vs_Raise', CALL), { potType: 'SRP', papel: 'DEFENSOR', memoryPFR: 'SRP' });
});
check('vs_Raise + 3bet = 3BET/AGRESSOR (antes caía em SRP/DEFENSOR)', () => {
  assert.deepEqual(PE.classificarPotePre('vs_Raise', raise(6.5)), { potType: '3BET', papel: 'AGRESSOR', memoryPFR: 'RR' });
});
check('vs_Limp + check = LIMP/NEUTRO; + iso = SRP/AGRESSOR', () => {
  assert.equal(PE.classificarPotePre('vs_Limp', LIMP).potType, 'LIMP');
  assert.deepEqual(PE.classificarPotePre('vs_Limp', raise(3)), { potType: 'SRP', papel: 'AGRESSOR', memoryPFR: 'SRP' });
});
check('squeeze: overcall = SRP/DEFENSOR; squeeze = 3BET/AGRESSOR', () => {
  assert.deepEqual(PE.classificarPotePre('Squeeze_Opp', CALL), { potType: 'SRP', papel: 'DEFENSOR', memoryPFR: 'SRP' });
  assert.deepEqual(PE.classificarPotePre('Squeeze_Opp', raise(10)), { potType: '3BET', papel: 'AGRESSOR', memoryPFR: 'RR' });
});
check('vs_3Bet: call = 3BET/DEFENSOR; 4bet = 4BET/AGRESSOR', () => {
  assert.deepEqual(PE.classificarPotePre('vs_3Bet', CALL), { potType: '3BET', papel: 'DEFENSOR', memoryPFR: 'RR' });
  assert.deepEqual(PE.classificarPotePre('vs_3Bet', raise(14)), { potType: '4BET', papel: 'AGRESSOR', memoryPFR: 'RR' });
});
check('vs_4Bet: call = 4BET; 5bet = 5BET', () => {
  assert.equal(PE.classificarPotePre('vs_4Bet', CALL).potType, '4BET');
  assert.equal(PE.classificarPotePre('vs_4Bet', ALLIN).potType, '5BET');
});
check('vs_All-in = 5BET/DEFENSOR (pote de all-in)', () => {
  assert.deepEqual(PE.classificarPotePre('vs_All-in', CALL), { potType: '5BET', papel: 'DEFENSOR', memoryPFR: 'RR' });
});
check('sem ação utilizável: RFI supõe open, resto supõe call', () => {
  assert.equal(PE.classificarPotePre('Unopened', null).papel, 'AGRESSOR');
  assert.equal(PE.classificarPotePre('vs_Raise', FOLD).papel, 'DEFENSOR');
});

// ---------- classificarRua: tipo de pote e papel da rua seguinte ----------
// Na base, o pote do turn/river é a ação da rua anterior (TURN pot=SRP pfr=LIMP = flop com aposta
// paga num pote limpado): CHECK / SRP (1 agressão) / 3BET (aposta + raise) / 4BET...; papel = último agressor.
const BET = (bb) => ({ tipo: 'BET', bb });
const CHECK = { tipo: 'CHECK', bb: null };
const rua = (potType, papel) => ({ potType, papel });
check('vilão check, você check = passou em check: CHECK/NEUTRO', () => {
  assert.deepEqual(PE.classificarRua('PFR_Check', CHECK), rua('CHECK', 'NEUTRO'));
});
check('você OOP sem ação na frente, check, e avançou = o vilão passou junto: CHECK/NEUTRO', () => {
  assert.deepEqual(PE.classificarRua('No_Action', CHECK), rua('CHECK', 'NEUTRO'));
});
check('sua c-bet paga = SRP/AGRESSOR', () => {
  assert.deepEqual(PE.classificarRua('PFC_Check', BET(3.3)), rua('SRP', 'AGRESSOR'));
});
check('aposta do vilão paga = SRP/DEFENSOR', () => {
  assert.deepEqual(PE.classificarRua('PFR_Bet', CALL), rua('SRP', 'DEFENSOR'));
});
check('donk do vilão no agressor do pré, pago: o papel vira (SRP/DEFENSOR)', () => {
  assert.deepEqual(PE.classificarRua('PFC_Bet', CALL), rua('SRP', 'DEFENSOR'));
});
check('stab do defensor no check do agressor, pago: o papel vira (SRP/AGRESSOR)', () => {
  assert.deepEqual(PE.classificarRua('PFR_Check', BET(2)), rua('SRP', 'AGRESSOR'));
});
check('você raisa a aposta do vilão e é pago = 3BET/AGRESSOR', () => {
  assert.deepEqual(PE.classificarRua('PFR_Bet', raise(10)), rua('3BET', 'AGRESSOR'));
});
check('Vilão 3B na sua aposta, você paga = 3BET/DEFENSOR', () => {
  assert.deepEqual(PE.classificarRua('PFC_3bet', CALL), rua('3BET', 'DEFENSOR'));
});
check('Vilão 4B pago = 4BET/DEFENSOR; seu re-raise pago = 5BET/AGRESSOR', () => {
  assert.deepEqual(PE.classificarRua('PFC_4bet', CALL), rua('4BET', 'DEFENSOR'));
  assert.deepEqual(PE.classificarRua('PFC_4bet', raise(40)), rua('5BET', 'AGRESSOR'));
});
check('Check-Raise da REDE conta como agressão', () => {
  assert.deepEqual(PE.classificarRua('PFR_Bet', { tipo: 'Check-Raise', bb: 9 }), rua('3BET', 'AGRESSOR'));
});
check('BET sem número exibido segue sendo agressão: o tipo decide, não o sizing', () => {
  assert.deepEqual(PE.classificarRua('No_Action', { tipo: 'BET', bb: null }), rua('SRP', 'AGRESSOR'));
});
check('recomendação era fold e você avançou: supõe call', () => {
  assert.deepEqual(PE.classificarRua('PFR_Bet', FOLD), rua('SRP', 'DEFENSOR'));
});
check('sem recomendação exibida: check sem aposta na frente, call com aposta', () => {
  assert.deepEqual(PE.classificarRua('No_Action', null), rua('CHECK', 'NEUTRO'));
  assert.deepEqual(PE.classificarRua('FR_Bet', null), rua('SRP', 'DEFENSOR'));
});
check('all-in (seu ou do vilão) não tem rua seguinte: null', () => {
  assert.equal(PE.classificarRua('PFR_Allin', CALL), null);
  assert.equal(PE.classificarRua('PFR_Bet', ALLIN), null);
  assert.equal(PE.classificarRua('No_Action', { tipo: 'BET', bb: 18, allin: true }), null);
});
check('turn→river usa os mesmos prefixos (FR_/FC_/FCC_)', () => {
  assert.deepEqual(PE.classificarRua('FCC_Check', CHECK), rua('CHECK', 'NEUTRO'));
  assert.deepEqual(PE.classificarRua('FC_Bet', raise(12)), rua('3BET', 'AGRESSOR'));
  assert.deepEqual(PE.classificarRua('TR_Bet', CALL), rua('SRP', 'DEFENSOR'));
});

// ---------- crescerPoteRua ----------
check('você aposta 3.3 (exibido) e avança: 5.6 + 2x3.3 = 12.2', () => {
  const r = PE.crescerPoteRua({ potAtual: 5.6, heroAcao: { tipo: 'BET', bb: 3.3 }, villainBet: 0, stackEfetivo: 27 });
  assert.equal(r.pot, 12.2);
  assert.equal(r.estimado, false);
});
check('vilão aposta 4, você paga: 10 + 8 = 18', () => {
  const r = PE.crescerPoteRua({ potAtual: 10, heroAcao: CALL, villainBet: 4, stackEfetivo: 25 });
  assert.equal(r.pot, 18);
  assert.equal(r.estimado, false);
});
check('check-check não mexe', () => {
  const r = PE.crescerPoteRua({ potAtual: 5.6, heroAcao: { tipo: 'Check' }, villainBet: 0 });
  assert.equal(r.pot, 5.6);
  assert.equal(r.estimado, false);
});
check('vilão aposta 3, você sobe pra 10 (exibido), pago: 10 + 20 = 30', () => {
  const r = PE.crescerPoteRua({ potAtual: 10, heroAcao: raise(10), villainBet: 3, stackEfetivo: 40 });
  assert.equal(r.pot, 30);
});
check('você apostou, vilão subiu pra 9, você paga: nível = 9 (sua bet já está dentro)', () => {
  const r = PE.crescerPoteRua({ potAtual: 10, heroAcao: CALL, villainBet: 9, stackEfetivo: 40 });
  assert.equal(r.pot, 28);
});
check('shove do vilão acima do seu efetivo: só até onde você cobre (vermelho não, mas capado)', () => {
  const r = PE.crescerPoteRua({ potAtual: 12, heroAcao: CALL, villainBet: 30, stackEfetivo: 14 });
  assert.equal(r.pot, 40); // 12 + 2x14
});
check('seu all-in sem número = o efetivo inteiro, vermelho', () => {
  const r = PE.crescerPoteRua({ potAtual: 20, heroAcao: ALLIN, villainBet: 0, stackEfetivo: 18 });
  assert.equal(r.pot, 56);
  assert.equal(r.estimado, true);
  assert.match(r.motivo, /all-in/);
});
check('multiway com aposta = vermelho; check-check multiway não', () => {
  assert.equal(PE.crescerPoteRua({ potAtual: 8, heroAcao: { tipo: 'Bet', bb: 4 }, multiway: true }).estimado, true);
  assert.equal(PE.crescerPoteRua({ potAtual: 8, heroAcao: { tipo: 'Check' }, multiway: true }).estimado, false);
});
check('sem ação exibida na rua = vermelho (supõe check/call)', () => {
  const r = PE.crescerPoteRua({ potAtual: 8, heroAcao: null, villainBet: 3, stackEfetivo: 20 });
  assert.equal(r.pot, 14);
  assert.equal(r.estimado, true);
  assert.match(r.motivo, /supus call/);
});
check('fold exibido e você avançou pagando = vermelho', () => {
  const r = PE.crescerPoteRua({ potAtual: 8, heroAcao: FOLD, villainBet: 3, stackEfetivo: 20 });
  assert.equal(r.pot, 14);
  assert.equal(r.estimado, true);
});

// ---------- Minha Bet no pré-flop: o seu raise que já está no pote ----------
check('nós com Minha Bet no pré = onde o seu raise já está no pote', () => {
  assert.deepEqual(PE.ACOES_MINHA_BET_PRE, ['vs_3Bet', 'vs_4Bet', 'vs_5Bet']);
});
check('SB 3beta pra 6, UTG1 4beta all-in 22 (caso real): 1.1 + 6 + 22 + BB 1 = 30.1, paga 16', () => {
  const r = PE.potePreFlop({ acao: 'vs_4Bet', qtd: 1, heroPos: 'SB', villainPos: 'UTG1', villainBet: 22, stack: 22, heroBet: 6 });
  assert.deepEqual(r, { pot: 30.1, paraPagar: 16 });
});
check('mesmo spot sem Minha Bet segue a estimativa de mesa (22 / 2.1 = 10.5 seus)', () => {
  const r = PE.potePreFlop({ acao: 'vs_4Bet', qtd: 1, heroPos: 'SB', villainPos: 'UTG1', villainBet: 22, stack: 22 });
  assert.deepEqual(r, { pot: 34.6, paraPagar: 11.5 });
});
check('CO abre 2.5 e leva 3bet 7.5 do BTN: 1.1 + 2.5 + 7.5 + 1.5 = 12.6, paga 5', () => {
  const r = PE.potePreFlop({ acao: 'vs_3Bet', qtd: 1, heroPos: 'CO', villainPos: 'BTN', villainBet: 7.5, stack: 40, heroBet: 2.5 });
  assert.deepEqual(r, { pot: 12.6, paraPagar: 5 });
});
check('Minha Bet fora dos nós de re-raise não mexe no pote', () => {
  const sem = PE.potePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'BTN', villainPos: 'CO', villainBet: 2.5, stack: 40 });
  const com = PE.potePreFlop({ acao: 'vs_Raise', qtd: 1, heroPos: 'BTN', villainPos: 'CO', villainBet: 2.5, stack: 40, heroBet: 9 });
  assert.deepEqual(com, sem);
});
check('minhaBetPre: o raise exibido no nó anterior da sequência vira a Minha Bet', () => {
  assert.equal(PE.minhaBetPre('vs_4Bet', { tipo: 'RAISE', bb: 6, no: 'vs_Raise' }), 6);        // 3bet → 4bet
  assert.equal(PE.minhaBetPre('vs_4Bet', { tipo: 'RAISE', bb: 9, no: 'Squeeze_Opp' }), 9);     // squeeze → 4bet
  assert.equal(PE.minhaBetPre('vs_3Bet', { tipo: 'RAISE', bb: 2, no: 'Unopened' }), 2);        // open → 3bet
  assert.equal(PE.minhaBetPre('vs_3Bet', { tipo: 'Raise', bb: 3.5, no: 'vs_Limp' }), 3.5);     // iso → 3bet
  assert.equal(PE.minhaBetPre('vs_5Bet', { tipo: 'RAISE', bb: 14, no: 'vs_3Bet' }), 14);       // 4bet → 5bet
});
check('minhaBetPre: sem raise seu, nó fora da sequência ou all-in = 0 (não inventa)', () => {
  assert.equal(PE.minhaBetPre('vs_4Bet', { tipo: 'Call', bb: null, no: 'vs_Raise' }), 0);
  assert.equal(PE.minhaBetPre('vs_4Bet', { tipo: 'RAISE', bb: 2, no: 'Unopened' }), 0);        // open leva 3bet, não 4bet
  assert.equal(PE.minhaBetPre('vs_4Bet', { tipo: 'All-in', bb: 22, allin: true, no: 'vs_Raise' }), 0);
  assert.equal(PE.minhaBetPre('vs_4Bet', { tipo: 'RAISE', bb: null, no: 'vs_Raise' }), 0);     // raise sem número
  assert.equal(PE.minhaBetPre('vs_Raise', { tipo: 'RAISE', bb: 2, no: 'Unopened' }), 0);       // nó sem Minha Bet
  assert.equal(PE.minhaBetPre('vs_4Bet', null), 0);
});

// ---------- potePosFlop: pote e preço do call numa rua pós-flop ----------
check('bet comum: pote + aposta, paga a aposta inteira', () => {
  assert.deepEqual(PE.potePosFlop({ potInicial: 7, villainBet: 3.3, stackEfetivo: 36.5 }), { pot: 10.3, paraPagar: 3.3 });
});
check('raise em cima da Minha Bet: ela já está no pote, paga a diferença', () => {
  assert.deepEqual(PE.potePosFlop({ potInicial: 7, heroBet: 3.3, villainBet: 10, stackEfetivo: 36.5 }), { pot: 20.3, paraPagar: 6.7 });
});
check('shove maior que o que você tem atrás: só vale até onde você cobre', () => {
  assert.deepEqual(PE.potePosFlop({ potInicial: 7, villainBet: 40, stackEfetivo: 36.5 }), { pot: 43.5, paraPagar: 36.5 });
});
check('shove em cima da Minha Bet com teto: paga o resto do stack', () => {
  const r = PE.potePosFlop({ potInicial: 7, heroBet: 3.3, villainBet: 40, stackEfetivo: 36.5 });
  assert.equal(r.paraPagar.toFixed(1), '33.2');
  assert.equal(r.pot.toFixed(1), '46.8');
});
check('stack desconhecido (0): sem teto', () => {
  assert.deepEqual(PE.potePosFlop({ potInicial: 7, villainBet: 40, stackEfetivo: 0 }), { pot: 47, paraPagar: 40 });
});

// ---------- robustez de entrada ----------
check('aceita string com virgula', () => {
  const r = PE.crescerPoteRua({ potAtual: '5,6', heroAcao: { tipo: 'BET', bb: '2,5' }, villainBet: '' });
  assert.equal(r.pot, 10.6);
});
check('entradas invalidas viram 0', () => {
  const r = PE.crescerPoteRua({ potAtual: 'abc', heroAcao: { tipo: 'Check' }, villainBet: undefined });
  assert.equal(r.pot, 0);
});
check('opts vazio não quebra', () => {
  assert.equal(PE.estimarPotePreFlop().pot, 5.6); // RFI sem posição: open padrão, BB paga
  assert.equal(PE.potePreFlop().pot, 2.6);
});

// Callers marcados na grade do pré (Villains): sentam na cadeira deles. O SB que pagou o open deixa de
// contar o blind à parte (antes: 0,5 do blind + 2 do call = dupla contagem).
check('squeeze na BB: caller no SB conta uma vez só', () => {
  const o = { acao: 'Squeeze_Opp', qtd: 2, heroPos: 'BB', villainPos: 'UTG1', villainBet: 2, stack: 30 };
  assert.equal(PE.potePreFlop(o).pot, 6.6);                                // sem cadeira: blind do SB + caller sem posição
  assert.equal(PE.potePreFlop(Object.assign({ callers: ['SB'] }, o)).pot, 6.1); // 1,1 + BB 1 + UTG1 2 + SB 2
});
check('callers marcados viram as posições de quem segue no flop', () => {
  const o = { acao: 'Squeeze_Opp', qtd: 3, heroPos: 'BTN', villainPos: 'UTG', villainBet: 2, stack: 40, callers: ['HJ', 'CO'],
    heroAcao: { tipo: 'Call', bb: null } };
  assert.deepEqual(PE.estimarPotePreFlop(o).posicoes, ['UTG', 'HJ', 'CO']);
});
check('caller igual ao herói ou ao vilão principal é ignorado', () => {
  const o = { acao: 'Squeeze_Opp', qtd: 2, heroPos: 'BB', villainPos: 'UTG1', villainBet: 2, stack: 30 };
  assert.equal(PE.potePreFlop(Object.assign({ callers: ['BB'] }, o)).pot, PE.potePreFlop(o).pot);
});

// vs Raise e 3-Bet (regra de 14/10/2026): o Vilão Original deu o 3-bet e o Villains marcado abriu. Pagando, quem
// segue é o 3-bettor; quem já pagou o 3-bet (fala depois dele) segue junto.
check('raise e 3-bet pago: segue o 3-bettor (o Vilão), não o abridor', () => {
  const o = { acao: 'vs_Raise_and_3Bet', qtd: 2, heroPos: 'BB', villainPos: 'BTN', villainBet: 7, stack: 40, callers: ['HJ'],
    heroAcao: { tipo: 'Call', bb: null } };
  const r = PE.estimarPotePreFlop(o);
  assert.deepEqual(r.posicoes, ['BTN']);
  assert.equal(r.jogadores, 2);
  assert.equal(r.pot, 17.6); // 2x7 + open 2 do HJ morto + SB 0,5 + ante 1,1
});
check('raise e 3-bet com caller do 3-bet: ele segue junto; o open fica morto', () => {
  const o = { acao: 'vs_Raise_and_3Bet', qtd: 3, heroPos: 'BB', villainPos: 'CO', villainBet: 7, stack: 40, callers: ['UTG1', 'BTN'],
    heroAcao: { tipo: 'Call', bb: null } };
  const r = PE.estimarPotePreFlop(o);
  assert.deepEqual(r.posicoes, ['CO', 'BTN']);
  assert.equal(r.pot, 24.6); // 3x7 + open 2 morto + SB 0,5 + ante 1,1
});

// ---------- Stack atrás rua a rua (24/10/2026) ----------
// O STACK digitado já vem sem ante e blind (o da mesa): do pré só sai o que você pôs além do blind.
// O exemplo do Lucas: 40bb, paga o open de 2 do UTG, paga 3 no flop, river check-check ou paga 5.
check('exemplo do Lucas: 40 -> 38 -> 35 -> 35 ou 30', () => {
  const pre = PE.estimarPotePreFlop({ acao: 'vs_Raise', heroPos: 'CO', villainPos: 'UTG', villainBet: 2, stack: 40, heroAcao: CALL });
  assert.equal(pre.atras, 38);
  const flop = PE.crescerPoteRua({ potAtual: pre.pot, heroAcao: CALL, villainBet: 3, stackEfetivo: pre.atras });
  assert.equal(flop.atras, 35);
  const turn = PE.crescerPoteRua({ potAtual: flop.pot, heroAcao: { tipo: 'CHECK' }, villainBet: 0, stackEfetivo: flop.atras });
  assert.equal(turn.atras, 35);
  const pagaRiver = PE.crescerPoteRua({ potAtual: turn.pot, heroAcao: CALL, villainBet: 5, stackEfetivo: turn.atras });
  assert.equal(PE.stackProximaMao({ rua: 'RIVER', stack: 35, heroAcao: CALL, atrasSePagar: pagaRiver.atras }), 30);
  assert.equal(PE.stackProximaMao({ rua: 'RIVER', stack: 35, heroAcao: { tipo: 'CHECK' }, atrasSePagar: 35 }), 35);
});
check('blind já saiu do stack: o BB que paga open de 2 perde 1, o SB que completa perde 0,5', () => {
  assert.equal(PE.estimarPotePreFlop({ acao: 'vs_Raise', heroPos: 'BB', villainPos: 'UTG', villainBet: 2, stack: 40, heroAcao: CALL }).atras, 39);
  assert.equal(PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'SB', stack: 20, heroAcao: LIMP }).atras, 19.5);
  assert.equal(PE.estimarPotePreFlop({ acao: 'vs_Limp', qtd: 1, heroPos: 'BB', villainPos: 'SB', stack: 20, heroAcao: { tipo: 'CHECK' } }).atras, 20);
});
check('seu raise sai inteiro; 3-bet pago no vs 3-Bet conta o open que já estava no meio', () => {
  assert.equal(PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'BTN', stack: 25, heroAcao: raise(2) }).atras, 23);
  const r = PE.estimarPotePreFlop({ acao: 'vs_3Bet', heroPos: 'CO', villainPos: 'BB', villainBet: 7, heroBet: 2, stack: 30, heroAcao: CALL });
  assert.equal(r.atras, 23);
  assert.equal(r.noMeio, 2);
});
// vs 3-bet com mais gente (26/10/2026): quem fala depois do 3-bettor já pagou o 3-bet; o flat do seu open pôs o open.
check('vs 3-bet: o BB que pagou o all-in do SB entra com o all-in (antes: com o seu open, 50,3)', () => {
  // 1,1 + 2,1 seu + 45 do SB + 45 do BB = 93,2; você paga 42,9.
  assert.deepEqual(PE.potePreFlop({ acao: 'vs_3Bet', qtd: 2, heroPos: 'BTN', villainPos: 'SB', villainBet: 45, heroBet: 2.1, stack: 45, callers: ['BB'] }), { pot: 93.2, paraPagar: 42.9 });
  // Sem marcar: entre o BTN e o SB não cabe ninguém, então é quem fala depois (o BB).
  assert.deepEqual(PE.potePreFlop({ acao: 'vs_3Bet', qtd: 2, heroPos: 'BTN', villainPos: 'SB', villainBet: 45, heroBet: 2.1, stack: 45 }), { pot: 93.2, paraPagar: 42.9 });
});
check('vs 3-bet: o flat do seu open entra com o open (squeeze do BB, BTN no flat)', () => {
  // 1,1 + 2,1 seu + 2,1 do BTN + 0,5 do SB + 55 do BB = 60,8.
  assert.deepEqual(PE.potePreFlop({ acao: 'vs_3Bet', qtd: 2, heroPos: 'HJ', villainPos: 'BB', villainBet: 55, heroBet: 2.1, stack: 55, callers: ['BTN'] }), { pot: 60.8, paraPagar: 52.9 });
});
check('vs 3-bet pago com o caller do 3-bet: flop a três, o SB morto', () => {
  const r = PE.estimarPotePreFlop({ acao: 'vs_3Bet', qtd: 2, heroPos: 'CO', villainPos: 'BTN', villainBet: 6.5, heroBet: 2, stack: 40, callers: ['BB'], heroAcao: CALL });
  // 1,1 + 3 x 6,5 + 0,5 do SB = 21,1.
  assert.equal(r.pot, 21.1);
  assert.equal(r.jogadores, 3);
  assert.deepEqual(r.posicoes, ['BTN', 'BB']);
});
check('all-in zera o atrás: o seu e o call do shove que te cobre', () => {
  assert.equal(PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'BTN', stack: 12, heroAcao: ALLIN }).atras, 0);
  assert.equal(PE.estimarPotePreFlop({ acao: 'vs_All-in', heroPos: 'BB', villainPos: 'BTN', villainBet: 15, stack: 15, heroAcao: CALL }).atras, 0);
  // Shove menor que o seu stack: sobra o resto.
  assert.equal(PE.estimarPotePreFlop({ acao: 'vs_All-in', heroPos: 'CO', villainPos: 'UTG', villainBet: 8, stack: 30, heroAcao: CALL }).atras, 22);
  assert.equal(PE.crescerPoteRua({ potAtual: 10, heroAcao: { tipo: 'BET', bb: 18, allin: true }, villainBet: 0, stackEfetivo: 18 }).atras, 0);
  assert.equal(PE.crescerPoteRua({ potAtual: 10, heroAcao: CALL, villainBet: 40, stackEfetivo: 18 }).atras, 0);
});
check('aposta paga e raise pago na rua: sai o nível que você igualou', () => {
  assert.equal(PE.crescerPoteRua({ potAtual: 6, heroAcao: { tipo: 'Bet', bb: 2 }, villainBet: 0, stackEfetivo: 23 }).atras, 21);
  // Você apostou 3, ele subiu pra 9, você pagou: sai 9.
  assert.equal(PE.crescerPoteRua({ potAtual: 6, heroAcao: CALL, villainBet: 9, stackEfetivo: 23 }).atras, 14);
});
check('atrás estimado só quando a SUA parte foi suposta', () => {
  const ok = PE.estimarPotePreFlop({ acao: 'vs_Raise', heroPos: 'BB', villainPos: 'BTN', villainBet: 2, qtd: 1, stack: 30, heroAcao: CALL, multiway: true });
  assert.equal(ok.estimado, true);            // o pote é palpite (multiway)...
  assert.equal(ok.atrasEstimado, false);      // ...mas o seu call de 2 não é
  const semRec = PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'CO', stack: 30, heroAcao: null });
  assert.equal(semRec.atras, 28);
  assert.equal(semRec.atrasEstimado, true);
  assert.match(semRec.motivoAtras, /open padrão/);
  const semBet = PE.estimarPotePreFlop({ acao: 'vs_Raise', heroPos: 'BB', villainPos: 'BTN', stack: 30, heroAcao: CALL });
  assert.equal(semBet.motivoAtras, 'aposta do vilão não informada');
  assert.equal(PE.estimarPotePreFlop({ acao: 'vs_Raise', heroPos: 'BB', villainPos: 'BTN', stack: 30, heroAcao: raise(9) }).atrasEstimado, false);
  assert.equal(PE.crescerPoteRua({ potAtual: 6, heroAcao: FOLD, villainBet: 4, stackEfetivo: 20 }).atrasEstimado, true);
  assert.equal(PE.crescerPoteRua({ potAtual: 6, heroAcao: CALL, villainBet: 4, stackEfetivo: 20, multiway: true }).atrasEstimado, false);
});
check('sem stack no campo não há atrás', () => {
  assert.equal(PE.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'CO', heroAcao: raise(2) }).atras, null);
  assert.equal(PE.crescerPoteRua({ potAtual: 6, heroAcao: CALL, villainBet: 4 }).atras, null);
});

// Nova Mão: o stack da próxima é o que sobrou se você perdeu. Ganhou, ajusta na mão.
check('Nova Mão: fold perde só o que já estava no meio', () => {
  assert.equal(PE.stackProximaMao({ rua: 'PREFLOP', stack: 30, heroAcao: FOLD, noMeio: 2 }), 28);   // open que levou 3-bet
  assert.equal(PE.stackProximaMao({ rua: 'PREFLOP', stack: 30, heroAcao: FOLD, noMeio: 0 }), 30);   // o blind já tinha saído
  assert.equal(PE.stackProximaMao({ rua: 'TURN', stack: 22, heroAcao: FOLD, noMeio: 4 }), 18);       // apostou 4, levou raise, largou
  assert.equal(PE.stackProximaMao({ rua: 'FLOP', stack: 22, heroAcao: null, noMeio: 0 }), 22);       // nada exibido
});
check('Nova Mão no pré: call e raise não mexem (a mão seguiria ou ninguém pagou)', () => {
  assert.equal(PE.stackProximaMao({ rua: 'PREFLOP', stack: 30, heroAcao: raise(2), atrasSePagar: 28 }), 30);
  assert.equal(PE.stackProximaMao({ rua: 'PREFLOP', stack: 30, heroAcao: CALL, atrasSePagar: 28 }), 30);
});
check('Nova Mão no pós: aposta sua antes do river volta; no river sai como se pagaram e você perdeu', () => {
  assert.equal(PE.stackProximaMao({ rua: 'FLOP', stack: 38, heroAcao: { tipo: 'Bet', bb: 3 }, atrasSePagar: 35 }), 38);
  assert.equal(PE.stackProximaMao({ rua: 'TURN', stack: 38, heroAcao: CALL, atrasSePagar: 35 }), 35);
  assert.equal(PE.stackProximaMao({ rua: 'RIVER', stack: 35, heroAcao: { tipo: 'Bet', bb: 8 }, atrasSePagar: 27 }), 27);
});
check('Nova Mão depois de all-in não mexe (dobrou ou caiu)', () => {
  assert.equal(PE.stackProximaMao({ rua: 'TURN', stack: 20, heroAcao: { tipo: 'BET', bb: 20, allin: true }, atrasSePagar: 0 }), null);
  assert.equal(PE.stackProximaMao({ rua: 'RIVER', stack: 20, heroAcao: CALL, atrasSePagar: 0 }), null);
  assert.equal(PE.stackProximaMao({ rua: 'PREFLOP', stack: 20, heroAcao: ALLIN, atrasSePagar: 0 }), null);
  assert.equal(PE.stackProximaMao({ rua: 'RIVER', stack: 0, heroAcao: CALL, atrasSePagar: 0 }), null);
});

console.log(`pot-engine: ${passes} testes OK`);
