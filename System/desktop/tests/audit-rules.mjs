// Testes de audit-rules.mjs — invariantes de soma/duplicação por mão.
// Roda: node desktop/tests/audit-rules.mjs (não precisa do server)

import { auditarSomaPorMao, auditarDuplicacaoAcaoPorMao } from '../server/audit-rules.mjs';

let passou = 0, falhou = 0;
function expect(nome, ok) {
  if (ok) { passou++; console.log('  ✓ ' + nome); }
  else    { falhou++; console.log('  ✗ ' + nome); }
}

function acao(type, freq, aba = 'F_SRP', linha = 1) {
  return { type, freq, aba, linha };
}

// ABSURDA = 1 chave por combo exato: soma tem que fechar 100% (1.0) e não repetir tipo.
// PERFEITA agrega N combos da mesma força → soma = N×100% e N× cada tipo, por design.
// O frontend re-normaliza (freq/total), então isso NÃO é erro — a auditoria não pode apitar.
function db3CombosNoBalde() {
  // 3 combos (CHECK+BET cada) colapsam na mesma chave PERFEITA = 6 ações, 300%.
  const perfeita = 'FLOP_SRP_AGRESSOR_OPP_K-High Two-Tone Dynamic_OVP++ (BDFD)_No_Action_BTN_35_N/A';
  const seisAcoes = [
    acao('CHECK', 0.209), acao('BET', 0.791),
    acao('CHECK', 0.241), acao('BET', 0.759),
    acao('CHECK', 0.209), acao('BET', 0.791)
  ];
  return {
    ABSURDA: {
      // combo exato bem-formado: fecha 100%
      'FLOP_SRP_..._AeAc_...': [acao('CHECK', 0.209), acao('BET', 0.791)],
      // combo exato QUEBRADO: soma 120% → tem que apitar
      'FLOP_SRP_..._AeAo_...': [acao('CHECK', 0.4), acao('BET', 0.8)]
    },
    PERFEITA: { [perfeita]: seisAcoes }
  };
}

function testSoma() {
  const res = auditarSomaPorMao(db3CombosNoBalde());
  const chavesComErro = res.errors.map(e => e.chave);
  expect('soma: PERFEITA agregada (300%) NÃO é apitada',
    !chavesComErro.some(k => k.includes('OVP++')));
  expect('soma: ABSURDA quebrada (120%) é apitada',
    chavesComErro.some(k => k.includes('AeAo')));
  expect('soma: ABSURDA correta (100%) NÃO é apitada',
    !chavesComErro.some(k => k.includes('AeAc')));
}

function testDup() {
  const res = auditarDuplicacaoAcaoPorMao(db3CombosNoBalde());
  const chavesComErro = res.errors.map(e => e.chave);
  expect('dup: CHECK repetido em PERFEITA agregada NÃO é apitado',
    !chavesComErro.some(k => k.includes('OVP++')));
}

console.log('\naudit-rules — invariantes de nível\n');
testSoma();
testDup();
console.log('\n  Passou: ' + passou + ' · Falhou: ' + falhou + '\n');
process.exit(falhou > 0 ? 1 : 0);
