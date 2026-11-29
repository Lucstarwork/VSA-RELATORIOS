// Gera public/preflop-equity-169.js: equity all-in pré-flop de cada classe de mão (169) contra
// cada outra, média sobre todos os pares de combos compatíveis. Com a mão do hero fixa, qualquer
// combo da classe é equivalente por permutação de naipe, então a média com um representativo fixo
// do hero é exata — o único erro é o Monte Carlo do board (medido no fim contra enumeração exata).
//
// Roda (uma vez, ~2 min em 12 threads): node tools/gerar-equity-169.mjs [amostrasPorPar]
// Default 200000 amostras por par de classes → desvio ~0,1pp por célula.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const RANKS = 'AKQJT98765432';

// Classes na ordem canônica da grade 13x13: par na diagonal, suited acima, offsuit abaixo.
function classes169() {
  const out = [];
  for (let i = 0; i < 13; i++) {
    for (let j = 0; j < 13; j++) {
      if (i === j) out.push(RANKS[i] + RANKS[j]);
      else if (i < j) out.push(RANKS[i] + RANKS[j] + 's');
      else out.push(RANKS[j] + RANKS[i] + 'o');
    }
  }
  return out;
}

// Carta = rank(2..14)*4 + naipe(0..3). Combos de uma classe: [c1, c2].
const rankIdx = (ch) => 14 - RANKS.indexOf(ch);
function combosDe(code) {
  const r1 = rankIdx(code[0]), r2 = rankIdx(code[1]);
  const out = [];
  if (code.length === 2) {
    for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) out.push([r1 * 4 + a, r1 * 4 + b]);
  } else if (code[2] === 's') {
    for (let a = 0; a < 4; a++) out.push([r1 * 4 + a, r2 * 4 + a]);
  } else {
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) if (a !== b) out.push([r1 * 4 + a, r2 * 4 + b]);
  }
  return out;
}

// Avaliador de 7 cartas em inteiros, mesma lógica e mesmo empacotamento do eval7Fast do
// index.html (categoria << 20 | 5 desempates em nibbles). Só a ordem importa.
const RC = new Int8Array(15);
function popcount(x) { let c = 0; while (x) { x &= x - 1; c++; } return c; }
function straightHigh(mask) {
  let m = mask;
  if (m & (1 << 14)) m |= 2;
  for (let h = 14; h >= 5; h--) {
    const w = 31 << (h - 4);
    if ((m & w) === w) return h;
  }
  return 0;
}
function pack(cat, a, b, c, d, e) {
  return cat * 0x100000 + (a || 0) * 0x10000 + (b || 0) * 0x1000 + (c || 0) * 0x100 + (d || 0) * 0x10 + (e || 0);
}
export function eval7(cs, n) {
  RC.fill(0);
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, rm = 0;
  for (let i = 0; i < n; i++) {
    const c = cs[i], v = c >> 2, s = c & 3;
    RC[v]++;
    rm |= 1 << v;
    if (s === 0) s0 |= 1 << v; else if (s === 1) s1 |= 1 << v; else if (s === 2) s2 |= 1 << v; else s3 |= 1 << v;
  }
  let fm = 0;
  if (popcount(s0) >= 5) fm = s0; else if (popcount(s1) >= 5) fm = s1; else if (popcount(s2) >= 5) fm = s2; else if (popcount(s3) >= 5) fm = s3;
  if (fm) { const sf = straightHigh(fm); if (sf) return pack(9, sf); }
  let quad = 0, t1 = 0, t2 = 0, p1 = 0, p2 = 0;
  for (let r = 14; r >= 2; r--) {
    const c = RC[r];
    if (c === 4) quad = r;
    else if (c === 3) { if (!t1) t1 = r; else if (!t2) t2 = r; }
    else if (c === 2) { if (!p1) p1 = r; else if (!p2) p2 = r; }
  }
  if (quad) { let k = 0; for (let r = 14; r >= 2; r--) if (r !== quad && RC[r]) { k = r; break; } return pack(8, quad, k); }
  if (t1 && (p1 || t2)) return pack(7, t1, p1 > t2 ? p1 : t2);
  if (fm) { const t = []; for (let r = 14; r >= 2 && t.length < 5; r--) if (fm & (1 << r)) t.push(r); return pack(6, t[0], t[1], t[2], t[3], t[4]); }
  const sh = straightHigh(rm);
  if (sh) return pack(5, sh);
  if (t1) { const k = []; for (let r = 14; r >= 2 && k.length < 2; r--) if (r !== t1 && RC[r]) k.push(r); return pack(4, t1, k[0], k[1]); }
  if (p1 && p2) { let k = 0; for (let r = 14; r >= 2; r--) if (r !== p1 && r !== p2 && RC[r]) { k = r; break; } return pack(3, p1, p2, k); }
  if (p1) { const k = []; for (let r = 14; r >= 2 && k.length < 3; r--) if (r !== p1 && RC[r]) k.push(r); return pack(2, p1, k[0], k[1], k[2]); }
  const t = []; for (let r = 14; r >= 2 && t.length < 5; r--) if (rm & (1 << r)) t.push(r);
  return pack(1, t[0], t[1], t[2], t[3], t[4]);
}

// xorshift128+ simplificado (32 bits) — rápido e com seed fixa: a tabela é reproduzível.
function rng(seed) {
  let x = seed | 0 || 123456789, y = 362436069, z = 521288629, w = 88675123;
  return () => {
    const t = x ^ (x << 11);
    x = y; y = z; z = w;
    w = (w ^ (w >>> 19) ^ (t ^ (t >>> 8))) >>> 0;
    return w / 4294967296;
  };
}

// Equity média de hero (combo fixo) contra os combos da classe vilã, amostrando `n` boards
// estratificados por combo vilão. Devolve [equity 0..1, nº de combos vilões compatíveis].
function equityPar(heroCombo, viloes, n, rand) {
  const H = heroCombo;
  const vs = viloes.filter(v => v[0] !== H[0] && v[0] !== H[1] && v[1] !== H[0] && v[1] !== H[1]);
  if (!vs.length) return [NaN, 0];
  const porCombo = Math.ceil(n / vs.length);
  const hand = new Int32Array(7), vill = new Int32Array(7);
  const deck = new Int32Array(48);
  let soma = 0, tot = 0;
  for (const V of vs) {
    let k = 0;
    for (let c = 8; c < 60; c++) if (c !== H[0] && c !== H[1] && c !== V[0] && c !== V[1]) deck[k++] = c;
    hand[0] = H[0]; hand[1] = H[1]; vill[0] = V[0]; vill[1] = V[1];
    for (let s = 0; s < porCombo; s++) {
      // Fisher-Yates parcial: 5 cartas do deck de 48.
      for (let i = 0; i < 5; i++) {
        const j = i + Math.floor(rand() * (48 - i));
        const tmp = deck[i]; deck[i] = deck[j]; deck[j] = tmp;
        hand[2 + i] = deck[i]; vill[2 + i] = deck[i];
      }
      const a = eval7(hand, 7), b = eval7(vill, 7);
      soma += a > b ? 1 : a === b ? 0.5 : 0;
      tot++;
    }
  }
  return [soma / tot, vs.length];
}

// Enumeração exata (todos os C(48,5) boards) de um par de combos — só pra validar o MC.
export function equityExata(H, V) {
  const deck = [];
  for (let c = 8; c < 60; c++) if (c !== H[0] && c !== H[1] && c !== V[0] && c !== V[1]) deck.push(c);
  const hand = new Int32Array(7), vill = new Int32Array(7);
  hand[0] = H[0]; hand[1] = H[1]; vill[0] = V[0]; vill[1] = V[1];
  let soma = 0, tot = 0;
  const n = deck.length;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++)
    for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) {
      hand[2] = vill[2] = deck[a]; hand[3] = vill[3] = deck[b]; hand[4] = vill[4] = deck[c];
      hand[5] = vill[5] = deck[d]; hand[6] = vill[6] = deck[e];
      const x = eval7(hand, 7), y = eval7(vill, 7);
      soma += x > y ? 1 : x === y ? 0.5 : 0;
      tot++;
    }
  return soma / tot;
}

if (!isMainThread) {
  const { pares, amostras, seed } = workerData;
  const CL = classes169();
  const rand = rng(seed);
  const out = [];
  for (const [i, j] of pares) {
    const hero = combosDe(CL[i])[0];
    const [eq] = equityPar(hero, combosDe(CL[j]), amostras, rand);
    out.push([i, j, eq]);
  }
  parentPort.postMessage(out);
} else if (process.argv[1] && url.fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const amostras = parseInt(process.argv[2] || '200000', 10);
  const CL = classes169();
  const pares = [];
  for (let i = 0; i < 169; i++) for (let j = i + 1; j < 169; j++) pares.push([i, j]);
  const nW = Math.max(1, os.cpus().length);
  const lotes = Array.from({ length: nW }, () => []);
  pares.forEach((p, k) => lotes[k % nW].push(p));
  const t0 = Date.now();
  console.log(`${pares.length} pares × ${amostras} amostras em ${nW} threads...`);
  const resultados = await Promise.all(lotes.map((lote, w) => new Promise((res, rej) => {
    const wk = new Worker(url.fileURLToPath(import.meta.url), { workerData: { pares: lote, amostras, seed: 1000 + w * 7919 } });
    wk.on('message', res); wk.on('error', rej);
  })));
  const eq = new Array(169 * 169).fill(5000);
  for (const lote of resultados) for (const [i, j, e] of lote) {
    const bp = Math.round(e * 10000);
    eq[i * 169 + j] = bp;
    eq[j * 169 + i] = 10000 - bp;
  }
  console.log(`MC pronto em ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  // Validação contra enumeração exata: média exata sobre os combos vilões compatíveis.
  const idx = (c) => CL.indexOf(c);
  const checar = [['AA', 'KK'], ['AKs', 'QQ'], ['AKo', '22'], ['76s', 'AKo'], ['A5s', 'KQo']];
  for (const [h, v] of checar) {
    const H = combosDe(h)[0];
    const vs = combosDe(v).filter(V => !V.some(c => c === H[0] || c === H[1]));
    const exata = vs.reduce((s, V) => s + equityExata(H, V), 0) / vs.length;
    const mc = eq[idx(h) * 169 + idx(v)] / 100;
    console.log(`${h} vs ${v}: exata ${(exata * 100).toFixed(2)}%  tabela ${mc.toFixed(2)}%  Δ ${(mc - exata * 100).toFixed(2)}pp`);
  }

  const alvo = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..', 'public', 'preflop-equity-169.js');
  const linhas = [];
  for (let i = 0; i < 169; i++) linhas.push('    ' + eq.slice(i * 169, (i + 1) * 169).join(','));
  const src = `// desktop/public/preflop-equity-169.js — GERADO por tools/gerar-equity-169.mjs (não editar à mão).
// Equity all-in pré-flop de cada classe de mão contra cada outra, em pontos-base (10000 = 100%),
// média sobre os pares de combos compatíveis. eq[i*169 + j] = equity da classe i contra a classe j.
// Monte Carlo com ${amostras} boards por par (desvio ~0,1pp), validado contra enumeração exata.
(function (global) {
  'use strict';
  const CLASSES = ${JSON.stringify(CL)};
  const EQ = new Uint16Array([
${linhas.join(',\n')}
  ]);
  global.PreflopEquity169 = { CLASSES, EQ };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).PreflopEquity169;
}
`;
  fs.writeFileSync(alvo, src);
  console.log('gravado', alvo, (src.length / 1024).toFixed(0) + 'KB');
}
