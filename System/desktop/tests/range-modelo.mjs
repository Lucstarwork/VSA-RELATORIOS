// Modelo aprendido do range do vilão (public/range-modelo.js) e a ligação com o range-postflop.js e o transform.js.
// Roda: node tests/range-modelo.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const RangeModelo = require('../public/range-modelo.js');
const RP = require('../public/range-postflop.js');
const MaoBoard = require('../public/mao-board.js');
const { eval7Fast } = require('../public/showdown.js');
const { construirDB } = require('../server/transform.js');

let pass = 0, fail = 0;
const check = (nome, ok, extra) => { if (ok) pass++; else { fail++; console.error('FALHOU:', nome, extra !== undefined ? '→ ' + JSON.stringify(extra) : ''); } };
const NAIPES = ['♠', '♥', '♣', '♦'];
const app = (txt) => MaoBoard.parseCartas(txt).map(c => ({ val: c.r, suit: NAIPES[c.s] }));
const cmp = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; };

// ---- 1. Percentil da mão feita: a mesma ordem do avaliador exato do mao-board, empate conta meio
for (const txt of ['Ke9o8p', 'Ac6c9c2p', 'AeKoJp7c2e']) {
  const board = app(txt);
  const tab = RangeModelo.tabelaPercentil(board, eval7Fast);
  const fora = new Set(board.map(c => c.val + c.suit));
  const vivas = [];
  for (let v = 2; v <= 14; v++) for (const s of NAIPES) if (!fora.has(v + s)) vivas.push({ val: v, suit: s });
  check(`${txt}: uma entrada por mão possível`, tab.length === vivas.length * (vivas.length - 1) / 2, tab.length);
  const forca = (h) => MaoBoard.melhor([...h, ...board].map(MaoBoard.norm));
  const todas = [];
  for (let i = 0; i < vivas.length; i++) for (let j = i + 1; j < vivas.length; j++) todas.push([vivas[i], vivas[j]]);
  let erros = 0;
  for (let k = 0; k < todas.length; k += 37) {
    const h = todas[k], fh = forca(h);
    let abaixo = 0, empate = 0;
    for (const o of todas) { const c = cmp(forca(o), fh); if (c < 0) abaixo++; else if (c === 0) empate++; }
    const esperado = (abaixo + empate / 2) / todas.length;
    if (Math.abs(RangeModelo.percentil(tab, eval7Fast([...h, ...board])) - esperado) > 1e-9) erros++;
  }
  check(`${txt}: percentil igual à força bruta (eval7Fast x mao-board)`, erros === 0, erros);
}
const tabK = RangeModelo.tabelaPercentil(app('Ke9o8p'), eval7Fast);
check('nuts no topo (set de K em K-9-8), ar no fundo', RangeModelo.percentil(tabK, eval7Fast(app('KcKoKe9o8p'))) > 0.99 && RangeModelo.percentil(tabK, eval7Fast(app('3c2oKe9o8p'))) < 0.1);

// ---- 2. Features: a mão inteira acrescenta percentil e draw; só a classe fica no que a classe diz
const ctxI = { rua: 'FLOP', papel: 'AGRESSOR', pos: 'IP', seq: 'CHECK', mw: false };
const soClasse = RangeModelo.features('MEDIO+DRAW', ctxI).map(f => f[0]);
const inteira = RangeModelo.features({ classe: 'MEDIO+DRAW', pct: 0.62, draws: { fd: { tier: 'High', cartas: 2 }, outsSeq: 1, bdfd: false, bdsd: 0 } }, ctxI).map(f => f[0]);
check('só a classe: sem percentil nem draw por inteiro', !soClasse.some(n => /^(pct|fd=|sd=)/.test(n)));
check('mão inteira: faixa do percentil, flush draw alto e gutshot', ['pctbin=6|CHECK', 'fd=High|CHECK', 'sd=GS|CHECK'].every(n => inteira.includes(n)), inteira);
check('o contexto entra do grosso ao fino', ['seq=CHECK', 'papel=AGRESSOR|CHECK', 'pos=IP|AGRESSOR|CHECK', 'rua=FLOP|CHECK', 'ctx=FLOP|AGRESSOR|IP|CHECK'].every(n => soClasse.includes(n)));

// ---- 3. Treino: aprende o que o banco mostra, é determinístico e respeita a máscara contra all-in
// Iniciativa: monstro aposta grande, ar passa; muitos nós de cada.
const decisoes = [];
for (let i = 0; i < 24; i++) {
  decisoes.push({ no: 'n' + i, ctx: ctxI, classe: 'MONSTRO', mao: { classe: 'MONSTRO', pct: 0.97 }, freqs: { BET_G: 0.85, CHECK: 0.15 } });
  decisoes.push({ no: 'n' + i, ctx: ctxI, classe: 'AR', mao: { classe: 'AR', pct: 0.08 }, freqs: { CHECK: 0.8, BET_P: 0.2 } });
}
// Resposta contra all-in: só CALL ou FOLD.
const ctxAllin = { rua: 'RIVER', papel: 'DEFENSOR', pos: 'OPP', seq: 'ALLIN', mw: false };
for (let i = 0; i < 10; i++) decisoes.push({ no: 'a' + i, ctx: ctxAllin, classe: 'FORTE', mao: { classe: 'FORTE', pct: 0.8 }, freqs: { CALL: 0.7, FOLD: 0.3 } });
const m1 = RangeModelo.montar(decisoes, null), m2 = RangeModelo.montar(decisoes, null);
check('determinístico: o mesmo banco dá o mesmo modelo', JSON.stringify(m1) === JSON.stringify(m2));
check('treino conta decisões e nós', m1.treino.decisoes === decisoes.length && m1.treino.nos === 34, m1.treino);
const pMon = RangeModelo.prever(m1, { classe: 'MONSTRO', pct: 0.97 }, ctxI), pAr = RangeModelo.prever(m1, { classe: 'AR', pct: 0.08 }, ctxI);
check('monstro aposta grande, ar passa', pMon[2] > 0.6 && pAr[0] > 0.6, [pMon, pAr]);
check('previsão soma 1', Math.abs(pMon.reduce((s, x) => s + x, 0) - 1) < 1e-12);
const pAllin = RangeModelo.prever(m1, { classe: 'FORTE', pct: 0.8 }, ctxAllin);
check('contra all-in não existe raise', pAllin[1] === 0 && pAllin[0] > 0.55, pAllin);
// Um nó de 24 mãos de ar vale um nó: não manda no contexto.
const umNo = [];
for (let i = 0; i < 24; i++) umNo.push({ no: 'só um', ctx: ctxI, classe: 'AR', mao: { classe: 'AR', pct: 0.05 + i * 0.001 }, freqs: { BET_P: 1 } });
const mUm = RangeModelo.montar(umNo, null);
check('um nó de 24 mãos pesa 1: o L2 segura (aposta < 80%)', RangeModelo.prever(mUm, 'AR', ctxI)[1] < 0.8, RangeModelo.prever(mUm, 'AR', ctxI));
// A tabela-base entra como amostra agregada.
const base = { v: 2, ctx: { 'FLOP|AGRESSOR|IP|CHECK|HU': { AR: [40, 36, 4, 0, 0, 0, 0, 0] } } };
const mBase = RangeModelo.montar([], base);
check('só com a base: ar passa ~90%', Math.abs(RangeModelo.prever(mBase, 'AR', ctxI)[0] - 0.9) < 0.08, RangeModelo.prever(mBase, 'AR', ctxI));
check('modelo válido / inválido', RangeModelo.valido(m1) && !RangeModelo.valido({ v: 99 }) && !RangeModelo.valido(null));

// ---- 4. range-postflop: com modelo, a chance sai dele; sem, da tabela; tamanho enfrentado desloca igual nos dois
RP.carregarCalibracao(null, null);
const tabela = RP.probAcoes('AR', ctxI);
check('carregarModelo devolve o resumo do treino', RP.carregarModelo(m1).decisoes === decisoes.length && RP.modeloCarregado());
const doModelo = RP.probAcoes({ classe: 'AR', pct: 0.08 }, ctxI);
check('com modelo, o ar passa como o banco mostrou (não como a referência)', doModelo.CHECK > 0.6 && Math.abs(doModelo.CHECK - tabela.CHECK) > 0.05, [doModelo, tabela]);
check('texto da classe também serve (sem percentil)', RP.probAcoes('AR', ctxI).CHECK > 0.5);
const respostas = [];
for (let i = 0; i < 16; i++) respostas.push({ no: 'r' + i, ctx: { rua: 'FLOP', papel: 'DEFENSOR', pos: 'OPP', seq: 'BET', mw: false }, classe: 'MEDIO', mao: { classe: 'MEDIO', pct: 0.6 }, freqs: { CALL: 0.6, FOLD: 0.4 } });
RP.carregarModelo(RangeModelo.montar(respostas, null));
const ctxR = { rua: 'FLOP', papel: 'DEFENSOR', pos: 'OPP', seq: 'BET', mw: false };
const cont = (p) => p.CALL + p.RAISE + p.ALLIN;
const c20 = cont(RP.probAcoes({ classe: 'MEDIO', pct: 0.6 }, ctxR, 0.2)), c33 = cont(RP.probAcoes({ classe: 'MEDIO', pct: 0.6 }, ctxR, 0.33)), c100 = cont(RP.probAcoes({ classe: 'MEDIO', pct: 0.6 }, ctxR, 1));
check('modelo: contra aposta maior continua menos (20% > 33% > pote)', c20 > c33 && c33 > c100, [c20, c33, c100]);
check('verossimilhança aceita a mão inteira', RP.verossimilhanca({ acao: 'CALL', ctx: ctxR, enfrentou: 0.33 }, { classe: 'MEDIO', pct: 0.6 }) === RP.probAcoes({ classe: 'MEDIO', pct: 0.6 }, ctxR, 0.33).CALL);
RP.carregarModelo(null);
check('sem modelo volta à tabela', !RP.modeloCarregado() && RP.probAcoes('AR', ctxI).CHECK === tabela.CHECK);

// ---- 5. transform: o DB sai com o modelo treinado nas decisões com as cartas da coluna Board
const F_SRP = ['Stack_Bucket', 'Position_vs_Agg', 'Agg_Def', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Flop_Action_Seq',
  'Bet_Raise_Category', 'Recommended_Action', 'Frequency', 'Sizing', 'Format', 'Villains', 'Board'];
const linha = (board, mao, acao, freq, sizing) => [25, 'IP', 'AGRESSOR', '', mao, '', 'BB', 'PFC_Check', 'N/A', acao, freq, sizing, 'CHIP / EV', '-', board];
const rows = [F_SRP];
for (const b of ['Ke7o2p', 'Qe8o3p', 'Je6o2c', 'Ae9c4o']) {
  rows.push(linha(b, 'Ac10c', 'Bet', 0.7, '0.33'), linha(b, 'Ac10c', 'Check', 0.3, '-'));
  rows.push(linha(b, '6c5c', 'Check', 0.9, '-'), linha(b, '6c5c', 'Bet', 0.1, '0.33'));
}
const db = construirDB({ F_SRP: rows }, 'POST');
check('DB traz MODELO_RANGE válido', RangeModelo.valido(db.MODELO_RANGE), db.MODELO_RANGE && db.MODELO_RANGE.treino);
check('treino com as 8 decisões em 4 nós (+ a tabela-base)', db.MODELO_RANGE.treino.decisoes === 8 && db.MODELO_RANGE.treino.nos === 4 && db.MODELO_RANGE.treino.nosBase > 0, db.MODELO_RANGE.treino);
check('features do percentil vieram das cartas', db.MODELO_RANGE.regimes.I.nomes.some(n => n.startsWith('pctbin=')));
check('modelo do DB atravessa o JSON (vai no /api/db)', RangeModelo.valido(JSON.parse(JSON.stringify(db.MODELO_RANGE))));

console.log(`\nrange-modelo: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
