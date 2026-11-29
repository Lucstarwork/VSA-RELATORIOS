// Opções de tamanho nas bandas agregadas (tudo que não é EXATO). Extrai o código REAL do index.html.
// Regras medidas na base em 29/09/2026 (ver comentário de opcoesDeTamanho):
//   - tamanhos que o solver trata como a mesma opção fundem; opções distintas numa decisão nunca fundem;
//   - nunca mais opções do que a decisão estudada que mais usa tamanhos (pré-flop sem id = 1);
//   - todo tamanho exibido existe na base (mediana ponderada, não média);
//   - a frequência de cada ação é conservada: só o tamanho muda.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const __dirname = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(__dirname, '..', 'public', 'index.html'), 'utf8');
console.log('tamanho-opcoes.test.mjs');

function recorta(inicioTexto) {
  const inicio = html.indexOf(inicioTexto);
  assert.ok(inicio !== -1, `não achei no index.html: ${inicioTexto}`);
  let i = html.indexOf('{', inicio), prof = 0;
  for (; i < html.length; i++) { if (html[i] === '{') prof++; else if (html[i] === '}' && --prof === 0) { i++; break; } }
  return html.slice(inicio, i);
}
const linha = (inicioTexto) => { const i = html.indexOf(inicioTexto); assert.ok(i !== -1, inicioTexto); return html.slice(i, html.indexOf('\n', i)); };

const { _famDe, _tamanhoNativo, _formatarTamanho, _medianaPonderada, opcoesDeTamanho } = new Function(`
  ${linha('const _TOL_OPCAO =')}
  ${linha('const _PISO_OPCAO =')}
  ${recorta('function _famDe(')}
  ${recorta('function _tamanhoNativo(')}
  ${recorta('function _formatarTamanho(')}
  ${recorta('function _medianaPonderada(')}
  ${recorta('function opcoesDeTamanho(')}
  return { _famDe, _tamanhoNativo, _formatarTamanho, _medianaPonderada, opcoesDeTamanho };
`)();
const processarAcoesGTO = new Function(`${recorta('function processarAcoesGTO(')} return processarAcoesGTO;`)();

let passou = 0;
function t(nome, fn) { fn(); passou++; console.log('  ok  ' + nome); }
const perto = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} != ${b}`);
// Monta o contexto que processarAcoesGTO passa: total por decisão e total da célula.
function opcoes(linhas, fam) {
  const porDec = new Map();
  linhas.forEach(a => { if (a.dec != null) porDec.set(a.dec, (porDec.get(a.dec) || 0) + a.freq); });
  const total = linhas.reduce((s, a) => s + a.freq, 0);
  return opcoesDeTamanho(linhas.filter(a => _famDe(a.type) === fam), fam, porDec, total);
}

// --- escala nativa (a mesma normalização que a média antiga tinha) ---
t('BET: decimal, "%" e inteiro-% viram fração do pote', () => {
  assert.equal(_tamanhoNativo('0.33', 'BET'), 0.33);
  assert.equal(_tamanhoNativo('50%', 'BET'), 0.5);
  assert.equal(_tamanhoNativo('50', 'BET'), 0.5);
  assert.equal(_tamanhoNativo('3.03', 'BET'), 3.03);
});
t('fora da escala não tem tamanho (conta só na frequência)', () => {
  assert.equal(_tamanhoNativo('2,68x', 'BET'), null);
  assert.equal(_tamanhoNativo('0.33', 'RAISE'), null);
  assert.equal(_tamanhoNativo('-', 'RAISE'), null);
  assert.equal(_tamanhoNativo('2,65x', 'RAISE'), 2.65);
});
t('formato de exibição por família', () => {
  assert.equal(_formatarTamanho(0.33, 'BET'), '33%');
  assert.equal(_formatarTamanho(3.03, 'BET'), '303%');
  assert.equal(_formatarTamanho(2.656, 'RAISE'), '2,66x');
  assert.equal(_formatarTamanho(null, 'ALLIN'), 'All-in');
  assert.equal(_formatarTamanho(null, 'CHECK'), '-');
});
t('mediana ponderada devolve um tamanho que está na lista', () => {
  assert.equal(_medianaPonderada([{ v: 0.33, m: 0.6 }, { v: 0.75, m: 0.2 }, { v: 1, m: 0.2 }]), 0.33);
  assert.equal(_medianaPonderada([{ v: 0.33, m: 0.4 }, { v: 0.75, m: 0.35 }, { v: 1.25, m: 0.25 }]), 0.75);
});

// --- opções de tamanho ---
t('decisão que mistura 3 tamanhos mostra os 3 (não inventa "55%")', () => {
  const r = opcoes([
    { type: 'BET', freq: 0.30, sizing: '0.33', dec: 1 },
    { type: 'BET', freq: 0.10, sizing: '0.75', dec: 1 },
    { type: 'BET', freq: 0.10, sizing: '1', dec: 1 },
    { type: 'CHECK', freq: 0.50, sizing: '-', dec: 1 }
  ], 'BET');
  assert.deepEqual(r.map(o => o.valor), [0.33, 0.75, 1]);
  assert.deepEqual(r.map(o => o.freq), [0.30, 0.10, 0.10]);
});
t('0,75 e 1,0 ficam separados (o solver oferece os dois na mesma decisão)', () => {
  const r = opcoes([{ type: 'BET', freq: 0.2, sizing: '0.75', dec: 1 }, { type: 'BET', freq: 0.2, sizing: '1', dec: 1 }], 'BET');
  assert.equal(r.length, 2);
});
t('3,67x e 4,74x ficam separados (par de raise mais próximo que o solver oferece junto: 1,2916)', () => {
  const r = opcoes([{ type: 'RAISE', freq: 0.2, sizing: '3,67x', dec: 1 }, { type: 'RAISE', freq: 0.2, sizing: '4,74x', dec: 1 }], 'RAISE');
  assert.equal(r.length, 2);
});
t('mesma opção vinda de árvores diferentes funde (0,66 e 0,67)', () => {
  const r = opcoes([
    { type: 'BET', freq: 0.4, sizing: '0.66', dec: 1 }, { type: 'CHECK', freq: 0.6, sizing: '-', dec: 1 },
    { type: 'BET', freq: 0.4, sizing: '0.67', dec: 2 }, { type: 'CHECK', freq: 0.6, sizing: '-', dec: 2 }
  ], 'BET');
  assert.equal(r.length, 1);
  perto(r[0].freq, 0.8, 'freq somada');
});
t('decisões de 1 tamanho só: continua 1 tamanho (real), mesmo com tamanhos diferentes entre elas', () => {
  const r = opcoes([
    { type: 'BET', freq: 0.5, sizing: '0.33', dec: 1 }, { type: 'CHECK', freq: 0.5, sizing: '-', dec: 1 },
    { type: 'BET', freq: 0.3, sizing: '0.75', dec: 2 }, { type: 'CHECK', freq: 0.7, sizing: '-', dec: 2 }
  ], 'BET');
  assert.equal(r.length, 1);
  assert.equal(r[0].valor, 0.33); // mediana ponderada: tamanho que existe na base, não 0,5
  perto(r[0].freq, 0.8, 'freq de BET conservada');
});
t('tamanho abaixo de 2% é ruído: não vira opção, a frequência vai pra opção mais próxima', () => {
  const r = opcoes([
    { type: 'BET', freq: 0.45, sizing: '0.33', dec: 1 },
    { type: 'BET', freq: 0.04, sizing: '0.75', dec: 1 },
    { type: 'BET', freq: 0.01, sizing: '1.25', dec: 1 },
    { type: 'CHECK', freq: 0.50, sizing: '-', dec: 1 }
  ], 'BET');
  assert.deepEqual(r.map(o => o.valor), [0.33, 0.75]);
  perto(r[1].freq, 0.05, '1,25 (1%) somou no 0,75');
  perto(r.reduce((s, o) => s + o.freq, 0), 0.5, 'BET total conservado');
});
t('linha sem id de decisão (pré-flop, REDE) é decisão própria: 1 tamanho só', () => {
  const r = opcoes([{ type: 'RAISE', freq: 0.3, sizing: '2,00x' }, { type: 'RAISE', freq: 0.3, sizing: '2,50x' }, { type: 'FOLD', freq: 0.4, sizing: '-' }], 'RAISE');
  assert.equal(r.length, 1);
  assert.equal(r[0].valor, 2);
  perto(r[0].freq, 0.6, 'RAISE total');
});
t('tamanho contaminado (bet em "x") entra só na frequência da opção principal', () => {
  const r = opcoes([
    { type: 'BET', freq: 0.3, sizing: '0.33', dec: 1 }, { type: 'BET', freq: 0.2, sizing: '1.25', dec: 1 },
    { type: 'BET', freq: 0.1, sizing: '2,68x', dec: 1 }, { type: 'CHECK', freq: 0.4, sizing: '-', dec: 1 }
  ], 'BET');
  assert.deepEqual(r.map(o => o.valor), [0.33, 1.25]);
  perto(r[0].freq, 0.4, 'massa sem tamanho foi pra opção mais frequente');
});
t('passivas e all-in: uma linha, sem tamanho', () => {
  const r = opcoes([{ type: 'CHECK', freq: 0.5, sizing: '-', dec: 1 }, { type: 'CHECK', freq: 0.2, sizing: '-', dec: 2 }], 'CHECK');
  assert.equal(r.length, 1); assert.equal(r[0].valor, null); perto(r[0].freq, 0.7, 'CHECK');
});

// --- integração: pipeline inteiro ---
t('processarAcoesGTO (banda agregada) separa as opções e conserva as frequências', () => {
  const out = processarAcoesGTO([
    { type: 'BET', freq: 0.30, sizing: '0.33', dec: 1 },
    { type: 'BET', freq: 0.10, sizing: '0.75', dec: 1 },
    { type: 'BET', freq: 0.10, sizing: '1', dec: 1 },
    { type: 'CHECK', freq: 0.50, sizing: '-', dec: 1 }
  ], 'PISO');
  const bets = out.tableData.filter(a => a.type === 'BET');
  assert.deepEqual(bets.map(b => b.sizing), ['33%', '75%', '100%']);
  perto(bets[0].finalFreq, 30, 'BET 33%'); perto(bets[1].finalFreq, 10, 'BET 75%');
  perto(out.tableData.find(a => a.type === 'CHECK').finalFreq, 50, 'CHECK');
  perto(out.tableData.reduce((s, a) => s + a.finalFreq, 0), 100, 'soma 100%');
  assert.equal(out.rngData, out.tableData);
  assert.equal(bets[0].originalObj.sizing, '33%'); // contrato de calcularSizingAbsoluto
});
t('processarAcoesGTO (banda agregada pré-flop) mantém os 3 tamanhos do iso do BB vs limp quando a decisão tem id', () => {
  const out = processarAcoesGTO([
    { type: 'RAISE', freq: 0.05, sizing: '3,00x', dec: 7 },
    { type: 'RAISE', freq: 0.598, sizing: '4,50x', dec: 7 },
    { type: 'RAISE', freq: 0.352, sizing: '7,00x', dec: 7 }
  ], 'PROXIMO');
  const raises = out.tableData.filter(a => a.type === 'RAISE');
  assert.deepEqual(raises.map(r => r.sizing).sort(), ['3,00x', '4,50x', '7,00x']);
  perto(raises.find(r => r.sizing === '7,00x').finalFreq, 35.2, 'RAISE 7x');
});
t('processarAcoesGTO em ABSURDA preserva linhas individuais (sem agregar)', () => {
  const out = processarAcoesGTO([{ type: 'BET', freq: 0.30, sizing: '0.33' }, { type: 'BET', freq: 0.10, sizing: '0.75' }], 'ABSURDA');
  assert.equal(out.tableData.filter(a => a.type === 'BET').length, 2);
});
t('EXATO/NÓ com dois lançamentos (Villains diferentes) vira a média deles', () => {
  // Squeeze HJ+CO: Call 45% / All-in 55%; HJ+BTN: Call 20% / All-in 80% → média Call 32,5% / All-in 67,5%.
  const lista = [
    { type: 'CALL', freq: 0.45, sizing: '-', dec: 1 }, { type: 'ALL-IN', freq: 0.55, sizing: 'All-in', dec: 1 },
    { type: 'CALL', freq: 0.20, sizing: '-', dec: 2 }, { type: 'ALL-IN', freq: 0.80, sizing: 'All-in', dec: 2 }
  ];
  for (const banda of ['ABSURDA', 'NO']) {
    const out = processarAcoesGTO(lista, banda);
    assert.equal(out.tableData.length, 2, `${banda}: uma linha por ação`);
    perto(out.tableData.find(a => a.type === 'CALL').finalFreq, 32.5, `${banda} CALL`);
    perto(out.tableData.find(a => a.type === 'ALL-IN').finalFreq, 67.5, `${banda} ALL-IN`);
  }
});
t('NÓ de um lançamento preserva as linhas individuais, como o EXATO', () => {
  const out = processarAcoesGTO([{ type: 'BET', freq: 0.30, sizing: '0.33', dec: 7 }, { type: 'BET', freq: 0.70, sizing: '0.75', dec: 7 }], 'NO');
  assert.equal(out.tableData.filter(a => a.type === 'BET').length, 2);
});

console.log(`\n${passou} testes GREEN`);
