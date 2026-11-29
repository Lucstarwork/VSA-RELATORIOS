// Servidor Express. Lê o Sheets via API + o acervo (SQLite no OneDrive), transforma no DB, serve
// o frontend estático. Endpoints: GET /api/db, GET /api/db/versao, POST /api/refresh,
// GET /api/health, /api/audit, GET /api/acervo/estado, POST /api/acervo/promover.
// No app roda em processo próprio (server/processo.js): o trabalho síncrono pesado daqui
// (construirDB ~0,9 s) não pode rodar no processo principal do Electron, que entrega o input da janela.

const crypto = require('crypto');
const express = require('express');
const path = require('path');

const { lerAbas, lerVersaoAcervo, gravarVersaoAcervo, apagarLinhas } = require('./sheets');
const { ABAS_DE_DADOS, construirDB, DB_SCHEMA } = require('./transform');
const DBCodec = require('../public/db-codec');
const acervo = require('./acervo');
const { Cache } = require('./cache');
const { buildAuditWorkbook } = require('./audit-xlsx');
const pkg = require('../package.json');

// Em modo CLI direto carrega .env aqui; no Electron quem chama já preparou o env.
if (require.main === module) {
  require('dotenv').config();
}

const CACHE_TTL_MS = parseInt(process.env.CACHE_TTL_MS || String(6 * 60 * 60 * 1000), 10);

const app = express();
const cache = new Cache(CACHE_TTL_MS);

app.use(express.json());
// O DB tem ~100 MB: resposta de API não vai pro cache HTTP do Chromium (só enchia o disco).
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
// Estático sempre revalida (304 se igual): depois de instalar versão nova, a tela já é a nova.
app.use(express.static(path.join(__dirname, '..', 'public'), {
  setHeaders: res => res.set('Cache-Control', 'no-cache')
}));

// Carga em andamento por modo: quem pedir enquanto a planilha está sendo lida espera a mesma
// leitura em vez de abrir outra (a abertura pergunta a versão e a auditoria pede o DB juntas).
const _cargas = new Map();
// O refresh abre uma geração nova: carga que começou antes dele não entra no cache nem serve
// quem pede depois. Sem isso, o acervo que o OneDrive acabou de trazer ficava de fora (a vigia
// pedia refresh e pegava carona numa leitura feita antes de o arquivo chegar).
let _geracaoCache = 0;
function invalidarCache() {
  cache.invalidate();
  _cargas.clear();
  _geracaoCache++;
}

// Hash que o app compara com o DB guardado no disco. Entra a versão do app, não só o schema: a 2.22.1
// mudou o que o transform monta (NÓ na INFERIDA) sem mudar o schema, e com a planilha igual o hash
// ficava igual — o app seguia com o DB montado pela 2.22.0. Versão nova instalada = um download novo.
// Streaming direto no sha1 (sem alocar string JSON gigante de ~40 MB no heap).
function versaoDoDB(dadosPorAba, versaoApp = pkg.version) {
  const h = crypto.createHash('sha1');
  h.update(DB_SCHEMA + '|' + versaoApp + '|');
  if (dadosPorAba && typeof dadosPorAba === 'object') {
    for (const aba of Object.keys(dadosPorAba)) {
      h.update('\0A:' + aba + '\0');
      const linhas = dadosPorAba[aba];
      if (!Array.isArray(linhas)) { h.update(String(linhas)); continue; }
      for (let i = 0; i < linhas.length; i++) {
        const l = linhas[i];
        if (Array.isArray(l)) {
          for (let j = 0; j < l.length; j++) {
            const v = l[j];
            if (v == null) h.update('\x1e');
            else h.update((typeof v === 'string' ? v : '#' + v) + '\x1f');
          }
          h.update('\n');
        } else {
          h.update(String(l) + '\n');
        }
      }
    }
  }
  return h.digest('hex').slice(0, 16);
}

// { db, versao, json } do cache ou da planilha + acervo. versao = hash do conteúdo cru das abas: o
// app compara com a do cache em disco e só baixa o DB de novo quando a planilha ou o acervo mudou.
// json = DB serializado uma vez só (o stringify de ~100 MB custa ~0,4 s por requisição).
// No modo ALL a auditoria e a prévia da promoção saem junto: a abertura do app pede as duas.
function obterDB(modo) {
  const chave = 'DB_v' + DB_SCHEMA + '_' + modo;
  const pronto = cache.get(chave);
  if (pronto) return Promise.resolve(pronto);
  if (!_cargas.has(modo)) {
    const geracao = _geracaoCache;
    const carga = (async () => {
      const [planilha, doAcervo, esperado] = await Promise.all([
        lerAbas(ABAS_DE_DADOS), acervo.lerAcervo(acervo.caminhoAcervo()), lerVersaoAcervo()]);
      const { dados, nPlanilha } = acervo.unir(planilha, doAcervo);
      const versao = versaoDoDB(dados);
      const db = construirDB(dados, modo);
      db._META.versao = versao;
      db._META.acervo = acervo.statusAcervo(doAcervo, esperado);
      // Serialização sob demanda: o app pede formato=compacto (~5x menor que o JSON bruto),
      // evitando o stringify de ~100 MB na subida; ferramentas CLI legadas pegam o JSON completo.
      const entrada = { db, versao, json: null, jsonCompacto: null };
      if (modo === 'ALL') {
        const audit = await auditar(db);
        const { bloqueio, resumo } = acervo.planejar(planilha, doAcervo, db, audit);
        entrada.previa = { bloqueio, resumo };
        entrada.audit = acervo.marcarLinhasDoAcervo(audit, nPlanilha);
      }
      if (geracao === _geracaoCache) cache.set(chave, entrada);
      return entrada;
    })();
    _cargas.set(modo, carga);
    const soltar = () => { if (_cargas.get(modo) === carga) _cargas.delete(modo); };
    carga.then(soltar, soltar);
  }
  return _cargas.get(modo);
}

// Lazy load do módulo ESM audit-rules (CJS ↔ ESM bridge).
let _auditRules = null;
async function getAuditRules() {
  if (!_auditRules) _auditRules = await import('./audit-rules.mjs');
  return _auditRules;
}

// GET /api/db?modo=ALL|PRE|POST
// Retorna o DB cacheado, ou puxa do Sheets se cache miss. O app só usa ALL; PRE/POST
// ficam pras ferramentas de linha de comando (tools/estudo-preflop.mjs).
app.get('/api/db', async (req, res) => {
  const modo = (req.query.modo || 'ALL').toUpperCase();
  if (!['ALL', 'PRE', 'POST'].includes(modo)) {
    return res.status(400).json({ error: 'modo deve ser ALL, PRE ou POST' });
  }

  // Cache versionado pelo schema — protege contra ler DB construído com transform.js de uma versão anterior.
  const source = cache.get('DB_v' + DB_SCHEMA + '_' + modo) ? 'cache' : 'sheets';
  const compacto = String(req.query.formato || '').toLowerCase() === 'compacto';
  try {
    const entrada = await obterDB(modo);
    const { db } = entrada;
    let payloadJson;
    if (compacto) {
      if (!entrada.jsonCompacto) entrada.jsonCompacto = JSON.stringify(DBCodec.compactarDB(db));
      payloadJson = entrada.jsonCompacto;
    } else {
      if (!entrada.json) entrada.json = JSON.stringify(db);
      payloadJson = entrada.json;
    }
    // Banco sem parte do estudo (acervo atrasado no OneDrive): o app não grava este no disco.
    res.set('X-Acervo-Incompleto', acervo.incompleto(db._META.acervo) ? '1' : '0');
    // Monta o envelope em volta do JSON já pronto, sem concatenar numa string nova.
    res.type('application/json');
    res.write('{"source":"' + source + '","db":');
    res.write(payloadJson);
    res.end('}');
  } catch (err) {
    console.error('[/api/db] erro:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/db/versao — só o hash do DB atual (lê a planilha se o servidor ainda não tem) e se ele
// saiu incompleto: com o acervo atrasado, o app fica com o banco que já tinha.
app.get('/api/db/versao', async (req, res) => {
  try {
    const { versao, db } = await obterDB('ALL');
    res.json({ versao, acervoIncompleto: acervo.incompleto(db._META.acervo) });
  } catch (err) {
    console.error('[/api/db/versao] erro:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/acervo/estado — versão do acervo deste PC x a anotada na planilha, sem montar o banco
// (uma célula da planilha e o cabeçalho do arquivo): é o que a vigia do app pergunta a cada 30 s.
app.get('/api/acervo/estado', async (req, res) => {
  try {
    const arquivo = acervo.caminhoAcervo();
    const [versao, esperado] = await Promise.all([acervo.versaoDoAcervo(arquivo), lerVersaoAcervo()]);
    const estado = { versao, esperado, atrasado: versao < esperado, conflitos: acervo.copiasEmConflito(arquivo) };
    res.json(Object.assign(estado, { incompleto: acervo.incompleto(estado) }));
  } catch (err) {
    console.error('[/api/acervo/estado] erro:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/refresh — invalida o cache e força reload na próxima consulta
app.post('/api/refresh', (req, res) => {
  invalidarCache();
  res.json({ ok: true, message: 'Cache limpo' });
});

// GET /api/health — diagnóstico básico
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    version: pkg.version,
    schema: DB_SCHEMA,
    cacheStats: cache.stats(),
    env: {
      hasCredentials: !!process.env.GOOGLE_CREDENTIALS_PATH,
      hasSpreadsheetId: !!process.env.SPREADSHEET_ID
    }
  });
});

// Todas as regras de auditoria sobre o DB: soma e duplicação por lançamento, lançamento repetido
// (mesma célula + Villains + Format) e o validador de Format/Villains feito no build.
async function auditar(db) {
  const R = await getAuditRules();
  return Object.assign({
    soma: R.auditarSomaPorMao(db),
    duplicacao: R.auditarDuplicacaoAcaoPorMao(db),
    repetido: R.auditarLancamentoRepetido(db),
    coerencia: R.auditarCoerenciaAcoes(db)
  }, R.auditarPlanilha(db));
}

// GET /api/audit — auditoria do DB do servidor (lê a planilha se ainda não tem), com o estado do
// acervo e quantos lançamentos a promoção levaria agora.
app.get('/api/audit', async (req, res) => {
  try {
    const { db, audit, previa } = await obterDB('ALL');
    res.json(Object.assign({ spreadsheetId: process.env.SPREADSHEET_ID || null }, audit,
      { acervo: Object.assign({}, db._META.acervo, { previa }) }));
  } catch (err) {
    console.error('[/api/audit] erro:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/acervo/promover — leva da planilha para o acervo os lançamentos prontos (Format
// escrito, sem erro de auditoria) e apaga-os da planilha. Lê tudo de novo, sem o cache.
let _promovendo = false;
app.post('/api/acervo/promover', async (req, res) => {
  if (_promovendo) return res.status(409).json({ error: 'já há uma promoção em andamento' });
  _promovendo = true;
  try {
    const r = await acervo.promover({
      arquivo: acervo.caminhoAcervo(),
      lerPlanilha: () => lerAbas(ABAS_DE_DADOS),
      lerVersaoPlanilha: lerVersaoAcervo,
      gravarVersaoPlanilha: gravarVersaoAcervo,
      apagarLinhas,
      montarDB: dados => construirDB(dados, 'ALL'),
      auditar
    });
    invalidarCache();
    res.json(Object.assign({ ok: true }, r));
  } catch (err) {
    console.error('[/api/acervo/promover] erro:', err.message);
    res.status(err.status || 500).json({ error: err.message });
  } finally {
    _promovendo = false;
  }
});

// GET /api/audit/export.xlsx — download do relatório completo
app.get('/api/audit/export.xlsx', async (req, res) => {
  try {
    const { audit: r } = await obterDB('ALL');
    const wb = buildAuditWorkbook(r.soma, r.duplicacao, process.env.SPREADSHEET_ID, r);

    const ts = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
    const filename = `motorpoker-audit-${ts}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('[/api/audit/export.xlsx] erro:', err.message);
    // wb.xlsx.write(res) já pode ter começado a streamar e mandado os headers.
    // Se sim, não dá pra trocar pra 500 JSON — aborta o socket pra o cliente ver download truncado.
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    } else {
      res.destroy(err);
    }
  }
});

function startServer(opts = {}) {
  const port = opts.port != null ? opts.port : parseInt(process.env.PORT || '3000', 10);
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '127.0.0.1', () => {
      const actualPort = server.address().port;
      console.log(`fckGTO server rodando em http://localhost:${actualPort}`);
      resolve({ port: actualPort, server, app });
    });
    server.on('error', reject);
  });
}

module.exports = { app, startServer, versaoDoDB };

// Executado direto via `node server/index.js` — auto-inicia.
if (require.main === module) {
  startServer().catch(err => {
    console.error('Falha ao subir servidor:', err);
    process.exit(1);
  });
}
