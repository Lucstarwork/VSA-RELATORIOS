// Regressão do DBCodec (compactação/hidratação lossless + estatísticas) e do motor-worker.js.
// Roda: node tests/db-codec.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import url from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, '..', 'public');

const DBCodec = require('../public/db-codec.js');
const Identidade = require('../public/identidade.js');
const PreflopEngine = require('../public/preflop-engine.js');
const { construirDB } = require('../server/transform.js');

let pass = 0, fail = 0;
function check(nome, cond, extra) {
  if (cond) pass++;
  else { fail++; console.error('FALHOU:', nome, extra !== undefined ? '→ ' + JSON.stringify(extra) : ''); }
}

// 1. Monta um DB real pequeno via construirDB (pré + pós + HU + MW + Format outro + bb + dec + stk)
const HP = ['Stack_Bucket', 'Position_vs_Agg', 'Agg_Def', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Flop_Action_Seq', 'Bet_Raise_Category', 'Recommended_Action', 'Frequency', 'Sizing', 'Format', 'Villains'];
const HO = ['My_Position', 'My_Hand', 'Stack_Bucket', 'Action_Type', 'PFR_Position', 'Num_Players_In_Pot', 'Bet_Raise_Size_BB', 'Recommended_Action', 'Frequency', 'Sizing', 'Bet_Raise_Category', 'Inferido?', 'Format', 'Villains'];
const dados = {
  F_SRP: [HP,
    ['30', 'IP', 'AGRESSOR', 'K-High Rainbow Dry', 'AeKo', 'TPTK', 'BB', 'PFC_Check', 'N/A', 'Bet', '0.8', '0.25', 'CHIP / EV', ''],
    ['30', 'IP', 'AGRESSOR', 'K-High Rainbow Dry', 'AeKo', 'TPTK', 'BB', 'PFC_Check', 'N/A', 'Check', '0.2', '-', 'CHIP / EV', ''],
    ['30', 'OPP', 'DEFENSOR', 'K-High Rainbow Dry', 'QcJc', 'Q-High (BDFD)', 'MW', 'PFR_Bet', 'Bet_Small', 'Call', '0.65', '-', 'CHIP / EV', 'UTG1 / HJ'],
    ['30', 'OPP', 'DEFENSOR', 'K-High Rainbow Dry', 'QcJc', 'Q-High (BDFD)', 'MW', 'PFR_Bet', 'Bet_Small', 'Fold', '0.35', '-', 'CHIP / EV', 'UTG1 / HJ'],
    ['30', 'IP', 'AGRESSOR', 'K-High Rainbow Dry', 'AeKo', 'TPTK', 'BB', 'PFC_Check', 'N/A', 'Check', '1', '-', 'ICM', '']
  ],
  vs_Open: [HO,
    ['BB', 'A2s', '30', 'vs_Raise', 'CO', '1', '2', 'CALL', '0.7', '-', 'Open - Padrão', '', 'CHIP / EV', ''],
    ['BB', 'A2s', '30', 'vs_Raise', 'CO', '1', '2', 'RAISE', '0.3', '3x', 'Open - Padrão', '', 'CHIP / EV', ''],
    ['BB', 'A3s', '10', 'vs_Raise', 'CO', '1', '2', 'ALL-IN', '1', 'All-in', 'Open - Padrão', '', 'CHIP / EV', ''],
    ['BTN', 'KQs', '6', 'vs_Raise', 'HJ', '1', '2', 'RAISE', '1', '3x', 'Open - Padrão', '', 'CHIP / EV', '']
  ]
};

const dbOrig = construirDB(dados, 'ALL');
dbOrig._META.versao = 'abc123def4567890';
const rawJson = JSON.stringify(dbOrig);
const pack = DBCodec.compactarDB(dbOrig);
const packJson = JSON.stringify(pack);
const dbHid = DBCodec.hidratarDB(JSON.parse(packJson));

check('compactação não muta o DB original (_META.planilha e aba/linha preservados)',
  !!dbOrig._META.planilha && Object.values(dbOrig.ABSURDA)[0][0].aba != null && Object.values(dbOrig.ABSURDA)[0][0].linha != null);
check('pacote compacto remove _META.planilha e campos só de servidor',
  dbHid._META.planilha === undefined && Object.values(dbHid.ABSURDA)[0][0].aba === undefined && Object.values(dbHid.ABSURDA)[0][0].color === undefined);
check('pacote compacto é menor que JSON bruto mesmo em DB minúsculo',
  packJson.length < rawJson.length, { pack: packJson.length, raw: rawJson.length });
check('hidratarDB em DB já expandido (legado) devolve intacto',
  DBCodec.hidratarDB(dbOrig) === dbOrig);

// Verifica paridade de todos os 16 dicts e campos relevantes (type, freq, sizing, mw, vil, fmt, bb, dec, stk)
const CAMPOS = ['type', 'freq', 'sizing', 'mw', 'vil', 'fmt', 'bb', 'dec', 'stk'];
let diffs = 0;
for (const d of DBCodec.DICTS_LOOKUP) {
  const ko = Object.keys(dbOrig[d] || {}).sort();
  const kh = Object.keys(dbHid[d] || {}).sort();
  if (JSON.stringify(ko) !== JSON.stringify(kh)) { diffs++; continue; }
  for (const k of ko) {
    const lo = dbOrig[d][k], lh = dbHid[d][k];
    if (lo.length !== lh.length) { diffs++; continue; }
    for (let i = 0; i < lo.length; i++) {
      for (const c of CAMPOS) {
        if (lo[i][c] !== lh[i][c]) { diffs++; break; }
      }
    }
  }
}
check('round-trip lossless em todos os 16 dicts e todos os 9 campos operacionais', diffs === 0, diffs);
check('COBERTURA, INFERIDA, ESTRATEGIA_POS e PADRAO_APOSTA preservados',
  JSON.stringify(dbHid.COBERTURA) === JSON.stringify(dbOrig.COBERTURA)
  && JSON.stringify(dbHid.INFERIDA) === JSON.stringify(dbOrig.INFERIDA)
  && JSON.stringify(dbHid.ESTRATEGIA_POS) === JSON.stringify(dbOrig.ESTRATEGIA_POS)
  && JSON.stringify(dbHid.PADRAO_APOSTA) === JSON.stringify(dbOrig.PADRAO_APOSTA));

// 2. Estatísticas off-thread
const stats = DBCodec.calcularEstatisticasDB(dbHid, 'cache', 1700000000000);
check('calcularEstatisticasDB conta pré-flop, pós-flop e meta corretamente',
  stats.meta.linhas === dbOrig._META.linhas
  && stats.pre.total === 3
  && stats.pos.porRua.FLOP === 2
  && stats.niveis.ABSURDA.chaves === Object.keys(dbOrig.ABSURDA).length, stats);

// 3. PreflopEngine.extrairIndice + carregarIndice === indexarDB
const n1 = PreflopEngine.indexarDB(dbOrig);
const nosOrig = PreflopEngine._interno.nos().size;
const pacoteIdx = PreflopEngine.extrairIndice(dbHid);
const n2 = PreflopEngine.carregarIndice(pacoteIdx);
check('PreflopEngine extrairIndice + carregarIndice produz mesma contagem que indexarDB',
  n1 === n2 && n2 === 3 && PreflopEngine._interno.nos().size === nosOrig, { n1, n2, nosOrig });

// 4. Integração real do motor-worker.js em VM isolado (como Web Worker)
const recebidas = [];
const sandbox = {
  console,
  Float32Array,
  Uint8Array,
  Int32Array,
  Map,
  Set,
  Date,
  Math,
  JSON,
  Object,
  Array,
  String,
  Number,
  Boolean,
  Error,
  RegExp,
  isFinite,
  isNaN,
  parseFloat,
  parseInt,
  postMessage: (data, transfer) => recebidas.push({ data, transfer }),
  importScripts: (...arqs) => {
    for (const arq of arqs) {
      const code = fs.readFileSync(path.join(PUBLIC, arq), 'utf8');
      vm.runInContext(code, ctx, { filename: arq });
    }
  }
};
sandbox.self = sandbox;
sandbox.globalThis = sandbox;
const ctx = vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(PUBLIC, 'motor-worker.js'), 'utf8'), ctx, { filename: 'motor-worker.js' });

// 4a. INIT com payload compactado
sandbox.onmessage({ data: { type: 'INIT', texto: JSON.stringify({ source: 'cache', db: pack }), source: 'cache', reqId: 1 } });
const ready = recebidas.shift();
check('motor-worker INIT compacto responde READY com meta, preIndice, stats e transferables',
  ready && ready.data.type === 'READY' && ready.data.reqId === 1
  && ready.data.meta.versao === 'abc123def4567890'
  && ready.data.preIndice.n === 3
  && ready.data.stats.pre.total === 3
  && Array.isArray(ready.transfer) && ready.transfer.length > 0, ready && ready.data && ready.data.type);

// 4b. SEARCH pós-flop MW no worker hidratado
const mwKey = Object.keys(dbOrig.ABSURDA).find(k => k.startsWith('FLOP_') && k.includes('MW'));
sandbox.onmessage({
  data: {
    type: 'SEARCH',
    candidatos: [{ matchType: 'ABSURDA', dict: 'ABSURDA', key: mwKey }],
    formato: 'CHIP / EV',
    villains: 'UTG1 / HJ',
    bb: null,
    payload: { isPreflop: false, keyPerfeita: mwKey }
  }
});
const resPos = recebidas.shift();
check('motor-worker SEARCH pós-flop MW devolve NÓ com Call/Fold corretos',
  resPos && resPos.data.type === 'RESULT' && resPos.data.matchType === 'NO'
  && resPos.data.actionsList.length === 2
  && resPos.data.actionsList[0].type === 'CALL', resPos && resPos.data);

// 4c. SEARCH pré-flop com guardião de stack curto (6bb AUXILIAR RAISE -> ALL-IN)
const preAuxKey = Object.keys(dbOrig.AUXILIAR).find(k => k.startsWith('PREFLOP_') && k.includes('KQs'));
sandbox.onmessage({
  data: {
    type: 'SEARCH',
    candidatos: [
      { matchType: 'ABSURDA', dict: 'ABSURDA', key: 'PREFLOP_6_BTN_KQs_vs_Raise_CO_1_Open - Padrão' },
      { matchType: 'AUXILIAR', dict: 'AUXILIAR', key: preAuxKey }
    ],
    formato: 'CHIP / EV',
    villains: '',
    bb: 2,
    payload: { isPreflop: true, stackBB: 6, posicao: 'BTN', selectedAcao: 'vs_Raise' }
  }
});
const resPre = recebidas.shift();
check('motor-worker SEARCH pré-flop aplica GuardiaoPreflop (6bb AUXILIAR Raise -> ALL-IN)',
  resPre && resPre.data.type === 'RESULT' && resPre.data.actionsList[0].type === 'ALL-IN', resPre && resPre.data);

// 4d. INIT com JSON corrompido devolve INIT_ERROR sem quebrar o worker
sandbox.onmessage({ data: { type: 'INIT', texto: '{corrompido', reqId: 99 } });
const errMsg = recebidas.shift();
check('motor-worker INIT inválido devolve INIT_ERROR com reqId',
  errMsg && errMsg.data.type === 'INIT_ERROR' && errMsg.data.reqId === 99, errMsg && errMsg.data);

console.log(`\ndb-codec: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
