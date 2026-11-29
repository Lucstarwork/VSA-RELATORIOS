// Builder puro de workbook XLSX pra auditoria. Sem I/O — testável standalone.
const ExcelJS = require('exceljs');

// linha null = a ação mora no acervo (SQLite no OneDrive), não na planilha: não há o que linkar.
function _hyperlinkSheets(spreadsheetId, aba, linha) {
  if (linha === null) return 'acervo';
  if (!spreadsheetId || !aba || !linha) return linha || null;
  return {
    text: String(linha),
    hyperlink: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#range=${aba}!A${linha}`,
    tooltip: `Abrir ${aba}!A${linha} no Google Sheets`
  };
}

function _styleHeader(row) {
  row.font = { bold: true, color: { argb: 'FF1E293B' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } };
  row.alignment = { vertical: 'middle' };
}

function _styleDiffConditional(cell, diff) {
  const abs = Math.abs(diff);
  if (abs >= 1) {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFECACA' } };
    cell.font = { color: { argb: 'FF991B1B' }, bold: true };
  } else if (abs <= 0.1) {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
    cell.font = { color: { argb: 'FF92400E' } };
  }
}

function _styleHyperlinkCell(cell) {
  if (cell.value && typeof cell.value === 'object' && cell.value.hyperlink) {
    cell.font = { color: { argb: 'FF2563EB' }, underline: true };
  }
}

function _buildSomaSheet(wb, somaResult, spreadsheetId) {
  const sheet = wb.addWorksheet('Soma errada');
  sheet.columns = [
    { header: 'Nível',  key: 'nivel',  width: 10 },
    { header: 'Chave',  key: 'chave',  width: 50 },
    { header: 'Soma %', key: 'soma',   width: 10 },
    { header: 'Diff %', key: 'diff',   width: 10 },
    { header: 'Aba',    key: 'aba',    width: 12 },
    { header: 'Linha',  key: 'linha',  width: 10 },
    { header: 'Tipo',   key: 'type',   width: 10 },
    { header: 'Freq %', key: 'freq',   width: 10 }
  ];
  _styleHeader(sheet.getRow(1));
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 8 } };

  for (const e of somaResult.errors) {
    const somaPct = Math.round(e.soma * 10000) / 100;
    const diffPct = Math.round(e.diff * 10000) / 100;
    for (const a of e.acoes) {
      const row = sheet.addRow({
        nivel: e.nivel,
        chave: e.chave,
        soma: somaPct,
        diff: diffPct,
        aba: a.aba || '',
        linha: _hyperlinkSheets(spreadsheetId, a.aba, a.linha),
        type: a.type,
        freq: Math.round(a.freq * 10000) / 100
      });
      _styleDiffConditional(row.getCell('diff'), diffPct);
      _styleHyperlinkCell(row.getCell('linha'));
    }
  }
}

function _buildDuplicacaoSheet(wb, dupResult, spreadsheetId) {
  const sheet = wb.addWorksheet('Duplicação');
  sheet.columns = [
    { header: 'Nível',  key: 'nivel',  width: 10 },
    { header: 'Chave',  key: 'chave',  width: 50 },
    { header: 'Tipo',   key: 'type',   width: 10 },
    { header: 'Aba',    key: 'aba',    width: 12 },
    { header: 'Linha',  key: 'linha',  width: 10 },
    { header: 'Freq %', key: 'freq',   width: 10 }
  ];
  _styleHeader(sheet.getRow(1));
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 6 } };

  for (const e of dupResult.errors) {
    for (const oc of e.ocorrencias) {
      const row = sheet.addRow({
        nivel: e.nivel,
        chave: e.chave,
        type: e.sizing ? `${e.type} ${e.sizing}` : e.type,
        aba: oc.aba || '',
        linha: _hyperlinkSheets(spreadsheetId, oc.aba, oc.linha),
        freq: Math.round(oc.freq * 10000) / 100
      });
      _styleHyperlinkCell(row.getCell('linha'));
    }
  }
}

function _buildRepetidoSheet(wb, repetidoResult, spreadsheetId) {
  const sheet = wb.addWorksheet('Lançamento repetido');
  sheet.columns = [
    { header: 'Chave',    key: 'chave',    width: 50 },
    { header: 'Villains', key: 'villains', width: 14 },
    { header: 'Format',   key: 'formato',  width: 12 },
    { header: 'Vezes',    key: 'vezes',    width: 8 },
    { header: 'Aba',      key: 'aba',      width: 12 },
    { header: 'Linha',    key: 'linha',    width: 10 },
    { header: 'Tipo',     key: 'type',     width: 10 },
    { header: 'Freq %',   key: 'freq',     width: 10 }
  ];
  _styleHeader(sheet.getRow(1));
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 8 } };
  for (const e of repetidoResult.errors) {
    for (const a of e.acoes) {
      const row = sheet.addRow({
        chave: e.chave, villains: e.villains || '', formato: e.formato, vezes: e.vezes,
        aba: a.aba || '', linha: _hyperlinkSheets(spreadsheetId, a.aba, a.linha),
        type: a.type, freq: Math.round(a.freq * 10000) / 100
      });
      _styleHyperlinkCell(row.getCell('linha'));
    }
  }
}

function _buildVillainsSheet(wb, villains, spreadsheetId) {
  const sheet = wb.addWorksheet('Villains inválido');
  sheet.columns = [
    { header: 'Aba',    key: 'aba',    width: 12 },
    { header: 'Linha',  key: 'linha',  width: 10 },
    { header: 'Valor',  key: 'valor',  width: 16 },
    { header: 'Motivo', key: 'motivo', width: 60 }
  ];
  _styleHeader(sheet.getRow(1));
  for (const e of villains.errors) {
    const row = sheet.addRow({ aba: e.aba, linha: _hyperlinkSheets(spreadsheetId, e.aba, e.linha), valor: e.valor, motivo: e.motivo });
    _styleHyperlinkCell(row.getCell('linha'));
  }
  if (villains.total > villains.errors.length) {
    sheet.addRow({ motivo: `+${villains.total - villains.errors.length} linhas não listadas (corrija as de cima e audite de novo)` });
  }
}

// Avisos de limpeza: uma linha por faixa contígua da planilha.
function _buildAvisosSheet(wb, avisos, spreadsheetId) {
  const sheet = wb.addWorksheet('Avisos');
  sheet.columns = [
    { header: 'Aviso',  key: 'aviso',  width: 26 },
    { header: 'Aba',    key: 'aba',    width: 12 },
    { header: 'Linhas', key: 'linhas', width: 10 },
    { header: 'De',     key: 'de',     width: 10 },
    { header: 'Até',    key: 'ate',    width: 10 },
    { header: 'Obs',    key: 'obs',    width: 40 }
  ];
  _styleHeader(sheet.getRow(1));
  const porFaixa = (aviso, porAba, obs, coluna = 'Format') => {
    for (const [aba, r] of Object.entries(porAba || {})) {
      const extra = [r.semColuna ? `aba sem coluna ${coluna}` : '', r.faixasCortadas ? 'mais faixas além destas' : '', obs].filter(Boolean).join(' · ');
      r.faixas.forEach(([de, ate], i) => {
        const row = sheet.addRow({ aviso, aba, linhas: i === 0 ? r.linhas : '', de: _hyperlinkSheets(spreadsheetId, aba, de), ate, obs: i === 0 ? extra : '' });
        _styleHyperlinkCell(row.getCell('de'));
      });
    }
  };
  porFaixa('Format vazio', avisos.formatoVazio, 'conta como CHIP / EV, mas segura o NÓ');
  for (const [aba, porValor] of Object.entries(avisos.formatoOutro)) {
    for (const [valor, n] of Object.entries(porValor)) {
      sheet.addRow({ aviso: 'Format desconhecido', aba, linhas: n, obs: `"${valor}" fica fora das respostas em CHIP / EV` });
    }
  }
  porFaixa('Villains vazio (2+ vilões)', avisos.villainsVazio, 'entra na média, mas segura o NÓ');
  porFaixa('vs R&3B sem Villains', avisos.villainsVazioFrio || {}, 'Vilão = quem deu o 3-bet; Villains = quem abriu (+ quem mais está no pote)', 'Villains');
  porFaixa('Villains vazio (MW pós-flop)', avisos.villainsVazioMW, 'lance quem segue na mão na rua (pelo menos 1)', 'Villains');
  porFaixa('Board vazio', avisos.boardVazio || {}, 'sem as cartas, textura e força ficam as digitadas', 'Board');
  porFaixa('Board inválido', avisos.boardInvalido || {}, 'cartas que não fecham com a rua ou repetem a mão', 'Board');
  porFaixa('Rótulo diferente do Board', avisos.boardDifere || {}, 'vale o derivado das cartas; corrija o digitado', 'Board');
  porFaixa('Board_Flop/Board_Turn vazio', avisos.boardAnteriorVazio || {}, 'sem a textura da rua de trás a linha não casa o EXATO', 'Board_Flop/Board_Turn');
}

// extra (opcional): { repetido, villains, avisos } da auditoria do schema 26.
function buildAuditWorkbook(somaResult, duplicacaoResult, spreadsheetId, extra = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'fckGTO';
  wb.created = new Date();
  _buildSomaSheet(wb, somaResult, spreadsheetId);
  _buildDuplicacaoSheet(wb, duplicacaoResult, spreadsheetId);
  if (extra.repetido) _buildRepetidoSheet(wb, extra.repetido, spreadsheetId);
  if (extra.villains) _buildVillainsSheet(wb, extra.villains, spreadsheetId);
  if (extra.avisos) _buildAvisosSheet(wb, extra.avisos, spreadsheetId);
  return wb;
}

module.exports = { buildAuditWorkbook };
