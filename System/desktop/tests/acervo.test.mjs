// Acervo (SQLite no OneDrive) + planilha como caixa de entrada (11/10/2026).
// Roda: node --test tests/acervo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const A = require('../server/acervo.js');
const { construirDB } = require('../server/transform.js');
const R = await import('../server/audit-rules.mjs');

const auditar = db => Object.assign({
  soma: R.auditarSomaPorMao(db), duplicacao: R.auditarDuplicacaoAcaoPorMao(db), repetido: R.auditarLancamentoRepetido(db)
}, R.auditarPlanilha(db));

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'acervo-'));

const HDR = ['My_Position','My_Hand','Stack_Bucket','Action_Type','PFR_Position','Num_Players_In_Pot','Bet_Raise_Size_BB','Recommended_Action','Frequency','Sizing','Bet_Raise_Category','Inferido?','Format','Villains'];
const sqz = (mao, acao, freq, villains, fmt = 'CHIP / EV', n = 2) =>
  ['BB', mao, 9, 'vs_Squeeze', 'UTG1', n, 2, acao, freq, acao === 'All-in' ? 'All-in' : '-', 'Open - Padrão', '', fmt, villains];

test('acha a pasta POKER do OneDrive pessoal, mesmo com a variável OneDrive apontando para a empresa', () => {
  const empresa = tmp(), pessoal = tmp();
  fs.mkdirSync(path.join(pessoal, 'POKER'));
  assert.equal(A.caminhoAcervo({ OneDrive: empresa, OneDriveConsumer: pessoal }), path.join(pessoal, 'POKER', 'acervo', 'acervo.sqlite'));
  assert.equal(A.caminhoAcervo({ OneDrive: pessoal }), path.join(pessoal, 'POKER', 'acervo', 'acervo.sqlite'));
  assert.equal(A.caminhoAcervo({ ACERVO_PATH: 'X:/a.sqlite', OneDriveConsumer: pessoal }), 'X:/a.sqlite');
});

test('grava e lê de volta com os tipos da planilha, e a coluna nova entra na tabela', async () => {
  const arq = path.join(tmp(), 'acervo', 'acervo.sqlite');
  assert.deepEqual(await A.lerAcervo(arq), { arquivo: arq, existe: false, versao: 0, abas: {} });
  await A.gravarAcervo(arq, { vs_Squeeze: { colunas: HDR.slice(0, 13), linhas: [sqz('AQs', 'Call', 1, 'HJ').slice(0, 13)] } }, 1);
  await A.gravarAcervo(arq, { vs_Squeeze: { colunas: HDR, linhas: [sqz('AKs', 'All-in', 0.55, 'BTN')] } }, 2);
  const lido = await A.lerAcervo(arq);
  assert.equal(lido.versao, 2);
  assert.deepEqual(lido.abas.vs_Squeeze.colunas, HDR);
  assert.deepEqual(lido.abas.vs_Squeeze.linhas, [
    [...sqz('AQs', 'Call', 1, 'HJ').slice(0, 13), null],
    sqz('AKs', 'All-in', 0.55, 'BTN')]);
  assert.deepEqual(fs.readdirSync(path.dirname(arq)), ['acervo.sqlite'], 'o temporário não sobra na pasta');
});

test('a vigia lê só a versão; incompleto = atrasado ou com cópia em conflito', async () => {
  const arq = path.join(tmp(), 'acervo.sqlite');
  assert.equal(await A.versaoDoAcervo(arq), 0, 'sem arquivo');
  await A.gravarAcervo(arq, {}, 7);
  assert.equal(await A.versaoDoAcervo(arq), 7);
  assert.equal(A.incompleto({ atrasado: false, conflitos: [] }), false);
  assert.equal(A.incompleto({ atrasado: true, conflitos: [] }), true);
  assert.equal(A.incompleto({ atrasado: false, conflitos: ['acervo-PCTRABALHO.sqlite'] }), true);
  assert.equal(A.incompleto(A.statusAcervo({ arquivo: arq, existe: true, versao: 7, abas: {} }, 8)), true);
});

test('cópia em conflito do OneDrive é detectada; o temporário da gravação não', () => {
  const pasta = tmp(), arq = path.join(pasta, 'acervo.sqlite');
  for (const f of ['acervo.sqlite', 'acervo-PCTRABALHO.sqlite', '.acervo.sqlite.99.tmp', 'outro.sqlite']) fs.writeFileSync(path.join(pasta, f), '');
  assert.deepEqual(A.copiasEmConflito(arq), ['acervo-PCTRABALHO.sqlite']);
});

test('união: acervo depois da planilha, no layout do cabeçalho dela', () => {
  const planilha = { vs_Squeeze: [HDR, sqz('AQs', 'Call', 1, 'HJ')], F_SRP: null };
  const acervo = { abas: {
    vs_Squeeze: { colunas: ['My_Hand', 'My_Position'], linhas: [['KK', 'BB']] },
    F_SRP: { colunas: ['Stack_Bucket', 'Format'], linhas: [[25, 'CHIP / EV']] } } };
  const { dados, nPlanilha } = A.unir(planilha, acervo);
  assert.deepEqual(dados.vs_Squeeze[2], ['BB', 'KK'], 'reordenada e com a cauda vazia cortada');
  assert.deepEqual(nPlanilha, { vs_Squeeze: 2, F_SRP: 0 });
  assert.deepEqual(dados.F_SRP, [['Stack_Bucket', 'Format'], [25, 'CHIP / EV']], 'aba só no acervo usa o cabeçalho dele');
  assert.throws(() => A.unir({ vs_Squeeze: [['My_Hand']] }, acervo), /não tem mais a\(s\) coluna\(s\) My_Position/);
});

test('plano: só lançamento inteiro, com Format, Villains no pote de 2+ e sem erro de auditoria', () => {
  const planilha = { vs_Squeeze: [HDR,
    sqz('AQs', 'Call', 0.45, 'HJ'), sqz('AQs', 'All-in', 0.55, 'HJ'),      // L2-3 pronto
    sqz('AJs', 'Call', 1, 'HJ', ''),                                          // L4 Format vazio
    sqz('ATs', 'Call', 0.9, 'HJ'),                                            // L5 soma 90%
    sqz('A9s', 'Call', 1, ''),                                                // L6 sem Villains com 2 no pote
    sqz('KQs', 'Call', 1, 'BTN'), sqz('KQs', 'Fold', 0, 'BTN')                // L7-8 pronto, com a linha de 0%
  ] };
  const acervo = { abas: {} };
  const db = construirDB(A.unir(planilha, acervo).dados, 'ALL');
  const p = A.planejar(planilha, acervo, db, auditar(db));
  assert.equal(p.bloqueio, null);
  assert.deepEqual(p.promover.vs_Squeeze.map(g => g.linha), [2, 3, 7, 8]);
  assert.deepEqual(p.resumo, { lancamentos: 2, linhas: 4, sobras: 0 });
});

test('plano: lançamento que já está inteiro no acervo é sobra, não promoção', () => {
  const planilha = { vs_Squeeze: [HDR, sqz('AQs', 'Call', 1, 'HJ')] };
  const acervo = { abas: { vs_Squeeze: { colunas: HDR, linhas: [sqz('AQs', 'Call', 1, 'HJ')] } } };
  const db = construirDB(A.unir(planilha, acervo).dados, 'ALL');
  const audit = auditar(db);
  assert.equal(audit.repetido.errors.length, 1, 'nos dois lugares a auditoria acusa repetido');
  const p = A.planejar(planilha, acervo, db, audit);
  assert.deepEqual(p.sobras.vs_Squeeze.map(g => g.linha), [2]);
  assert.equal(p.resumo.linhas, 0);
  const marcado = A.marcarLinhasDoAcervo(audit, { vs_Squeeze: 2 });
  assert.deepEqual(marcado.repetido.errors[0].acoes.map(a => a.linha), [2, null]);
  assert.equal(marcado.repetido.errors[0].acoes[1].acervo, true);
});

// Planilha falsa em memória, com as mesmas regras do sheets.js de verdade.
function planilhaFalsa(abas, versao = 0) {
  const s = { abas, versao, apagarFalha: false };
  s.deps = arquivo => ({
    arquivo,
    lerPlanilha: async () => JSON.parse(JSON.stringify(s.abas)),
    lerVersaoPlanilha: async () => s.versao,
    gravarVersaoPlanilha: async v => { s.versao = v; },
    apagarLinhas: async (aba, alvos, mesma) => {
      if (s.apagarFalha) throw new Error('rede caiu');
      if (alvos.some(a => !mesma(s.abas[aba][a.linha - 1] || [], a.valores))) return { apagadas: 0, motivo: 'mudou' };
      for (const l of alvos.map(a => a.linha).sort((a, b) => b - a)) s.abas[aba].splice(l - 1, 1);
      return { apagadas: alvos.length, motivo: null };
    },
    montarDB: dados => construirDB(dados, 'ALL'),
    auditar: async db => auditar(db)
  });
  return s;
}

test('promoção: grava o acervo, anota a versão, tira da planilha; a segunda não faz nada', async () => {
  const arq = path.join(tmp(), 'acervo.sqlite');
  const s = planilhaFalsa({ vs_Squeeze: [HDR, sqz('AQs', 'Call', 1, 'HJ'), sqz('AJs', 'Call', 1, 'HJ', '')] });
  const r = await A.promover(s.deps(arq));
  assert.equal(r.versao, 1);
  assert.equal(s.versao, 1);
  assert.deepEqual(r.porAba, { vs_Squeeze: 1 });
  assert.deepEqual(s.abas.vs_Squeeze, [HDR, sqz('AJs', 'Call', 1, 'HJ', '')], 'só o de Format vazio fica');
  const lido = await A.lerAcervo(arq);
  assert.deepEqual(lido.abas.vs_Squeeze.linhas, [sqz('AQs', 'Call', 1, 'HJ')]);
  const de_novo = await A.promover(s.deps(arq));
  assert.equal(de_novo.versao, 1, 'nada novo = versão não sobe');
  assert.deepEqual(de_novo.porAba, {});
});

test('promoção recusa acervo atrasado e cópia em conflito', async () => {
  const pasta = tmp(), arq = path.join(pasta, 'acervo.sqlite');
  const s = planilhaFalsa({ vs_Squeeze: [HDR, sqz('AQs', 'Call', 1, 'HJ')] }, 3);
  await assert.rejects(A.promover(s.deps(arq)), e => e.status === 409 && /versão 0 .* a 3: espere o OneDrive/.test(e.message));
  s.versao = 0;
  fs.writeFileSync(path.join(pasta, 'acervo-PCTRABALHO.sqlite'), '');
  await assert.rejects(A.promover(s.deps(arq)), /cópia em conflito/);
  assert.equal(s.abas.vs_Squeeze.length, 2, 'nada saiu da planilha');
});

test('queda depois de gravar o acervo: a próxima promoção só limpa a sobra', async () => {
  const arq = path.join(tmp(), 'acervo.sqlite');
  const s = planilhaFalsa({ vs_Squeeze: [HDR, sqz('AQs', 'Call', 1, 'HJ')] });
  s.apagarFalha = true;
  await assert.rejects(A.promover(s.deps(arq)), /rede caiu/);
  assert.equal((await A.lerAcervo(arq)).versao, 1);
  assert.equal(s.abas.vs_Squeeze.length, 2, 'linha nos dois lugares');
  s.apagarFalha = false;
  const r = await A.promover(s.deps(arq));
  assert.equal(r.versao, 1, 'sobra não vira versão nova');
  assert.equal(r.resumo.sobras, 1);
  assert.deepEqual(s.abas.vs_Squeeze, [HDR]);
  assert.equal((await A.lerAcervo(arq)).abas.vs_Squeeze.linhas.length, 1, 'e não duplicou no acervo');
});

test('queda antes de anotar a versão: a planilha é acertada primeiro', async () => {
  const arq = path.join(tmp(), 'acervo.sqlite');
  await A.gravarAcervo(arq, {}, 4);
  const s = planilhaFalsa({ vs_Squeeze: [HDR] }, 3);
  await A.promover(s.deps(arq));
  assert.equal(s.versao, 4);
});

test('linha editada entre a leitura e o apagar fica (nada apagado naquela aba)', async () => {
  const arq = path.join(tmp(), 'acervo.sqlite');
  const s = planilhaFalsa({ vs_Squeeze: [HDR, sqz('AQs', 'Call', 1, 'HJ')] });
  const deps = s.deps(arq);
  const ler = deps.lerPlanilha;
  deps.lerPlanilha = async () => { const p = await ler(); s.abas.vs_Squeeze[1] = sqz('AQs', 'Call', 1, 'CO'); return p; };
  const r = await A.promover(deps);
  assert.deepEqual(r.puladas, ['mudou']);
  assert.equal(s.abas.vs_Squeeze.length, 2);
});
