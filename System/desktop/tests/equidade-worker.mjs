// Contrato do equidade-worker.js (13/10/2026): a equity e a leitura do radar pós-flop saíram da thread da tela.
// Roda o worker de verdade num contexto isolado (importScripts dos mesmos arquivos do app) e confere:
//   - POS heads-up: a equity é a do showdownLoop direto no mesmo range (a conta só mudou de lugar);
//   - POS multiway: um range por vilão, régua da parte justa, leitura por vilão;
//   - PRE: Monte Carlo multiway igual ao showdownLoop direto (semente fixa);
//   - só a consulta mais nova responde (a velha para no próximo bloco do showdown);
//   - entrada e saída atravessam o structuredClone (é o que o postMessage faz).
// Roda: node tests/equidade-worker.mjs
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const PUB = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..', 'public');
let ok = 0;
const caso = (nome, fn) => { fn(); ok++; console.log('  ok  ' + nome); };

// --- o worker num contexto próprio, como o navegador faz: importScripts + self + postMessage
const ctx = vm.createContext({ console, setTimeout, clearTimeout });
ctx.self = ctx;
ctx.importScripts = (...arqs) => { for (const a of arqs) vm.runInContext(fs.readFileSync(path.join(PUB, a), 'utf8'), ctx, { filename: a }); };
const enviados = [];
ctx.postMessage = (m) => enviados.push(structuredClone(m));
vm.runInContext(fs.readFileSync(path.join(PUB, 'equidade-worker.js'), 'utf8'), ctx, { filename: 'equidade-worker.js' });
const mandar = (data) => ctx.onmessage({ data: structuredClone(data) });
const noWorker = (expr) => vm.runInContext(expr, ctx);

// --- cartas: 'Kh Qd' -> [{ val, suit }] (naipes do app)
const NAIPE = { s: '♠', h: '♥', c: '♣', d: '♦' };
const VAL = { A: 14, K: 13, Q: 12, J: 11, T: 10 };
const cs = (txt) => txt.split(/\s+/).map(t => ({ val: VAL[t[0]] || Number(t[0]), suit: NAIPE[t[1]] }));
const combo = (txt, w = 1) => ({ cards: cs(txt), w });
const semObs = (ruas) => ruas.map(() => ({ obs: [] }));

const hole = cs('As Ks');
const board = cs('Kd 7c 2h');
const ruas = [board];
const rangeA = [combo('Kh Qh'), combo('Kc Qc'), combo('7h 7d', 0.5), combo('2s 2c', 0.5), combo('Ah Qh'), combo('Qs Js', 0.8), combo('9h 8h', 0.6)];
const rangeB = [combo('Ac Jc'), combo('Td Ts'), combo('7s 6s', 0.7), combo('Kc Jd'), combo('5d 4d', 0.9)];
const ctxRadar = { rua: 'FLOP', heroRole: 'AGRESSOR', vilaoApostou: false, mw: false };
const vilao = (combos, pos, extra = {}) => Object.assign({ combos, obs: semObs(ruas), pos, papel: 'CALLER', fonte: 'teste', ip: false, agente: true, largura: 0.2 }, extra);

const entradaHU = { hole, board, ruas, viloes: [vilao(rangeA, 'BB')], heroi: null, ctx: ctxRadar };
const entradaMW = { hole, board, ruas, viloes: [vilao(rangeA, 'BB'), vilao(rangeB, 'CO', { agente: false, ip: true })], heroi: { combos: rangeB, obs: semObs(ruas) }, ctx: Object.assign({}, ctxRadar, { mw: true }) };

console.log('equidade-worker:');
caso('entrada atravessa o structuredClone (vai por postMessage)', () => {
  assert.deepEqual(structuredClone(entradaMW), entradaMW);
});

await mandar({ tipo: 'CALIBRACAO', tab: null });
caso('CALIBRACAO carrega a tabela e não responde nada; a tabela-base vem no importScripts', () => {
  assert.equal(enviados.length, 0);
  assert.equal(noWorker('typeof RangeBase'), 'object');
  assert.equal(noWorker('RangePostflop.calibracaoCarregada()'), true, 'sem o banco, a base calibra sozinha');
});

await mandar({ tipo: 'POS', id: 1, entrada: entradaHU });
const hu = enviados.pop();
const direto = await noWorker('showdownLoop')(hole, board, rangeA.map(c => ({ cards: c.cards, weight: c.w })), { porCombo: true });
caso('POS heads-up: equity do showdownLoop direto, flop com ≈', () => {
  assert.equal(hu.id, 1);
  assert.equal(hu.res.equity.equity, direto.equity);
  assert.equal(hu.res.equity.sinal, '≈');
  assert.equal(hu.res.equity.limiares, undefined);
  assert.ok(hu.res.equity.n_runouts === 1081, 'flop enumera 47C2 runouts');
});
caso('POS heads-up: leitura completa (ameaças, alvos, fortes, próximas cartas)', () => {
  const { lr, viloes, pc } = hu.res;
  assert.ok(Array.isArray(lr.ameacas) && Array.isArray(lr.alvos) && Array.isArray(lr.flip));
  assert.ok(lr.ameacas.some(x => x.nome === 'Set'), 'set de 7 e de 2 te batem');
  assert.equal(viloes.length, 1);
  assert.equal(viloes[0].pos, 'BB');
  assert.equal(viloes[0].antes, viloes[0].total, 'sem observação o range não estreita');
  assert.ok(pc && pc.total === 47 && Array.isArray(pc.ruins), 'flop: 47 cartas por cair');
  assert.equal(hu.res.nv, 1);
  assert.equal(hu.res.fh, null, 'sem range do herói');
});

await mandar({ tipo: 'POS', id: 2, entrada: entradaMW });
const mw = enviados.pop();
caso('POS multiway: Monte Carlo por vilão, régua da parte justa, leitura dos dois', () => {
  assert.equal(mw.id, 2);
  assert.ok(mw.res.equity.equity > 0 && mw.res.equity.equity < 100);
  assert.equal(mw.res.equity.sinal, '≈');
  assert.deepEqual(mw.res.equity.limiares.map(x => +x.toFixed(4)), [0.8 * 100 / 3, 1.1 * 100 / 3].map(x => +x.toFixed(4)));
  assert.deepEqual(mw.res.viloes.map(v => v.pos), ['BB', 'CO']);
  assert.equal(mw.res.nv, 2);
  assert.ok(mw.res.fh != null, 'com range do herói, conta os fortes dele');
});

const listasPre = [rangeA.map(c => ({ cards: c.cards, weight: c.w })), rangeB.map(c => ({ cards: c.cards, weight: c.w }))];
const holePre = cs('Qh Qd');
await mandar({ tipo: 'PRE', id: 3, entrada: { hole: holePre, listas: listasPre } });
const pre = enviados.pop();
const preDireto = await noWorker('showdownLoop')(holePre, [], null, { rangesPorVilao: listasPre });
caso('PRE: Monte Carlo multiway igual ao showdownLoop direto (semente fixa)', () => {
  assert.equal(pre.id, 3);
  assert.equal(pre.res.equity, preDireto.equity);
});

// Duas consultas seguidas: a primeira para no próximo bloco do showdown (a cada 250 runouts) e não responde.
const velha = mandar({ tipo: 'POS', id: 4, entrada: entradaHU });
const nova = mandar({ tipo: 'POS', id: 5, entrada: entradaHU });
await Promise.all([velha, nova]);
caso('só a consulta mais nova responde', () => {
  assert.deepEqual(enviados.map(m => m.id), [5]);
  assert.equal(enviados[0].res.equity.equity, direto.equity);
});
enviados.length = 0;

await mandar({ tipo: 'POS', id: 6, entrada: Object.assign({}, entradaHU, { viloes: [vilao([], 'BB')] }) });
caso('range vazio volta semEquity (a tela fecha a espera sem leitura)', () => {
  assert.deepEqual(enviados.pop().res, { semEquity: true });
});

await mandar({ tipo: 'XYZ', id: 7, entrada: {} });
caso('tipo desconhecido volta erro em vez de travar', () => {
  assert.match(enviados.pop().res.erro, /tipo desconhecido/);
});

// Modelo do range aprendido no banco (21/10/2026): chega na CALIBRACAO junto com a tabela e passa a estreitar o range.
// Um modelo treinado só na tabela-base (o que o app tem sem nenhum estudo novo) basta para o contrato.
const modelo = noWorker('RangeModelo.montar([], RangeBase)');
await mandar({ tipo: 'CALIBRACAO', tab: null, modelo });
caso('CALIBRACAO com modelo: o worker passa a usar o modelo aprendido', () => {
  assert.equal(enviados.length, 0);
  assert.equal(noWorker('RangePostflop.modeloCarregado()'), true);
});
// O vilão (BB, defensor OOP) passou e pagou a sua aposta de pote no flop: o ar sai do range.
const ruaPaga = [{ obs: [{ acao: 'CHECK', ctx: { rua: 'FLOP', papel: 'DEFENSOR', pos: 'OPP', seq: 'PRIMEIRO', mw: false } },
  { acao: 'CALL', ctx: { rua: 'FLOP', papel: 'DEFENSOR', pos: 'OPP', seq: 'BET', mw: false }, enfrentou: 1 }] }];
const rangeAr = [combo('Kh Qh'), combo('7h 7d'), combo('5d 4d'), combo('6s 3s'), combo('Jc Tc')];
await mandar({ tipo: 'POS', id: 8, entrada: Object.assign({}, entradaHU, { viloes: [vilao(rangeAr, 'BB', { obs: ruaPaga })] }) });
const comModelo = enviados.pop();
caso('POS com modelo: pagar aposta de pote estreita o range (o total cai) e a leitura sai completa', () => {
  assert.equal(comModelo.id, 8);
  const v = comModelo.res.viloes[0];
  assert.ok(v.total < v.antes, `antes ${v.antes}, depois ${v.total}`);
  assert.ok(Array.isArray(comModelo.res.lr.ameacas));
});
await mandar({ tipo: 'CALIBRACAO', tab: null, modelo: null });
caso('CALIBRACAO sem modelo (DB antigo): volta à tabela', () => {
  assert.equal(noWorker('RangePostflop.modeloCarregado()'), false);
});

console.log(`\nequidade-worker: ${ok} passaram, 0 falharam`);
