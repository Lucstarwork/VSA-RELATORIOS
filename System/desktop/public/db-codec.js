// desktop/public/db-codec.js
// Compactação e hidratação lossless do DB entre servidor (/api/db?formato=compacto)
// e motor-worker.js, mais cálculo das estatísticas do dashboard fora do main-thread.
//
// Por que existe:
//   construirDB() compartilha cada acaoObj por referência entre até 16 dicionários
//   (ABSURDA..FAMILIA, PRE_STACK), mas JSON.stringify() perde esse compartilhamento e
//   repete cada objeto + campos só de auditoria (color, bg, aba, linha) — gerando ~102 MB.
//   Deduplicando as ações num pool indexado por inteiro e removendo os campos só de servidor,
//   o payload cai ~5x (~102 MB -> ~16-22 MB), acelerando rede, IndexedDB e JSON.parse.

(function (global) {
  'use strict';

  const DICTS_LOOKUP = [
    'ABSURDA', 'PERFEITA', 'ABSURDA_VA', 'PERFEITA_VA',
    'TRANSICAO', 'VILAO_STACK', 'STACK', 'VILAO',
    'AUXILIAR', 'GENERICA', 'CLUSTER', 'POSICAO',
    'PAPEL', 'PISO', 'FAMILIA', 'PRE_STACK'
  ];

  // Ordem das bandas visíveis no modal de estatísticas (mesmo conjunto de BANDAS_DB no index.html).
  const DICTS_STATS = [
    'ABSURDA', 'PERFEITA', 'PRE_STACK', 'TRANSICAO', 'VILAO_STACK',
    'STACK', 'VILAO', 'AUXILIAR', 'GENERICA', 'CLUSTER',
    'POSICAO', 'PAPEL', 'PISO', 'FAMILIA'
  ];

  const ACOES_PRE_CONHECIDAS = [
    'vs_Raise_and_3Bet', 'vs_Raise_and_4Bet', 'vs_Raise_and_5Bet',
    'vs_All-in', 'vs_SB_Limp', 'vs_SB_Raise', 'Squeeze_Opp',
    'vs_Raise', 'vs_3Bet', 'vs_4Bet', 'vs_5Bet', 'vs_Limp',
    'vs_RR', 'vs_RRR', 'Unopened'
  ];

  function _intern(arr, map, val) {
    const s = val == null ? '' : String(val);
    let idx = map.get(s);
    if (idx === undefined) {
      idx = arr.length;
      arr.push(s);
      map.set(s, idx);
    }
    return idx;
  }

  // Compacta o DB gerado por construirDB() sem mutar o original (o original continua
  // intacto no servidor para /api/audit com aba/linha/_META.planilha).
  function compactarDB(db) {
    if (!db || db._compact === 1) return db;

    const T = [], tMap = new Map();
    const S = [], sMap = new Map();
    const V = [], vMap = new Map();
    const F = [], fMap = new Map();
    const A = [];
    const objId = new Map(); // fast-path por identidade (mesmo objeto em vários dicts)
    const valId = new Map(); // dedup por valor canônico (ex.: milhares de FOLD 100%)

    function idAcao(a) {
      let id = objId.get(a);
      if (id !== undefined) return id;

      const ti = _intern(T, tMap, a.type);
      const si = _intern(S, sMap, a.sizing);
      const freq = a.freq;
      let flags = 0;
      let vi = -1, fi = -1;
      if (a.mw) flags |= 1;
      if (a.vil !== undefined && a.vil !== '') { flags |= 2; vi = _intern(V, vMap, a.vil); }
      if (a.fmt !== undefined && a.fmt !== '') { flags |= 4; fi = _intern(F, fMap, a.fmt); }
      if (a.bb !== undefined && a.bb !== null) flags |= 8;
      if (a.dec !== undefined && a.dec !== null) flags |= 16;
      if (a.stk !== undefined && a.stk !== null) flags |= 32;

      const vk = flags === 0
        ? `${ti}|${freq}|${si}`
        : `${ti}|${freq}|${si}|${flags}|${vi}|${fi}|${a.bb ?? ''}|${a.dec ?? ''}|${a.stk ?? ''}`;
      id = valId.get(vk);
      if (id === undefined) {
        id = A.length;
        if (flags === 0) {
          A.push([ti, freq, si]);
        } else {
          const tup = [ti, freq, si, flags];
          if (flags & 2) tup.push(vi);
          if (flags & 4) tup.push(fi);
          if (flags & 8) tup.push(a.bb);
          if (flags & 16) tup.push(a.dec);
          if (flags & 32) tup.push(a.stk);
          A.push(tup);
        }
        valId.set(vk, id);
      }
      objId.set(a, id);
      return id;
    }

    const D = {};
    for (let di = 0; di < DICTS_LOOKUP.length; di++) {
      const nome = DICTS_LOOKUP[di];
      const src = db[nome];
      if (!src) continue;
      const keys = Object.keys(src);
      if (!keys.length) continue;
      const dst = {};
      for (let ki = 0; ki < keys.length; ki++) {
        const k = keys[ki];
        const lista = src[k];
        if (!Array.isArray(lista)) continue;
        const ids = new Array(lista.length);
        for (let i = 0; i < lista.length; i++) ids[i] = idAcao(lista[i]);
        dst[k] = ids;
      }
      D[nome] = dst;
    }

    // _META enxuto pro cliente (planilha é diagnóstico só da auditoria no servidor).
    let meta = db._META;
    if (meta && meta.planilha !== undefined) {
      meta = Object.assign({}, meta);
      delete meta.planilha;
    }

    return {
      _compact: 1,
      _META: meta,
      T, S, V, F, A, D,
      COBERTURA: db.COBERTURA,
      INFERIDA: db.INFERIDA,
      ESTRATEGIA_POS: db.ESTRATEGIA_POS,
      MODELO_RANGE: db.MODELO_RANGE,
      PADRAO_APOSTA: db.PADRAO_APOSTA
    };
  }

  // Hidrata um DB compactado de volta ao formato canônico esperado por Identidade.casar,
  // PreflopEngine e estatísticas. Se receber um DB já expandido, devolve sem tocar.
  function hidratarDB(raw) {
    if (!raw || raw._compact !== 1) return raw;

    const { T, S, V, F, A, D } = raw;
    const pool = new Array(A.length);
    for (let i = 0; i < A.length; i++) {
      const tup = A[i];
      const obj = { type: T[tup[0]], freq: tup[1], sizing: S[tup[2]] };
      if (tup.length > 3) {
        const flags = tup[3];
        let p = 4;
        if (flags & 1) obj.mw = true;
        if (flags & 2) obj.vil = V[tup[p++]];
        if (flags & 4) obj.fmt = F[tup[p++]];
        if (flags & 8) obj.bb = tup[p++];
        if (flags & 16) obj.dec = tup[p++];
        if (flags & 32) obj.stk = tup[p++];
      }
      pool[i] = obj;
    }

    const db = {
      _META: raw._META,
      COBERTURA: raw.COBERTURA || {},
      INFERIDA: raw.INFERIDA || {},
      ESTRATEGIA_POS: raw.ESTRATEGIA_POS,
      MODELO_RANGE: raw.MODELO_RANGE,
      PADRAO_APOSTA: raw.PADRAO_APOSTA
    };

    for (let di = 0; di < DICTS_LOOKUP.length; di++) {
      const nome = DICTS_LOOKUP[di];
      const src = D && D[nome];
      const dst = {};
      if (src) {
        const keys = Object.keys(src);
        for (let ki = 0; ki < keys.length; ki++) {
          const k = keys[ki];
          const ids = src[k];
          const lista = new Array(ids.length);
          for (let j = 0; j < ids.length; j++) lista[j] = pool[ids[j]];
          dst[k] = lista;
        }
      }
      db[nome] = dst;
    }

    return db;
  }

  // Estatísticas do dashboard (mesmo formato usado por _renderizarStatsModal no index.html).
  // Roda no motor-worker logo após hidratar o DB: zero bloqueio no main-thread.
  function calcularEstatisticasDB(db, source, timestamp) {
    if (!db) return null;
    const ts = timestamp || Date.now();
    const fonte = source || 'unknown';
    const meta = db._META || {};

    const stats = {
      meta: {
        schema: meta.schema != null ? meta.schema : '?',
        linhas: meta.linhas != null ? meta.linhas : 0,
        warnings: meta.warnings || [],
        source: fonte,
        timestamp: ts
      },
      niveis: {},
      niveisPorRua: {},
      pre: { total: 0, porPos: {}, porBucket: {}, porAcao: {}, topMaos: {} },
      pos: {
        total: 0,
        porRua: { FLOP: 0, TURN: 0, RIVER: 0 },
        topTexturas: {},
        topForcas: {},
        texturasPorRua: { FLOP: {}, TURN: {}, RIVER: {} },
        tiposPorRua: { FLOP: {}, TURN: {}, RIVER: {} }
      }
    };

    const ruasH = ['ALL', 'PREFLOP', 'FLOP', 'TURN', 'RIVER'];
    for (const r of ruasH) {
      stats.niveisPorRua[r] = {};
      for (const n of DICTS_STATS) stats.niveisPorRua[r][n] = { chaves: 0, acoes: 0 };
    }

    for (const n of DICTS_STATS) {
      const dict = db[n] || {};
      const keys = Object.keys(dict);
      let acoes = 0;
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const c = dict[k].length;
        acoes += c;
        let rua = null;
        if (k.startsWith('PREFLOP_')) rua = 'PREFLOP';
        else if (k.startsWith('FLOP_')) rua = 'FLOP';
        else if (k.startsWith('TURN_')) rua = 'TURN';
        else if (k.startsWith('RIVER_')) rua = 'RIVER';
        if (!rua) continue;
        stats.niveisPorRua[rua][n].chaves++;
        stats.niveisPorRua[rua][n].acoes += c;
        stats.niveisPorRua.ALL[n].chaves++;
        stats.niveisPorRua.ALL[n].acoes += c;
      }
      stats.niveis[n] = { chaves: keys.length, acoes };
    }

    function _extrairAcao(restoChave) {
      for (let i = 0; i < ACOES_PRE_CONHECIDAS.length; i++) {
        const a = ACOES_PRE_CONHECIDAS[i];
        if (restoChave === a || restoChave.startsWith(a + '_')) return a;
      }
      return 'OUTRO';
    }

    const absKeys = Object.keys(db.ABSURDA || {});
    for (let i = 0; i < absKeys.length; i++) {
      const k = absKeys[i];
      if (!k.startsWith('PREFLOP_')) continue;
      stats.pre.total++;
      const partes = k.slice(8).split('_');
      if (partes.length < 4) continue;
      const stack = partes[0], pos = partes[1], mao = partes[2];
      const resto = partes.slice(3).join('_');
      const acao = _extrairAcao(resto);
      stats.pre.porBucket[stack] = (stats.pre.porBucket[stack] || 0) + 1;
      stats.pre.porPos[pos] = (stats.pre.porPos[pos] || 0) + 1;
      stats.pre.porAcao[acao] = (stats.pre.porAcao[acao] || 0) + 1;
      stats.pre.topMaos[mao] = (stats.pre.topMaos[mao] || 0) + 1;
    }

    const texRe = /_((?:A-High|K-High|Q-High|J-High|10-High|Mid|Low)[^_]+?(?:Rainbow|Double-Two-Tone|Two-Tone|Monotone|4-Flush)[^_]+?(?:Semi-Dry|Dry|Connected|Heavy-Conn|Dynamic)(?:\s+\[(?:BW|WH)\])?)_/;
    const perfKeys = Object.keys(db.PERFEITA || {});
    for (let i = 0; i < perfKeys.length; i++) {
      const k = perfKeys[i];
      let rua = null;
      if (k.startsWith('FLOP_')) rua = 'FLOP';
      else if (k.startsWith('TURN_')) rua = 'TURN';
      else if (k.startsWith('RIVER_')) rua = 'RIVER';
      if (!rua) continue;
      stats.pos.total++;
      stats.pos.porRua[rua]++;
      const partes = k.split('_');
      if (partes.length > 1) {
        const potType = partes[1];
        stats.pos.tiposPorRua[rua][potType] = (stats.pos.tiposPorRua[rua][potType] || 0) + 1;
      }
      const texMatch = k.match(texRe);
      if (texMatch) {
        const tex = texMatch[1];
        stats.pos.topTexturas[tex] = (stats.pos.topTexturas[tex] || 0) + 1;
        stats.pos.texturasPorRua[rua][tex] = (stats.pos.texturasPorRua[rua][tex] || 0) + 1;
      }
    }

    return stats;
  }

  global.DBCodec = {
    DICTS_LOOKUP,
    DICTS_STATS,
    compactarDB,
    hidratarDB,
    calcularEstatisticasDB
  };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).DBCodec;
}
