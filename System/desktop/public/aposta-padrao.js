// desktop/public/aposta-padrao.js
// Aposta com que os campos Bet Vilão e Minha Bet começam: o tamanho que o SEU estudo usa no spot.
//
// Pré-flop: a coluna Bet_Raise_Size_BB das abas vs_Open / vs_Squeeze / vs_RR / vs_RRR (o tamanho do
// open, do 3-bet, do squeeze que o solver enfrentou), achada pelo nó, por quem agrediu, pela sua
// cadeira e pelo stack mais perto. Pós-flop: o tamanho que o solver mais usa no contexto do vilão
// (rua, papel, posição, ação até ele, HU/MW), na coluna Sizing. Sem estudo, o modelo medido na mesma
// planilha em 12/10/2026 (open 2 BB até 70bb; 3-bet ~3,25x o open em posição e ~4x dos blinds;
// 4-bet ~2,3x; c-bet de 25-33% do pote; raise de ~3x).
//
// E o que a primeira tecla faz quando o campo veio preenchido: número troca o valor; vírgula ou ponto
// seguem o inteiro do padrão. Aposta é de 1 BB pra cima: ",3" no campo com 2 é 2,3, nunca 0,3.
//
// Main-thread, sem DOM. Ponte CommonJS para os testes em node.

(function (global) {
  'use strict';

  let PRE = [];  // [acao, herói, agressor, nº de vilões, stack, tamanho, mãos estudadas]
  let POS = {};  // contexto -> { bet: [[fração, peso]], raise: [[multiplicador, peso]] }
  let OPEN = []; // [cadeira, stack, tamanho do raise no RFI]: o open da árvore do seu estudo

  function carregar(tab) {
    PRE = (tab && Array.isArray(tab.PRE)) ? tab.PRE : [];
    POS = (tab && tab.POS) || {};
    OPEN = (tab && Array.isArray(tab.OPEN)) ? tab.OPEN : [];
    return PRE.length + Object.keys(POS).length + OPEN.length;
  }

  const BLINDS = ['SB', 'BB'];
  // Até 1,6x de distância de stack o tamanho do estudo ainda vale (mesmo limite do empréstimo da VIZINHO).
  const LN_PERTO = Math.log(1.6);
  // Tamanho do estudo fica como foi lançado (7,35); o do modelo vai a 0,1 BB.
  const arred = (v) => Math.round(v * 100) / 100;
  const arredModelo = (v) => Math.round(v * 10) / 10;
  // Stack raso: re-raise é all-in (a planilha: 3-bet a 17-19bb é shove; 4-bet a 22bb também).
  const RASO_3BET = 20, RASO_4BET = 50;

  // ---------------------------------------------------------------- primeira tecla
  // → valor do campo ANTES de a tecla entrar (o navegador põe a tecla depois), ou null para não mexer.
  function antesDaPrimeiraTecla(valor, tecla) {
    if (/^\d$/.test(tecla)) return '';
    if (tecla === ',' || tecla === '.') {
      const n = parseFloat(String(valor == null ? '' : valor).replace(',', '.'));
      return isFinite(n) && n >= 1 ? String(Math.floor(n)) : '';
    }
    return null;
  }

  // ---------------------------------------------------------------- pré-flop
  // Linha de estudo mais parecida: obrigatórios = campos que têm que bater; depois o stack mais perto
  // (até 1,6x) e, no mesmo stack, o tamanho com mais mãos estudadas. Tamanho de all-in (>= 95% do stack
  // do estudo) só vale se for o único: o shove tem o botão/nó próprio.
  function _doEstudo(acaoDB, S, filtro) {
    const cand = PRE.filter(r => r[0] === acaoDB && filtro(r));
    if (!cand.length) return null;
    let melhor = null;
    for (const r of cand) {
      const d = Math.abs(Math.log(r[4] / S));
      if (d > LN_PERTO + 1e-9) continue;
      const allin = r[5] >= 0.95 * r[4];
      const nota = [d, allin ? 1 : 0, -r[6]];
      if (!melhor || nota[0] < melhor.nota[0] - 1e-9
        || (Math.abs(nota[0] - melhor.nota[0]) <= 1e-9 && (nota[1] < melhor.nota[1] || (nota[1] === melhor.nota[1] && nota[2] < melhor.nota[2])))) {
        melhor = { r, nota };
      }
    }
    if (!melhor) return null;
    const r = melhor.r;
    // Estudado num stack diferente: o tamanho em BB vale como está (o solver não escala o open/3-bet com o stack).
    return { valor: r[5], fonte: `seu estudo: ${r[1]} vs ${r[2]} a ${r[4]}bb` };
  }

  function openModelo(abridor, S) {
    if (abridor === 'SB') return 3;    // completa a 3 BB (a planilha: SB a 12-20bb abre 2-3)
    if (abridor === 'BB') return 4;    // isolamento do seu limp
    return S <= 70 ? 2 : S <= 100 ? 2.1 : 2.2;
  }

  // Open de quem abriu (vs Raise / squeeze): o tamanho do estudo com esse abridor, de qualquer cadeira sua.
  function tamanhoOpen(abridor, S) {
    const e = _doEstudo('vs_Raise', S, r => r[2] === abridor) || _doEstudo('vs_Squeeze', S, r => r[2] === abridor);
    return e || { valor: openModelo(abridor, S), fonte: 'padrão do modelo' };
  }

  // Open de `pos` na árvore do seu estudo: o raise do RFI dessa cadeira no stack mais perto (coluna Sizing). É o open
  // que o solver tinha nos seus spots de 3-bet e 4-bet; o tamanhoOpen (o open como você o enfrentou) pega o open grande
  // que você estudou num stack vizinho (o 3bb do BTN a 12bb virava o open do BTN de 10 a 16bb). Sem RFI da cadeira (o
  // BB, ou banco sem a aba), o tamanhoOpen.
  function openDaArvore(pos, S) {
    let melhor = null;
    for (const r of OPEN) {
      if (r[0] !== pos) continue;
      const d = Math.abs(Math.log(r[1] / S));
      if (!melhor || d < melhor.d - 1e-9) melhor = { d, r };
    }
    if (melhor && melhor.d <= LN_PERTO + 1e-9) return { valor: melhor.r[2], fonte: `seu RFI: ${pos} a ${melhor.r[1]}bb` };
    return tamanhoOpen(pos, S);
  }

  // 3-bet de quem 3-betou o open de `abridor`: o mesmo par de cadeiras; senão o mesmo 3-bettor contra
  // qualquer abridor (o tamanho dele depende mais de estar em posição ou nos blinds); senão o 3-bet frio
  // desse 3-bettor (no vs R&3B o Vilão é quem deu o 3-bet desde 14/10/2026).
  function tamanho3bet(abridor, tresBet, S, openBase) {
    const e = _doEstudo('vs_3Bet', S, r => r[1] === abridor && r[2] === tresBet)
      || _doEstudo('vs_3Bet', S, r => r[2] === tresBet)
      || _doEstudo('vs_Raise_and_3Bet', S, r => r[2] === tresBet && r[3] === 2);
    if (e) return e;
    if (S <= RASO_3BET) return { valor: S, fonte: 'padrão do modelo (3-bet raso é all-in)' };
    const mult = BLINDS.includes(tresBet) ? 4.0 : 3.25;
    return { valor: arredModelo((openBase || openModelo(abridor, S)) * mult), fonte: 'padrão do modelo' };
  }

  // Squeeze de `tresBet` sobre o open de `abridor` que você pagou: o mesmo squeeze visto por quem abriu (vs_3Bet com
  // mais gente no pote) ou o squeeze frio desse 3-bettor (vs_Raise_and_3Bet com 3+ no pote); sem eles, o 3-bet dele
  // contra esse open mais meio open por caller (a conta da categoria, categoria-pre.js).
  function tamanhoSqueeze(abridor, tresBet, S, open, callers) {
    const e = _doEstudo('vs_3Bet', S, r => r[1] === abridor && r[2] === tresBet && r[3] >= 2)
      || _doEstudo('vs_Raise_and_3Bet', S, r => r[2] === tresBet && r[3] >= 3);
    if (e) return e;
    const t = tamanho3bet(abridor, tresBet, S, open);
    if (t.valor >= S) return t;
    return { valor: arredModelo(t.valor + 0.5 * open * callers), fonte: t.fonte + ', mais meio open por caller' };
  }

  // Nos frios o Vilão deu o último raise e os raises de antes vêm dos Villains que falam antes dele, na ordem da
  // mesa: o primeiro abriu, o segundo deu o 3-bet (no 4-bet frio). Sem eles marcados, null.
  const MESA = ['UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
  const _antesDoVilao = (callers, vil) => (callers || []).filter(p => MESA.indexOf(p) >= 0 && MESA.indexOf(p) < MESA.indexOf(vil))
    .sort((a, b) => MESA.indexOf(a) - MESA.indexOf(b));
  // Quem pagou o open antes do squeeze, quando o open não foi seu: você e quem mais está no pote entre o abridor e o
  // 3-bettor.
  const _callersDoSqueeze = (ctx, vil) => 1 + (ctx.callers || []).filter(p => p !== ctx.heroPos && p !== ctx.abridor
    && MESA.indexOf(p) > MESA.indexOf(ctx.abridor) && MESA.indexOf(p) < MESA.indexOf(vil)).length;

  // O 3-bet de antes do 4-bet frio: o do 3-bettor marcado (o segundo antes do Vilão) contra o abridor; sem eles, o modelo.
  function _tresDoFrio(ctx, S, antes) {
    const tres = antes.length >= 2
      ? pre(Object.assign({}, ctx, { acao: 'vs_Raise_and_3Bet', vilaoPos: antes[antes.length - 1], qtd: 2, callers: [antes[0]] }))
      : null;
    const open = antes.length ? tamanhoOpen(antes[0], S).valor : openModelo(null, S);
    return tres && !tres.allin ? tres.valor : open * 3.4;
  }

  // ctx: { acao, heroPos, vilaoPos, qtd, stack, heroBet, callers, abridor }  (callers = os Villains marcados na grade;
  // abridor = no vs 3-bet, de quem era o open que você pagou)
  // → { valor (BB), fonte, allin } ou null (nó sem aposta do vilão: Unopened, Limp, All-in)
  function pre(ctx) {
    const acao = ctx.acao;
    const S = Math.max(1, Number(ctx.stack) || 30);
    const hero = ctx.heroPos, vil = ctx.vilaoPos && ctx.vilaoPos !== '-' ? ctx.vilaoPos : null;
    const qtd = Math.max(1, parseInt(ctx.qtd, 10) || 1);
    const heroBet = Number(ctx.heroBet) > 0 ? Number(ctx.heroBet) : null;
    const antes = vil ? _antesDoVilao(ctx.callers, vil) : [];
    const fechar = (r, tetoAllin) => {
      if (!r) return null;
      if (r.valor >= tetoAllin * S) return { valor: S, fonte: r.fonte + ' (all-in no seu stack)', allin: true };
      return { valor: arred(r.valor), fonte: r.fonte, allin: false };
    };
    switch (acao) {
      case 'vs_Raise':
      case 'Squeeze_Opp':
        return vil ? fechar(tamanhoOpen(vil, S), 0.95) : null;
      case 'vs_3Bet': {
        if (!vil) return null;
        if (ctx.abridor) {
          const open = heroBet || openDaArvore(ctx.abridor, S).valor;
          return fechar(tamanhoSqueeze(ctx.abridor, vil, S, open, _callersDoSqueeze(ctx, vil)), 0.45);
        }
        return fechar(tamanho3bet(hero, vil, S, heroBet || openDaArvore(hero, S).valor), 0.45);
      }
      case 'vs_4Bet': {
        if (!vil) return null;
        const e = _doEstudo('vs_4Bet', S, r => r[1] === hero && r[2] === vil);
        if (e) return fechar(e, 0.40);
        if (S <= RASO_4BET) return { valor: S, fonte: 'padrão do modelo (4-bet até 50bb é all-in)', allin: true };
        const meu3 = heroBet || tamanho3bet(vil, hero, S, openDaArvore(vil, S).valor).valor;
        return fechar({ valor: arredModelo(meu3 * 2.3), fonte: 'padrão do modelo' }, 0.40);
      }
      case 'vs_5Bet':
      case 'vs_Raise_and_5Bet':
        return { valor: S, fonte: '5-bet é all-in', allin: true };
      case 'vs_Raise_and_3Bet': {
        if (!vil) return null;
        const e = _doEstudo('vs_Raise_and_3Bet', S, r => r[1] === hero && r[2] === vil && r[3] === qtd)
          || _doEstudo('vs_Raise_and_3Bet', S, r => r[2] === vil && r[3] === qtd);
        if (e) return fechar(e, 0.45);
        if (S <= RASO_3BET) return { valor: S, fonte: 'padrão do modelo (3-bet raso é all-in)', allin: true };
        const open = antes.length ? tamanhoOpen(antes[0], S).valor : openModelo(null, S);
        return fechar({ valor: arredModelo(open * (qtd >= 3 ? 4.4 : 3.4)), fonte: 'padrão do modelo' }, 0.45);
      }
      case 'vs_Raise_and_4Bet': {
        if (!vil) return null;
        if (S <= RASO_4BET) return { valor: S, fonte: 'padrão do modelo (4-bet até 50bb é all-in)', allin: true };
        return fechar({ valor: arredModelo(_tresDoFrio(ctx, S, antes) * 2.3), fonte: 'padrão do modelo' }, 0.40);
      }
      default:
        return null;
    }
  }

  // Minha Bet do pré (o seu dinheiro que já está no pote): o open no vs 3-bet (o seu, ou o que você pagou), o 3-bet no
  // vs 4-bet, o 4-bet no vs 5-bet.
  function minhaPre(ctx) {
    const S = Math.max(1, Number(ctx.stack) || 30);
    const hero = ctx.heroPos, vil = ctx.vilaoPos && ctx.vilaoPos !== '-' ? ctx.vilaoPos : null;
    let r;
    if (ctx.acao === 'vs_3Bet') r = openDaArvore(ctx.abridor || hero, S);
    else if (ctx.acao === 'vs_4Bet' && vil) r = tamanho3bet(vil, hero, S, openDaArvore(vil, S).valor);
    else if (ctx.acao === 'vs_5Bet' && vil) {
      const tres = tamanho3bet(hero, vil, S, openDaArvore(hero, S).valor);
      r = { valor: arredModelo(tres.valor * 2.3), fonte: 'padrão do modelo' };
    }
    if (!r || !(r.valor > 0) || r.valor >= 0.95 * S) return null;
    return { valor: arred(r.valor), fonte: r.fonte };
  }

  // O raise que o agressor enfrentou no nó, em BB: a régua da categoria do tamanho (categoria-pre.js). O open no 3-bet
  // e no squeeze, o 3-bet no 4-bet. No vs 3-bet e no vs 4-bet é o mesmo número que o app põe na Minha Bet, então a
  // categoria do estudo (o transform não tem a Minha Bet) e a da mão com a Minha Bet no padrão saem iguais.
  function referenciaPre(ctx) {
    const S = Math.max(1, Number(ctx.stack) || 30);
    const hero = ctx.heroPos, vil = ctx.vilaoPos && ctx.vilaoPos !== '-' ? ctx.vilaoPos : null;
    const antes = vil ? _antesDoVilao(ctx.callers, vil) : [];
    switch (ctx.acao) {
      case 'vs_3Bet': return openDaArvore(ctx.abridor || hero, S).valor;
      case 'vs_Raise_and_3Bet': return antes.length ? openDaArvore(antes[0], S).valor : openModelo(null, S);
      case 'vs_4Bet': return vil ? tamanho3bet(vil, hero, S, openDaArvore(vil, S).valor).valor : null;
      case 'vs_Raise_and_4Bet': return vil ? _tresDoFrio(ctx, S, antes) : null;
      default: return null;
    }
  }

  // ---------------------------------------------------------------- pós-flop
  // ctx: { rua, papel, pos, seq, mw, pote, minhaBet, stack, tipo: 'BET'|'RAISE'|'RERAISE' }
  // papel/pos/seq são os do VILÃO (o espelho dos seus). → { valor, fonte, allin } ou null
  // Contexto com menos de 2 decisões no tamanho mais usado não decide sozinho (o river do agressor
  // fora de posição tem 3 decisões e daria 11% do pote): cai para a rua inteira na mesma situação.
  const VOTOS_MIN = 2;
  const PADRAO_RUA = { bet: { FLOP: 0.33, TURN: 0.5, RIVER: 0.66 }, raise: { BET: 3, RAISE: 2.5 } };
  function _buscarPos(ctx, campo, seq) {
    const mw = ctx.mw ? 'MW' : 'HU';
    for (const k of [`${ctx.rua}|${ctx.papel}|${ctx.pos}|${seq}|${mw}`, `${ctx.rua}|${ctx.papel}|${ctx.pos}|${seq}|HU`]) {
      const l = POS[k] && POS[k][campo];
      if (l && l.length && l[0][1] >= VOTOS_MIN) return { v: l[0][0], onde: 'spot' };
    }
    // A rua inteira na mesma situação (primeiro a agir, depois de check, contra aposta), qualquer papel.
    const soma = new Map();
    for (const [k, t] of Object.entries(POS)) {
      const [rua, , , s, m] = k.split('|');
      if (rua !== ctx.rua || s !== seq || m !== 'HU') continue;
      for (const [v, p] of t[campo] || []) soma.set(v, (soma.get(v) || 0) + p);
    }
    let melhor = null;
    for (const [v, p] of soma) if (!melhor || p > melhor[1]) melhor = [v, p];
    return melhor && melhor[1] >= VOTOS_MIN ? { v: melhor[0], onde: 'rua' } : null;
  }

  function pos(ctx) {
    const pote = Number(ctx.pote) || 0;
    const S = Number(ctx.stack) || 0;
    const minha = Number(ctx.minhaBet) || 0;
    let valor, fonte;
    if (ctx.tipo === 'BET') {
      if (!(pote > 0)) return null;
      const e = _buscarPos(ctx, 'bet', ctx.seq);
      const frac = e ? e.v : (PADRAO_RUA.bet[ctx.rua] || 0.33);
      valor = Math.max(1, pote * frac);
      fonte = `${e ? 'seu estudo' : 'padrão'}: ${Math.round(frac * 100)}% do pote`;
    } else if (ctx.tipo === 'RAISE' || ctx.tipo === 'RERAISE') {
      if (!(minha > 0)) return null;
      const seq = ctx.tipo === 'RAISE' ? 'BET' : 'RAISE';
      const e = _buscarPos(ctx, 'raise', seq);
      const mult = e ? e.v : PADRAO_RUA.raise[seq];
      valor = minha * mult;
      fonte = `${e ? 'seu estudo' : 'padrão'}: raise de ${String(mult).replace('.', ',')}x`;
    } else return null;
    if (S > 0 && valor >= 0.95 * S) return { valor: S, fonte: fonte + ' (all-in no seu stack)', allin: true };
    return { valor: Math.round(valor * 10) / 10, fonte, allin: false };
  }

  global.ApostaPadrao = { carregar, antesDaPrimeiraTecla, pre, minhaPre, referenciaPre, pos, _interno: { openModelo, tamanhoOpen, openDaArvore, tamanho3bet, tamanhoSqueeze } };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).ApostaPadrao;
}
