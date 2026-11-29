// Range pós-flop (public/range-postflop.js): classe de mão pelo rótulo, calibração com encolhimento,
// linha da mão → observações, estreitamento bayesiano e a leitura do radar com o avaliador e o showdown
// REAIS do index.html. Roda: node tests/range-postflop.mjs
import fs from 'node:fs';
import { createRequire as _cr } from 'node:module';
_cr(import.meta.url)('../public/mao-board.js'); // GTOEvaluator delega a força e a textura
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const RP = require('../public/range-postflop.js');
// eval7Fast e showdownLoop moram em showdown.js desde 13/10/2026 (rodam no equidade-worker.js): a busca por nome cobre os dois.
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
  + '\n' + fs.readFileSync(path.join(__dirname, '..', 'public', 'showdown.js'), 'utf8');

let pass = 0, fail = 0;
function check(nome, cond, extra) { if (cond) pass++; else { fail++; console.error('FALHOU:', nome, extra !== undefined ? '→ ' + JSON.stringify(extra) : ''); } }

function extractFn(name) {
  const arrow = `const ${name} = `, fn = `function ${name}(`;
  let start = html.indexOf(arrow), isArrow = true;
  if (start === -1) { start = html.indexOf(fn); isArrow = false; }
  const body = html.indexOf('{', isArrow ? html.indexOf('=>', start) : start);
  let d = 0, end = -1;
  for (let i = body; i < html.length; i++) { if (html[i] === '{') d++; else if (html[i] === '}') { d--; if (d === 0) { end = i + 1; break; } } }
  const src = html.slice(start, end);
  return isArrow ? eval('(' + src.replace(arrow, '') + ')') : eval('(' + src.replace(`function ${name}`, 'function') + ')');
}
function extractGTO() {
  const start = html.indexOf('const GTOEvaluator = {');
  let d = 0, end = -1;
  for (let i = html.indexOf('{', start); i < html.length; i++) { if (html[i] === '{') d++; else if (html[i] === '}') { d--; if (d === 0) { end = i + 1; break; } } }
  return eval('(' + html.slice(start, end).replace('const GTOEvaluator = ', '') + ')');
}
globalThis._yieldToBrowser = () => new Promise(r => setTimeout(r, 0));
globalThis._SUITS_LIST = ['♠', '♥', '♣', '♦'];
globalThis._SUIT_TO_IDX = { '♠': 0, '♥': 1, '♣': 2, '♦': 3 };
globalThis._cardInt = (c) => (c.val << 4) | globalThis._SUIT_TO_IDX[c.suit];
globalThis._FULL_DECK_52 = (() => { const d = []; for (let v = 2; v <= 14; v++) for (const s of globalThis._SUITS_LIST) d.push({ val: v, suit: s }); return d; })();
globalThis._EV_SCRATCH = new Int8Array(15);
for (const n of ['_popcount', '_straightHigh', '_packScore', 'eval7Fast', '_makeSeededRng', '_hashCards']) globalThis[n] = extractFn(n);
const showdownLoop = extractFn('showdownLoop');
globalThis.selectedPosicao = 'BB'; globalThis.postVillainPos = 'BTN';
const GTO = extractGTO();

const S = { s: '♠', h: '♥', c: '♣', d: '♦' }, RV = { A: 14, K: 13, Q: 12, J: 11, T: 10 };
const c = (x) => ({ val: RV[x[0]] || +x[0], suit: S[x[1]] });
const cs = (str) => str.split(' ').map(c);

// ---- 1. Classe pelo rótulo
const classes = {
  'Nut Set': 'MONSTRO', 'TPTK': 'FORTE', 'TPGK (COMMIT)': 'FORTE', 'TPMK (MFD)': 'MEDIO+DRAW', 'Ace-High (BDFD + BDSD)': 'AR+BD',
  'No Pair (NFD + OESD)': 'AR+DRAW', '3rd Pair (GS)': 'FRACO+GS', 'Board Pair (A-Kicker)': 'AR', 'Two Pair (OVP + Board)': 'FORTE',
  'Board Full House': 'MEDIO', '2 Overcards (AK) (NFB)': 'AR', 'OVP++': 'FORTE', 'OVP-': 'MEDIO', 'Underpair-Lo': 'FRACO',
  '3rd PP-Hi': 'FRACO', 'Two Pair': 'MONSTRO', 'Trips (J-Kicker)': 'MONSTRO', 'Board Trips (TK)': 'MEDIO', '2nd Pair (OESD + BDFD)': 'FRACO+DRAW',
  // Pares pela posição (22/10/2026): médio = 2º par com kicker OK ou bolso colado; o resto fraco. Bloqueador não muda a classe nem esconde o draw.
  '2nd PP-Hi': 'MEDIO', '2nd PP-Lo (BDSD)': 'FRACO+BD', '2nd Pair (OK) (NFB) (GS)': 'MEDIO+GS', '4th Pair (OK)': 'FRACO',
  'Two Pair (2nd PP-Lo + Board)': 'FRACO', 'Two Pair (2nd PP-Hi + Board)': 'MEDIO', 'Two Pair (Underpair-Hi + Board)': 'FRACO', '2nd Pair + Board Pair (OK)': 'MEDIO',
  '3rd Pair + Board Pair': 'FRACO', 'Board Pair (TK) (NFB)': 'AR', 'TPTK (NFB)': 'FORTE', 'K-High (LFB) (GS)': 'AR+GS'
};
for (const [rot, esp] of Object.entries(classes)) check(`classe '${rot}' = ${esp}`, RP.classeDaForca(rot) === esp, RP.classeDaForca(rot));
check('14 classes', RP.CLASSES.length === 14);

// ---- 2. Sequência e ação da planilha
check('seq', RP.seqDoDB('No_Action') === 'PRIMEIRO' && RP.seqDoDB('PFC_Check') === 'CHECK' && RP.seqDoDB('FR_Bet') === 'BET' && RP.seqDoDB('TC_3bet') === 'RAISE' && RP.seqDoDB('FR_4bet') === 'RAISE' && RP.seqDoDB('TR_Allin') === 'ALLIN');
check('ação', RP.acaoDoDB('Bet', '0.33') === 'BET_P' && RP.acaoDoDB('Bet', '0.75') === 'BET_G' && RP.acaoDoDB('Bet', '75%') === 'BET_G' && RP.acaoDoDB('Bet', '2,68x') === 'RAISE' && RP.acaoDoDB('All-in', '') === 'ALLIN' && RP.acaoDoDB('Check', '') === 'CHECK');

// ---- 3. Calibração: sem tabela = referência; com dado, puxa pro dado na proporção nós/(nós+16)
RP.carregarCalibracao(null, null);
const ctxIP = { rua: 'FLOP', papel: 'AGRESSOR', pos: 'IP', seq: 'CHECK', mw: false };
const pr = RP.probAcoes('AR', ctxIP);
check('referência: ar aposta 40%', Math.abs(pr.BET_P + pr.BET_G - 0.40) < 1e-9, pr);
const aposta = (p) => p.BET_P + p.BET_G;
// Um nó com 16 mãos de ar é UMA decisão do solver vista 16 vezes: puxa 1/17 por degrau, não 16/20.
const accUm = RP.novoAcumulador();
for (let i = 0; i < 16; i++) RP.acumular(accUm, { no: 'KJ6 20bb', ctx: ctxIP, classe: 'AR', freqs: { BET_P: 0.9, CHECK: 0.1 } });
const tabUm = RP.fecharAcumulador(accUm);
check('tabela v2 conta o nó uma vez', tabUm.v === 2 && tabUm.ctx['FLOP|AGRESSOR|IP|CHECK|HU'].AR[0] === 1, tabUm.ctx);
RP.carregarCalibracao(tabUm, null);
check('um nó de 16 mãos mexe pouco no ar (< 60% de aposta)', aposta(RP.probAcoes('AR', ctxIP)) < 0.6, RP.probAcoes('AR', ctxIP));
// 16 nós diferentes apostando o ar: aí o banco manda.
const accVarios = RP.novoAcumulador();
for (let i = 0; i < 16; i++) RP.acumular(accVarios, { no: 'nó ' + i, ctx: ctxIP, classe: 'AR', freqs: { BET_P: 0.9, CHECK: 0.1 } });
RP.carregarCalibracao(RP.fecharAcumulador(accVarios), null);
const pd = RP.probAcoes('AR', ctxIP);
check('16 nós do banco puxam o ar pra ~80%+ de aposta', aposta(pd) > 0.8, pd);
const pOutro = RP.probAcoes('AR', Object.assign({}, ctxIP, { rua: 'TURN' }));
check('outra rua herda o dado (degrau sem rua)', aposta(pOutro) > 0.7, pOutro);
// A tabela-base soma com a do banco: os mesmos 16 nós vindos metade de cada lado dão a mesma estimativa.
const metade = (de, ate) => { const a = RP.novoAcumulador(); for (let i = de; i < ate; i++) RP.acumular(a, { no: 'nó ' + i, ctx: ctxIP, classe: 'AR', freqs: { BET_P: 0.9, CHECK: 0.1 } }); return RP.fecharAcumulador(a); };
RP.carregarCalibracao(metade(0, 8), metade(8, 16));
check('banco + base = a mesma conta do banco inteiro', Math.abs(aposta(RP.probAcoes('AR', ctxIP)) - aposta(pd)) < 1e-9);
check('tabela v1 (contada por decisão) fica de fora', RP.carregarCalibracao({ v: 1, ctx: tabUm.ctx }, null) === 0 && !RP.calibracaoCarregada());

// Tamanho enfrentado: contra aposta maior continua menos; a tabela guarda tudo no tamanho de referência.
RP.carregarCalibracao(null, null);
const ctxResp = { rua: 'FLOP', papel: 'DEFENSOR', pos: 'OPP', seq: 'BET', mw: false };
const cont = (p) => p.CALL + p.RAISE + p.ALLIN;
const c20 = cont(RP.probAcoes('MEDIO', ctxResp, 0.2)), c33 = cont(RP.probAcoes('MEDIO', ctxResp, 0.33)), c83 = cont(RP.probAcoes('MEDIO', ctxResp, 0.83));
check('contra 20% continua mais que contra 33%, que continua mais que contra 83%', c20 > c33 && c33 > c83, [c20, c33, c83]);
check('sem tamanho = tamanho de referência', cont(RP.probAcoes('MEDIO', ctxResp)) === c33);
const odds = (c) => c / (1 - c);
check('chances andam com (33/83)^0,5', Math.abs(odds(c83) / odds(c33) - Math.pow(0.33 / 0.83, RP.GAMA_TAMANHO)) < 1e-9, [odds(c83) / odds(c33)]);
const ida = RP.deslocarTamanho([0, 0, 0, 0.45, 0.05, 0.5, 0], 0.83, RP.TAMANHO_REF);
const volta = RP.deslocarTamanho(ida, RP.TAMANHO_REF, 0.83);
check('deslocar e voltar devolve o mix', volta.every((x, i) => Math.abs(x - [0, 0, 0, 0.45, 0.05, 0.5, 0][i]) < 1e-12), volta);
check('a categoria enfrentada da planilha vira o tamanho do solver', RP.TAMANHO_CATEGORIA.Bet_Large === 0.83 && RP.TAMANHO_CATEGORIA.Bet_Small === 0.33);
// Uma decisão contra 83% que continua 50% entra na tabela trazida para 33% (continuaria mais) e volta igual a 83%.
const accT = RP.novoAcumulador();
for (let i = 0; i < 400; i++) RP.acumular(accT, { no: 'n' + i, ctx: ctxResp, classe: 'MEDIO', freqs: { CALL: 0.5, FOLD: 0.5 }, enfrentou: 0.83 });
const tabT = RP.fecharAcumulador(accT);
const guardado = tabT.ctx['FLOP|DEFENSOR|OPP|BET|HU'].MEDIO;
check('no tamanho de referência a decisão continua mais que 50%', guardado[4] / guardado[0] > 0.55, guardado);
RP.carregarCalibracao(tabT, null);
check('com 400 nós, a estimativa contra 83% volta a ~50%', Math.abs(cont(RP.probAcoes('MEDIO', ctxResp, 0.83)) - 0.5) < 0.02, RP.probAcoes('MEDIO', ctxResp, 0.83));
RP.carregarCalibracao(null, null);

// ---- 4. Verossimilhança (referência): aposta grande favorece monstro; check favorece médio; call corta o ar
const ctxR = { rua: 'RIVER', papel: 'AGRESSOR', pos: 'IP', seq: 'CHECK', mw: false };
const L = (acao, cl, ctx, tam) => RP.verossimilhanca({ acao, tam, ctx }, cl);
check('bet grande: MONSTRO > MEDIO', L('BET', 'MONSTRO', ctxR, 1) > 2 * L('BET', 'MEDIO', ctxR, 1));
check('check: MEDIO > MONSTRO', L('CHECK', 'MEDIO', ctxR) > L('CHECK', 'MONSTRO', ctxR));
const ctxVs = { rua: 'FLOP', papel: 'DEFENSOR', pos: 'OPP', seq: 'BET', mw: false };
check('call: AR quase some', L('CALL', 'AR', ctxVs) < 0.1 && L('CALL', 'MEDIO', ctxVs) > 0.6);
check('piso: nenhuma classe zera', L('RAISE', 'AR', ctxVs) >= 0.02);
check('aposta de tamanho desconhecido = qualquer aposta', Math.abs(L('BET', 'AR', ctxR) - (RP.probAcoes('AR', ctxR).BET_P + RP.probAcoes('AR', ctxR).BET_G)) < 1e-9);

// ---- 5. Linha → observações (HU: você BB OOP; vilão BTN c-beta 25%, você paga; turn ele checa atrás; river ele aposta 75%)
const ruas = [
  { rua: 'FLOP', acao: 'PFR_Bet', bet: 1.5, pote: 6, seguinte: { potType: 'SRP', papel: 'DEFENSOR' } },
  { rua: 'TURN', acao: 'No_Action', bet: '', pote: 9, seguinte: { potType: 'CHECK', papel: 'NEUTRO' } },
  { rua: 'RIVER', acao: 'TR_Bet', bet: 6.75, pote: 9, seguinte: null }
];
const ob = RP.observacoesDaLinha(ruas, [{ pos: 'BTN', ip: true, papelFlop: 'AGRESSOR', agente: true }], false, false)[0];
check('flop: BET 25% depois do seu check, como AGRESSOR IP', ob[0].obs.length === 1 && ob[0].obs[0].acao === 'BET' && ob[0].obs[0].ctx.seq === 'CHECK' && Math.abs(ob[0].obs[0].tam - 0.25) < 1e-9 && ob[0].obs[0].ctx.papel === 'AGRESSOR' && ob[0].obs[0].ctx.pos === 'IP', ob[0]);
check('turn: você agiu primeiro e ele checou atrás (papel AGRESSOR, que o flop deu)', ob[1].obs[0].acao === 'CHECK' && ob[1].obs[0].ctx.seq === 'CHECK' && ob[1].obs[0].ctx.papel === 'AGRESSOR', ob[1]);
check('river: check geral no turn deixa o papel NEUTRO; ele aposta 75%', ob[2].obs[0].acao === 'BET' && ob[2].obs[0].ctx.papel === 'NEUTRO' && Math.abs(ob[2].obs[0].tam - 0.75) < 1e-9, ob[2]);
const obH = RP.observacoesDoHeroi(ruas, 'DEFENSOR', false, false);
check('seu lado: pagou o flop, checou o turn, river ainda sem ação', obH[0].obs[0].acao === 'CALL' && obH[1].obs[0].acao === 'CHECK' && obH[2].obs.length === 0, obH);
const obMW = RP.observacoesDaLinha([ruas[0]], [{ pos: 'UTG', ip: false, papelFlop: 'AGRESSOR', agente: true }, { pos: 'CO', ip: true, papelFlop: 'DEFENSOR', agente: false }], true, true);
check('multiway: o agente aposta, o outro que segue pagou', obMW[0][0].obs[0].acao === 'BET' && obMW[1][0].obs[0].acao === 'CALL' && obMW[1][0].obs[0].ctx.mw === true);
// Quem pagou leva o tamanho que pagou: você (BTN, IP) aposta 5,85 no flop de 6 e o BB paga; no turn o BB checa, você aposta 13,5 em 17,7 e ele paga.
const ruasPaga = [
  { rua: 'FLOP', acao: 'PFC_Check', bet: '', pote: 6, nivel: 5.85, seguinte: { potType: 'SRP', papel: 'AGRESSOR' } },
  { rua: 'TURN', acao: 'FC_Check', bet: '', pote: 17.7, nivel: 13.5, seguinte: { potType: 'SRP', papel: 'AGRESSOR' } },
  { rua: 'RIVER', acao: 'TC_Check', bet: '', pote: 44.7, seguinte: null }
];
const obPaga = RP.observacoesDaLinha(ruasPaga, [{ pos: 'BB', ip: false, papelFlop: 'DEFENSOR', agente: true }], true, false)[0];
const callFlop = obPaga[0].obs.find(o => o.acao === 'CALL'), callTurn = obPaga[1].obs.find(o => o.acao === 'CALL');
check('flop: checou e pagou 97,5% do pote', obPaga[0].obs[0].acao === 'CHECK' && callFlop && Math.abs(callFlop.enfrentou - 0.975) < 1e-9 && callFlop.ctx.seq === 'BET', obPaga[0]);
check('turn: checou e pagou 76% do pote', obPaga[1].obs[0].acao === 'CHECK' && callTurn && Math.abs(callTurn.enfrentou - 13.5 / 17.7) < 1e-9, obPaga[1]);
// Pagar aposta grande tira mais ar do range do que pagar aposta pequena.
RP.carregarCalibracao(null, null);
const ctxDef = { rua: 'FLOP', papel: 'DEFENSOR', pos: 'OPP', seq: 'BET', mw: false };
const razao = (enf) => RP.verossimilhanca({ acao: 'CALL', ctx: ctxDef, enfrentou: enf }, 'MEDIO') / RP.verossimilhanca({ acao: 'CALL', ctx: ctxDef, enfrentou: enf }, 'AR+BD');
check('pagar 100% do pote separa médio de ar mais que pagar 20%', razao(1) > razao(0.2), [razao(1), razao(0.2)]);
// Você OOP agiu primeiro (No_Action), passou, ele apostou 75% e você pagou: a Bet Vilão da rua fica vazia, o tamanho
// sai do que fechou a rua (antes virava aposta pequena).
const obCheckBet = RP.observacoesDaLinha([{ rua: 'FLOP', acao: 'No_Action', bet: '', pote: 6, nivel: 4.5, seguinte: { potType: 'SRP', papel: 'DEFENSOR' } }],
  [{ pos: 'BTN', ip: true, papelFlop: 'AGRESSOR', agente: true }], false, false)[0];
check('check, ele aposta 75% e você paga: a aposta dele é grande', obCheckBet[0].obs.length === 1 && obCheckBet[0].obs[0].acao === 'BET' && Math.abs(obCheckBet[0].obs[0].tam - 0.75) < 1e-9, obCheckBet[0]);
const obCheckBetSemPote = RP.observacoesDaLinha([{ rua: 'FLOP', acao: 'No_Action', bet: '', pote: 6, nivel: 0, seguinte: { potType: 'SRP', papel: 'DEFENSOR' } }],
  [{ pos: 'BTN', ip: true, papelFlop: 'AGRESSOR', agente: true }], false, false)[0];
check('sem o tamanho (pote digitado sem crescer): qualquer aposta, não aposta pequena', obCheckBetSemPote[0].obs[0].tam == null, obCheckBetSemPote[0]);
const obRaise = RP.observacoesDaLinha([{ rua: 'FLOP', acao: 'PFC_3bet', bet: 6, heroBet: 2, pote: 6, seguinte: null }], [{ pos: 'BB', ip: false, papelFlop: 'DEFENSOR', agente: true }], true, false)[0];
check('check-raise leva a sua aposta como o tamanho enfrentado', obRaise[0].obs.some(o => o.acao === 'RAISE' && Math.abs(o.enfrentou - 2 / 6) < 1e-9), obRaise[0]);

// ---- 6. Estreitamento com o avaliador real: aposta grande no river concentra o range em mão forte
const boardR = cs('Kh 7c 2h 4s 9d');
const range = [cs('7s 7d'), cs('Qh Jh'), cs('Kc Qc'), cs('5d 3s'), cs('9s 8s')].map(cards => ({ cards, w: 1 }));
const classeDe = (cards, board) => RP.classeDaForca(GTO.evaluateExactStrength(cards, board));
const est = RP.estreitar(range, [{ board: boardR, obs: [{ acao: 'BET', tam: 1, ctx: ctxR }] }], classeDe);
const peso = (i) => est[i].w / est.reduce((s, x) => s + x.w, 0);
check('set de 7 ganha peso contra o par médio com aposta de pote', peso(0) > peso(4), est.map(x => x.w));
check('estreitar não altera a entrada', range.every(x => x.w === 1));

// ---- 7. Leitura do radar com equity real: você TPTK em K♥7♣2♥ contra set, flush draw, top pair pior e ar
const hero = cs('As Kd'), board = cs('Kh 7c 2h');
const vil = [cs('7s 7d'), cs('Qh Jh'), cs('Kc Qc'), cs('5d 3s')].map(cards => ({ cards, weight: 1 }));
const sd = await showdownLoop(hero, board, vil, { porCombo: true });
const heroScore = eval7Fast([...hero, ...board]);
const ctxCont = { rua: 'FLOP', papel: 'AGRESSOR', pos: 'IP', seq: 'BET', mw: false };
const combos = vil.map((v, i) => {
  const rot = GTO.evaluateExactStrength(v.cards, board);
  const p = RP.probAcoes(RP.classeDaForca(rot), ctxCont);
  return { cards: v.cards, w: 1, eq: sd.porCombo[i], rotulo: rot, score: eval7Fast([...v.cards, ...board]), cont: p.CALL + p.RAISE + p.ALLIN };
});
const lr = RP.lerRadar([{ combos }], { rotulo: GTO.evaluateExactStrength(hero, board), score: heroScore });
const nomes = (l) => l.map(x => x.nome);
check('ameaças: set e flush draw', nomes(lr.ameacas).includes('Set') && nomes(lr.ameacas).some(n => /Flush Draw/.test(n)), lr.ameacas);
check('alvo: top pair com kicker pior, eq alta', lr.alvos.some(x => x.nome === 'Top Pair · kicker pior' && x.eq > 0.8), lr.alvos);
check('ar larga a mão', lr.desiste.fatia > 0.2, lr.desiste);
check('fatias somam 1 no heads-up', Math.abs(lr.ameacas.concat(lr.alvos, lr.flip).reduce((s, x) => s + x.fatia, 0) + lr.desiste.fatia - 1) < 1e-9);
const _nf = await showdownLoop(cs('Ac 6c'), cs('Tc 7c 4h Jc'), [{ cards: cs('Kc 2d'), weight: 1 }], { porCombo: true });
check('nut flush: flush draw do vilão está morto (sua eq > 97%, não vira ameaça)', _nf.porCombo[0] > 0.97, _nf.porCombo);

// ---- 8. Próxima carta: set num board com dois de copas contra flush draw → as copas são as cartas ruins
const pc = RP.proximasCartas(cs('7s 7d'), cs('Kh 7c 2h'), [{ combos: [{ cards: cs('Qh Jh'), w: 1 }] }], eval7Fast, globalThis._FULL_DECK_52);
check('cartas ruins = as copas que fecham o flush', pc.ruins.length > 0 && pc.ruins.every(x => x.carta.suit === '♥'), pc.ruins.map(x => x.carta));

// ---- 9. Nome da mão no vocabulário de 22/10/2026: par abaixo do topo não é "Ar"
for (const [rot, nome] of [['2nd Pair', 'Par Médio'], ['2nd Pair (OK) (BDFD)', 'Par Médio'], ['2nd PP-Hi', 'Par Médio'],
  ['Two Pair (2nd PP-Lo + Board)', 'Par Médio'], ['2nd Pair + Board Pair (OK)', 'Par Médio'], ['3rd Pair', 'Par Baixo'],
  ['4th PP-Lo (FD)', 'Par Baixo'], ['5th Pair', 'Par Baixo'], ['Underpair-Hi', 'Underpair'], ['Two Pair (Underpair-Lo + Board)', 'Underpair'],
  ['TPGK', 'Top Pair'], ['OVP+', 'Overpair'], ['Top & Bot Two Pair', 'Dois Pares'], ['K-High (BDSD)', 'Ar'], ['Ace-High', 'Ás alto']]) {
  check(`nome: ${rot} -> ${nome}`, RP.nomeDaMao(rot) === nome, RP.nomeDaMao(rot));
}
const _b987 = cs('9h 8h 7c');
check('82 em 9-8-7 é par (o print saía "Ar")', RP.nomeDaMao(GTO.evaluateExactStrength(cs('8c 2c'), _b987)) === 'Par Médio', GTO.evaluateExactStrength(cs('8c 2c'), _b987));

// ---- 10. Te batem: só mão feita na sua frente agora, uma entrada por mão, pela fatia do range
{
  const h = cs('As Kd'), b = cs('Kh 8c 4d');
  const hs = eval7Fast([...h, ...b]);
  const rng = ['8s 8d', '8h 8d', '4s 4c', 'Ac Ah', 'Ks 8s', 'Kc 4c', 'Qh Jh', '9s 7s', 'Kc Qc', '6d 5d']
    .map(t => { const cards = cs(t); return { cards, w: 1, rotulo: GTO.evaluateExactStrength(cards, b), score: eval7Fast([...cards, ...b]) }; });
  const tb = RP.teBatem([{ combos: rng }], hs);
  const maos = tb.maos.map(m => m.mao);
  check('te batem: sets, overpair e dois pares', ['88', '44', 'AA', 'K8s', 'K4s'].every(m => maos.includes(m)), maos);
  check('te batem: draw e mão pior ficam fora', !maos.some(m => ['QJs', '97s', 'KQs', '65s'].includes(m)), maos);
  check('te batem: os dois 88 viram uma entrada só', maos.filter(m => m === '88').length === 1 && tb.maos.find(m => m.mao === '88').combos === 2, tb.maos);
  check('te batem: 88 (2 combos) vem antes de 44 (1)', maos.indexOf('88') < maos.indexOf('44'), maos);
  check('te batem: fatia = 6 de 10 combos', Math.abs(tb.fatia - 0.6) < 1e-9, tb.fatia);
  check('te batem: nome pela mesa', tb.maos.find(m => m.mao === '88').nome === 'Set' && tb.maos.find(m => m.mao === 'AA').nome === 'Overpair', tb.maos);
  // Flush: só o combo do naipe bate, então a entrada é o combo, não a mão
  const bf = cs('Kh 8h 4h'), hf = cs('As Ad');
  const rf = ['Qh Jh', 'Qs Js'].map(t => { const cards = cs(t); return { cards, w: 1, rotulo: GTO.evaluateExactStrength(cards, bf), score: eval7Fast([...cards, ...bf]) }; });
  const tf = RP.teBatem([{ combos: rf }], eval7Fast([...hf, ...bf]));
  check('te batem: flush vem pelo naipe (Q♥J♥), o QJs de espadas não', tf.maos.length === 1 && tf.maos[0].mao === 'Q♥J♥', tf.maos);
  check('te batem: ninguém na frente = lista vazia', RP.teBatem([{ combos: rng.filter(c => c.score < hs) }], hs).maos.length === 0);
}

// ---- 11. Shove pós-flop grande (>= 85% do pote) polariza para MONSTRO/FORTE/+DRAW e corta pares fracos/ar
{
  const ctxBet = { rua: 'FLOP', papel: 'DEFENSOR', pos: 'IP', seq: 'BET', mw: false };
  const vFracoCurto = RP.verossimilhanca({ acao: 'ALLIN', tam: 0.50, ctx: ctxBet, enfrentou: 0.34 }, 'FRACO');
  const vFracoOver  = RP.verossimilhanca({ acao: 'ALLIN', tam: 1.60, ctx: ctxBet, enfrentou: 0.34 }, 'FRACO');
  const vMonstroOver = RP.verossimilhanca({ acao: 'ALLIN', tam: 1.60, ctx: ctxBet, enfrentou: 0.34 }, 'MONSTRO');
  const vDrawOver    = RP.verossimilhanca({ acao: 'ALLIN', tam: 1.60, ctx: ctxBet, enfrentou: 0.34 }, 'FRACO+DRAW');
  check('shove 1.6x pot derruba verossimilhança de FRACO (55-99) abaixo do shove curto', vFracoOver < vFracoCurto * 0.5 && vFracoOver < 0.02, { vFracoCurto, vFracoOver });
  check('shove 1.6x pot preserva MONSTRO e FRACO+DRAW (semi-blefe FD/OESD)', vMonstroOver > 0.15 && vDrawOver >= vFracoCurto, { vMonstroOver, vDrawOver });
}

console.log(`\nrange-postflop: ${pass} passaram, ${fail} falharam`);
if (fail) process.exit(1);
