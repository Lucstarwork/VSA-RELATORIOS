// desktop/public/range-modelo.js
// Modelo aprendido do range do vilão no pós-flop: a chance de cada ação para cada mão em cada contexto, uma
// regressão softmax (multinomial) com regularização L2, treinada no seu banco a cada carga do DB (transform.js).
// Cada estudo novo entra no treino da carga seguinte: o modelo aprende com o acervo sem ninguém mexer em número.
//
// Por que substituiu a tabela de contagem (range-postflop.js, que segue como reserva sem modelo no DB): a tabela
// mede cada classe de mão em cada contexto e, onde o contexto é ralo, encolhe para o vizinho mais grosso. O modelo
// soma efeitos (o que a classe faz, o que o contexto faz, o que a força dentro da classe faz) e com isso empresta
// medida entre contextos parecidos, além de ver o que a tabela não via: o percentil da sua mão feita entre todas
// as mãos possíveis no board, o draw por inteiro (altura do flush draw, aberta x gutshot, backdoors) e o tamanho
// da aposta enfrentada. Medido em 21/10/2026 com o nó inteiro fora do treino (919 decisões em 135 nós): entropia
// cruzada 0,765 -> 0,722 e ação principal certa 68,1% -> 73,1%; com o board inteiro fora, 67,5% -> 72,1%.
//
// Dois regimes, porque as ações são outras:
//   I (iniciativa: primeiro a agir ou depois de check)  CHECK | aposta até 55% do pote | aposta maior ou all-in
//   R (resposta: enfrenta aposta, raise ou all-in)        CALL  | raise ou all-in      | FOLD (contra all-in, sem raise)
//
// Treino: cada decisão do banco vale 1/(mãos da mesma classe no mesmo nó), como na tabela: as 12 mãos de ar de um
// nó são a mesma decisão do solver vista 12 vezes. A tabela-base (range-base.js, o estudo até 13/10/2026) entra
// como amostras agregadas de classe x contexto, com peso 2 por nó: sem ela o banco novo ainda é ralo (entropia
// 0,82 sem a base). LAMBDA, PESO_BASE e as features saíram da mesma medida (tools/medir-range.mjs refaz).
// O tamanho da aposta enfrentada fica fora daqui: as decisões chegam já trazidas ao tamanho de referência e a
// previsão volta ao tamanho de fato pelo deslocamento do range-postflop.js (o mesmo da tabela). Aprender o
// tamanho como feature empatou na medida, e o deslocamento segura a regra "aposta maior, continua menos" onde o
// banco quase não tem aposta grande.
//
// Puro, sem DOM: o transform.js treina (node), o equidade-worker.js e a tela preveem. O avaliador de mão entra
// por parâmetro (eval7Fast do showdown.js nos dois lados: o mesmo ranking no treino e na previsão).

(function (global) {
  'use strict';

  const VERSAO = 1;
  const LAMBDA = 5;      // L2: 3 a 8 empatam na medida; 0,3 confia demais em nó de poucas mãos
  const PESO_BASE = 2;   // cada nó da tabela-base vale 2 decisões do banco
  const FAIXAS = 10;     // faixas do percentil (o efeito não é linear: aposta polariza, o meio passa)
  const ITERACOES = 300;
  const ACOES = ['CHECK', 'BET_P', 'BET_G', 'CALL', 'RAISE', 'FOLD', 'ALLIN'];
  const NAIPES = ['♠', '♥', '♣', '♦'];

  const ehIniciativa = (seq) => seq === 'PRIMEIRO' || seq === 'CHECK';
  const regime = (seq) => (ehIniciativa(seq) ? 'I' : 'R');
  // Contra all-in não existe raise.
  const mascara = (seq) => (seq === 'ALLIN' ? [1, 0, 1] : null);

  // Mix do solver (freqs por ação do range-postflop) no espaço do regime, somando 1.
  function alvo(freqs, seq) {
    const f = (a) => Number(freqs[a]) || 0;
    const v = ehIniciativa(seq) ? [f('CHECK'), f('BET_P'), f('BET_G') + f('ALLIN')] : [f('CALL'), f('RAISE') + f('ALLIN'), f('FOLD')];
    const t = v[0] + v[1] + v[2];
    return t > 0 ? v.map(x => x / t) : null;
  }

  // ---------------------------------------------------------------- percentil da mão feita no board
  // Todas as mãos de duas cartas que o baralho deixa (só o board sai), pela força feita agora. O percentil de uma
  // mão é a fração abaixo dela (empate conta meio). Cartas no formato do app: { val, suit: '♠' }.
  function tabelaPercentil(board, avaliar) {
    const fora = new Set(board.map(c => c.val + c.suit));
    const vivas = [];
    for (let v = 2; v <= 14; v++) for (const s of NAIPES) if (!fora.has(v + s)) vivas.push({ val: v, suit: s });
    const out = new Float64Array(vivas.length * (vivas.length - 1) / 2);
    const mao = [null, null, ...board];
    let k = 0;
    for (let i = 0; i < vivas.length; i++) for (let j = i + 1; j < vivas.length; j++) {
      mao[0] = vivas[i]; mao[1] = vivas[j];
      out[k++] = avaliar(mao);
    }
    return out.sort();
  }

  function percentil(tabela, score) {
    let lo = 0, hi = tabela.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (tabela[m] < score) lo = m + 1; else hi = m; }
    let lo2 = lo, hi2 = tabela.length;
    while (lo2 < hi2) { const m = (lo2 + hi2) >> 1; if (tabela[m] <= score) lo2 = m + 1; else hi2 = m; }
    return (lo + lo2) / 2 / tabela.length;
  }

  // Normalização de features de contexto opcionais (potType, textura, stack/SPR).
  // Quando ausentes (tabela-base ou chamadores legados), não entram no vetor de features — 100% retrocompatível.
  function _potNorm(pot) {
    if (!pot) return null;
    const p = String(pot).toUpperCase();
    if (p.includes('4BET') || p.includes('5BET')) return '4BET+';
    if (p.includes('3BET') || p === 'RR') return '3BET';
    if (p.includes('LIMP')) return 'LIMP';
    if (p.includes('CHECK')) return 'CHECK';
    if (p.includes('SRP')) return 'SRP';
    return null;
  }
  function _texNorm(tex) {
    if (!tex) return null;
    const t = String(tex).toUpperCase();
    if (t.includes('4-FLUSH') || t.includes('3-FLUSH') || t.includes('4-STRAIGHT') || t.includes('BOARD-STRAIGHT') || t.includes('HEAVY-CONN')) return 'VWET';
    if (t.includes('MONOTONE')) return 'MONO';
    if (t.includes('PAIRED') || t.includes('TRIPS')) return 'PAIRED';
    if (t.includes('CONNECTED') || t.includes('WHEEL') || t.includes('DOUBLE-TWO-TONE')) return 'WET';
    if (t.includes('SEMI-DRY') || t.includes('OESD') || t.includes('DYNAMIC')) return 'SEMI';
    return 'DRY';
  }
  function _stkNorm(stk, spr) {
    const sp = Number(spr);
    if (isFinite(sp) && sp > 0) return sp <= 2.5 ? 'RASO' : sp <= 7 ? 'MEDIO' : 'FUNDO';
    const st = Number(stk);
    if (isFinite(st) && st > 0) return st <= 20 ? 'RASO' : st <= 45 ? 'MEDIO' : 'FUNDO';
    return null;
  }

  // ---------------------------------------------------------------- features
  // mao: { classe, pct?, draws? } ou só a classe (texto): sem o percentil e o draw por inteiro, o modelo usa o
  // que a classe diz (é assim que a tabela-base entra no treino).
  // ctx: { rua, papel, pos, seq, mw, potType?, tex?, stk?, spr? }.
  function features(mao, ctx) {
    const m = typeof mao === 'string' ? { classe: mao } : (mao || {});
    const classe = String(m.classe || 'AR');
    const base = classe.split('+')[0], draw = classe.split('+')[1] || 'NADA';
    const s = ctx.seq;
    const f = [
      ['bias', 1],
      ['seq=' + s, 1],
      ['papel=' + ctx.papel + '|' + s, 1],
      ['pos=' + ctx.pos + '|' + ctx.papel + '|' + s, 1],
      ['rua=' + ctx.rua + '|' + s, 1],
      ['ctx=' + ctx.rua + '|' + ctx.papel + '|' + ctx.pos + '|' + s, 1],
      ['mw=' + !!ctx.mw + '|' + s, 1],
      ['base=' + base + '|' + s, 1],
      ['classe=' + classe + '|' + s, 1],
      ['draw=' + draw + '|' + s, 1]
    ];
    const potN = _potNorm(ctx.potType);
    if (potN) f.push(['pot=' + potN + '|' + s, 1]);
    const texN = _texNorm(ctx.tex);
    if (texN) f.push(['tex=' + texN + '|' + s, 1]);
    const stkN = _stkNorm(ctx.stk, ctx.spr);
    if (stkN) f.push(['stk=' + stkN + '|' + s, 1]);
    if (typeof m.pct === 'number' && isFinite(m.pct)) {
      f.push(['pctbin=' + Math.min(FAIXAS - 1, Math.floor(m.pct * FAIXAS)) + '|' + s, 1]);
      f.push(['pct|' + s, m.pct - 0.5]);
    }
    if (m.draws) {
      const d = m.draws;
      f.push(['fd=' + (d.fd ? d.fd.tier : 'none') + '|' + s, 1]);
      f.push(['sd=' + (d.outsSeq >= 2 ? 'OE' : d.outsSeq === 1 ? 'GS' : 'none') + '|' + s, 1]);
      if (d.bdfd) f.push(['bdfd|' + s, 1]);
      if (d.bdsd >= 2) f.push(['bdsd|' + s, 1]);
    }
    return f;
  }

  // ---------------------------------------------------------------- treino (softmax + L2, L-BFGS)
  // amostras: [{ x: [[j, v]], q: [3], w, mask? }]. Perda = soma dos pesos x entropia cruzada contra o mix do solver
  // + LAMBDA/2 x |W|². Determinístico: começa do zero e não sorteia nada.
  function _perda(W, grad, amostras, lambda) {
    let L = 0;
    grad.fill(0);
    const z = [0, 0, 0], e = [0, 0, 0];
    for (const a of amostras) {
      z[0] = z[1] = z[2] = 0;
      for (const [j, v] of a.x) { z[0] += W[j * 3] * v; z[1] += W[j * 3 + 1] * v; z[2] += W[j * 3 + 2] * v; }
      const mk = a.mask || [1, 1, 1];
      let mx = -Infinity;
      for (let k = 0; k < 3; k++) if (mk[k] && z[k] > mx) mx = z[k];
      let soma = 0;
      for (let k = 0; k < 3; k++) { e[k] = mk[k] ? Math.exp(z[k] - mx) : 0; soma += e[k]; }
      for (let k = 0; k < 3; k++) {
        if (!mk[k]) continue;
        const p = e[k] / soma;
        if (a.q[k] > 0) L -= a.w * a.q[k] * Math.log(Math.max(1e-12, p));
        const gk = a.w * (p - a.q[k]);
        if (gk !== 0) for (const [j, v] of a.x) grad[j * 3 + k] += gk * v;
      }
    }
    for (let i = 0; i < W.length; i++) { L += 0.5 * lambda * W[i] * W[i]; grad[i] += lambda * W[i]; }
    return L;
  }

  const _dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

  function treinar(amostras, nFeat, lambda = LAMBDA, iteracoes = ITERACOES) {
    const W = new Float64Array(nFeat * 3);
    let g = new Float64Array(W.length);
    let f = _perda(W, g, amostras, lambda);
    const S = [], Y = [], MEM = 7;
    const Wn = new Float64Array(W.length), gn = new Float64Array(W.length);
    for (let it = 0; it < iteracoes; it++) {
      // Direção de L-BFGS (duas voltas sobre as últimas MEM diferenças).
      const q = Float64Array.from(g), alfa = [];
      for (let i = S.length - 1; i >= 0; i--) {
        alfa[i] = _dot(S[i], q) / _dot(Y[i], S[i]);
        for (let k = 0; k < q.length; k++) q[k] -= alfa[i] * Y[i][k];
      }
      const gama = S.length ? _dot(S[S.length - 1], Y[Y.length - 1]) / _dot(Y[Y.length - 1], Y[Y.length - 1]) : 1 / Math.max(1, Math.sqrt(_dot(g, g)));
      for (let k = 0; k < q.length; k++) q[k] *= gama;
      for (let i = 0; i < S.length; i++) {
        const b = _dot(Y[i], q) / _dot(Y[i], S[i]);
        for (let k = 0; k < q.length; k++) q[k] += S[i][k] * (alfa[i] - b);
      }
      // Busca em linha com a condição de Armijo.
      const gd = _dot(g, q);
      let t = 1, fn = f;
      for (let ls = 0; ls < 30; ls++) {
        for (let k = 0; k < W.length; k++) Wn[k] = W[k] - t * q[k];
        fn = _perda(Wn, gn, amostras, lambda);
        if (fn <= f - 1e-4 * t * gd) break;
        t *= 0.5;
      }
      const s = new Float64Array(W.length), y = new Float64Array(W.length);
      for (let k = 0; k < W.length; k++) { s[k] = Wn[k] - W[k]; y[k] = gn[k] - g[k]; }
      if (_dot(s, y) > 1e-12) { S.push(s); Y.push(y); if (S.length > MEM) { S.shift(); Y.shift(); } }
      W.set(Wn);
      g = Float64Array.from(gn);
      const melhora = f - fn;
      f = fn;
      if (Math.abs(melhora) < 1e-9 * Math.max(1, Math.abs(f))) break;
    }
    return W;
  }

  // ---------------------------------------------------------------- montagem do modelo
  // decisoes: [{ no, ctx, classe, mao?, freqs }] (uma por mão de cada nó, o mix do solver nas ACOES do range-postflop,
  // resposta a aposta já no tamanho de referência); base: a tabela-base { v: 2, ctx: { 'RUA|PAPEL|POS|SEQ|HU|MW':
  // { classe: [nós, ...somas] } } } (a tabela já guarda tudo no tamanho de referência).
  function montar(decisoes, base, opcoes) {
    const o = Object.assign({ lambda: LAMBDA, pesoBase: PESO_BASE }, opcoes);
    const porNoClasse = new Map();
    for (const d of decisoes) { const k = d.no + '\n' + d.classe; porNoClasse.set(k, (porNoClasse.get(k) || 0) + 1); }
    const brutas = { I: [], R: [] };
    const nos = new Set();
    for (const d of decisoes) {
      const q = alvo(d.freqs, d.ctx.seq);
      if (!q) continue;
      nos.add(d.no);
      brutas[regime(d.ctx.seq)].push({ f: features(d.mao || d.classe, d.ctx), q, w: 1 / porNoClasse.get(d.no + '\n' + d.classe), mask: mascara(d.ctx.seq) });
    }
    let nosBase = 0;
    if (base && base.v === 2 && base.ctx) {
      for (const [k, porClasse] of Object.entries(base.ctx)) {
        const [rua, papel, pos, seq, mw] = k.split('|');
        const ctx = { rua, papel, pos, seq, mw: mw === 'MW' };
        for (const [classe, v] of Object.entries(porClasse)) {
          const n = v[0];
          if (!(n > 0)) continue;
          const freqs = {};
          ACOES.forEach((a, i) => { freqs[a] = v[i + 1] / n; });
          const q = alvo(freqs, seq);
          if (!q) continue;
          nosBase += n;
          brutas[regime(seq)].push({ f: features(classe, ctx), q, w: o.pesoBase * n, mask: mascara(seq) });
        }
      }
    }
    const regimes = {};
    for (const r of ['I', 'R']) {
      const idx = new Map();
      const amostras = brutas[r].map(a => ({ x: a.f.map(([nome, v]) => [idx.has(nome) ? idx.get(nome) : idx.set(nome, idx.size).get(nome), v]), q: a.q, w: a.w, mask: a.mask }));
      const W = amostras.length ? treinar(amostras, idx.size, o.lambda) : new Float64Array(0);
      regimes[r] = { nomes: [...idx.keys()], W: Array.from(W, x => Math.round(x * 1e5) / 1e5) };
    }
    return { v: VERSAO, lambda: o.lambda, pesoBase: o.pesoBase, regimes, treino: { decisoes: decisoes.length, nos: nos.size, nosBase } };
  }

  // ---------------------------------------------------------------- previsão
  // O índice dos nomes é montado uma vez por modelo (o modelo atravessa o postMessage como objeto simples).
  const _indices = new WeakMap();
  function _indice(modelo, r) {
    let m = _indices.get(modelo);
    if (!m) { m = {}; _indices.set(modelo, m); }
    if (!m[r]) m[r] = new Map(modelo.regimes[r].nomes.map((n, i) => [n, i]));
    return m[r];
  }

  // P(ação | mão, contexto) no espaço do regime: I = [CHECK, aposta até 55%, aposta maior ou all-in];
  // R = [CALL, raise ou all-in, FOLD], no tamanho de referência (o range-postflop.js leva ao tamanho enfrentado).
  function prever(modelo, mao, ctx) {
    const r = regime(ctx.seq);
    const reg = modelo.regimes[r];
    const idx = _indice(modelo, r);
    const z = [0, 0, 0];
    for (const [nome, v] of features(mao, ctx)) {
      const j = idx.get(nome);
      if (j == null) continue; // feature que o treino nunca viu: sem efeito
      z[0] += reg.W[j * 3] * v; z[1] += reg.W[j * 3 + 1] * v; z[2] += reg.W[j * 3 + 2] * v;
    }
    const mk = mascara(ctx.seq) || [1, 1, 1];
    let mx = -Infinity;
    for (let k = 0; k < 3; k++) if (mk[k] && z[k] > mx) mx = z[k];
    const e = z.map((x, k) => (mk[k] ? Math.exp(x - mx) : 0));
    const soma = e[0] + e[1] + e[2];
    return e.map(x => x / soma);
  }

  function valido(modelo) {
    return !!(modelo && modelo.v === VERSAO && modelo.regimes && modelo.regimes.I && modelo.regimes.R);
  }

  global.RangeModelo = { VERSAO, LAMBDA, PESO_BASE, FAIXAS, regime, alvo, features, treinar, montar, prever, valido, tabelaPercentil, percentil };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).RangeModelo;
}
