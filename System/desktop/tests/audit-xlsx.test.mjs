import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { buildAuditWorkbook } = require('../server/audit-xlsx.js');

function fixture() {
  return {
    soma: {
      checked: 100,
      errors: [{
        nivel: 'ABSURDA',
        chave: 'PREFLOP_17_UTG1_55_Unopened_-_0',
        soma: 0.875,
        diff: -0.125,
        acoes: [{ aba: 'RFI', linha: 16426, type: 'FOLD', freq: 0.875 }]
      }]
    },
    duplicacao: {
      checked: 100,
      errors: [{
        nivel: 'ABSURDA',
        chave: 'PREFLOP_100_CO_Q3s_Unopened_-_0',
        type: 'FOLD',
        ocorrencias: [
          { aba: 'RFI', linha: 758, freq: 0.032 },
          { aba: 'RFI', linha: 759, freq: 0.968 }
        ]
      }]
    },
    spreadsheetId: 'ABC123'
  };
}

test('workbook tem 2 sheets nomeadas', () => {
  const f = fixture();
  const wb = buildAuditWorkbook(f.soma, f.duplicacao, f.spreadsheetId);
  assert.equal(wb.worksheets.length, 2);
  assert.equal(wb.worksheets[0].name, 'Soma errada');
  assert.equal(wb.worksheets[1].name, 'Duplicação');
});

test('sheet Soma tem header correto na linha 1', () => {
  const f = fixture();
  const wb = buildAuditWorkbook(f.soma, f.duplicacao, f.spreadsheetId);
  const sheet = wb.getWorksheet('Soma errada');
  const header = sheet.getRow(1).values.slice(1);
  assert.deepEqual(header, ['Nível', 'Chave', 'Soma %', 'Diff %', 'Aba', 'Linha', 'Tipo', 'Freq %']);
});

test('sheet Soma escreve 1 linha por ação', () => {
  const f = fixture();
  const wb = buildAuditWorkbook(f.soma, f.duplicacao, f.spreadsheetId);
  const sheet = wb.getWorksheet('Soma errada');
  assert.equal(sheet.actualRowCount, 2);
  const dataRow = sheet.getRow(2).values.slice(1);
  assert.equal(dataRow[0], 'ABSURDA');
  assert.equal(dataRow[2], 87.5);
  assert.equal(dataRow[3], -12.5);
  assert.equal(dataRow[4], 'RFI');
  assert.equal(dataRow[6], 'FOLD');
  assert.equal(dataRow[7], 87.5);
});

test('coluna Linha em Soma tem hyperlink pro Google Sheets', () => {
  const f = fixture();
  const wb = buildAuditWorkbook(f.soma, f.duplicacao, f.spreadsheetId);
  const sheet = wb.getWorksheet('Soma errada');
  const cell = sheet.getCell('F2');
  assert.ok(cell.value && typeof cell.value === 'object' && 'hyperlink' in cell.value, 'célula deve ser hyperlink');
  assert.match(cell.value.hyperlink, /docs\.google\.com\/spreadsheets\/d\/ABC123/);
  assert.match(cell.value.hyperlink, /range=RFI!A16426/);
});

test('sheet Duplicação header correto', () => {
  const f = fixture();
  const wb = buildAuditWorkbook(f.soma, f.duplicacao, f.spreadsheetId);
  const sheet = wb.getWorksheet('Duplicação');
  const header = sheet.getRow(1).values.slice(1);
  assert.deepEqual(header, ['Nível', 'Chave', 'Tipo', 'Aba', 'Linha', 'Freq %']);
});

test('sheet Duplicação escreve 1 linha por ocorrência', () => {
  const f = fixture();
  const wb = buildAuditWorkbook(f.soma, f.duplicacao, f.spreadsheetId);
  const sheet = wb.getWorksheet('Duplicação');
  assert.equal(sheet.actualRowCount, 3);
  assert.equal(sheet.getCell('A2').value, 'ABSURDA');
  assert.equal(sheet.getCell('C2').value, 'FOLD');
});

test('Duplicação de ação com tamanho: coluna Tipo leva o tamanho repetido', () => {
  const f = fixture();
  f.duplicacao.errors = [{
    nivel: 'ABSURDA', chave: 'TURN_SRP_X', type: 'BET', sizing: '0.25',
    ocorrencias: [{ aba: 'T_SRP', linha: 1000, freq: 0.046 }, { aba: 'T_SRP', linha: 1001, freq: 0.952 }]
  }];
  const wb = buildAuditWorkbook(f.soma, f.duplicacao, f.spreadsheetId);
  assert.equal(wb.getWorksheet('Duplicação').getCell('C2').value, 'BET 0.25');
});

test('coluna Linha em Duplicação também é hyperlink', () => {
  const f = fixture();
  const wb = buildAuditWorkbook(f.soma, f.duplicacao, f.spreadsheetId);
  const sheet = wb.getWorksheet('Duplicação');
  const cell = sheet.getCell('E2');
  assert.ok(cell.value && typeof cell.value === 'object' && 'hyperlink' in cell.value);
  assert.match(cell.value.hyperlink, /range=RFI!A758/);
});

test('spreadsheetId null: linha vira número puro sem hyperlink', () => {
  const f = fixture();
  const wb = buildAuditWorkbook(f.soma, f.duplicacao, null);
  const sheet = wb.getWorksheet('Soma errada');
  const cell = sheet.getCell('F2');
  assert.equal(cell.value, 16426);
});

test('zero erros: ambas sheets só com header', () => {
  const wb = buildAuditWorkbook({ checked: 0, errors: [] }, { checked: 0, errors: [] }, 'ABC');
  assert.equal(wb.getWorksheet('Soma errada').actualRowCount, 1);
  assert.equal(wb.getWorksheet('Duplicação').actualRowCount, 1);
});

test('schema 26: abas Lançamento repetido, Villains inválido e Avisos com faixas', () => {
  const f = fixture();
  const extra = {
    repetido: { checked: 1, errors: [{ nivel: 'ABSURDA', chave: 'PREFLOP_9_CO_AQs_vs_Squeeze_HJ_2_Open - Padrão', villains: 'CO', formato: 'CHIP / EV', vezes: 2, soma: 2,
      acoes: [{ aba: 'vs_Squeeze', linha: 10, type: 'CALL', freq: 1 }, { aba: 'vs_Squeeze', linha: 90, type: 'CALL', freq: 1 }] }] },
    villains: { total: 3, errors: [{ aba: 'vs_Squeeze', linha: 7, valor: 'XX', motivo: 'posição desconhecida: XX' }] },
    avisos: {
      formatoVazio: { vs_Open: { linhas: 5, faixas: [[2, 4], [9, 10]] }, vs_RR: { linhas: 1, faixas: [[2, 2]], semColuna: true } },
      formatoOutro: { vs_Open: { ICMM: 2 } },
      villainsVazio: {}
    }
  };
  const wb = buildAuditWorkbook(f.soma, f.duplicacao, f.spreadsheetId, extra);
  assert.deepEqual(wb.worksheets.map(w => w.name), ['Soma errada', 'Duplicação', 'Lançamento repetido', 'Villains inválido', 'Avisos']);
  const rep = wb.getWorksheet('Lançamento repetido');
  assert.equal(rep.rowCount, 3);
  assert.equal(rep.getRow(2).getCell('villains').value, 'CO');
  const vil = wb.getWorksheet('Villains inválido');
  assert.equal(vil.getRow(2).getCell('motivo').value, 'posição desconhecida: XX');
  assert.match(String(vil.getRow(3).getCell('motivo').value), /^\+2 linhas/);
  const av = wb.getWorksheet('Avisos');
  assert.equal(av.rowCount, 1 + 3 + 1); // 2 faixas vs_Open + 1 vs_RR + 1 Format desconhecido
  assert.equal(av.getRow(2).getCell('linhas').value, 5);
  assert.equal(av.getRow(3).getCell('linhas').value, '');
  assert.match(String(av.getRow(4).getCell('obs').value), /aba sem coluna Format/);
  assert.equal(av.getRow(2).getCell('de').value.hyperlink, 'https://docs.google.com/spreadsheets/d/ABC123/edit#range=vs_Open!A2');
});
