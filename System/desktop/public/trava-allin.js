// desktop/public/trava-allin.js
// Trava de all-in por regime de stack (pós-flop).
//
// Toda linha pós-flop sabe em que stack foi estudada (acaoObj.stk). As bandas que soltam o stack
// (CONFRONTO..FAMÍLIA) servem estudo de 14bb numa mão
// de 100bb ou 200bb — e o all-in de 14bb, que lá é compromisso com SPR ~3, aqui arrisca o stack
// inteiro. Medido na base (29/09/2026): 6,1% dos spots a >=40bb ainda não estudados
// recebiam all-in de linha rasa (~22% do mix), e em 50 de 55 o nó verdadeiro não tinha all-in.
//
// Regra: o all-in da linha vira aposta dimensionada, com a mesma frequência, quando
//   (1) o seu SPR real está fora da zona de commit (> 2, o mesmo corte em que a REDE shova), e
//   (2) a linha é de um regime mais raso: seu efetivo passa de 1,5x o dela no mesmo pote.
// Tamanho: enfrentando aposta, o maior múltiplo de raise que o solver usa na MESMA decisão (dec);
// se a decisão só tinha all-in, o raise padrão da REDE pelo SPR. Sem aposta na frente, o maior bet
// da decisão, nunca menos que 1 pote. Linha no seu próprio regime passa intocada: o solver usa
// all-in a 100bb quando o pote cresceu, e isso é dado estudado.

(function (global) {
  'use strict';

  const SPR_COMMIT = 2;   // igual ao _acaoRaise do floor-net: com SPR <= 2 a REDE também shova
  const REGIME = 1.5;     // efetivo real até 1,5x o do estudo = mesmo regime (medido: 20bb x 14bb ainda re-jama)

  function _ehAllin(type) {
    const t = String(type || '').toUpperCase();
    return t.includes('ALL-IN') || t.includes('ALLIN') || t.includes('SHOVE');
  }
  function _ehRaise(type) {
    const t = String(type || '').toUpperCase();
    return !_ehAllin(t) && (t.includes('RAISE') || t.includes('3BET') || t.includes('4BET') || t.includes('5BET'));
  }
  function _ehBet(type) {
    const t = String(type || '').toUpperCase();
    return !_ehAllin(t) && !_ehRaise(t) && t.includes('BET');
  }
  function _num(sizing) {
    const v = parseFloat(String(sizing == null ? '' : sizing).replace(',', '.').replace(/[^\d.]/g, ''));
    return isFinite(v) && v > 0 ? v : null;
  }

  // Maior tamanho da família na mesma decisão. Raise só conta em múltiplo ('x'); bet só em fração
  // do pote (sem 'x'). Devolve a linha inteira pra manter o formato do sizing original.
  function _maiorDaDecisao(lista, dec, ehFamilia, comX) {
    let melhor = null;
    for (const a of lista) {
      if (a.dec == null || a.dec !== dec || !ehFamilia(a.type)) continue;
      if (String(a.sizing).toLowerCase().includes('x') !== comX) continue;
      const v = _num(a.sizing);
      if (v != null && (!melhor || v > melhor.v)) melhor = { v, sizing: a.sizing };
    }
    return melhor;
  }

  // ctx: { stackEfetivo, investido, potInicial, nJog, spr, facingBet, raisePadrao } — tudo do seu stack real
  // (calcularFisicaPoker); raisePadrao vem do floor-net (FloorNet.tamanhoRaise(spr)). investido = o que você já
  // pôs na mão até a rua (stack da chave - atrás); sem ele, a estimativa antiga pote/nº de jogadores.
  // Devolve { actionsList, convertidas, stkOrigem } sem mexer na lista de entrada.
  function travarAllinPorRegime(actionsList, ctx) {
    const lista = Array.isArray(actionsList) ? actionsList : [];
    const out = { actionsList: lista.slice(), convertidas: 0, stkOrigem: null };
    if (!ctx || !(ctx.spr > SPR_COMMIT)) return out;
    const investido = ctx.investido != null ? ctx.investido : ctx.potInicial / ctx.nJog;

    out.actionsList = lista.map(a => {
      const stk = a.stk;
      if (!_ehAllin(a.type) || !(stk > 0)) return a;
      const efetivoEstudo = stk - investido;
      const maisRaso = efetivoEstudo <= 0 || ctx.stackEfetivo > REGIME * efetivoEstudo;
      if (!maisRaso) return a;

      let type, sizing;
      if (ctx.facingBet) {
        const m = _maiorDaDecisao(lista, a.dec, _ehRaise, true);
        type = 'RAISE';
        sizing = m ? m.sizing : ctx.raisePadrao;
      } else {
        const m = _maiorDaDecisao(lista, a.dec, _ehBet, false);
        type = 'BET';
        sizing = m && m.v > 1 ? m.sizing : '1';
      }
      out.convertidas++;
      out.stkOrigem = out.stkOrigem == null ? stk : Math.min(out.stkOrigem, stk);
      return Object.assign({}, a, { type, sizing, eraAllin: stk });
    });
    return out;
  }

  global.TravaAllin = { travarAllinPorRegime, SPR_COMMIT, REGIME };
})(typeof window !== 'undefined' ? window : globalThis);

// Ponte CommonJS pros testes em node.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).TravaAllin;
}
