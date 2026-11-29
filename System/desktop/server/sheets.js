// Wrapper sobre a API do Sheets pra ler a planilha. Service Account auth.
// Retorna apenas os dados brutos das abas listadas em CONFIG_ABAS.
//
// @googleapis/sheets em vez do pacote googleapis inteiro: só usamos o Sheets v4, e o googleapis
// traz as ~300 APIs do Google (203 MB, ~1,5 s só no require ao subir o servidor; ~25 s com o disco frio).

const google = require('@googleapis/sheets');
const fs = require('fs');
const path = require('path');

let sheetsClient = null;
let credencial = null;   // JSON da Service Account, lido e validado uma vez no _initClient

// JWT direto da Service Account. GoogleAuth({ keyFile }) e GoogleAuth({ credentials }) estão obsoletos
// no google-auth-library 11 e escrevem aviso no console a cada cliente criado.
function _jwt(escopo) {
  return new google.auth.JWT({ email: credencial.client_email, key: credencial.private_key, scopes: [escopo] });
}

async function _initClient() {
  if (sheetsClient) return sheetsClient;

  const credPath = process.env.GOOGLE_CREDENTIALS_PATH;
  const fallbackLocal = path.join(__dirname, '..', 'credentials.json');
  let abs = credPath
    ? (path.isAbsolute(credPath) ? credPath : path.resolve(process.cwd(), credPath))
    : fallbackLocal;
  if (!fs.existsSync(abs) && fs.existsSync(fallbackLocal)) {
    abs = fallbackLocal;
  }
  if (!fs.existsSync(abs)) {
    throw new Error('Arquivo de credenciais não existe em: ' + abs + '. Confira o caminho em GOOGLE_CREDENTIALS_PATH ou baixa o JSON do Service Account.');
  }

  // Validação rápida do JSON antes de tentar autenticar
  let conteudo;
  try {
    conteudo = JSON.parse(fs.readFileSync(abs, 'utf8'));
    if (!conteudo.client_email || !conteudo.private_key) {
      throw new Error('arquivo presente mas sem client_email/private_key — não parece ser um Service Account válido');
    }
  } catch (err) {
    throw new Error('Falha ao ler credenciais (' + abs + '): ' + err.message);
  }
  credencial = conteudo;

  sheetsClient = google.sheets({ version: 'v4', auth: _jwt('https://www.googleapis.com/auth/spreadsheets.readonly') });
  return sheetsClient;
}

// Lê todas as abas listadas como dados. Retorna { sheetName: rows[][] }.
// `nomeAbas` é um array de strings; ignora abas que não existem na planilha.
async function lerAbas(nomeAbas) {
  const sheets = await _initClient();
  const spreadsheetId = process.env.SPREADSHEET_ID;
  if (!spreadsheetId) throw new Error('SPREADSHEET_ID não definido no .env');

  // batchGet em vez de N chamadas — economia de cota e latência.
  // A1 (não A2): a linha de cabeçalho é necessária pro transform compor as chaves por nome.
  const ranges = nomeAbas.map(n => `${n}!A1:Z`);
  let response;
  try {
    response = await sheets.spreadsheets.values.batchGet({
      spreadsheetId,
      ranges,
      valueRenderOption: 'UNFORMATTED_VALUE'
    });
  } catch (err) {
    // Aba inexistente causa 400 na batchGet — só nesse caso vale o fallback por aba.
    // Auth (401), cota (429), 404 e erros de rede têm que propagar pra /api/db virar 500,
    // senão o usuário recebe DB vazio com HTTP 200 e caça problema de dado que não existe.
    const status = err && (err.code || (err.response && err.response.status));
    if (status !== 400) throw err;
    return await _lerAbasIndividual(sheets, spreadsheetId, nomeAbas);
  }

  const result = {};
  (response.data.valueRanges || []).forEach((vr, i) => {
    result[nomeAbas[i]] = vr.values || [];
  });
  return result;
}

async function _lerAbasIndividual(sheets, spreadsheetId, nomeAbas) {
  const result = {};
  for (const nome of nomeAbas) {
    try {
      const r = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: `${nome}!A1:Z`,
        valueRenderOption: 'UNFORMATTED_VALUE'
      });
      result[nome] = r.data.values || [];
    } catch (err) {
      // 400 = aba inexistente (range não parseável); silencia, quem chama decide.
      // Qualquer outro erro (auth/cota/rede) propaga em vez de virar aba null silenciosa.
      const status = err && (err.code || (err.response && err.response.status));
      if (status !== 400) throw err;
      result[nome] = null;
    }
  }
  return result;
}

// ---------- Escrita: só a promoção para o acervo usa (aba _ACERVO e linhas promovidas) ----------
// Cliente separado com escopo de escrita: a leitura do DB continua só-leitura.
let sheetsEscrita = null;
async function _clienteEscrita() {
  if (sheetsEscrita) return sheetsEscrita;
  await _initClient();   // mesma validação do .env e da credencial
  sheetsEscrita = google.sheets({ version: 'v4', auth: _jwt('https://www.googleapis.com/auth/spreadsheets') });
  return sheetsEscrita;
}

const ABA_VERSAO = '_ACERVO';
const _status = err => err && (err.code || (err.response && err.response.status));

// Versão do acervo anotada na planilha (0 = nunca houve promoção).
async function lerVersaoAcervo() {
  const sheets = await _initClient();
  try {
    const r = await sheets.spreadsheets.values.get({ spreadsheetId: process.env.SPREADSHEET_ID, range: `${ABA_VERSAO}!B1`, valueRenderOption: 'UNFORMATTED_VALUE' });
    return Number(((r.data.values || [])[0] || [])[0]) || 0;
  } catch (err) {
    if (_status(err) === 400) return 0;
    throw err;
  }
}

async function gravarVersaoAcervo(versao) {
  const sheets = await _clienteEscrita();
  const spreadsheetId = process.env.SPREADSHEET_ID;
  const escrever = () => sheets.spreadsheets.values.update({ spreadsheetId, range: `${ABA_VERSAO}!A1:B1`, valueInputOption: 'RAW', requestBody: { values: [['Versão do acervo (não editar)', versao]] } });
  try {
    await escrever();
  } catch (err) {
    if (_status(err) !== 400) throw err;
    await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ addSheet: { properties: { title: ABA_VERSAO, gridProperties: { rowCount: 1, columnCount: 2 } } } }] } });
    await escrever();
  }
}

// Apaga linhas de uma aba. Relê a aba antes e confere que cada linha ainda é a que foi promovida:
// se você editou a planilha no meio, não apaga nada daquela aba (as linhas ficam nos dois lugares
// e a próxima promoção tira a sobra). alvos = [{ linha (1 = cabeçalho), valores }].
async function apagarLinhas(aba, alvos, mesmaLinha) {
  const sheets = await _clienteEscrita();
  const spreadsheetId = process.env.SPREADSHEET_ID;
  const atual = (await sheets.spreadsheets.values.get({ spreadsheetId, range: `${aba}!A1:Z`, valueRenderOption: 'UNFORMATTED_VALUE' })).data.values || [];
  const mudou = alvos.find(a => !mesmaLinha(atual[a.linha - 1] || [], a.valores));
  if (mudou) return { apagadas: 0, motivo: `a linha ${mudou.linha} de ${aba} mudou desde a leitura` };
  const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties(sheetId,title)' });
  const sheetId = meta.data.sheets.map(s => s.properties).find(p => p.title === aba).sheetId;
  // Faixas contíguas, de baixo para cima: apagar uma não desloca as que estão acima.
  const linhas = alvos.map(a => a.linha).sort((a, b) => b - a);
  const faixas = [];
  for (const l of linhas) {
    const f = faixas[faixas.length - 1];
    if (f && f.inicio === l + 1) f.inicio = l; else faixas.push({ inicio: l, fim: l + 1 });
  }
  const requests = faixas.map(f => ({ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: f.inicio - 1, endIndex: f.fim - 1 } } }));
  await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } });
  return { apagadas: linhas.length, motivo: null };
}

module.exports = { lerAbas, lerVersaoAcervo, gravarVersaoAcervo, apagarLinhas };
