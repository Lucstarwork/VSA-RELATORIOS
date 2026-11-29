// Gera public/range-base.js: a tabela-base do range pós-flop (o que o solver faz com cada classe de mão em cada
// contexto) a partir do estudo pós-flop até 13/10/2026, guardado no backup do layout antigo. É a mesma conta que o
// transform.js faz com a planilha (construirDB -> ESTRATEGIA_POS), então a base e o banco somam no app sem
// conversão (RangePostflop.carregarCalibracao).
//
// Por que existe: o estudo pós-flop recomeçou do zero em 13/10/2026 e o banco novo é ralo (625 decisões em 100 nós
// em 18/10). Medido nó fora (spot novo), o banco novo sozinho prevê o solver pior que a referência fixa; com a base
// junto, a entropia cruzada no banco novo cai de 1,02 para 0,75. Os rótulos de força do backup são do vocabulário
// anterior ao mao-board.js; classeDaForca lê os dois.
//
// Roda: node tools/gerar-base-range.mjs [arquivo.xlsx]
// Default: OneDrive/POKER/backup/posflop-layout-antigo-2026-10-13.xlsx
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const { construirDB } = require('../server/transform.js');
const ExcelJS = require('exceljs');

const PADRAO = path.join(os.homedir(), 'OneDrive', 'POKER', 'backup', 'posflop-layout-antigo-2026-10-13.xlsx');
const SAIDA = path.join(__dirname, '..', 'public', 'range-base.js');

async function lerXlsx(arquivo) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(arquivo);
  const dados = {};
  for (const ws of wb.worksheets) {
    const rows = [];
    ws.eachRow({ includeEmpty: false }, r => rows.push(r.values.slice(1).map(v => (v && typeof v === 'object' && 'result' in v ? v.result : v))));
    dados[ws.name] = rows;
  }
  return dados;
}

async function main() {
  const arquivo = process.argv[2] || PADRAO;
  const dados = await lerXlsx(arquivo);
  const tab = construirDB(dados, 'POST').ESTRATEGIA_POS;
  let nos = 0, entradas = 0;
  for (const porClasse of Object.values(tab.ctx)) for (const v of Object.values(porClasse)) { nos += v[0]; entradas++; }
  const base = { v: tab.v, origem: path.basename(arquivo), contextos: Object.keys(tab.ctx).length, entradas, ctx: tab.ctx };
  const js = `// desktop/public/range-base.js — GERADO por tools/gerar-base-range.mjs (não editar à mão).
// Tabela-base do range pós-flop: o que o solver fez com cada classe de mão em cada contexto (rua, papel, posição,
// ação até a decisão, HU/MW) no estudo até 13/10/2026 (${base.origem}). Formato de ESTRATEGIA_POS v${tab.v}:
// [nós, CHECK, BET_P, BET_G, CALL, RAISE, FOLD, ALLIN], cada nó uma vez por classe. O app soma com a tabela do banco.
// ${base.contextos} contextos, ${entradas} entradas (classe por contexto).
(function (global) {
  'use strict';
  global.RangeBase = ${JSON.stringify(base)};
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).RangeBase;
}
`;
  fs.writeFileSync(SAIDA, js);
  console.log(`range-base.js: ${base.contextos} contextos, ${entradas} entradas, ${nos} pares nó-classe, ${(js.length / 1024).toFixed(1)} KB`);
}

main().catch(e => { console.error('ERRO', e.message); process.exit(1); });
