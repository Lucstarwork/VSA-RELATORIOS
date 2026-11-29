// Testes do motor pré-flop (preflop-engine.js). Roda: node tests/preflop-engine.mjs
// Fixture: tests/fixtures/preflop-db-mini.json — recorte do DB com os nós usados aqui.
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const PE = require('../public/preflop-engine.js');
const FloorNet = require('../public/floor-net.js');
const TAB = require('../public/preflop-equity-169.js');
const I = PE._interno;

let pass = 0, fail = 0;
function check(nome, cond, extra) {
  if (cond) pass++;
  else { fail++; console.error('FALHOU:', nome, extra !== undefined ? '→ ' + JSON.stringify(extra) : ''); }
}
const perto = (a, b, tol) => Math.abs(a - b) <= tol;

// ---- fixture → formato do DB (ABSURDA com { type, freq }) ----
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'preflop-db-mini.json'), 'utf8'));
const TIPOS = { R: 'RAISE', A: 'ALL-IN', L: 'LIMP', C: 'CALL', F: 'FOLD' };
const db = { ABSURDA: {} };
for (const [k, lista] of Object.entries(fx.ABSURDA)) db.ABSURDA['PREFLOP_' + k] = lista.map(([t, f]) => ({ type: TIPOS[t], freq: f }));

const S = { s: '♠', h: '♥', c: '♣', d: '♦' };
const RV = { A: 14, K: 13, Q: 12, J: 11, T: 10 };
const c = (x) => ({ val: RV[x[0]] || +x[0], suit: S[x[1]] });
const H = (a, b) => [c(a), c(b)];
const idx = (m) => I.IDX.get(m);

// ============ 1. Tabela 169x169 ============
check('tabela tem 169 classes', TAB.CLASSES.length === 169 && TAB.EQ.length === 169 * 169);
let simetrica = true;
for (let i = 0; i < 169 && simetrica; i++) for (let j = 0; j < 169; j++) if (TAB.EQ[i * 169 + j] + TAB.EQ[j * 169 + i] !== 10000) { simetrica = false; break; }
check('eq[i][j] + eq[j][i] = 100%', simetrica);
check('diagonal = 50%', TAB.EQ[idx('AKo') * 169 + idx('AKo')] === 5000);
check('AA vs KK = 81,95% (enumeração exata)', perto(TAB.EQ[idx('AA') * 169 + idx('KK')] / 100, 81.95, 0.25));
check('AKs vs QQ = 46,05%', perto(TAB.EQ[idx('AKs') * 169 + idx('QQ')] / 100, 46.05, 0.3));
check('76s vs AKo = 41,57%', perto(TAB.EQ[idx('76s') * 169 + idx('AKo')] / 100, 41.57, 0.3));

// ============ 2. Mãos e blockers ============
check('classe de AsKs = AKs', PE.classeDe(c('As'), c('Ks')) === 'AKs');
check('classe de Th9d = T9o', PE.classeDe(c('Th'), c('9d')) === 'T9o');
check('normMao do DB: A10s → ATs, 1010 → TT, 109s → T9s', PE.normMao('A10s') === 'ATs' && PE.normMao('1010') === 'TT' && PE.normMao('109s') === 'T9s');
const compAKs = I.compatHero(H('As', 'Ks'));
check('blockers de AsKs: sobram 3 AA, 3 KK, 3 AKs, 6 AKo', compAKs[idx('AA')] === 3 && compAKs[idx('KK')] === 3 && compAKs[idx('AKs')] === 3 && compAKs[idx('AKo')] === 6);
const soKK = new Float32Array(169); soKK[idx('KK')] = 1;
check('equity AA vs {KK} com blockers = tabela', perto(I.eqClasse(idx('AA'), soKK, I.compatHero(H('As', 'Ah'))), 0.8195, 0.003));

// ============ 3. Sem DB: modelos seguram a análise ============
const semDb = PE.analisar({ acao: 'vs_Raise', heroPos: 'BB', vilaoPos: 'BTN', qtd: 1, stack: 25, betVilao: 2, betCat: 'Open - Padrão', cartas: H('Ks', '9h') });
check('sem DB indexado: análise existe (modelo)', !!semDb && semDb.forca.tier >= 1 && semDb.forca.tier <= 8 && semDb.spot.viloes[0].fonte === 'modelo');

// ============ 4. Índice ============
const n = PE.indexarDB(db);
check('indexou as mãos da fixture', n > 10000 && PE.indexado(), n);
const pc = I.parseChave('PREFLOP_60_SB_A10s_vs_Raise_and_3Bet_CO_2_Médio');
check('parseChave: ação com "_" e mão com 10', pc && pc.acao === 'vs_Raise_and_3Bet' && pc.mao === 'ATs' && pc.pfr === 'CO' && pc.qtd === '2' && pc.cat === 'Médio', pc);
const exato = I.lerNo('Unopened|UTG|-|0|', 40);
const interp = I.lerNo('Unopened|UTG|-|0|', 42);
const viz = I.lerNo('Unopened|UTG|-|0|', 500);
check('lerNo: stack exato', exato && exato.fonte === 'exato');
check('lerNo: interpola entre 40 e 45', interp && interp.fonte === 'interp' && interp.s1 === 40 && interp.s2 === 45);
check('lerNo: fora da faixa usa o vizinho', viz && viz.fonte === 'vizinho');

// ============ 5. Ranges dos vilões ============
const utgOpen = I.rangeRFI('UTG', 40, [0]);
check('open do UTG 40bb vem do solver (~18%)', utgOpen.fonte === 'solver' && perto(I.largura(utgOpen.w), 0.18, 0.02), I.largura(utgOpen.w));
const shove16 = I.rangeShove('UTG', 16);
check('UTG não shova 16bb no solver → push do stack menor com shove', /^push 1[2-5]bb$/.test(shove16.fonte), shove16.fonte);
const limpRec = PE.analisar({ acao: 'vs_Limp', heroPos: 'BTN', vilaoPos: 'HJ', qtd: 1, stack: 30, cartas: H('Ks', 'Th') });
check('limper fora do SB = modelo recreativo largo (35-55%)', limpRec.spot.viloes[0].fonte.startsWith('modelo') && limpRec.spot.viloes[0].largura > 0.35 && limpRec.spot.viloes[0].largura < 0.55);

// ============ 6. Força no spot (rótulos canônicos) ============
const an = (ctx) => PE.analisar(ctx);
const rfi = (pos, st, a, b) => an({ acao: 'Unopened', heroPos: pos, stack: st, cartas: H(a, b) });
check('UTG 40bb AA = ROCKET', rfi('UTG', 40, 'As', 'Ah').forca.tier === 1);
check('UTG 40bb 72o = LIXO', rfi('UTG', 40, '7s', '2h').forca.tier === 8);
const a5o = rfi('BTN', 10, 'As', '5h');
check('BTN 10bb A5o: joga (não é lixo) e o default é shove +EV', a5o.forca.tier <= 6 && a5o.fe && a5o.fe.jam && a5o.fe.ev > 0, { tier: a5o.forca.tier, fe: a5o.fe && a5o.fe.ev });
const bbK9o = an({ acao: 'vs_Raise', heroPos: 'BB', vilaoPos: 'BTN', qtd: 1, stack: 25, betVilao: 2, betCat: 'Open - Padrão', cartas: H('Ks', '9h') });
check('BB vs BTN 25bb K9o = defende (SÓLIDA/JOGÁVEL), região CONTINUA', [5, 6].includes(bbK9o.forca.tier) && bbK9o.forca.regiao === 'CONTINUA', bbK9o.forca);
const bb99 = an({ acao: 'vs_Raise', heroPos: 'BB', vilaoPos: 'BTN', qtd: 1, stack: 25, betVilao: 2, betCat: 'Open - Padrão', cartas: H('9s', '9h') });
check('BB vs BTN 25bb 99 = MONSTRO (equity 63% segura o rótulo abaixo de ROCKET)', bb99.forca.tier === 2, bb99.forca.tier);
const k8o = an({ acao: 'vs_All-in', heroPos: 'BB', vilaoPos: 'BTN', qtd: 1, stack: 13, betVilao: 13, betCat: 'All-in Total', cartas: H('Ks', '8h') });
check('K8o vs shove do BTN 13bb: MARGINAL e veredito FOLD (EQ < preço)', k8o.forca.tier === 7 && k8o.veredito.paga === false, { t: k8o.forca.tier, v: k8o.veredito });
const ajo = an({ acao: 'vs_All-in', heroPos: 'BB', vilaoPos: 'UTG', qtd: 1, stack: 10, betVilao: 10, betCat: 'All-in Total', cartas: H('As', 'Jh') });
check('AJo vs shove do UTG 10bb: CALL com EV > 0', ajo.veredito.paga === true && ajo.veredito.evCall > 0, ajo.veredito);
check('AJo vs shove: pot odds 41,7% (9 pra ganhar 12,6)', perto(ajo.veredito.req, 9 / 21.6, 0.002));
check('RFI com nó do solver: fonte solver', rfi('CO', 40, 'As', 'Jh').forca.fonte === 'solver');

// ============ 7. Fold equity ============
const aaUtg = rfi('UTG', 40, 'As', 'Ah'), lixoUtg = rfi('UTG', 40, '7s', '2h');
check('FE do open: 7 oponentes atrás', aaUtg.fe.porOponente.length === 7);
check('blockers: open com AA folda mais que com 72o', aaUtg.fe.fe > lixoUtg.fe.fe, [aaUtg.fe.fe, lixoUtg.fe.fe]);
check('breakeven = risco / (risco + pote)', perto(aaUtg.fe.breakeven, 2 / (2 + aaUtg.pote.pot), 1e-9));
check('RFI: equity mostrada é a de quando pagam o open', aaUtg.equity.quandoPago === true && aaUtg.equity.valor > 0.78);
const vs3 = an({ acao: 'vs_3Bet', heroPos: 'CO', vilaoPos: 'BTN', qtd: 1, stack: 60, betVilao: 7.35, betCat: 'Médio', cartas: H('As', 'Qh') });
check('vs 3bet: só o 3bettor responde (ninguém atrás)', vs3.fe && vs3.fe.porOponente.length === 1 && vs3.fe.porOponente[0].pos === 'BTN', vs3.fe && vs3.fe.porOponente);
const feJam = PE.feDaAcao(bbK9o, { nivel: 25, jam: true });
check('feDaAcao: jam devolve EV', feJam && feJam.jam && isFinite(feJam.ev));

// ============ 8. All-in multiway ============
const hu = an({ acao: 'vs_All-in', heroPos: 'BB', vilaoPos: 'UTG', qtd: 1, stack: 15, betVilao: 15, betCat: 'All-in Total', cartas: H('As', '9h') });
const mw = an({ acao: 'vs_All-in', heroPos: 'BB', vilaoPos: 'UTG', qtd: 2, stack: 15, betVilao: 15, betCat: 'All-in Total', cartas: H('As', '9h'), ignorarNoHero: true });
check('shove + caller: range que continua encolhe muito vs heads-up', mw.forca.continua < hu.forca.continua * 0.6, [hu.forca.continua, mw.forca.continua]);
check('multiway: equity marcada como multi (Monte Carlo no app)', mw.equity.multi === true);
PE.atualizarEquity(mw, 0.2);
check('atualizarEquity refaz o veredito', mw.equity.mc === true && mw.veredito.eq === 0.2);

// ============ 8a. All-in de quem tem menos que você (Mira, 18/11/2026) ============
// O BTN tinha 10bb e empurrou; você tem 20 no BB. O range é o push de 10bb dele (mais largo que o de 20bb) e o call é
// de 9, não dos seus 20. A Mira manda a aposta real e a categoria All-in Total, mesmo com a aposta menor que o seu stack.
{
  const ctx = (bet, extra) => Object.assign({ acao: 'vs_All-in', heroPos: 'BB', vilaoPos: 'BTN', qtd: 1, stack: 20, betVilao: bet, betCat: 'All-in Total', cartas: H('Ks', '8h') }, extra);
  const curto = an(ctx(10)), cheio = an(ctx(20));
  check('shove de 10 contra os seus 20: o range é o push de 10bb do BTN', perto(I.largura(curto.spot.viloes[0].w), I.largura(I.rangeShove('BTN', 10).w), 1e-6), I.largura(curto.spot.viloes[0].w));
  check('shove de 20 contra os seus 20: o push de 20bb (o vs All-in à mão não muda)', perto(I.largura(cheio.spot.viloes[0].w), I.largura(I.rangeShove('BTN', 20).w), 1e-6));
  check('o push de 10bb é mais largo que o de 20bb', I.largura(curto.spot.viloes[0].w) > I.largura(cheio.spot.viloes[0].w), [I.largura(curto.spot.viloes[0].w), I.largura(cheio.spot.viloes[0].w)]);
  check('o call é de 9 (o shove dele menos o seu BB), não dos seus 20', curto.pote.paraPagar === 9, curto.pote);
  const vs3 = an({ acao: 'vs_3Bet', heroPos: 'CO', vilaoPos: 'BTN', qtd: 1, stack: 20, betVilao: 10, heroBet: 2.2, betCat: 'All-in Total', cartas: H('As', 'Qh') });
  check('3-bet all-in de quem tem menos: é jam, sem fold equity (contra all-in só call ou fold)', vs3.spot.viloes[0].jam === true && vs3.fe === null && vs3.veredito && vs3.veredito.allin === true, { jam: vs3.spot.viloes[0].jam, fe: vs3.fe });
  const vs3alto = an({ acao: 'vs_3Bet', heroPos: 'CO', vilaoPos: 'BTN', qtd: 1, stack: 20, betVilao: 10, heroBet: 2.2, betCat: 'Alto', cartas: H('As', 'Qh') });
  check('o mesmo 3-bet de 10 sem ser all-in segue 3-bet normal (sem jam)', !vs3alto.spot.viloes[0].jam);
}

// ============ 8b. Limp + all-in = open all-in com 2 no pote (Lucas, 24/10/2026) ============
// UTG1 limpa, CO shova 17bb, você decide no BTN/SB/BB. Antes o UTG1 entrava como quem PAGOU o shove ("CO shove 6% +
// UTG call 4%"): equity de 3-way contra um caller apertado e o pote com 2bb dele, e o motor pagava só AA-JJ.
// Fixture tests/fixtures/limp-allin.json (planilha + acervo de 24/10/2026): o iso do CO contra o limp do UTG1 a 14bb e
// os três nós do solver com o Villains UTG1 a 17bb.
{
  const extra = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'limp-allin.json'), 'utf8')).ABSURDA;
  const dbLimp = { ABSURDA: Object.assign({}, db.ABSURDA) };
  for (const [k, lista] of Object.entries(extra)) dbLimp.ABSURDA['PREFLOP_' + k] = lista.map(([t, f]) => ({ type: TIPOS[t], freq: f }));
  PE.indexarDB(dbLimp);
  const ctx = (hero, mao, callers = ['UTG1']) => ({ acao: 'vs_All-in', heroPos: hero, vilaoPos: 'CO', qtd: 2, stack: 17, betVilao: 17, betCat: 'All-in Total', callers, cartas: mao, ignorarNoHero: true });
  const tt = an(ctx('BTN', H('Ts', 'Th')));
  check('o shove do CO é iso sobre o limp do UTG1 (nó vs_Limp), não o open-shove do RFI', tt.spot.viloes[0].papel === 'SHOVE' && /iso sobre o limp do UTG1/.test(tt.spot.viloes[0].fonte), tt.spot.viloes[0].fonte);
  check('o UTG1 é limper que ainda fala depois de você, não caller', tt.spot.viloes[1].papel === 'LIMPER' && tt.spot.viloes[1].pos === 'UTG1' && tt.spot.viloes[1].aindaFala === true);
  check('equity heads-up contra o CO (o limper não pagou nada)', tt.equity.multi === false);
  check('pote: 1.1 + 17 + 1 do limper + blinds 1.5 = 20.6, paga 17', perto(tt.pote.pot, 20.6, 1e-9) && tt.pote.paraPagar === 17, tt.pote);
  check('TT paga (antes: fold com 41% de "equity" de 3-way)', tt.veredito.paga === true, tt.veredito);
  const semMarcar = an(ctx('BTN', H('Ts', 'Th'), []));
  check('sem marcar: ninguém cabe entre o CO e o BTN, então é limper', semMarcar.spot.viloes[1].papel === 'LIMPER' && semMarcar.spot.viloes[1].pos === '?');
  // O call do motor (sem ler o nó do herói) contra o do solver, por combo, nos três nós.
  for (const hero of ['BTN', 'SB', 'BB']) {
    let w = 0, ok = 0;
    for (const classe of I.CLASSES) {
      const lista = extra[`17_${hero}_${classe.replace(/T/g, '10')}_vs_All-in_CO_2_All-in Total`];
      if (!lista) continue;
      const tot = lista.reduce((s, [, f]) => s + f, 0);
      const paga = lista.filter(([t]) => t !== 'F').reduce((s, [, f]) => s + f, 0) / tot;
      const r1 = classe[0], r2 = classe[1], naipe2 = classe.length === 2 || classe[2] === 'o' ? 'h' : 's';
      const a = an(ctx(hero, H(r1 + 's', r2 + naipe2)));
      const cw = I.COMBOS[I.IDX.get(classe)];
      w += cw; ok += cw * (a.veredito.paga ? paga : 1 - paga);
    }
    check(`${hero} vs CO 17bb com o UTG1 limpando: veredito igual ao solver em 98%+ dos combos`, w > 1000 && ok / w >= 0.98, (ok / w).toFixed(4));
  }
  PE.indexarDB(db);
}

// ============ 8c. vs 3-bet com mais gente no pote (Lucas, 26/10/2026) ============
// BTN abre 2,1, SB dá 3-bet all-in de 45bb e o BB paga: o motor via só o SB ("SB 3bet 2%", 58% de equity, CALL +11BB,
// "nada te bate hoje") e o pote contava o BB com o open. Fixture tests/fixtures/vs3bet-callers.json (planilha + acervo de
// 26/10/2026): o nó do herói, o call frio do BB e o 3-bet do SB; e o squeeze do BB a 55bb sobre o open do HJ com o BTN no
// flat. O call do motor (sem ler o nó do herói, equity multiway pelo Monte Carlo do app) contra o do solver, por combo.
{
  const { showdownLoop } = require('../public/showdown.js');
  const extra = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'vs3bet-callers.json'), 'utf8')).ABSURDA;
  const db3 = { ABSURDA: Object.assign({}, db.ABSURDA) };
  for (const [k, lista] of Object.entries(extra)) db3.ABSURDA['PREFLOP_' + k] = lista.map(([t, f]) => ({ type: TIPOS[t], freq: f }));
  PE.indexarDB(db3);
  const ctx45 = (mao, o = {}) => Object.assign({ acao: 'vs_3Bet', heroPos: 'BTN', vilaoPos: 'SB', qtd: 2, stack: 45, betVilao: 45, betCat: 'All-in Total', heroBet: 2.1, callers: ['BB'], cartas: mao }, o);
  const p88 = an(ctx45(H('8c', '8h')));
  const desc = (a) => a.spot.viloes.map(v => `${v.papel} ${v.pos}${v.aindaFala ? ' (fala depois)' : ''} ${v.fonte}`);
  check('o BB que pagou o all-in entra na mão com o call do nó dele', p88.spot.viloes.length === 2 && p88.spot.viloes[1].papel === 'CALLER'
    && p88.spot.viloes[1].pos === 'BB' && !p88.spot.viloes[1].aindaFala && /solver/.test(p88.spot.viloes[1].fonte), desc(p88));
  check('pote do motor: 1,1 + 2,1 + 45 do SB + 45 do BB = 93,2, paga 42,9', perto(p88.pote.pot, 93.2, 1e-9) && perto(p88.pote.paraPagar, 42.9, 1e-9), p88.pote);
  check('equity multiway (Monte Carlo no app)', p88.equity.multi === true);
  check('radar: o 99+ do BB te domina', p88.grupos.teDomina > 0.3 && p88.grupos.ameacas.some(x => x.nome === 'QQ+'), p88.grupos);
  const tb = PE.combosQueBatem(p88, H('8c', '8h'), 8);
  check('te batem: AA a 99 do BB', ['AA', 'KK', 'QQ', 'JJ', 'TT', '99'].every(m => tb.some(x => x.mao === m && x.pos === 'BB')), tb.map(x => x.mao + '/' + x.pos));
  check('contra all-in não há fold equity (o jam é o call)', p88.fe === null && PE.feDaAcao(p88, { nivel: 45, jam: true }) === null);
  check('sem marcar o BB: nada cabe entre o BTN e o SB, então é ele quem pagou o 3-bet', (() => {
    const s = an(ctx45(H('8c', '8h'), { callers: [] }));
    return s.spot.viloes[1].papel === 'CALLER' && s.spot.viloes[1].pos === 'BB' && !s.spot.viloes[1].aindaFala && /solver/.test(s.spot.viloes[1].fonte);
  })());
  check('heads-up segue igual: só o 3-bettor', an(ctx45(H('8c', '8h'), { qtd: 1, callers: [] })).spot.viloes.length === 1);

  const acordo = async (S, hero, vil, callers) => {
    let w = 0, ok = 0;
    for (const classe of I.CLASSES) {
      const lista = extra[`${S}_${hero}_${classe.replace(/T/g, '10')}_vs_3Bet_${vil}_2_All-in Total`];
      if (!lista) continue;
      const tot = lista.reduce((s, [, f]) => s + f, 0);
      const paga = lista.filter(([t]) => t !== 'F').reduce((s, [, f]) => s + f, 0) / tot;
      const r1 = classe[0], r2 = classe[1], naipe2 = classe.length === 2 || classe[2] === 'o' ? 'h' : 's';
      const cartas = H(r1 + 's', r2 + naipe2);
      const a = an({ acao: 'vs_3Bet', heroPos: hero, vilaoPos: vil, qtd: 2, stack: S, betVilao: S, betCat: 'All-in Total', heroBet: 2.1, callers, cartas, ignorarNoHero: true });
      if (a.equity.multi) {
        const listas = a.spot.viloes.filter(v => !v.aindaFala).map(v => PE.combosDoRange(v.w, cartas));
        PE.atualizarEquity(a, (await showdownLoop(cartas, [], null, { rangesPorVilao: listas, cancelSignal: () => false })).equity / 100);
      }
      const cw = I.COMBOS[I.IDX.get(classe)];
      w += cw; ok += cw * (a.veredito.paga ? paga : 1 - paga);
    }
    return w > 300 ? ok / w : 0;
  };
  // Medido em 26/10/2026: 81,9% -> 99,2% (o motor pagava AJs, AQo, 88, 77... que o solver larga com o BB no pote).
  const a45 = await acordo(45, 'BTN', 'SB', ['BB']);
  check('BTN x SB 45bb com o BB pagando: veredito igual ao solver em 98%+ dos combos', a45 >= 0.98, a45.toFixed(4));
  // O flat do BTN ainda fala depois de você (fora da equity); o 3-bet do BB é squeeze (nó vs_Squeeze): 85,2% -> 98,0%.
  const s55 = an({ acao: 'vs_3Bet', heroPos: 'HJ', vilaoPos: 'BB', qtd: 2, stack: 55, betVilao: 55, betCat: 'All-in Total', heroBet: 2.1, callers: ['BTN'], cartas: H('8c', '8h') });
  check('squeeze do BB com o BTN no flat: o BB sai do nó de squeeze e o BTN ainda fala', /squeeze/.test(s55.spot.viloes[0].fonte)
    && s55.spot.viloes[1].pos === 'BTN' && s55.spot.viloes[1].aindaFala === true && s55.equity.multi === false, desc(s55));
  check('pote do squeeze: o flat do BTN pôs o open (1,1 + 2,1 + 2,1 + 0,5 + 55 = 60,8)', perto(s55.pote.pot, 60.8, 1e-9), s55.pote);
  const a55 = await acordo(55, 'HJ', 'BB', ['BTN']);
  check('HJ x squeeze do BB 55bb com o BTN no flat: veredito igual ao solver em 97%+ dos combos', a55 >= 0.97, a55.toFixed(4));
  PE.indexarDB(db);
}

// ============ 9. REDE pré-flop pela região ============
const qq4 = an({ acao: 'vs_4Bet', heroPos: 'BTN', vilaoPos: 'CO', qtd: 1, stack: 60, betVilao: 16, betCat: 'Médio', cartas: H('Qs', 'Qh') });
const rede = FloorNet.computeNet({ isPreflop: true, tier: qq4.forca.tier, regiao: qq4.forca.regiao, facingBet: true, betVilao: 16, stackBB: 60 });
check('vs 4bet 60bb com QQ: REDE não folda', rede && rede[0].type !== 'Fold', rede && rede[0]);
const lixo4 = an({ acao: 'vs_4Bet', heroPos: 'BTN', vilaoPos: 'CO', qtd: 1, stack: 60, betVilao: 16, betCat: 'Médio', cartas: H('7s', '4s') });
check('vs 4bet 60bb com 74s: fora do que continua', lixo4.forca.regiao === 'MARGINAL' || lixo4.forca.regiao === 'FORA', lixo4.forca);
const bbLimp = an({ acao: 'vs_Limp', heroPos: 'BB', vilaoPos: 'SB', qtd: 1, stack: 25, cartas: H('7s', '2h') });
check('BB vs limp do SB com 72o: nunca LIXO, região CHECA', bbLimp.forca.tier === 7 && bbLimp.forca.regiao === 'CHECA', bbLimp.forca);

// ============ 9b. Minha Bet: o seu raise real no lugar da proporção de mesa ============
{
  const base = { heroPos: 'SB', vilaoPos: 'UTG1', qtd: 1, stack: 22, betVilao: 22, cartas: H('Qh', '8h') };
  check('vs 4bet com Minha Bet 6: heroIn = 6', I.montarSpot({ ...base, acao: 'vs_4Bet', heroBet: 6 }).heroIn === 6);
  check('vs 4bet sem Minha Bet: heroIn = 4bet / 2.1', perto(I.montarSpot({ ...base, acao: 'vs_4Bet' }).heroIn, 22 / 2.1, 1e-9));
  const v3 = { heroPos: 'CO', vilaoPos: 'BTN', qtd: 1, stack: 60, betVilao: 7.5, cartas: H('As', 'Qh') };
  check('vs 3bet com Minha Bet 2.5: heroIn = 2.5', I.montarSpot({ ...v3, acao: 'vs_3Bet', heroBet: 2.5 }).heroIn === 2.5);
}

// ============ 9c. Callers marcados (Villains): o caller sai da cadeira dele ============
{
  const sq = { acao: 'Squeeze_Opp', heroPos: 'BTN', vilaoPos: 'UTG', qtd: 3, stack: 40, betVilao: 2, cartas: H('As', 'Qh') };
  check('squeeze sem callers: cadeira desconhecida', I.montarSpot(sq).viloes.slice(1).map(v => v.pos).join() === '?,?');
  check('squeeze com callers: cada um na sua cadeira', I.montarSpot({ ...sq, callers: ['HJ', 'CO'] }).viloes.slice(1).map(v => v.pos).join() === 'HJ,CO');
  // Regra de 14/10/2026: o Vilão é o 3-bettor e o open vem do Villains marcado antes dele.
  const rr = I.montarSpot({ acao: 'vs_Raise_and_3Bet', heroPos: 'BB', vilaoPos: 'BTN', qtd: 2, stack: 40, betVilao: 7, cartas: H('As', 'Qh'), callers: ['HJ'] });
  check('raise e 3-bet: o 3-bettor é o Vilão', rr.viloes[0].papel === '3BET' && rr.viloes[0].pos === 'BTN', rr.viloes[0]);
  check('raise e 3-bet: o abridor é o Villains marcado e ainda fala', rr.viloes[1].papel === 'ABRIDOR' && rr.viloes[1].pos === 'HJ' && rr.viloes[1].aindaFala, rr.viloes[1]);
  check('raise e 3-bet sem o open marcado: abridor desconhecido', I.montarSpot({ acao: 'vs_Raise_and_3Bet', heroPos: 'BB', vilaoPos: 'BTN', qtd: 2, stack: 40, betVilao: 7, cartas: H('As', 'Qh') }).viloes[1].pos === '?');
  check('CO contra o 3-bet do HJ: plausível (UTG, UTG1 ou LJ abriu)', PE.vilaoPlausivel('CO', 'vs_Raise_and_3Bet', '2', 'HJ'));
  check('o UTG não 3-beta: ninguém abriu antes dele', !PE.vilaoPlausivel('CO', 'vs_Raise_and_3Bet', '2', 'UTG'));
  check('o BTN fala depois do CO: não é o 3-bettor do CO', !PE.vilaoPlausivel('CO', 'vs_Raise_and_3Bet', '2', 'BTN'));
  check('caller igual ao herói é ignorado', I.montarSpot({ ...sq, callers: ['BTN'] }).viloes.slice(1).map(v => v.pos).join() === '?,?');
}

// ============ 10. Desempenho ============
const t0 = performance.now();
for (let k = 0; k < 50; k++) an({ acao: 'Unopened', heroPos: 'UTG', stack: 40, cartas: H('As', 'Jh') });
const ms = (performance.now() - t0) / 50;
check('análise completa < 15ms (RFI UTG, 7 oponentes)', ms < 15, ms.toFixed(2));

// ============ 12. Ordem dos botões de Vilão Original ============
{
  const ord = (h, a, q = 1) => PE.ordenarViloes(h, a, q).join(',');
  PE.indexarDB({});
  check('sem estudo, vs Raise do LJ: UTG e UTG1 na frente, o resto na ordem da mesa', ord('LJ', 'vs_Raise') === 'UTG,UTG1,HJ,CO,BTN,SB,BB', ord('LJ', 'vs_Raise'));
  check('vs 3-Bet do CO: quem fala depois do open primeiro', ord('CO', 'vs_3Bet').startsWith('BTN,SB,BB,'), ord('CO', 'vs_3Bet'));
  check('vs all-in do BTN: open-shove antes, reshove do SB/BB no seu open também vale', ord('BTN', 'vs_All-in') === 'UTG,UTG1,LJ,HJ,CO,SB,BB', ord('BTN', 'vs_All-in'));
  // Até 24/10/2026 o CO ia pro fim (só valia caller entre ele e você); limp + all-in do CO é open all-in com 2 no pote.
  check('vs all-in do BTN com 2 no pote: o CO vale (o outro limpou antes dele)', ord('BTN', 'vs_All-in', 2) === 'UTG,UTG1,LJ,HJ,CO,SB,BB', ord('BTN', 'vs_All-in', 2));
  check('vs all-in com 2 no pote: UTG1 vale com você no LJ (o UTG limpou); UTG não vale com você no UTG1 (ninguém cabe)',
    PE.vilaoPlausivel('LJ', 'vs_All-in', 2, 'UTG1') && !PE.vilaoPlausivel('UTG1', 'vs_All-in', 2, 'UTG'));
  check('nunca lista o próprio herói', !PE.ordenarViloes('HJ', 'vs_Raise', 1).includes('HJ') && PE.ordenarViloes('HJ', 'vs_Raise', 1).length === 7);

  // Trocar de cadeira mantém o vilão marcado enquanto ele ainda puder ter feito a ação.
  const pl = (h, a, v, q = 1) => PE.vilaoPlausivel(h, a, q, v);
  check('vs Raise do UTG1: HJ → CO segue plausível', pl('HJ', 'vs_Raise', 'UTG1') && pl('CO', 'vs_Raise', 'UTG1'));
  check('vs Raise do LJ: HJ → CO segue plausível', pl('CO', 'vs_Raise', 'LJ'));
  check('sentar no lugar do vilão derruba', !pl('UTG1', 'vs_Raise', 'UTG1'));
  check('vilão que passa a falar depois de você derruba (LJ com você no UTG1 seria limp-raise)', !pl('UTG1', 'vs_Raise', 'LJ'));
  check('vs 3-Bet do BTN: CO → SB derruba (o BTN já falou antes do seu open)', pl('CO', 'vs_3Bet', 'BTN') && !pl('SB', 'vs_3Bet', 'BTN'));
  check('squeeze com 2 no pote: UTG1 vale com você no CO (cabe o caller no meio), não no LJ', pl('CO', 'Squeeze_Opp', 'UTG1', 2) && !pl('LJ', 'Squeeze_Opp', 'UTG1', 2));
  check('a frente do ordenarViloes é exatamente o grupo plausível', (() => {
    const o = PE.ordenarViloes('CO', 'vs_Raise', 1);
    const k = o.findIndex(v => !pl('CO', 'vs_Raise', v));
    return k === 4 && o.slice(k).every(v => !pl('CO', 'vs_Raise', v));
  })());

  const L = [{ type: 'RAISE', freq: 1 }];
  const abs = {};
  const add = (st, hero, mao, resto) => { abs[`PREFLOP_${st}_${hero}_${mao}_${resto}`] = L; };
  for (const m of ['AA', 'KK', 'QQ']) add(25, 'BB', m, 'vs_Limp_SB_1_N/A');
  add(25, 'BB', 'AA', 'vs_Limp_UTG_1_N/A');
  for (const m of ['AA', 'KK', 'QQ', 'JJ']) add(15, 'LJ', m, 'vs_Raise_CO_1_Open - Padrão'); // limp-raise fora da árvore
  for (const m of ['AA', 'KK']) add(40, 'LJ', m, 'vs_Raise_UTG1_1_Open - Padrão');
  add(40, 'LJ', 'AA', 'vs_Raise_UTG_1_Open - Padrão');
  for (const m of ['AA', 'KK', 'QQ']) add(30, 'LJ', m, 'vs_Squeeze_UTG1_2_Open - Padrão');
  add(30, 'LJ', 'AA', 'vs_Squeeze_UTG_2_Open - Padrão');
  for (const m of ['AA', 'KK']) add(30, 'CO', m, 'vs_Squeeze_UTG1_2_Open - Padrão');
  add(30, 'CO', 'AA', 'vs_Squeeze_UTG_2_Open - Padrão');
  PE.indexarDB({ ABSURDA: abs });
  check('BB vs Limp: o SB, mais estudado, vem primeiro', ord('BB', 'vs_Limp').startsWith('SB,UTG,'), ord('BB', 'vs_Limp'));
  check('estudo reordena dentro do grupo (UTG1 > UTG) mas não põe o CO na frente de quem abriu', ord('LJ', 'vs_Raise').startsWith('UTG1,UTG,CO,'), ord('LJ', 'vs_Raise'));
  check('squeeze lê o nó vs_Squeeze do DB (UTG1 mais estudado sai na frente no CO)', ord('CO', 'Squeeze_Opp', 2).startsWith('UTG1,UTG,'), ord('CO', 'Squeeze_Opp', 2));
  check('squeeze do LJ: UTG1 não tem quem pague no meio, fica atrás do UTG mesmo mais estudado', ord('LJ', 'Squeeze_Opp', 2).startsWith('UTG,UTG1,'), ord('LJ', 'Squeeze_Opp', 2));
}

// ============ Te batem do pré-flop: uma entrada por mão (25/10/2026) ============
{
  const an = PE.analisar({ acao: 'vs_3Bet', heroPos: 'CO', vilaoPos: 'BTN', qtd: 1, stack: 40, betVilao: 6, betCat: 'Médio', cartas: H('As', 'Kd') });
  const tb = PE.combosQueBatem(an, H('As', 'Kd'), 8);
  const maos = tb.map(x => x.mao);
  check('te batem pré: cada mão aparece uma vez', tb.length > 0 && new Set(maos).size === maos.length, maos);
  check('te batem pré: AA e KK com os combos vivos (3 cada contra A♠K♦)', ['AA', 'KK'].every(m => (tb.find(x => x.mao === m) || {}).combos === 3), tb.map(x => [x.mao, x.combos]));
  check('te batem pré: ordem pela fatia do range', tb.every((x, i) => i === 0 || tb[i - 1].f >= x.f), tb.map(x => [x.mao, x.f]));
  check('te batem pré: cartas desenhadas são da mão e estão vivas', tb.every(x => x.cards.length === 2 && !x.cards.some(k => (k.val === 14 && k.suit === '♠') || (k.val === 13 && k.suit === '♦'))), tb.map(x => x.cards));
}

// ---- squeeze em cima do seu call (20/11/2026): o UTG1 abre, você paga no BTN, o BB squeeza e o UTG1 larga
{
  const mini = { ABSURDA: {} };
  const L = (k, type) => { mini.ABSURDA['PREFLOP_' + k] = [{ type, freq: 1 }]; };
  for (const [m, t] of [['AA', 'RAISE'], ['KK', 'RAISE'], ['QQ', 'FOLD'], ['72o', 'FOLD']]) L(`30_BB_${m}_vs_Squeeze_UTG1_2_Open - Padrão`, t);
  for (const [m, t] of [['AA', 'RAISE'], ['QQ', 'CALL'], ['98s', 'CALL'], ['72o', 'FOLD']]) L(`30_BTN_${m}_vs_Raise_UTG1_1_Open - Padrão`, t);
  PE.indexarDB(mini);
  const ctxSq = { acao: 'vs_3Bet', heroPos: 'BTN', vilaoPos: 'BB', qtd: 1, stack: 30, betVilao: 8, heroBet: 2, betCat: 'Squeeze - Médio', abridor: 'UTG1' };
  const sq = I.montarSpot(ctxSq);
  check('squeeze no seu call: o range do BB é o squeeze dele sobre o open do UTG1', sq && sq.noSqueeze && sq.viloes[0].fonte.endsWith('(squeeze)')
    && sq.viloes[0].w[I.IDX.get('AA')] === 1 && sq.viloes[0].w[I.IDX.get('QQ')] === 0, sq && sq.viloes[0].fonte);
  check('squeeze no seu call: você chega com o call, não com o open', sq.chegadaFonte === 'seu call'
    && sq.chegada[I.IDX.get('QQ')] === 1 && sq.chegada[I.IDX.get('AA')] === 0, sq.chegadaFonte);
  check('squeeze no seu call: o open morto do UTG1 fica no pote (11,6 + 2)', perto(I.poteSpot(sq, {}).pot, 13.6, 1e-9), I.poteSpot(sq, {}));
  const semAbr = I.montarSpot(Object.assign({}, ctxSq, { abridor: null, betCat: 'Alto' }));
  check('sem quem abriu marcado: o seu open de sempre', semAbr.chegadaFonte === 'seu open' && !semAbr.noSqueeze && perto(I.poteSpot(semAbr, {}).pot, 11.6, 1e-9));

  // Regressão #72 (75 BB vs nó estudado apenas em 15 BB): não empresta call de stack curto (>2x longe)
  const miniDeep = { ABSURDA: {} };
  const LD = (k, type) => { miniDeep.ABSURDA['PREFLOP_' + k] = [{ type, freq: 1 }]; };
  for (const [m, t] of [['AA', 'ALL-IN'], ['AKs', 'ALL-IN'], ['87s', 'CALL'], ['76s', 'CALL']]) LD(`15_HJ_${m}_vs_3Bet_SB_1_Alto`, t);
  for (const [m, t] of [['AA', 'RAISE'], ['AKs', 'RAISE'], ['AQs', 'RAISE'], ['87s', 'RAISE'], ['76s', 'RAISE']]) LD(`75_HJ_${m}_Unopened_-_0_`, t);
  PE.indexarDB(miniDeep);
  const rfDeep = PE.rangesNoFlop({ acao: 'vs_Raise', heroPos: 'SB', vilaoPos: 'HJ', qtd: 1, stack: 75, betVilao: 5.5, heroModo: 'agride', naMao: ['HJ'] });
  check('rangesNoFlop 75bb não empresta call de 15bb (usa modelo de continuação)',
    rfDeep && rfDeep.viloes[0] && rfDeep.viloes[0].fonte === 'modelo (paga o raise)', rfDeep && rfDeep.viloes[0] && rfDeep.viloes[0].fonte);

  PE.indexarDB(db);
}

console.log(`\npreflop-engine: ${pass} passaram, ${fail} falharam`);
process.exit(fail === 0 ? 0 : 1);
