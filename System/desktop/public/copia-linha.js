// desktop/public/copia-linha.js
// Faixa de cópia do pós-flop: a linha da decisão no layout da aba da planilha, pra colar na coluna A. As colunas
// vêm do cabeçalho da aba (o transform manda em DB._META.copiaColunas), então mover coluna na planilha não pede
// versão nova do app. Só lógica pura, sem DOM.

(function (global) {
  'use strict';

  // Aba em que a decisão é lançada: rua + pote da chave. No turn/river o pote é o que aconteceu na rua de trás
  // (CHECK, SRP ou 3BET+); o flop não tem CHECK nem o turn/river têm LIMP, então os dois são o mesmo par.
  function abaDaRua(rua, pote) {
    const r = String(rua).charAt(0);
    if (pote === 'LIMP' || pote === 'CHECK') return rua === 'FLOP' ? 'F_LIMP' : r + '_CHECK';
    return r + (pote === 'SRP' ? '_SRP' : '_RR');
  }

  // Valor de cada coluna a partir da mão na tela.
  function valores(m) {
    return {
      Stack_Bucket: m.stack, Stack_Real: m.stack, // o bucket da chave, não o stack digitado
      Pot_Type: m.pote,
      Position_vs_Agg: m.posicao,
      Agg_Def: m.papel,
      PFR: m.pfr,
      Board_Flop: m.texturaFlop,
      Board_Turn: m.texturaTurn,
      Board: m.board,
      Board_Texture: m.textura,
      Mao_Exata: m.mao,
      My_Hand_Strength: m.forca,
      Villain: m.multiway ? 'MW' : m.vilao,
      // Heads-up não tem Villains. Multiway: quem segue na mão, na ordem da mesa, igual à busca do NÓ.
      Villains: m.multiway ? m.viloes.join(' / ') : '-',
      Flop_Action_Seq: m.acao, Turn_Action_Seq: m.acao, River_Action_Seq: m.acao,
      Bet_Raise_Category: m.aposta
    };
  }

  // Coluna que o app não preenche sai vazia: a colagem não desalinha.
  function montarLinha(colunas, m) {
    const v = valores(m);
    return colunas.map(c => (v[c] == null ? '' : String(v[c]))).join('\t');
  }

  global.CopiaLinha = { abaDaRua, montarLinha };
})(typeof window !== 'undefined' ? window : globalThis);

// Ponte CommonJS pros testes em node.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).CopiaLinha;
}
