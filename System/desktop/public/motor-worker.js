// desktop/public/motor-worker.js
// Worker principal de lookup do DB (bandas de confiança + guardiões pré-flop).
//
// Fonte única de verdade via importScripts (substitui o antigo blob inline <script id="gto-worker">
// do index.html, que duplicava ~390 linhas de identidade.js e guardiao-stack-tier.mjs).
//
// Responsabilidades fora da thread principal:
//   1. INIT: faz o único JSON.parse do /api/db (compacto ou legado), hidrata via DBCodec.hidratarDB(),
//      extrai o índice pré-flop (TypedArrays transferidos zero-copy) e calcula as estatísticas do
//      dashboard. Resultado: 0 ms de JSON.parse e 0 ms de estatísticas no main-thread.
//   2. SEARCH: executa Identidade.casar() e GuardiaoPreflop.aplicarGuardioesPreflop() em O(1).

importScripts(
  'identidade.js',
  'guardiao-preflop.js',
  'db-codec.js',
  'preflop-equity-169.js',
  'preflop-engine.js'
);

self.DB = null;

self.onmessage = function (e) {
  const msg = e.data;

  if (msg.type === 'INIT') {
    try {
      const j = JSON.parse(msg.texto);
      const db = DBCodec.hidratarDB(j.db);
      self.DB = db;

      const fonte = msg.source || j.source || 'sheets';
      const preIndice = PreflopEngine.extrairIndice(db);
      const stats = DBCodec.calcularEstatisticasDB(db, fonte);

      // Transfere os TypedArrays do índice pré-flop zero-copy pro main-thread.
      const transfer = [];
      for (let i = 0; i < preIndice.nos.length; i++) {
        const stacks = preIndice.nos[i][1];
        for (let k = 0; k < stacks.length; k++) {
          transfer.push(stacks[k][1].buffer, stacks[k][2].buffer);
        }
      }

      self.postMessage({
        type: 'READY',
        reqId: msg.reqId,
        meta: db._META || null,
        source: fonte,
        ESTRATEGIA_POS: db.ESTRATEGIA_POS || null,
        MODELO_RANGE: db.MODELO_RANGE || null,
        PADRAO_APOSTA: db.PADRAO_APOSTA || null,
        preIndice: preIndice,
        stats: stats
      }, transfer);
    } catch (err) {
      self.postMessage({
        type: 'INIT_ERROR',
        reqId: msg.reqId,
        error: err && err.message ? err.message : String(err)
      });
    }
  } else if (msg.type === 'SEARCH') {
    if (!self.DB) return;

    const _r = Identidade.casar(msg.candidatos, self.DB, msg.formato, msg.villains, msg.bb);
    let actionsList = _r.actionsList;
    const matchType = _r.matchType;
    const matchedKey = _r.matchedKey;
    const origem = _r.origem || null;
    const cobertura = _r.cobertura || null;
    const pendente = _r.pendente || null;
    const dict = _r.dict || null;

    if (msg.payload && msg.payload.isPreflop === true) {
      const stackBB = msg.payload.stackBB;
      const posicao = msg.payload.posicao;
      const selAcao = msg.payload.selectedAcao;
      const g = GuardiaoPreflop.aplicarGuardioesPreflop(
        actionsList,
        dict === 'PRE_STACK' ? 'PRE_STACK' : matchType,
        stackBB,
        posicao,
        selAcao
      );
      if (g.curto > 0) {
        console.log('[GUARDIÃO] ' + matchedKey + ' stack=' + stackBB + 'bb pos=' + posicao + ' selAcao=' + selAcao + ' → ' + g.curto + ' ação(ões) → All-in');
      }
      if (g.profundo > 0) {
        console.log('[GUARDIÃO-PROFUNDO] ' + matchType + ' ' + matchedKey + ' stack=' + stackBB + 'bb selAcao=' + selAcao + ' → ' + g.profundo + ' All-in → Raise');
      }
      actionsList = g.actionsList;
    }

    self.postMessage({
      type: 'RESULT',
      actionsList: actionsList,
      matchType: matchType,
      matchedKey: matchedKey,
      origem: origem,
      cobertura: cobertura,
      pendente: pendente,
      dict: dict,
      payload: msg.payload
    });
  }
};
