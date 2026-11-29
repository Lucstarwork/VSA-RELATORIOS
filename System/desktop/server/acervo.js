// Acervo: o estudo já validado sai da planilha (caixa de entrada) e mora num SQLite na pasta POKER
// do OneDrive pessoal, que os dois PCs do Lucas sincronizam (11/10/2026). A planilha fica leve e
// longe do teto de 10 milhões de células do Google; o app lê planilha + acervo e o transform não
// sabe da divisão.
//
// O arquivo vive numa pasta sincronizada, então o OneDrive nunca pode pegá-lo pela metade:
// - ninguém deixa o arquivo aberto: lê os bytes inteiros e solta;
// - a gravação vai para um temporário na mesma pasta e troca o arquivo de uma vez (rename);
// - a versão do acervo também fica na planilha (aba _ACERVO). Arquivo local mais velho que ela é
//   o OneDrive que ainda não trouxe a última promoção: o app avisa e não promove por cima.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { FORMATO_PADRAO, _formato, _villains } = require('./transform');

const ARQUIVO = 'acervo.sqlite';
// Colunas que variam dentro de um lançamento (uma linha por ação do mix); o resto identifica ele.
const COLUNAS_DA_ACAO = new Set(['Recommended_Action', 'Frequency', 'Sizing']);

let _sqlPromessa = null;
function _sqljs() {
  if (!_sqlPromessa) {
    const initSqlJs = require('sql.js');
    // wasmBinary explícito: o loader do sql.js procura o .wasm por URL relativa, que não existe
    // dentro do app.asar; o fs do Electron lê de dentro do asar.
    const wasmBinary = fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'));
    _sqlPromessa = initSqlJs({ wasmBinary });
  }
  return _sqlPromessa;
}

// node:sqlite nativo (Node 22.5+/24): ~40x mais rápido na leitura de versão e ~3x mais rápido
// na leitura completa de 210k+ linhas que o sql.js WASM. Em runtimes mais antigos (ex.: Electron
// com Node 20), cai automaticamente no sql.js sem aviso nem erro.
let _nodeSqlite = undefined;
function _sqliteNativo() {
  if (_nodeSqlite === undefined) {
    try {
      const mod = require('node:sqlite');
      _nodeSqlite = (mod && typeof mod.DatabaseSync === 'function') ? mod : null;
    } catch (_) {
      _nodeSqlite = null;
    }
  }
  return _nodeSqlite;
}

// Cache em memória por assinatura do arquivo (caminho|mtimeMs|size): leituras repetidas do mesmo
// acervo inalterado viram <0,1 ms (inclusive em Electron/sql.js). Invalidado em gravarAcervo().
const _cacheAcervo = new Map();
const _cacheVersao = new Map();
function _assinaturaArquivo(arquivo) {
  try {
    const st = fs.statSync(arquivo);
    return `${path.resolve(arquivo)}|${st.mtimeMs}|${st.size}`;
  } catch (_) {
    return null;
  }
}
function _invalidarCacheArquivo(arquivo) {
  if (!arquivo) return;
  const alvo = path.resolve(arquivo);
  _cacheAcervo.delete(alvo);
  _cacheVersao.delete(alvo);
}

// A pasta POKER do OneDrive PESSOAL. A variável OneDrive pode ser a da empresa (neste PC é a do
// Grupo Marista); OneDriveConsumer é sempre a pessoal. Vale a primeira base que tem a pasta POKER.
function pastaPoker(env = process.env) {
  const bases = [env.OneDriveConsumer, env.OneDrive, path.join(os.homedir(), 'OneDrive')].filter(Boolean);
  return bases.map(b => path.join(b, 'POKER')).find(p => fs.existsSync(p)) || null;
}

function caminhoAcervo(env = process.env) {
  if (env.ACERVO_PATH) return env.ACERVO_PATH;
  const poker = pastaPoker(env);
  return poker ? path.join(poker, 'acervo', ARQUIVO) : null;
}

// Cópias que o OneDrive cria quando os dois PCs gravaram sem sincronizar ("acervo-NOMEDOPC.sqlite").
function copiasEmConflito(arquivo) {
  if (!arquivo) return [];
  const pasta = path.dirname(arquivo);
  if (!fs.existsSync(pasta)) return [];
  const nome = path.basename(arquivo).replace(/\.sqlite$/i, '');
  return fs.readdirSync(pasta).filter(f => f !== path.basename(arquivo)
    && f.toLowerCase().startsWith(nome.toLowerCase()) && /\.sqlite$/i.test(f));
}

const _q = nome => '"' + String(nome).replace(/"/g, '""') + '"';

function _colunas(db, tabela) {
  const r = db.exec(`PRAGMA table_info(${_q(tabela)})`)[0];
  return r ? r.values.map(v => v[1]) : [];
}

// Linha como o Sheets devolve: vazio vira '' e o vazio do fim some (a API corta a cauda).
function aparar(linha) {
  const out = linha.map(v => (v == null ? '' : v));
  while (out.length && out[out.length - 1] === '') out.pop();
  return out;
}

const _assinatura = linha => JSON.stringify(aparar(linha));

// { arquivo, existe, versao, abas: { aba: { colunas, linhas } } }. Sem arquivo = acervo vazio.
async function lerAcervo(arquivo = caminhoAcervo()) {
  if (!arquivo || !fs.existsSync(arquivo)) return { arquivo, existe: false, versao: 0, abas: {} };
  const abs = path.resolve(arquivo);
  const sig = _assinaturaArquivo(arquivo);
  const hit = sig && _cacheAcervo.get(abs);
  if (hit && hit.sig === sig) return hit.dados;

  const nat = _sqliteNativo();
  let resultado = null;
  if (nat) {
    const db = new nat.DatabaseSync(arquivo, { readOnly: true });
    try {
      const stMeta = db.prepare("SELECT valor FROM _meta WHERE chave = 'versao'");
      if (typeof stMeta.setReturnArrays === 'function') stMeta.setReturnArrays(true);
      const rowMeta = stMeta.get();
      const versao = rowMeta ? Number(Array.isArray(rowMeta) ? rowMeta[0] : rowMeta.valor) || 0 : 0;

      const abas = {};
      const stTabs = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 1) <> '_'");
      if (typeof stTabs.setReturnArrays === 'function') stTabs.setReturnArrays(true);
      const tabelas = stTabs.all();
      for (const tab of tabelas) {
        const nome = Array.isArray(tab) ? tab[0] : tab.name;
        const stInfo = db.prepare(`PRAGMA table_info(${_q(nome)})`);
        if (typeof stInfo.setReturnArrays === 'function') stInfo.setReturnArrays(true);
        const cols = stInfo.all().map(r => (Array.isArray(r) ? r[1] : r.name));
        const stRows = db.prepare(`SELECT * FROM ${_q(nome)} ORDER BY rowid`);
        let linhas;
        if (typeof stRows.setReturnArrays === 'function') {
          stRows.setReturnArrays(true);
          linhas = stRows.all();
        } else {
          linhas = stRows.all().map(obj => cols.map(c => obj[c]));
        }
        abas[nome] = { colunas: cols, linhas };
      }
      resultado = { arquivo, existe: true, versao, abas };
    } finally {
      db.close();
    }
  } else {
    const SQL = await _sqljs();
    const db = new SQL.Database(fs.readFileSync(arquivo));
    try {
      const meta = db.exec("SELECT valor FROM _meta WHERE chave = 'versao'")[0];
      const abas = {};
      const tabelas = db.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 1) <> '_'")[0];
      for (const [nome] of tabelas ? tabelas.values : []) {
        const r = db.exec(`SELECT * FROM ${_q(nome)} ORDER BY rowid`)[0];
        abas[nome] = { colunas: _colunas(db, nome), linhas: r ? r.values : [] };
      }
      resultado = { arquivo, existe: true, versao: meta ? Number(meta.values[0][0]) || 0 : 0, abas };
    } finally {
      db.close();
    }
  }

  if (sig) {
    _cacheAcervo.set(abs, { sig, dados: resultado });
    _cacheVersao.set(abs, { sig, versao: resultado.versao });
  }
  return resultado;
}

// Só a versão: a vigia do app pergunta a cada 30 s enquanto o OneDrive não traz o acervo.
async function versaoDoAcervo(arquivo = caminhoAcervo()) {
  if (!arquivo || !fs.existsSync(arquivo)) return 0;
  const abs = path.resolve(arquivo);
  const sig = _assinaturaArquivo(arquivo);
  const hit = sig && _cacheVersao.get(abs);
  if (hit && hit.sig === sig) return hit.versao;

  let versao = 0;
  const nat = _sqliteNativo();
  if (nat) {
    const db = new nat.DatabaseSync(arquivo, { readOnly: true });
    try {
      const st = db.prepare("SELECT valor FROM _meta WHERE chave = 'versao'");
      if (typeof st.setReturnArrays === 'function') st.setReturnArrays(true);
      const row = st.get();
      versao = row ? Number(Array.isArray(row) ? row[0] : row.valor) || 0 : 0;
    } finally {
      db.close();
    }
  } else {
    const SQL = await _sqljs();
    const db = new SQL.Database(fs.readFileSync(arquivo));
    try {
      const meta = db.exec("SELECT valor FROM _meta WHERE chave = 'versao'")[0];
      versao = meta ? Number(meta.values[0][0]) || 0 : 0;
    } finally {
      db.close();
    }
  }
  if (sig) _cacheVersao.set(abs, { sig, versao });
  return versao;
}

// Acervo deste PC atrás da planilha, ou com cópia em conflito: o banco montado agora sai sem
// parte do estudo.
const incompleto = st => !!st && (st.atrasado || st.conflitos.length > 0);

// Troca o arquivo de uma vez. O OneDrive às vezes segura o destino um instante enquanto sobe a
// versão anterior: tenta de novo antes de desistir.
function _trocarArquivo(arquivo, bytes) {
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const tmp = path.join(path.dirname(arquivo), `.${path.basename(arquivo)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, bytes);
  for (let tentativa = 1; ; tentativa++) {
    try {
      fs.renameSync(tmp, arquivo);
      return;
    } catch (err) {
      if (tentativa >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    }
  }
}

// Acrescenta linhas (no layout do cabeçalho da planilha) e grava a versão nova. Coluna que a
// planilha ganhou depois (Format, Villains) entra na tabela com ALTER TABLE.
async function gravarAcervo(arquivo, novas, versao) {
  const SQL = await _sqljs();
  const db = fs.existsSync(arquivo) ? new SQL.Database(fs.readFileSync(arquivo)) : new SQL.Database();
  try {
    db.run('BEGIN');
    db.run('CREATE TABLE IF NOT EXISTS _meta (chave TEXT PRIMARY KEY, valor TEXT)');
    for (const [aba, { colunas, linhas }] of Object.entries(novas)) {
      if (!linhas.length) continue;
      db.run(`CREATE TABLE IF NOT EXISTS ${_q(aba)} (${colunas.map(_q).join(', ')})`);
      const tem = new Set(_colunas(db, aba));
      for (const c of colunas) if (!tem.has(c)) db.run(`ALTER TABLE ${_q(aba)} ADD COLUMN ${_q(c)}`);
      const ins = db.prepare(`INSERT INTO ${_q(aba)} (${colunas.map(_q).join(', ')}) VALUES (${colunas.map(() => '?').join(', ')})`);
      for (const l of linhas) ins.run(colunas.map((_, i) => (l[i] === undefined ? '' : l[i])));
      ins.free();
    }
    const meta = db.prepare('INSERT OR REPLACE INTO _meta (chave, valor) VALUES (?, ?)');
    for (const par of [['versao', String(versao)], ['atualizado_em', new Date().toISOString()], ['pc', os.hostname()]]) meta.run(par);
    meta.free();
    db.run('COMMIT');
    _trocarArquivo(arquivo, Buffer.from(db.export()));
    _invalidarCacheArquivo(arquivo);
  } finally {
    db.close();
  }
}

// Planilha + acervo, aba a aba, no layout do cabeçalho da planilha (o transform lê alguns campos
// por índice fixo). As linhas do acervo vêm depois das da planilha: nPlanilha diz onde a planilha
// acaba, e a auditoria usa isso para não linkar linha do acervo como se fosse linha da planilha.
function unir(planilha, acervo) {
  const dados = {}, nPlanilha = {};
  for (const [aba, linhas] of Object.entries(planilha)) {
    const doAcervo = acervo.abas[aba];
    nPlanilha[aba] = linhas ? linhas.length : 0;
    if (!doAcervo || !doAcervo.linhas.length) {
      dados[aba] = linhas;
      continue;
    }
    const cab = linhas && linhas.length ? linhas[0] : doAcervo.colunas;
    const fora = doAcervo.colunas.filter(c => !cab.includes(c));
    if (fora.length) throw new Error(`acervo: a aba ${aba} da planilha não tem mais a(s) coluna(s) ${fora.join(', ')}, que o acervo tem`);
    const idx = cab.map(c => doAcervo.colunas.indexOf(c));
    dados[aba] = (linhas && linhas.length ? linhas : [cab])
      .concat(doAcervo.linhas.map(l => aparar(idx.map(i => (i < 0 ? '' : l[i])))));
  }
  return { dados, nPlanilha };
}

function statusAcervo(acervo, versaoPlanilha) {
  return {
    arquivo: acervo.arquivo,
    existe: acervo.existe,
    versao: acervo.versao,
    esperado: versaoPlanilha,
    atrasado: acervo.versao < versaoPlanilha,
    conflitos: copiasEmConflito(acervo.arquivo),
    linhas: Object.values(acervo.abas).reduce((s, a) => s + a.linhas.length, 0)
  };
}

const _freq = v => parseFloat(String(v == null ? '' : v).trim().replace('%', '').replace(',', '.'));

// Linhas (aba#linha) que entraram na célula EXATA do DB: linha com frequência > 0 que o transform
// descartou (sem chave, sem ação) é dado quebrado e não sai da planilha.
function _linhasNoDB(db) {
  const s = new Set();
  for (const acoes of Object.values(db.ABSURDA || {})) for (const a of acoes) s.add(a.aba + '#' + a.linha);
  return s;
}

function _linhasEmErro(audit) {
  const s = new Set();
  const marca = itens => itens.forEach(a => s.add(a.aba + '#' + a.linha));
  audit.soma.errors.forEach(e => marca(e.acoes));
  audit.duplicacao.errors.forEach(e => marca(e.ocorrencias));
  audit.repetido.errors.forEach(e => marca(e.acoes));
  marca(audit.villains.errors);
  return s;
}

// O que a promoção leva. A unidade é o lançamento cru: linhas da mesma aba iguais em tudo menos na
// ação (Recommended_Action, Frequency, Sizing). Ele vai inteiro, e só se:
// - o Format está escrito e é conhecido (regra do NÓ, 11/10/2026: EXATO sem Format fica na planilha);
// - no pré-flop com 2+ vilões, o Villains está escrito (sem ele o spot nunca vira NÓ);
// - toda linha com frequência > 0 entrou no DB e nenhuma está em erro da auditoria.
// A marca Inferido? = SIM só precisa do Format: ela não é estudo, então não entra no DB (o transform
// anota só a célula), não passa pela auditoria e não pede Villains.
// Lançamento com todas as linhas já no acervo é sobra de uma promoção interrompida: só sai da planilha.
function planejar(planilha, acervo, db, audit) {
  if (audit.villains.total > audit.villains.errors.length) {
    return { bloqueio: `${audit.villains.total} linhas com Villains inválido: corrija na planilha antes de promover`, promover: {}, sobras: {}, resumo: { lancamentos: 0, linhas: 0, sobras: 0 } };
  }
  const noDB = _linhasNoDB(db), emErro = _linhasEmErro(audit);
  const promover = {}, sobras = {}, resumo = { lancamentos: 0, linhas: 0, sobras: 0 };
  for (const [aba, linhas] of Object.entries(planilha)) {
    if (!linhas || linhas.length < 2) continue;
    const cab = linhas[0];
    const col = nome => cab.indexOf(nome);
    const [iFmt, iVil, iN, iInf] = ['Format', 'Villains', 'Num_Players_In_Pot', 'Inferido?'].map(col);
    if (iFmt < 0) continue;
    const doAcervo = acervo.abas[aba];
    const noAcervo = new Set(doAcervo
      ? doAcervo.linhas.map(l => _assinatura(cab.map(c => { const i = doAcervo.colunas.indexOf(c); return i < 0 ? '' : l[i]; })))
      : []);
    const daAcao = cab.map(c => COLUNAS_DA_ACAO.has(c));
    const grupos = new Map();
    for (let i = 1; i < linhas.length; i++) {
      const l = linhas[i];
      if (!aparar(l).length) continue;
      const chave = JSON.stringify(aparar(cab.map((_, j) => (daAcao[j] ? '' : l[j]))));
      if (!grupos.has(chave)) grupos.set(chave, []);
      grupos.get(chave).push({ linha: i + 1, valores: l });
    }
    for (const grupo of grupos.values()) {
      const l0 = grupo[0].valores;
      if (grupo.every(g => noAcervo.has(_assinatura(g.valores)))) {
        (sobras[aba] = sobras[aba] || []).push(...grupo);
        resumo.sobras += grupo.length;
        continue;
      }
      const formato = _formato(l0[iFmt]);
      if (formato !== FORMATO_PADRAO) continue;
      const inferido = iInf >= 0 && String(l0[iInf] || '').trim().toUpperCase() === 'SIM';
      if (inferido) {
        (promover[aba] = promover[aba] || []).push(...grupo);
        resumo.lancamentos++;
        resumo.linhas += grupo.length;
        continue;
      }
      if (iN >= 0 && (Number(l0[iN]) || 1) >= 2 && (iVil < 0 || !_villains(l0[iVil]).lista.length)) continue;
      const comFreq = grupo.filter(g => _freq(g.valores[col('Frequency')]) > 0);
      if (!comFreq.length) continue;
      if (!comFreq.every(g => noDB.has(aba + '#' + g.linha))) continue;
      if (grupo.some(g => emErro.has(aba + '#' + g.linha))) continue;
      (promover[aba] = promover[aba] || []).push(...grupo);
      resumo.lancamentos++;
      resumo.linhas += grupo.length;
    }
  }
  return { bloqueio: null, promover, sobras, resumo };
}

// Linha do acervo na auditoria: o transform numera planilha + acervo em sequência, então linha
// além do fim da planilha não é link (vira { linha: null, acervo: true }).
function marcarLinhasDoAcervo(audit, nPlanilha) {
  const marca = a => (a.linha > (nPlanilha[a.aba] || 0) ? Object.assign({}, a, { linha: null, acervo: true }) : a);
  for (const regra of ['soma', 'repetido']) audit[regra].errors.forEach(e => { e.acoes = e.acoes.map(marca); });
  audit.duplicacao.errors.forEach(e => { e.ocorrencias = e.ocorrencias.map(marca); });
  return audit;
}

const _recusa = msg => Object.assign(new Error(msg), { status: 409 });

// Planilha -> acervo. A ordem é a que nunca perde estudo numa queda no meio:
// 1. grava o acervo novo (arquivo trocado de uma vez); 2. anota a versão na planilha;
// 3. apaga da planilha. Caiu entre 1 e 3: as linhas ficam nos dois lugares e a próxima promoção
// reconhece a sobra e só apaga. Caiu entre 1 e 2: o acervo fica uma versão à frente da planilha,
// e a próxima promoção acerta a planilha antes de tudo.
// deps: arquivo, lerPlanilha(), lerVersaoPlanilha(), gravarVersaoPlanilha(n), apagarLinhas(aba,
// alvos, mesmaLinha), montarDB(dados), auditar(db) -- injetados para o teste rodar sem o Google.
async function promover(deps) {
  const { arquivo } = deps;
  if (!arquivo) throw _recusa('a pasta POKER do OneDrive não existe neste PC');
  const conflitos = copiasEmConflito(arquivo);
  if (conflitos.length) throw _recusa(`o OneDrive criou cópia em conflito do acervo (${conflitos.join(', ')}): resolva antes de promover`);
  const [acervo, esperado] = await Promise.all([lerAcervo(arquivo), deps.lerVersaoPlanilha()]);
  if (acervo.versao < esperado) {
    throw _recusa(`o acervo deste PC está na versão ${acervo.versao} e a planilha já registrou a ${esperado}: espere o OneDrive sincronizar`);
  }
  if (acervo.versao > esperado) await deps.gravarVersaoPlanilha(acervo.versao);

  const planilha = await deps.lerPlanilha();
  const db = deps.montarDB(unir(planilha, acervo).dados);
  const plano = planejar(planilha, acervo, db, await deps.auditar(db));
  if (plano.bloqueio) throw _recusa(plano.bloqueio);

  let versao = acervo.versao;
  if (plano.resumo.linhas) {
    const novas = {};
    for (const [aba, grupo] of Object.entries(plano.promover)) novas[aba] = { colunas: planilha[aba][0], linhas: grupo.map(g => g.valores) };
    versao++;
    await gravarAcervo(arquivo, novas, versao);
    await deps.gravarVersaoPlanilha(versao);
  }
  const porAba = {}, puladas = [];
  for (const aba of new Set([...Object.keys(plano.promover), ...Object.keys(plano.sobras)])) {
    const alvos = [...(plano.promover[aba] || []), ...(plano.sobras[aba] || [])];
    const r = await deps.apagarLinhas(aba, alvos, (a, b) => _assinatura(a) === _assinatura(b));
    if (r.motivo) puladas.push(r.motivo);
    porAba[aba] = r.apagadas;
  }
  return { versao, resumo: plano.resumo, porAba, puladas };
}

module.exports = {
  ARQUIVO, pastaPoker, caminhoAcervo, copiasEmConflito, aparar, lerAcervo, versaoDoAcervo, incompleto,
  gravarAcervo, unir, statusAcervo, planejar, marcarLinhasDoAcervo, promover
};
