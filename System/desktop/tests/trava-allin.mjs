// Trava de all-in por regime de stack (public/trava-allin.js). Roda: node tests/trava-allin.mjs
// All-in de linha estudada num stack bem mais raso que o seu (banda que solta o stack) vira aposta dimensionada, com a mesma frequência. Medido na
// base (29/09/2026): 6,1% dos spots pós-flop a >=40bb ainda não estudados recebiam all-in de
// linha rasa, e em 50 de 55 o nó verdadeiro não tinha all-in.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { travarAllinPorRegime } = require('../public/trava-allin.js');

let falhas = 0;
const eq = (msg, a, b) => {
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  if (ja !== jb) { falhas++; console.error(`FALHOU: ${msg}\n  esperado: ${jb}\n  obtido:   ${ja}`); }
};
const L = (type, freq, sizing, extra) => Object.assign({ type, freq, sizing, color: 'text-green-500', bg: 'bg-green-500', aba: 'F_LIMP', linha: 9 }, extra);
const resumo = r => r.actionsList.map(a => `${a.type} ${a.sizing} ${a.freq}${a.eraAllin ? ' era@' + a.eraAllin : ''}`);

// Mão real a 200bb, flop limpado: pote 3,5, efetivo 198,25, SPR ~57.
const FUNDO = { stackEfetivo: 198.25, potInicial: 3.5, nJog: 2, spr: 56.6, facingBet: true, raisePadrao: '4x' };

console.log('TESTE: all-in do estudo de 14bb enfrentando aposta vira raise');
{
  const r = travarAllinPorRegime([L('CALL', 0.5, '-', { stk: 14, dec: 7 }), L('ALL-IN', 0.5, 'All-in', { stk: 14, dec: 7 })], FUNDO);
  eq('decisão só tinha all-in: raise no tamanho padrão da REDE', resumo(r), ['CALL - 0.5', 'RAISE 4x 0.5 era@14']);
  eq('conta a conversão e o stack de origem', [r.convertidas, r.stkOrigem], [1, 14]);
}
{
  const r = travarAllinPorRegime([
    L('RAISE', 0.2, '2,65x', { stk: 14, dec: 7 }), L('RAISE', 0.1, '3,78x', { stk: 14, dec: 7 }),
    L('ALL-IN', 0.3, 'All-in', { stk: 14, dec: 7 }), L('CALL', 0.4, '-', { stk: 14, dec: 7 })], FUNDO);
  eq('usa o maior múltiplo que o solver usa na mesma decisão', resumo(r),
    ['RAISE 2,65x 0.2', 'RAISE 3,78x 0.1', 'RAISE 3,78x 0.3 era@14', 'CALL - 0.4']);
}
{
  const r = travarAllinPorRegime([L('RAISE', 0.3, '7,05x', { stk: 17, dec: 8 }), L('ALL-IN', 0.3, 'All-in', { stk: 14, dec: 7 }), L('CALL', 0.4, '-', { stk: 14, dec: 7 })], FUNDO);
  eq('raise de outra decisão (média de banda) não empresta tamanho', resumo(r)[1], 'RAISE 4x 0.3 era@14');
}

console.log('TESTE: all-in sem aposta na frente vira bet de no mínimo 1 pote');
{
  const SEM = { ...FUNDO, facingBet: false };
  const r = travarAllinPorRegime([L('CHECK', 0.5, '-', { stk: 14, dec: 3 }), L('BET', 0.2, 0.33, { stk: 14, dec: 3 }), L('ALL-IN', 0.3, 'All-in', { stk: 14, dec: 3 })], SEM);
  eq('bet pequeno na decisão: sobe pro piso de 1 pote', resumo(r)[2], 'BET 1 0.3 era@14');
  const r2 = travarAllinPorRegime([L('BET', 0.2, 1.49, { stk: 14, dec: 3 }), L('ALL-IN', 0.3, 'All-in', { stk: 14, dec: 3 })], SEM);
  eq('overbet na decisão: usa o overbet', resumo(r2)[1], 'BET 1.49 0.3 era@14');
}

console.log('TESTE: quando o all-in fica');
{
  // Real 20bb contra estudo de 14bb: efetivo 18,25 contra 12,25 (1,49x) = mesmo regime.
  const r = travarAllinPorRegime([L('ALL-IN', 1, 'All-in', { stk: 14, dec: 1 })], { stackEfetivo: 18.25, potInicial: 3.5, nJog: 2, spr: 5.2, facingBet: true, raisePadrao: '3x' });
  eq('stack real no mesmo regime do estudo', resumo(r), ['ALL-IN All-in 1']);
  eq('nada convertido', r.convertidas, 0);
  // Pote grande, SPR real 1,8: o shove é a linha natural no seu stack também.
  const r2 = travarAllinPorRegime([L('ALL-IN', 1, 'All-in', { stk: 14, dec: 1 })], { stackEfetivo: 45, potInicial: 25, nJog: 2, spr: 1.8, facingBet: false, raisePadrao: '3x' });
  eq('SPR real na zona de commit (<= 2, o corte da REDE)', resumo(r2), ['ALL-IN All-in 1']);
  const r3 = travarAllinPorRegime([L('ALL-IN', 1, 'All-in', { stk: 100, dec: 1 })], { ...FUNDO, stackEfetivo: 95 });
  eq('estudo no seu próprio stack: o all-in do solver é intocável', resumo(r3), ['ALL-IN All-in 1']);
  const r4 = travarAllinPorRegime([L('All-in', 1, '-', { heuristica: true })], FUNDO);
  eq('linha sem stack estudado (REDE, pré-flop) passa direto', resumo(r4), ['All-in - 1']);
}

console.log('TESTE: pote maior do que o stack estudado comporta = regime mais raso');
{
  // Linha de 12bb servida num pote de 30bb: a 12bb esse pote nem existe.
  const r = travarAllinPorRegime([L('ALL-IN', 1, 'All-in', { stk: 12, dec: 1 })], { stackEfetivo: 85, potInicial: 30, nJog: 2, spr: 2.8, facingBet: false, raisePadrao: '3x' });
  eq('converte', resumo(r), ['BET 1 1 era@12']);
}

console.log('TESTE: multiway divide o pote por 3');
{
  // Pote 9, MW: estudo de 20bb tem efetivo 17; real 30bb tem 27 (1,59x) = converte.
  const r = travarAllinPorRegime([L('ALL-IN', 1, 'All-in', { stk: 20, dec: 1, mw: true })], { stackEfetivo: 27, potInicial: 9, nJog: 3, spr: 3, facingBet: true, raisePadrao: '3x' });
  eq('converte no multiway', resumo(r), ['RAISE 3x 1 era@20']);
}

console.log('TESTE: investido (livro-caixa) no lugar de pote/nº de jogadores');
{
  // 40bb da chave, 31 atrás no turn: você pôs 9. A linha de 14bb no mesmo pote teria 5 atrás (14 - 9); a conta velha
  // (pote 20 / 2) dava 4. 31 > 1,5 x 5: regime mais raso dos dois jeitos, converte.
  const CTX = { stackEfetivo: 31, investido: 9, potInicial: 20, nJog: 2, spr: 3.1, facingBet: false, raisePadrao: '3x' };
  eq('converte com o investido', resumo(travarAllinPorRegime([L('ALL-IN', 1, 'All-in', { stk: 14, dec: 1 })], CTX)), ['BET 1 1 era@14']);
  // Linha de 30bb: 30 - 9 = 21 atrás e 1,5 x 21 = 31,5 passa dos seus 31: mesmo regime, o all-in fica.
  eq('linha de 30bb é do seu regime pelo investido', resumo(travarAllinPorRegime([L('ALL-IN', 1, 'All-in', { stk: 30, dec: 1 })], CTX)), ['ALL-IN All-in 1']);
  // A conta velha (20/2 = 10) daria 30 - 10 = 20 e 31 > 1,5 x 20 = 30: converteria um all-in do seu próprio regime.
  const { investido, ...velho } = CTX;
  eq('sem investido vale a conta antiga', resumo(travarAllinPorRegime([L('ALL-IN', 1, 'All-in', { stk: 30, dec: 1 })], velho)), ['BET 1 1 era@30']);
}

console.log('TESTE: não altera a lista de entrada e preserva os campos da linha');
{
  const orig = [L('ALL-IN', 0.6, 'All-in', { stk: 14, dec: 7, mw: true }), L('CALL', 0.4, '-', { stk: 14, dec: 7 })];
  const copia = JSON.stringify(orig);
  const r = travarAllinPorRegime(orig, FUNDO);
  eq('entrada intacta', JSON.stringify(orig), copia);
  const c = r.actionsList[0];
  eq('dec, stk, mw, aba e linha preservados', [c.dec, c.stk, c.mw, c.aba, c.linha], [7, 14, true, 'F_LIMP', 9]);
  eq('lista vazia', travarAllinPorRegime([], FUNDO).actionsList, []);
}

console.log('\n' + (falhas === 0 ? 'TODOS PASSARAM' : `${falhas} FALHA(S)`));
process.exit(falhas === 0 ? 0 : 1);
