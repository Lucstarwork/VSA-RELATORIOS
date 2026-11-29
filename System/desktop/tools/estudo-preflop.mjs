// Re-medição e recalibração do motor pré-flop (public/preflop-engine.js) contra o DB atual.
// Rodar quando o DB crescer. Os ranges do solver o motor já lê a cada sync; o que esta
// ferramenta refaz é o que ficou CALIBRADO no código: os fatores de continuação vs open
// (F_POS / F_STACK / F_TIPO) e a fixture dos testes — e mede de novo força e REDE contra o solver.
//
// Uso (de dentro de desktop/):
//   node tools/estudo-preflop.mjs                    baixa o DB pré-flop do server local (:3000)
//   node tools/estudo-preflop.mjs --db arquivo.json  usa um DB salvo ({ db } ou o próprio DB)
//   node tools/estudo-preflop.mjs --fixture          também regrava tests/fixtures/preflop-db-mini.json
//   node tools/estudo-preflop.mjs --server http://127.0.0.1:3778
//
// Referência da última calibração (27/09/2026, 124k mãos): força sem o nó AUC 0,961; mão que o
// solver joga marcada MARGINAL/LIXO 5,6%; REDE 88,9% (antiga 73,1%); ajuste vs open 6,3% de erro.

import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RAIZ = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const PE = require(path.join(RAIZ, 'public', 'preflop-engine.js'));
const FloorNet = require(path.join(RAIZ, 'public', 'floor-net.js'));
const I = PE._interno;
const arg = (nome) => { const i = process.argv.indexOf(nome); return i > 0 ? process.argv[i + 1] : null; };
const pct = (x, c = 1) => (100 * x).toFixed(c) + '%';

// ---------------------------------------------------------------- DB
let db;
if (arg('--db')) {
  const j = JSON.parse(fs.readFileSync(arg('--db'), 'utf8'));
  db = j.db || j;
} else {
  const server = arg('--server') || 'http://127.0.0.1:3000';
  const r = await fetch(`${server}/api/db?modo=PRE`).catch(() => null);
  if (!r || !r.ok) { console.error(`Sem DB: suba o server (cd desktop && npm start) ou passe --db. (${server})`); process.exit(1); }
  db = (await r.json()).db;
}
const t0 = Date.now();
const nMaos = PE.indexarDB(db);
const NOS = I.nos();
console.log(`\n${nMaos} mãos de solver indexadas em ${Date.now() - t0}ms (${NOS.size} nós)`);

// ---------------------------------------------------------------- cobertura
const cob = {};
for (const [ck, m] of NOS) { const a = ck.split('|')[0]; cob[a] = cob[a] || { nos: 0, stacks: 0 }; cob[a].nos++; cob[a].stacks += m._st.length; }
console.log('\nCOBERTURA (nós x stacks por ação):');
console.table(cob);

// ---------------------------------------------------------------- avaliação
const RV = { A: 14, K: 13, Q: 12, J: 11, T: 10 };
const v = (ch) => RV[ch] || +ch;
const cartas = (code) => code.length === 2
  ? [{ val: v(code[0]), suit: '♠' }, { val: v(code[1]), suit: '♥' }]
  : [{ val: v(code[0]), suit: '♠' }, { val: v(code[1]), suit: code[2] === 's' ? '♠' : '♥' }];
const BET_CAT = { 'Open - Padrão': 2, 'Open - Alto': 3, 'Open - Muito Alto': 4, 'SB - Curto': 3, 'SB - Longo': 3.5, 'Iso - Padrão': 3, 'Iso - Médio': 4.5 };
function betDe(acao, cat, S) {
  if (acao === 'vs_All-in' || cat === 'All-in Total') return S;
  if (acao === 'vs_Raise' || acao === 'vs_Squeeze') return BET_CAT[cat] || 2;
  // 3-bet: o meio do degrau em vezes um open de 2 (categoria-pre.js); o squeeze soma meio open por caller (um).
  if (acao === 'vs_3Bet' || acao === 'vs_Raise_and_3Bet') {
    const x = { Baixo: 2.5, 'Médio': 3.375, Alto: 4.25 }[String(cat).replace('Squeeze - ', '')] || 3.375;
    return Math.min(S, 2 * x + (String(cat).startsWith('Squeeze - ') ? 1 : 0));
  }
  return 0;
}
const idUI = (a) => a === 'vs_Squeeze' ? 'Squeeze_Opp' : a;
// Crédito = frequência que o solver dá à ação que a REDE escolheu (0..1).
function credito(f, tipo) {
  const t = String(tipo).toUpperCase();
  if (t.includes('RAISE') || t.includes('ALL-IN')) return f[0] + f[1];
  if (t.includes('CALL')) return f[3] + f[2];
  if (t.includes('CHECK') || t.includes('LIMP')) return f[2] + f[3];
  return f[4];
}
const aucs = { com: [], sem: [] };
const err = { com: { fF: 0, fT: 0, lJ: 0, lT: 0 }, sem: { fF: 0, fT: 0, lJ: 0, lT: 0 } };
const rede = {};
for (const [ck, m] of NOS) {
  const [acao, pos, pfr, qtd, cat] = ck.split('|');
  if (acao === 'vs_SB_Limp' || acao === 'vs_SB_Raise') continue;
  const bbLimp = acao === 'vs_Limp' && pos === 'BB'; // "joga" ali inclui o check grátis: fora das métricas de rótulo
  for (const S of m._st) {
    const reg = m.get(S);
    for (const modo of acao === 'Unopened' ? ['com'] : ['com', 'sem']) {
      const cont = [], fold = [];
      for (let h = 0; h < 169; h++) {
        if (!reg.tem[h]) continue;
        const bet = betDe(acao, cat, S);
        const an = PE.analisar({ acao: idUI(acao), heroPos: pos, vilaoPos: pfr === '-' ? null : pfr, qtd: +qtd || 0, stack: S, betVilao: bet, betCat: cat, cartas: cartas(I.CLASSES[h]), ignorarNoHero: modo === 'sem' });
        if (!an) continue;
        const cheg = an.spot.chegada[h];
        if (!(cheg > 0.2)) continue; // mão fora do range que chega no nó: o dado dela não significa nada
        const fFold = reg.f[h * 5 + 4], tier = an.forca.tier;
        if (!bbLimp) {
          const E = err[modo];
          if (tier <= 4) { E.fT++; if (fFold >= 0.9) E.fF++; }
          if (tier >= 7) { E.lT++; if (fFold <= 0.1) E.lJ++; }
          if (fFold >= 0.9) fold.push(tier); else if (fFold <= 0.1) cont.push(tier);
        }
        if (modo === 'sem' || acao === 'Unopened') {
          const net = FloorNet.computeNet({
            isPreflop: true, tier, regiao: an.forca.regiao, heroPos: pos, facingBet: acao !== 'Unopened',
            facingAllin: acao === 'vs_All-in' || cat === 'All-in Total', betVilao: bet, stackBB: S, isLimp: acao.includes('Limp'), players: +qtd || 0
          });
          const w = I.COMBOS[h] * cheg;
          rede[acao] = rede[acao] || { s: 0, n: 0 };
          rede[acao].s += credito(reg.f.subarray(h * 5, h * 5 + 5), net[0].type) * w; rede[acao].n += w;
        }
      }
      if (cont.length && fold.length) {
        let w = 0; for (const x of cont) for (const y of fold) w += x < y ? 1 : x === y ? 0.5 : 0;
        aucs[modo].push(w / (cont.length * fold.length));
      }
    }
  }
}
const media = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
console.log('\nFORÇA x SOLVER');
for (const modo of ['com', 'sem']) {
  const E = err[modo];
  console.log(`  ${modo === 'com' ? 'com o nó do DB (tela)   ' : 'sem o nó (modelo, miss)'}  AUC ${media(aucs[modo]).toFixed(3)} (${aucs[modo].length} nós) · FORTE+ que o solver folda ${pct(E.fF / Math.max(1, E.fT))} · MARGINAL/LIXO que o solver joga ${pct(E.lJ / Math.max(1, E.lT))}`);
}
let s = 0, n = 0; const porAcao = {};
for (const [a, o] of Object.entries(rede)) { s += o.s; n += o.n; porAcao[a] = pct(o.s / o.n); }
console.log(`\nREDE pré-flop (sem o nó): o solver usa a ação escolhida ${pct(s / n)} das vezes`);
console.log(porAcao);

// ---------------------------------------------------------------- recalibração F_POS / F_STACK / F_TIPO
// Mesmo ajuste de 27/09: "continua se equity vs open do vilão × F_POS × F_STACK × F_TIPO >= pot odds",
// por descida coordenada contra a defesa do solver nos nós vs open padrão.
const banda = (S) => S <= 15 ? 0 : S <= 25 ? 1 : S <= 40 ? 2 : S <= 70 ? 3 : 4;
const tipoDe = (c) => c.length === 2 ? 'par' : c[2] === 's' ? 'suited' : ('AKQJT'.includes(c[1]) ? 'offBroad' : 'offLixo');
const casos = [];
for (const [ck, m] of NOS) {
  const [acao, pos, pfr, qtd, cat] = ck.split('|');
  if (acao !== 'vs_Raise' || qtd !== '1' || pfr === 'BB' || pfr === 'SB' || cat !== 'Open - Padrão') continue;
  for (const S of m._st) {
    const open = I.rangeRFI(pfr, S, [0]);
    if (open.fonte === 'modelo') continue;
    const call = 2 - (pos === 'SB' ? 0.5 : pos === 'BB' ? 1 : 0);
    casos.push({ pos, S, reg: m.get(S), eq: I.eqTodas(open.w), req: call / (1.1 + 1.5 + 2 + call) });
  }
}
const POS = ['UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'], TIPOS = ['par', 'suited', 'offBroad', 'offLixo'];
const P = { pos: Object.fromEntries(POS.map(p => [p, 0.65])), banda: [1, 1, 1, 1, 1], tipo: Object.fromEntries(TIPOS.map(t => [t, 1])) };
const TIPO_H = I.CLASSES.map(tipoDe);
function erroFit() {
  let e = 0, t = 0;
  for (const c of casos) {
    const base = P.pos[c.pos] * P.banda[banda(c.S)];
    for (let h = 0; h < 169; h++) {
      if (!c.reg.tem[h]) continue;
      const mod = c.eq[h] * base * P.tipo[TIPO_H[h]] >= c.req ? 1 : 0;
      e += Math.abs(mod - (1 - c.reg.f[h * 5 + 4])) * I.COMBOS[h]; t += I.COMBOS[h];
    }
  }
  return e / t;
}
if (casos.length >= 30) {
  for (let it = 0; it < 3; it++) {
    for (const g of ['pos', 'banda', 'tipo']) for (const k of Object.keys(P[g])) {
      let melhor = P[g][k], me = erroFit();
      for (let x = 0.4; x <= 1.6; x += 0.02) { P[g][k] = x; const e = erroFit(); if (e < me) { me = e; melhor = x; } }
      P[g][k] = melhor;
    }
    const f = P.tipo.offBroad; for (const k of TIPOS) P.tipo[k] /= f; for (const k of POS) P.pos[k] *= f;
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  console.log(`\nRECALIBRAÇÃO vs open (${casos.length} nós): erro ${pct(erroFit())} dos combos. Valores pra public/preflop-engine.js:`);
  console.log(`  const F_POS = { UTG: ${r2(P.pos.UTG1)}, ${POS.map(p => `${p}: ${r2(P.pos[p])}`).join(', ')} };`);
  console.log(`  const F_STACK = [${P.banda.map(r2).join(', ')}];`);
  console.log(`  const F_TIPO = { ${TIPOS.map(t => `${t}: ${r2(P.tipo[t])}`).join(', ')} };`);
} else {
  console.log(`\nRECALIBRAÇÃO pulada: só ${casos.length} nós vs open padrão (mínimo 30).`);
}

// ---------------------------------------------------------------- fixture dos testes
if (process.argv.includes('--fixture')) {
  const alvo = [];
  const X = (no, stacks) => alvo.push([no, stacks]);
  for (const pos of ['UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB']) X(`Unopened|${pos}|-|0|`, [10, 25, 40]);
  X('Unopened|UTG|-|0|', [8, 12, 13, 14, 15, 16, 38, 45]); X('Unopened|BTN|-|0|', [13]); X('Unopened|CO|-|0|', [60]);
  for (const p of ['UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB']) X(`vs_Raise|${p}|UTG|1|Open - Padrão`, [40]);
  for (const p of ['SB', 'BB']) X(`vs_Raise|${p}|BTN|1|Open - Padrão`, [25]);
  X('vs_Raise|CO|UTG1|1|Open - Padrão', [40]); X('vs_Raise|BTN|CO|1|Open - Padrão', [40, 60]);
  X('vs_All-in|BB|UTG|1|All-in Total', [10, 15]); X('vs_All-in|BB|BTN|1|All-in Total', [10, 13]);
  X('vs_All-in|SB|BTN|1|All-in Total', [10]); X('vs_All-in|BB|UTG|2|All-in Total', [15]);
  X('vs_Limp|BB|SB|1|N/A', [25]); X('vs_3Bet|CO|BTN|1|Médio', [60]);
  // Quais stacks entram: o exato, ou os dois vizinhos que o motor interpolaria.
  const pegar = new Map();
  for (const [no, stacks] of alvo) {
    const m = NOS.get(no);
    if (!m) { console.warn('fixture: nó ausente no DB', no); continue; }
    const set = pegar.get(no) || new Set();
    for (const st of stacks) {
      if (m.has(st)) { set.add(st); continue; }
      const ab = m._st.filter(x => x < st).pop(), ac = m._st.find(x => x > st);
      if (ab != null) set.add(ab); if (ac != null) set.add(ac);
    }
    pegar.set(no, set);
  }
  const COD = { RAISE: 'R', 'ALL-IN': 'A', LIMP: 'L', CALL: 'C', FOLD: 'F' };
  const out = { _META: { fonte: `DB em ${new Date().toISOString().slice(0, 10)} — só os nós usados pelos testes`, formato: 'chave sem PREFLOP_ -> [[R|A|L|C|F, freq]]' }, ABSURDA: {} };
  for (const k of Object.keys(db.ABSURDA)) {
    const c = I.parseChave(k);
    if (!c) continue;
    const set = pegar.get(`${c.acao}|${c.pos}|${c.pfr}|${c.qtd}|${c.cat}`);
    if (!set || !set.has(c.stack)) continue;
    const lista = db.ABSURDA[k].filter(a => COD[String(a.type).toUpperCase()]);
    if (lista.length) out.ABSURDA[k.slice(8)] = lista.map(a => [COD[String(a.type).toUpperCase()], +Number(a.freq).toFixed(4)]);
  }
  const destino = path.join(RAIZ, 'tests', 'fixtures', 'preflop-db-mini.json');
  fs.writeFileSync(destino, JSON.stringify(out));
  console.log(`\nfixture regravada: ${Object.keys(out.ABSURDA).length} chaves → ${destino}`);
}
