// desktop/public/range-postflop.js
// Range do vilão no pós-flop, rua a rua.
//
// O range de chegada ao flop sai do motor pré-flop (os ranges do solver no seu banco). Daí em diante
// cada ação do vilão reescala os combos pela chance de ele fazer aquilo com aquela mão (Bayes): quem
// aposta grande fica com mais mão forte e blefe, quem passa perde parte do topo, quem paga perde o ar.
//
// A chance de cada ação por classe de mão é MEDIDA no seu banco pós-flop. Cada decisão estudada no
// GTO Wizard diz o que o solver faz com aquela força naquele contexto (rua, papel, posição, ação até
// ali, HU/MW); o transform.js soma essas decisões na tabela ESTRATEGIA_POS com as funções de classe
// daqui, e o app junta a ela a tabela-base (range-base.js: o estudo até 13/10/2026, 3.445 decisões em
// 790 nós, gerada por tools/gerar-base-range.mjs). Onde os dois são ralos a medida encolhe para a vizinha
// mais grossa (outra rua, outra posição, a mesma mão sem o draw) e, sem nada, para a referência abaixo.
//
// Calibração (18/10/2026), medida com o nó inteiro fora do treino, como um spot novo: cada nó conta UMA
// vez por classe (as 12 mãos de AR de um nó são a mesma decisão vista 12 vezes; contadas uma a uma, um
// nó só dominava o contexto e o banco previa o solver pior que a referência sozinha), K = 16, e a resposta
// a aposta desloca pelo tamanho enfrentado. Entropia cruzada contra o mix do solver no banco novo: 1,02
// (antes) -> 0,75. Testados e descartados por não melhorar: dividir o ar em mão alta e ar puro, textura
// do board no contexto, mais faixas de tamanho de aposta.
//
// Desde 21/10/2026 quem responde é o modelo aprendido (range-modelo.js, regressão treinada no banco a cada carga do
// DB): acerta mais (68% -> 73% da ação principal do solver em spot novo) porque empresta medida entre contextos
// parecidos e vê a força dentro da classe. A tabela abaixo fica como reserva para DB sem modelo.
//
// Main-thread e servidor (transform.js monta a tabela com classeDaForca/seqDoDB/acaoDoDB). Ponte
// CommonJS para os testes em node.

(function (global) {
  'use strict';

  // ================================================================ classes de mão
  // Cinco degraus de mão feita pelo rótulo de força do GTOEvaluator (o mesmo texto da coluna
  // My_Hand_Strength) e, abaixo do FORTE, o draw que vem junto: o solver joga par médio com flush
  // draw como semi-blefe, não como par médio. MONSTRO e FORTE ignoram o draw.
  //   +DRAW = flush draw de qualquer altura ou sequência aberta, inclusive combinados
  //   +GS   = só gutshot
  //   +BD   = só backdoor
  const BASES = ['MONSTRO', 'FORTE', 'MEDIO', 'FRACO', 'AR'];
  const DRAWS = ['DRAW', 'GS', 'BD'];
  const CLASSES = BASES.concat(...BASES.slice(2).map(b => DRAWS.map(d => b + '+' + d)));

  function _base(u) {
    if (/^BOARD FULL HOUSE/.test(u)) return 'MEDIO';               // a mesa já é full house: costuma dividir
    if (/^BOARD TRIPS \((TK|GK)\)/.test(u)) return 'MEDIO';         // trinca na mesa com um dos melhores kickers
    if (/^BOARD /.test(u)) return 'AR';                            // joga a mesa: par/dois pares/trinca/flush do board
    if (/STRAIGHT FLUSH|QUADS|FULL HOUSE|FLUSH|STRAIGHT|\bSET\b|TRIPS|TOP TWO PAIR|TOP & |BOT TWO PAIR|^TWO PAIR$/.test(u)) return 'MONSTRO';
    if (/^TWO PAIR \(OVP/.test(u)) return 'FORTE';
    if (/^OVP\+|^TPTK|^TPGK|^TP \+ BOARD PAIR/.test(u)) return 'FORTE';
    // Pares abaixo do topo pela posição (mao-board.js, 22/10/2026). Médio = 2º par com kicker acima da mesa ou par de
    // bolso colado na carta de cima (equity média 65-68%, o lugar do antigo MPP-Hi/MPGK); o resto dos pares abaixo
    // do topo é fraco (62% pra baixo). Medido no modelo de range, nó fora: foi o corte que manteve o acerto da 2.30.0.
    if (/^OVP-|^TPMK|^TPWK|^2ND PP-HI|^2ND PAIR (\+ BOARD PAIR )?\(OK\)|^TWO PAIR \(2ND PP-HI/.test(u)) return 'MEDIO';
    if (/^(2ND|3RD|4TH|5TH) (PP|PAIR)|^UNDERPAIR|^TWO PAIR \((2ND|3RD|4TH|5TH|UNDERPAIR)/.test(u)) return 'FRACO';
    return 'AR';
  }

  // Sufixo de draw do rótulo: o último parêntese, quando é de draw ("TPMK (MFD + GS)", "Ace-High (BDFD + BDSD)").
  const _RE_DRAW = /\b(NFD|HFD|MFD|LFD|FD|OESD|GS|BDFD|BDSD)\b/;
  function _drawDoRotulo(u) {
    const m = u.match(/\s*\(([^()]*)\)\s*$/);
    if (!m || !_RE_DRAW.test(m[1])) return { resto: u, draw: '' };
    const d = m[1];
    const draw = /\b(NFD|HFD|MFD|LFD|FD|OESD)\b/.test(d) ? 'DRAW' : /\bGS\b/.test(d) ? 'GS' : 'BD';
    return { resto: u.slice(0, m.index).trim(), draw };
  }

  function classeDaForca(rotulo) {
    const u = String(rotulo || '').toUpperCase().replace(/\s*\((COMMIT|C)\)/g, '').trim();
    const { resto, draw } = _drawDoRotulo(u);
    const base = _base(resto);
    return (!draw || base === 'MONSTRO' || base === 'FORTE') ? base : base + '+' + draw;
  }

  function classeBase(classe) { return String(classe).split('+')[0]; }
  function drawDaClasse(classe) { return String(classe).split('+')[1] || ''; }

  // ================================================================ ações e contexto
  const ACOES = ['CHECK', 'BET_P', 'BET_G', 'CALL', 'RAISE', 'FOLD', 'ALLIN'];
  const IX = {};
  ACOES.forEach((a, i) => { IX[a] = i; });
  // Aposta acima disto (fração do pote) é grande: é onde o range polariza.
  const CORTE_GRANDE = 0.55;

  // Ação até a decisão, como a coluna *_Action_Seq grava: 'No_Action', 'PFC_Check', 'FR_Bet', 'TC_3bet'...
  function seqDoDB(seq) {
    const s = String(seq || '').trim();
    if (!s || s === 'No_Action') return 'PRIMEIRO';
    if (/_Check$/i.test(s)) return 'CHECK';
    if (/_Bet$/i.test(s)) return 'BET';
    if (/_(3bet|4bet|5bet)$/i.test(s)) return 'RAISE';
    if (/_Allin$/i.test(s)) return 'ALLIN';
    return null;
  }

  // Ação do solver na linha da planilha (Recommended_Action + Sizing).
  function acaoDoDB(tipo, sizing) {
    const t = String(tipo || '').toUpperCase();
    if (/ALL-?IN|SHOVE/.test(t)) return 'ALLIN';
    if (t.includes('FOLD')) return 'FOLD';
    if (t.includes('CALL')) return 'CALL';
    if (/RAISE|3BET|4BET|5BET/.test(t)) return 'RAISE';
    if (t.includes('CHECK')) return 'CHECK';
    if (t.includes('BET')) {
      const s = String(sizing == null ? '' : sizing);
      if (/x/i.test(s)) return 'RAISE'; // "2,68x": aposta sobre aposta
      let n = parseFloat(s.replace(',', '.').replace(/[^\d.]/g, ''));
      if (isFinite(n) && n > 3) n /= 100; // "33" ou "33%"
      return isFinite(n) && n > CORTE_GRANDE ? 'BET_G' : 'BET_P';
    }
    return null;
  }

  // Quem toma a iniciativa (primeiro a agir ou depois de check) escolhe entre passar e apostar; quem
  // enfrenta aposta escolhe entre pagar, aumentar e desistir.
  const ehIniciativa = (seq) => seq === 'PRIMEIRO' || seq === 'CHECK';

  function chaveContexto(c) {
    return `${c.rua}|${c.papel}|${c.pos}|${c.seq}|${c.mw ? 'MW' : 'HU'}`;
  }

  // ================================================================ tamanho enfrentado
  // Contra aposta, a chance de continuar cai com o tamanho: as chances (continuar : largar) andam com
  // (tamanho de referência / tamanho)^GAMA. GAMA = 1 é o MDF puro (o range inteiro anda junto); o banco
  // mediu 0,5 a 0,75 (o solver não defende tudo no mesmo passo), e fica 0,5. As decisões do banco entram
  // na tabela já trazidas para o tamanho de referência, e a estimativa volta para o tamanho que o vilão
  // enfrentou de fato. Só na resposta a aposta (seq BET); contra raise e all-in fica como está.
  const TAMANHO_REF = 0.33;
  const TAMANHO_RAISE_REF = 0.75;
  const GAMA_TAMANHO = 0.5;
  const ANCORAS_FE = [0.20, 0.33, 0.50, 0.75, 1.00, 1.50, 2.00, 2.50];
  // A planilha guarda a categoria da aposta enfrentada, não o tamanho: o tamanho mais comum do solver em
  // cada uma (os cortes estão no calcularBetCategoryPosFlop do index.html).
  const TAMANHO_CATEGORIA = { Bet_Micro: 0.2, Bet_Small: 0.33, Bet_Medium: 0.55, Bet_Large: 0.83, Bet_Overbet: 1.25, Bet_Massive: 2 };

  // v: vetor nas ACOES; devolve a cópia com a chance de continuar levada do tamanho `de` para `para`.
  function deslocarTamanho(v, de, para) {
    if (!(de > 0) || !(para > 0) || de === para) return v;
    const cont = v[IX.CALL] + v[IX.RAISE] + v[IX.ALLIN];
    if (!(cont > 0) || !(cont < 1)) return v; // continua sempre ou nunca: não há o que deslocar
    const odds = cont / (1 - cont) * Math.pow(de / para, GAMA_TAMANHO);
    const novo = odds / (1 + odds);
    const f = novo / cont;
    const out = v.slice();
    out[IX.CALL] *= f; out[IX.RAISE] *= f; out[IX.ALLIN] *= f;
    out[IX.FOLD] = 1 - novo;
    return out;
  }

  // ================================================================ tabela (montada no transform.js)
  // { v: 2, ctx: { chave: { classe: [n, CHECK, BET_P, BET_G, CALL, RAISE, FOLD, ALLIN] } } }
  // n = nós estudados; o resto = soma, nó a nó, da média das decisões dele (normalizadas para 1). Cada nó
  // vale 1 por classe: as mãos de um nó dividem a mesma decisão do solver, e contar mão a mão deixava um
  // nó de 12 mãos mandar sozinho no contexto.
  function novaTabela() { return { v: 2, ctx: {} }; }

  // Acumulador: as decisões entram uma a uma (transform.js, tools/gerar-base-range.mjs) e fecham por nó.
  //   d: { no, ctx, classe, freqs: { ACAO: freq }, enfrentou? (fração do pote da aposta enfrentada) }
  function novoAcumulador() { return new Map(); }

  // Mix de uma decisão (freqs por ação) somando 1 e, na resposta a aposta, trazido ao tamanho de referência. null =
  // decisão sem frequência. É o que a tabela soma e o que o modelo aprendido (range-modelo.js) treina.
  function mixNoTamanhoRef(freqs, ctx, enfrentou) {
    let tot = 0;
    for (const a of ACOES) tot += freqs[a] || 0;
    if (!(tot > 0)) return null;
    const v = ACOES.map(a => (freqs[a] || 0) / tot);
    return ctx.seq === 'BET' && enfrentou > 0 ? deslocarTamanho(v, enfrentou, TAMANHO_REF) : v;
  }

  function acumular(acc, d) {
    const v = mixNoTamanhoRef(d.freqs, d.ctx, d.enfrentou);
    if (!v) return;
    const k = chaveContexto(d.ctx) + '\n' + d.classe + '\n' + d.no;
    const g = acc.get(k) || acc.set(k, { ctx: chaveContexto(d.ctx), classe: d.classe, n: 0, s: new Array(ACOES.length).fill(0) }).get(k);
    g.n++;
    for (let i = 0; i < ACOES.length; i++) g.s[i] += v[i];
  }

  function fecharAcumulador(acc, tab) {
    tab = tab || novaTabela();
    for (const g of acc.values()) {
      const porClasse = tab.ctx[g.ctx] || (tab.ctx[g.ctx] = {});
      const v = porClasse[g.classe] || (porClasse[g.classe] = new Array(ACOES.length + 1).fill(0));
      v[0]++;
      for (let i = 0; i < ACOES.length; i++) v[i + 1] += g.s[i] / g.n;
    }
    return fecharTabela(tab);
  }

  function fecharTabela(tab) {
    for (const porClasse of Object.values(tab.ctx)) {
      for (const v of Object.values(porClasse)) for (let i = 1; i < v.length; i++) v[i] = Math.round(v[i] * 1e4) / 1e4;
    }
    return tab;
  }

  // Tabela do banco + tabela-base, entrada a entrada (as duas no formato v2: n de nós e somas).
  function _somarTabelas(a, b) {
    const out = { v: 2, ctx: {} };
    for (const t of [a, b]) {
      if (!t || !t.ctx) continue;
      for (const [k, porClasse] of Object.entries(t.ctx)) {
        const dest = out.ctx[k] || (out.ctx[k] = {});
        for (const [cl, v] of Object.entries(porClasse)) {
          const d = dest[cl] || (dest[cl] = new Array(ACOES.length + 1).fill(0));
          for (let i = 0; i < d.length; i++) d[i] += v[i];
        }
      }
    }
    return out;
  }

  // ================================================================ verossimilhança
  // Referência quando o banco não tem o contexto, das médias do estudo de 12/10/2026 nos contextos
  // com mais decisões (agressor do flop, defensor contra c-bet). Iniciativa: [P(aposta), P(grande | aposta)].
  // Resposta: [P(paga), P(aumenta)]. A classe com draw fica com o maior de cada coordenada.
  const PRIOR_INICIATIVA = {
    MONSTRO: [0.80, 0.25], FORTE: [0.80, 0.15], MEDIO: [0.62, 0.12], FRACO: [0.50, 0.08], AR: [0.40, 0.18],
    DRAW: [0.72, 0.25], GS: [0.58, 0.15], BD: [0.55, 0.12]
  };
  const PRIOR_VS_APOSTA = {
    MONSTRO: [0.58, 0.38], FORTE: [0.70, 0.22], MEDIO: [0.72, 0.12], FRACO: [0.55, 0.05], AR: [0.06, 0.02],
    DRAW: [0.70, 0.22], GS: [0.45, 0.08], BD: [0.15, 0.06]
  };
  const PRIOR_VS_RAISE = {
    MONSTRO: [0.55, 0.40], FORTE: [0.62, 0.12], MEDIO: [0.45, 0.04], FRACO: [0.20, 0.01], AR: [0.03, 0.01],
    DRAW: [0.55, 0.12], GS: [0.20, 0.03], BD: [0.05, 0.01]
  };
  const PRIOR_VS_ALLIN = {
    MONSTRO: [0.90, 0], FORTE: [0.70, 0], MEDIO: [0.40, 0], FRACO: [0.15, 0], AR: [0.03, 0],
    DRAW: [0.45, 0], GS: [0.12, 0], BD: [0.03, 0]
  };
  // Multiway sem dado próprio: o solver aperta (o estudo mostra quase só check e fold fora do topo).
  const MW_PRIOR = { FRACO: 0.6, AR: 0.45, DRAW: 0.85, GS: 0.6, BD: 0.5 };

  function _priorVetor(classe, seq, mw) {
    const base = classeBase(classe), draw = drawDaClasse(classe);
    const tab = ehIniciativa(seq) ? PRIOR_INICIATIVA : seq === 'RAISE' ? PRIOR_VS_RAISE : seq === 'ALLIN' ? PRIOR_VS_ALLIN : PRIOR_VS_APOSTA;
    let [a, b] = tab[base];
    if (draw) { a = Math.max(a, tab[draw][0]); b = Math.max(b, tab[draw][1]); }
    if (mw) {
      const f = Math.min(MW_PRIOR[base] || 1, draw ? MW_PRIOR[draw] || 1 : 1);
      a *= f;
      if (!ehIniciativa(seq)) b *= f;
    }
    const v = new Array(ACOES.length).fill(0);
    if (ehIniciativa(seq)) {
      v[IX.CHECK] = 1 - a; v[IX.BET_P] = a * (1 - b); v[IX.BET_G] = a * b;
    } else {
      v[IX.CALL] = a; v[IX.RAISE] = b; v[IX.FOLD] = Math.max(0, 1 - a - b);
    }
    return v;
  }

  let CAL = null;
  let _memo = new Map();
  // tab = ESTRATEGIA_POS do banco; base = a tabela-base (range-base.js, carregada antes deste arquivo). Passar
  // base null deixa só o banco (os testes da referência usam isso). Tabela de versão velha (v1, contada por
  // decisão) fica de fora: o DB em cache é refeito na próxima carga.
  function carregarCalibracao(tab, base = global.RangeBase) {
    const doBanco = tab && tab.ctx && tab.v === 2 ? tab : null;
    const daBase = base && base.ctx && base.v === 2 ? base : null;
    CAL = doBanco || daBase ? _somarTabelas(doBanco, daBase) : null;
    _memo = new Map();
    return CAL ? Object.keys(CAL.ctx).length : 0;
  }
  function calibracaoCarregada() { return !!CAL; }
  // A base vale desde a carga do arquivo: o radar não espera o DB (nem fica sem ela se o DB não vier).
  carregarCalibracao(null);

  // Pseudo-nós da vizinha mais grossa: com 16 nós próprios a medida pesa metade. Medido nó fora (spot novo):
  // 12 a 16 empatam, 4 confia demais em contexto de um nó só e 32 desperdiça o banco.
  const K_ENCOLHE = 16;

  // Soma (n, frequências) das entradas da tabela que casam com o seletor (campo null = qualquer).
  function _juntar(sel, classe, soBase) {
    const out = { n: 0, s: new Array(ACOES.length).fill(0) };
    if (!CAL) return out;
    for (const [k, porClasse] of Object.entries(CAL.ctx)) {
      const [rua, papel, pos, seq, mw] = k.split('|');
      if ((sel.rua && sel.rua !== rua) || (sel.papel && sel.papel !== papel) || (sel.pos && sel.pos !== pos)
        || sel.seq !== seq || sel.mw !== mw) continue;
      for (const [cl, v] of Object.entries(porClasse)) {
        if (soBase ? classeBase(cl) !== classeBase(classe) : cl !== classe) continue;
        out.n += v[0];
        for (let i = 0; i < ACOES.length; i++) out.s[i] += v[i + 1];
      }
    }
    return out;
  }

  // Modelo aprendido no banco (range-modelo.js, treinado no transform.js a cada carga do DB): quando o DB traz um,
  // ele responde no lugar da tabela. DB antigo sem modelo, ou o arquivo do modelo ausente, ficam na tabela.
  let MODELO = null;
  function carregarModelo(modelo) {
    MODELO = global.RangeModelo && global.RangeModelo.valido(modelo) ? modelo : null;
    return MODELO ? MODELO.treino : null;
  }
  function modeloCarregado() { return !!MODELO; }

  // P(cada ação | mão, contexto). mao: a classe (texto) ou { classe, pct, draws } (o radar manda a mão inteira:
  // o modelo usa o percentil e o draw; a tabela só a classe). Com o modelo, a chance sai dele; sem, da tabela
  // encolhida da referência até o contexto exato: os degraus vão do mais grosso ao mais fino e cada um puxa a
  // estimativa para os seus dados na proporção n/(n+K).
  // enfrentou: fração do pote da aposta que ele enfrenta (resposta a aposta); sem ela, o tamanho de referência.
  function probAcoes(mao, ctx, enfrentou) {
    let p;
    if (MODELO) {
      // O modelo responde no tamanho de referência (treinou assim); o deslocamento abaixo leva ao tamanho enfrentado.
      const v = global.RangeModelo.prever(MODELO, mao, ctx);
      const ini = ehIniciativa(ctx.seq);
      p = { n: 0, CHECK: ini ? v[0] : 0, BET_P: ini ? v[1] : 0, BET_G: ini ? v[2] : 0,
        CALL: ini ? 0 : v[0], RAISE: ini ? 0 : v[1], FOLD: ini ? 0 : v[2], ALLIN: 0 };
    } else {
      p = _probRef(typeof mao === 'string' ? mao : (mao && mao.classe) || 'AR', ctx);
    }
    if (ctx.seq === 'ALLIN' && enfrentou > 0.85) {
      const vAllin = deslocarTamanho(ACOES.map(a => p[a]), 0.85, enfrentou);
      const outA = { n: p.n };
      ACOES.forEach((a, i) => { outA[a] = vAllin[i]; });
      return outA;
    }
    if (ctx.seq === 'RAISE' && enfrentou > 0) {
      const vRaise = deslocarTamanho(ACOES.map(a => p[a]), TAMANHO_RAISE_REF, enfrentou);
      const outR = { n: p.n };
      ACOES.forEach((a, i) => { outR[a] = vRaise[i]; });
      return outR;
    }
    if (ctx.seq !== 'BET' || !(enfrentou > 0)) return p;
    const v = deslocarTamanho(ACOES.map(a => p[a]), TAMANHO_REF, enfrentou);
    const out = { n: p.n };
    ACOES.forEach((a, i) => { out[a] = v[i]; });
    return out;
  }

  function _probRef(classe, ctx) {
    const mwTxt = ctx.mw ? 'MW' : 'HU';
    const chave = chaveContexto(ctx) + '#' + classe;
    const pronto = _memo.get(chave);
    if (pronto) return pronto;
    const degraus = [];
    const add = (sel, soBase) => degraus.push({ sel, soBase });
    // grosso → fino
    add({ papel: ctx.papel, seq: ctx.seq, mw: mwTxt }, true);
    add({ papel: ctx.papel, seq: ctx.seq, mw: mwTxt }, false);
    if (ctx.mw) { add({ rua: ctx.rua, papel: ctx.papel, pos: ctx.pos, seq: ctx.seq, mw: 'HU' }, true); }
    add({ papel: ctx.papel, pos: ctx.pos, seq: ctx.seq, mw: mwTxt }, true);
    add({ papel: ctx.papel, pos: ctx.pos, seq: ctx.seq, mw: mwTxt }, false);
    add({ rua: ctx.rua, papel: ctx.papel, pos: ctx.pos, seq: ctx.seq, mw: mwTxt }, true);
    add({ rua: ctx.rua, papel: ctx.papel, pos: ctx.pos, seq: ctx.seq, mw: mwTxt }, false);
    let est = _priorVetor(classe, ctx.seq, ctx.mw);
    let n = 0;
    for (const d of degraus) {
      const j = _juntar(d.sel, classe, d.soBase);
      if (!(j.n > 0)) continue;
      est = est.map((p, i) => (j.s[i] + K_ENCOLHE * p) / (j.n + K_ENCOLHE));
      n = j.n;
    }
    const out = { n };
    ACOES.forEach((a, i) => { out[a] = est[i]; });
    _memo.set(chave, out);
    return out;
  }

  // Nenhuma classe sai do range por uma ação: gente de verdade faz o que o solver não faz.
  // Em shove grande (>= 85% do pote), porém, um piso de 2% em dezenas de combos de pares baixos/ar
  // inflava +10% de equidade fantasma pro herói (ex.: 55-99/87s virando 14% de um shove 1.6x pot).
  const PISO = 0.02;
  const PISO_SHOVE = 0.003;

  // obs: { acao: 'CHECK'|'BET'|'CALL'|'RAISE'|'ALLIN', tam (aposta / pote, em BET, RAISE e ALLIN), ctx,
  //        enfrentou (aposta / pote que ele enfrentou, na resposta a aposta), perfil? ({ tag, confianca }) }
  // mao: a classe ou { classe, pct, draws } (ver probAcoes).
  function verossimilhanca(obs, mao, perfilArg) {
    const p = probAcoes(mao, obs.ctx, obs.enfrentou);
    const cl = typeof mao === 'string' ? mao : (mao && mao.classe) || 'AR';
    const base = classeBase(cl);
    const dr = drawDaClasse(cl);
    const rua = String((obs.ctx && obs.ctx.rua) || '').toUpperCase();
    const isRiver = rua === 'RIVER';
    const isTurnOrRiver = rua === 'TURN' || isRiver;
    const perfil = perfilArg || obs.perfil || null;
    const conf = (perfil && perfil.confianca >= 0.30 && perfil.tag && perfil.tag !== 'REG' && perfil.tag !== 'NEUTRO')
      ? Math.min(1, Number(perfil.confianca) || 0) : 0;
    const tag = conf > 0 ? String(perfil.tag) : '';

    let v;
    let piso = PISO;
    switch (obs.acao) {
      case 'CHECK': v = p.CHECK; break;
      // Tamanho desconhecido (a sua aposta numa rua passada): qualquer aposta.
      case 'BET': {
        v = obs.tam == null ? p.BET_P + p.BET_G + p.ALLIN : (obs.tam > CORTE_GRANDE) ? p.BET_G + p.ALLIN : p.BET_P;
        // Aposta grande (>= 80% do pote) polariza: mãos médias/fracas sem draw forte raramente bombam pote/overbet.
        if (obs.tam != null && obs.tam >= 0.80) {
          if (base === 'MEDIO' && dr !== 'DRAW') {
            v *= Math.max(0.28, 0.72 / obs.tam);
          } else if (base === 'FRACO' && dr !== 'DRAW') {
            v *= Math.max(0.12, Math.pow(0.70 / obs.tam, 2));
            piso = PISO_SHOVE;
          } else if (base === 'AR' && dr !== 'DRAW' && obs.tam >= 1.0) {
            v *= Math.max(0.32, 0.82 / obs.tam);
            piso = PISO_SHOVE;
          }
        }
        break;
      }
      case 'CALL': v = p.CALL; break;
      case 'RAISE': {
        v = p.RAISE + p.ALLIN;
        // Raise pós-flop no Turn/River ou raise dimensionado grande (>= 75% do pote antes) é fortemente polarizado:
        // derruba o piso de 200+ combos de pares fracos/ar sem draw forte para não fabricar equidade fantasma.
        if (isTurnOrRiver || (obs.tam != null && obs.tam >= 0.75)) {
          const tamRef = obs.tam != null && obs.tam > 0 ? obs.tam : 0.85;
          if (base === 'MEDIO' && dr !== 'DRAW') {
            v *= isRiver ? 0.25 : (isTurnOrRiver ? 0.40 : Math.min(0.65, 0.75 / Math.max(0.75, tamRef)));
          } else if (base === 'FRACO' && dr !== 'DRAW') {
            v *= isRiver ? 0.12 : 0.22;
            piso = PISO_SHOVE;
          } else if (base === 'AR' && dr !== 'DRAW' && (isTurnOrRiver || tamRef >= 0.85)) {
            v *= isRiver ? 0.28 : 0.38;
            piso = PISO_SHOVE;
          }
        }
        break;
      }
      case 'ALLIN': {
        v = ehIniciativa(obs.ctx.seq) ? p.BET_G + p.ALLIN : p.RAISE + p.ALLIN;
        // Shove grande (>= 85% do pote) polariza para MONSTRO, FORTE e draws fortes (+DRAW):
        // pares fracos sem draw (55-99) e ar puro não shovam 1.5x+ pote com a mesma freq de um min-raise.
        if (obs.tam >= 0.85) {
          if (base === 'MEDIO' && dr !== 'DRAW') {
            v *= Math.max(0.35, 0.85 / obs.tam);
          } else if ((base === 'FRACO' || base === 'AR') && dr !== 'DRAW') {
            const esc = Math.pow(0.85 / obs.tam, 2);
            v *= esc;
            piso = PISO_SHOVE;
          }
        }
        break;
      }
      default: v = 1;
    }

    // Nodelocking Bayesiano direto pelo perfil ao vivo do vilão (MDA micro-stakes):
    if (conf > 0) {
      const ehAgres = obs.acao === 'BET' || obs.acao === 'RAISE' || obs.acao === 'ALLIN';
      if (tag === 'REC_PASSIVO' || tag === 'NIT') {
        if (ehAgres && (base === 'FRACO' || base === 'AR') && dr !== 'DRAW') {
          if (obs.acao === 'RAISE' || obs.acao === 'ALLIN') {
            v *= Math.max(0.08, 1 - 0.85 * conf);
            piso = Math.min(piso, 0.0015);
          } else {
            const pesado = isRiver || tag === 'NIT' || (obs.tam != null && obs.tam >= 0.55);
            v *= Math.max(0.12, 1 - (pesado ? 0.72 : 0.45) * conf);
            if (pesado) piso = Math.min(piso, 0.002);
          }
        } else if ((obs.acao === 'RAISE' || obs.acao === 'ALLIN') && dr === 'DRAW' && tag === 'REC_PASSIVO') {
          // Calling station passivo paga draws em vez de dar check-raise/jam semi-blefe na frequência do solver.
          v *= Math.max(0.35, 1 - 0.55 * conf);
        } else if (ehAgres && base === 'MEDIO' && dr !== 'DRAW' && (obs.acao === 'RAISE' || obs.acao === 'ALLIN' || isRiver)) {
          v *= Math.max(0.20, 1 - 0.65 * conf);
        } else if ((obs.acao === 'RAISE' || obs.acao === 'ALLIN') && base === 'FORTE') {
          // FORTE = 1 par (TPTK/TPGK/OVP+): passivos e nits quase nunca dão check-raise/shove no Turn/River com 1 par!
          v *= isTurnOrRiver ? Math.max(0.22, 1 - 0.68 * conf) : Math.max(0.45, 1 - 0.35 * conf);
        } else if (obs.acao === 'BET' && isRiver && obs.tam != null && obs.tam >= 0.75 && base === 'FORTE' && tag === 'REC_PASSIVO') {
          v *= Math.max(0.45, 1 - 0.40 * conf);
        } else if (obs.acao === 'CALL' && tag === 'REC_PASSIVO' && (base === 'FRACO' || (base === 'AR' && dr !== ''))) {
          v = Math.min(0.85, v + 0.28 * conf);
        } else if (obs.acao === 'CHECK' && tag === 'REC_PASSIVO' && (base === 'MEDIO' || base === 'FRACO')) {
          v = Math.min(0.95, v + 0.15 * conf);
        }
      } else if (tag === 'REC_LOOSE') {
        if ((obs.acao === 'RAISE' || obs.acao === 'ALLIN' || (obs.acao === 'BET' && isRiver && obs.tam != null && obs.tam >= 0.65))
            && (base === 'FRACO' || base === 'AR') && dr !== 'DRAW') {
          v *= Math.max(0.20, 1 - 0.55 * conf);
          piso = Math.min(piso, PISO_SHOVE);
        } else if (obs.acao === 'CALL' && (base === 'FRACO' || (base === 'AR' && dr !== ''))) {
          v = Math.min(0.85, v + 0.22 * conf);
        }
      } else if (tag === 'MANIACO') {
        if (ehAgres && (base === 'AR' || base === 'FRACO')) {
          v = Math.min(0.88, v * (1 + 0.85 * conf) + 0.10 * conf);
        }
      }
    }

    return Math.max(piso, v);
  }

  // Ajusta a probabilidade de continuação (CALL + RAISE + ALLIN) contra aposta/raise do herói pelo perfil do vilão,
  // calibrando a Fold Equity real exibida e consumida pelo EV-Gate na Fase 2.
  function ajustarContinuacaoPerfil(contBase, mao, ctx, perfil) {
    const c0 = Math.max(0, Math.min(1, Number(contBase) || 0));
    if (!perfil || !(perfil.confianca >= 0.30) || !perfil.tag || perfil.tag === 'REG' || perfil.tag === 'NEUTRO') return c0;
    const conf = Math.min(1, Number(perfil.confianca) || 0);
    const cl = typeof mao === 'string' ? mao : (mao && mao.classe) || 'AR';
    const base = classeBase(cl);
    const dr = drawDaClasse(cl);
    const rua = String((ctx && ctx.rua) || '').toUpperCase();

    if (perfil.tag === 'REC_PASSIVO' || perfil.tag === 'REC_LOOSE') {
      const mult = perfil.tag === 'REC_PASSIVO' ? 1.0 : 0.75;
      if (base === 'MEDIO' || base === 'FRACO' || dr !== '') {
        return Math.min(0.96, c0 + (1 - c0) * 0.42 * conf * mult);
      }
      if (base === 'AR' && rua !== 'RIVER') {
        return Math.min(0.65, c0 + (1 - c0) * 0.18 * conf * mult);
      }
    } else if (perfil.tag === 'NIT') {
      if ((base === 'FRACO' || base === 'AR') && dr !== 'DRAW') {
        return Math.max(0.02, c0 * (1 - 0.50 * conf));
      }
    } else if (perfil.tag === 'MANIACO') {
      if (base !== 'MONSTRO') {
        return Math.min(0.95, c0 + (1 - c0) * 0.30 * conf);
      }
    }
    return c0;
  }

  // ================================================================ linha da mão → observações
  // Reconstrói o que cada vilão fez em cada rua com o que o app guarda: a Ação Até Mim da rua, a aposta
  // do vilão, o pote do início e o que a rua virou na seguinte (tipo de pote e o seu papel, que dizem
  // se você apostou e ele pagou, se ele aumentou e você pagou, ou se passou em check).
  //   ruas: [{ rua, acao, bet, heroBet, pote, nivel?, seguinte: { potType, papel } | null, agente? }]  (null = a rua atual)
  //         nivel = a aposta que fechou a rua (o livro-caixa do pote: a sua, quando você apostou e ele pagou)
  //         agente = cadeira de quem age na Ação Até Mim nesta rua (multiway: o agressor marcado na linhagem
  //         PFR_/FR_/TR_, um caller na PFC_/FC_/TC_); sem ela, vale o agente fixo do vilão
  //   viloes: [{ pos, ip, papelFlop, agente }]  agente = quem age na Ação Até Mim (o vilão principal)
  //   heroIP: você em posição contra o agente
  //   mw: pote multiway
  // → por vilão, lista paralela às ruas: [{ obs: [...] }]. No multiway a aposta da rua é atribuída ao
  // agente e quem mais segue na rua seguinte pagou; passou em check, todos passaram. Quem respondeu a
  // aposta leva o tamanho que enfrentou (pagar um terço do pote estreita menos que pagar o pote).
  function observacoesDaLinha(ruas, viloes, heroIP, mw) {
    const out = viloes.map(() => []);
    // papel de cada vilão na rua corrente (no flop vem do pré)
    let papeis = viloes.map(v => v.papelFlop);
    ruas.forEach((r, iRua) => {
      const tipo = String(r.acao || 'No_Action').split('_').pop().toUpperCase(); // ACTION | CHECK | BET | 3BET | 4BET | ALLIN
      const seg = r.seguinte;
      const tam = r.pote > 0 ? (Number(r.bet) || 0) / r.pote : 0;
      // Aposta que fechou a rua (quem pagou enfrentou ela) e a sua aposta da rua (quem aumentou enfrentou ela).
      const pagou = r.pote > 0 && Number(r.nivel) > 0 ? Number(r.nivel) / r.pote : undefined;
      const suaAposta = r.pote > 0 && Number(r.heroBet) > 0 ? Number(r.heroBet) / r.pote : undefined;
      const agressaoHeroi = seg ? seg.papel === 'AGRESSOR' : false;
      const houveAposta = seg ? seg.potType !== 'CHECK' : false;
      let agressor = null; // quem agrediu por último nesta rua: 'heroi' | índice do vilão
      viloes.forEach((v, iv) => {
        const ctx = (seq) => ({ rua: r.rua, papel: papeis[iv], pos: v.ip ? 'IP' : 'OPP', seq, mw: !!mw });
        const obs = [];
        if (r.agente != null ? v.pos === r.agente : v.agente) {
          // Seq do primeiro movimento dele: com você em posição ele age primeiro; fora, depois do seu check.
          const seqAbre = heroIP ? 'PRIMEIRO' : 'CHECK';
          if (tipo === 'ACTION') {
            // Você agiu primeiro (fora de posição). O que ele fez sai da rua seguinte. A aposta dele depois do seu
            // check não passa pela Ação Até Mim desta rua (a Bet Vilão fica vazia): o tamanho é o que fechou a rua.
            if (seg && seg.potType === 'CHECK') obs.push({ acao: 'CHECK', ctx: ctx('CHECK') });
            else if (seg && agressaoHeroi) { obs.push({ acao: 'CALL', ctx: ctx('BET'), enfrentou: pagou }); agressor = 'heroi'; }
            else if (seg && houveAposta) { obs.push({ acao: 'BET', tam: tam > 0 ? tam : pagou, ctx: ctx('CHECK') }); agressor = iv; }
          } else if (tipo === 'CHECK') {
            obs.push({ acao: 'CHECK', ctx: ctx(seqAbre) });
            if (seg && agressaoHeroi) { obs.push({ acao: 'CALL', ctx: ctx('BET'), enfrentou: pagou }); agressor = 'heroi'; }
          } else if (tipo === 'BET') {
            obs.push({ acao: 'BET', tam, ctx: ctx(seqAbre) });
            agressor = iv;
            if (seg && agressaoHeroi) { obs.push({ acao: 'CALL', ctx: ctx('RAISE') }); agressor = 'heroi'; }
          } else if (tipo === '3BET') {
            if (heroIP) obs.push({ acao: 'CHECK', ctx: ctx('PRIMEIRO') }); // check-raise
            const tamRaise = tam > 0 ? tam : undefined;
            obs.push({ acao: 'RAISE', tam: tamRaise, ctx: ctx('BET'), enfrentou: suaAposta });
            agressor = iv;
          } else if (tipo === '4BET') {
            const tamRaise = tam > 0 ? tam : undefined;
            obs.push({ acao: 'RAISE', tam: tamRaise, ctx: ctx('RAISE') });
            agressor = iv;
          } else if (tipo === 'ALLIN') {
            const tamAllin = tam > 0 ? tam : undefined;
            obs.push(Number(r.heroBet) > 0 ? { acao: 'ALLIN', tam: tamAllin, ctx: ctx('BET'), enfrentou: suaAposta } : { acao: 'ALLIN', tam: tamAllin, ctx: ctx(seqAbre) });
            agressor = iv;
          }
        } else if (seg) {
          // Outro vilão do multiway: seguiu na mão = pagou a aposta da rua (ou passou junto).
          obs.push(houveAposta ? { acao: 'CALL', ctx: ctx('BET'), enfrentou: pagou } : { acao: 'CHECK', ctx: ctx('CHECK') });
        }
        out[iv].push({ obs });
      });
      // Papel de cada um na rua seguinte: quem agrediu por último é o agressor; check geral = neutro.
      if (seg && iRua < ruas.length - 1) {
        papeis = viloes.map((v, iv) => !houveAposta ? 'NEUTRO' : (agressor === iv ? 'AGRESSOR' : 'DEFENSOR'));
      }
    });
    return out;
  }

  // O seu lado da mesma linha (o seu range também estreita: você seguiu o que o painel mostrou). Só ruas
  // fechadas; o tamanho da sua aposta não fica guardado, então conta qualquer aposta.
  function observacoesDoHeroi(ruas, heroPapelFlop, heroIP, mw) {
    let papel = heroPapelFlop;
    return ruas.map((r, iRua) => {
      const seg = r.seguinte;
      const obs = [];
      if (!seg) return { obs };
      const tipo = String(r.acao || 'No_Action').split('_').pop().toUpperCase();
      const ctx = (seq) => ({ rua: r.rua, papel, pos: heroIP ? 'IP' : 'OPP', seq, mw: !!mw });
      const agrediu = seg.papel === 'AGRESSOR';
      const houveAposta = seg.potType !== 'CHECK';
      // Aposta do vilão que você enfrentou: a da Ação Até Mim ou, se ela veio depois do seu check, a que fechou a rua.
      const aposta = r.pote > 0 ? (Number(r.bet) || Number(r.nivel) || 0) / r.pote : 0;
      const enfrentou = aposta > 0 ? aposta : undefined;
      if (tipo === 'ACTION') {
        obs.push(agrediu ? { acao: 'BET', ctx: ctx('PRIMEIRO') } : { acao: 'CHECK', ctx: ctx('PRIMEIRO') });
        if (!agrediu && houveAposta) obs.push({ acao: 'CALL', ctx: ctx('BET'), enfrentou });
      } else if (tipo === 'CHECK') obs.push({ acao: agrediu ? 'BET' : 'CHECK', ctx: ctx('CHECK') });
      else if (tipo === 'BET') obs.push({ acao: agrediu ? 'RAISE' : 'CALL', ctx: ctx('BET'), enfrentou });
      else if (tipo === '3BET' || tipo === '4BET') obs.push({ acao: agrediu ? 'RAISE' : 'CALL', ctx: ctx('RAISE') });
      if (iRua < ruas.length - 1) papel = !houveAposta ? 'NEUTRO' : (agrediu ? 'AGRESSOR' : 'DEFENSOR');
      return { obs };
    });
  }

  // ================================================================ estreitamento
  // combos: [{ cards: [c1, c2], w }]; passos: [{ board, obs }] (um por rua, obs deste vilão)
  // classeDe(cards, board) → a classe ou a mão inteira { classe, pct, draws } (o chamador mantém o cache por board).
  function estreitar(combos, passos, classeDe, perfil) {
    const out = combos.map(c => ({ cards: c.cards, w: c.w }));
    for (const p of passos) {
      if (!p || !p.obs || !p.obs.length) continue;
      for (const c of out) {
        if (!(c.w > 0)) continue;
        const cl = classeDe(c.cards, p.board);
        let L = 1;
        for (const o of p.obs) L *= verossimilhanca(o, cl, perfil);
        c.w *= L;
      }
    }
    return out;
  }

  // Fração do range (por peso) em cada classe-base: { MONSTRO, FORTE, MEDIO, FRACO, AR }.
  function perfilDoRange(combos, classes) {
    const out = { MONSTRO: 0, FORTE: 0, MEDIO: 0, FRACO: 0, AR: 0 };
    let tot = 0;
    combos.forEach((c, i) => {
      if (!(c.w > 0)) return;
      tot += c.w;
      out[classeBase(classes[i])] += c.w;
    });
    if (tot > 0) for (const k of Object.keys(out)) out[k] /= tot;
    return out;
  }

  // ================================================================ leitura do radar
  // Nome da mão do vilão em relação à mesa (a partir do rótulo do GTOEvaluator), do jeito que se lê
  // na mesa: "Top Pair", "Set", "Flush Draw"... Mão que só joga a mesa vira o que ela é de fato.
  function nomeDaMao(rotulo) {
    const u = String(rotulo || '').toUpperCase().replace(/\s*\((COMMIT|C)\)/g, '').trim();
    const { resto } = _drawDoRotulo(u);
    if (/^BOARD (FULL HOUSE|FLUSH|STRAIGHT|STRAIGHT FLUSH|QUADS|TRIPS|TWO PAIR|PAIR)/.test(resto)) return 'Joga a mesa';
    if (/STRAIGHT FLUSH/.test(resto)) return 'Straight Flush';
    if (/QUADS/.test(resto)) return 'Quadra';
    if (/FULL HOUSE/.test(resto)) return 'Full House';
    if (/^NUT FLUSH/.test(resto)) return 'Nut Flush';
    if (/FLUSH/.test(resto)) return 'Flush';
    if (/STRAIGHT/.test(resto)) return 'Sequência';
    if (/\bSET\b/.test(resto)) return 'Set';
    if (/TRIPS/.test(resto)) return 'Trinca';
    if (/^TWO PAIR \(OVP/.test(resto) || /^OVP/.test(resto)) return 'Overpair';
    // Pares abaixo do topo pela posição (vocabulário de 22/10/2026: "2nd Pair (OK)", "3rd PP-Lo"...). Até 25/10 o
    // nome ainda procurava o MPP/BP antigos e todo par abaixo do topo saía "Ar" no radar e no painel de cartas.
    if (/^(TWO PAIR \()?2ND (PP|PAIR)/.test(resto)) return 'Par Médio';
    if (/^TWO PAIR \(UPP/.test(resto) || /UNDERPAIR/.test(resto)) return 'Underpair';
    if (/^(TWO PAIR \()?(3RD|4TH|5TH) (PP|PAIR)/.test(resto)) return 'Par Baixo';
    if (/TWO PAIR|TOP & /.test(resto)) return 'Dois Pares';
    if (/^TP|^TP \+ BOARD PAIR/.test(resto)) return 'Top Pair';
    if (/^ACE-HIGH|^A-HIGH|^2 OVERCARDS \(AK|^2 OVERCARDS \(PREMIUM/.test(resto)) return 'Ás alto';
    if (/^2 OVERCARDS/.test(resto)) return 'Overcards';
    return 'Ar';
  }

  // Nome do draw (para mão atrás de você com draw de verdade).
  function nomeDoDraw(rotulo) {
    const u = String(rotulo || '').toUpperCase();
    const m = u.replace(/\s*\((COMMIT|C)\)\s*$/, '').match(/\(([^()]*)\)\s*$/);
    const d = m ? m[1] : '';
    const fd = /\b(NFD|HFD|MFD|LFD|FD)\b/.test(d), oe = /\bOESD\b/.test(d), gs = /\bGS\b/.test(d);
    if (fd && (oe || gs)) return 'Combo Draw';
    if (/\bNFD\b/.test(d)) return 'Nut Flush Draw';
    if (fd) return 'Flush Draw';
    if (oe) return 'Seq. Aberta';
    if (gs) return 'Gutshot';
    return '';
  }

  // Limiares da leitura (equity SUA contra o grupo de mãos do vilão).
  const EQ_ATRAS = 0.45;        // abaixo: o grupo te bate
  const EQ_DRAW_PERIGO = 0.75;  // draw do vilão com 25%+ contra você é ameaça mesmo atrás
  const EQ_FRENTE = 0.55;       // acima: você está na frente
  const CONT_PAGA = 0.35;       // paga a sua aposta com essa chance ou mais: alvo de valor

  // Mesmo grupo que o seu: o que decide é o kicker (par do mesmo valor, trinca) ou o tamanho da mão.
  const DECIDE_KICKER = new Set(['Top Pair', 'Trinca']);
  function nomeContraHeroi(nome, score, heroScore) {
    if (score === heroScore) return nome + ' · empate';
    const maior = score > heroScore;
    if (DECIDE_KICKER.has(nome)) return nome + (maior ? ' · kicker melhor' : ' · kicker pior');
    if (nome === 'Dois Pares') return nome + (maior ? ' maiores' : ' menores');
    return nome + (maior ? ' maior' : ' menor');
  }

  // viloes: [{ combos: [{ w, eq, rotulo, cont, score, cards? }] }]  (eq = sua equity contra o combo, 0..1;
  //   cont = chance de o combo seguir contra a sua aposta; score = força feita no board)
  // heroi: { rotulo, score }
  // → { ameacas, alvos, desiste, flip }, cada item { nome, fatia, eq, combos, draw } (as mãos uma a uma, para o
  //   painel de cartas, saem do teBatem).
  // Multiway: fatia = chance de pelo menos um vilão ter o grupo; eq = média ponderada entre eles.
  function lerRadar(viloes, heroi) {
    const heroNome = nomeDaMao(heroi.rotulo);
    const porNome = new Map();
    const nVil = viloes.length;
    const desistePorVilao = new Float64Array(nVil);
    const foldProbPorVilao = new Float64Array(nVil);
    const vilaoAtivo = new Uint8Array(nVil);
    const desiste = { eqNum: 0, eqDen: 0 };
    viloes.forEach((v, iv) => {
      let tot = 0, foldMass = 0;
      for (const c of v.combos) {
        if (!(c.w > 0)) continue;
        tot += c.w;
        const contC = c.cont == null ? 1 : Math.max(0, Math.min(1, c.cont));
        foldMass += c.w * (1 - contC);
      }
      if (!(tot > 0)) return;
      vilaoAtivo[iv] = 1;
      foldProbPorVilao[iv] = foldMass / tot;
      const grupos = new Map();
      for (const c of v.combos) {
        if (!(c.w > 0)) continue;
        let nome = nomeDaMao(c.rotulo);
        const draw = nomeDoDraw(c.rotulo);
        const atras = c.score < heroi.score;
        const ehDraw = atras && !!draw && c.eq < EQ_DRAW_PERIGO;
        if (ehDraw) nome = draw;
        else if (nome === heroNome && nome !== 'Joga a mesa' && nome !== 'Ar') nome = nomeContraHeroi(nome, c.score, heroi.score);
        const g = grupos.get(nome) || { peso: 0, eqNum: 0, contNum: 0, combos: 0, draw: ehDraw };
        g.peso += c.w; g.eqNum += c.w * c.eq; g.contNum += c.w * (c.cont == null ? 1 : c.cont); g.combos++;
        grupos.set(nome, g);
      }
      for (const [nome, g] of grupos) {
        const it = porNome.get(nome) || { nome, fatias: [], eqNum: 0, eqDen: 0, contNum: 0, combos: 0, draw: g.draw };
        it.fatias[iv] = g.peso / tot;
        it.eqNum += g.eqNum / tot; it.eqDen += g.peso / tot;
        it.contNum += g.contNum / tot;
        it.combos += g.combos;
        porNome.set(nome, it);
      }
    });
    const ameacas = [], alvos = [], flip = [];
    for (const it of porNome.values()) {
      let semNinguem = 1;
      for (const f of it.fatias) if (f > 0) semNinguem *= (1 - f);
      const item = { nome: it.nome, fatia: 1 - semNinguem, eq: it.eqDen > 0 ? it.eqNum / it.eqDen : NaN, combos: it.combos, draw: it.draw };
      const cont = it.eqDen > 0 ? it.contNum / it.eqDen : 1;
      if (item.eq < EQ_ATRAS || (item.draw && item.eq < EQ_DRAW_PERIGO)) ameacas.push(item);
      else if (item.eq >= EQ_FRENTE && cont >= CONT_PAGA) alvos.push(Object.assign(item, { cont }));
      else if (item.eq >= EQ_FRENTE) {
        for (let iv = 0; iv < nVil; iv++) if (it.fatias[iv] > 0) desistePorVilao[iv] += it.fatias[iv];
        desiste.eqNum += item.eq * item.fatia; desiste.eqDen += item.fatia;
      } else flip.push(item);
    }
    const porFatia = (a, b) => b.fatia - a.fatia;
    ameacas.sort(porFatia); alvos.sort(porFatia); flip.sort(porFatia);
    // Desiste: em HU = fatia exata do vilão que folda; em multiway = produto por vilão (chance de TODOS
    // largarem essas mãos — antes somava uniões sobrepostas e batia 99% mesmo com 15% pagando).
    // fe = Fold Equity real dos ranges estreitados: P(todos os vilões foldam contra a aposta).
    let ativos = 0, fDesiste = 1, feReal = 1;
    for (let iv = 0; iv < nVil; iv++) {
      if (!vilaoAtivo[iv]) continue;
      ativos++;
      fDesiste *= Math.min(1, desistePorVilao[iv]);
      feReal *= Math.max(0, Math.min(1, foldProbPorVilao[iv]));
    }
    if (!ativos) { fDesiste = 0; feReal = 0; }
    return { ameacas, alvos, flip, desiste: { fatia: fDesiste, eq: desiste.eqDen > 0 ? desiste.eqNum / desiste.eqDen : NaN, fe: feReal } };
  }

  // Interpola log-linearmente a Fold Equity real P(todos os vilões foldam | sizingPct) a partir da curva fePorSizing
  // calculada pelo RadarPos nas âncoras ANCORAS_FE ([0.20 .. 2.50]). Quando fePorSizing não está presente, devolve desiste.fe.
  function feParaSizing(desiste, sizingPct, fallbackFE = null) {
    if (!desiste) return fallbackFE;
    const baseFE = isFinite(desiste.fe) ? desiste.fe : fallbackFE;
    const curva = desiste.fePorSizing;
    if (!Array.isArray(curva) || curva.length !== ANCORAS_FE.length) return baseFE;
    const sRaw = Number(sizingPct);
    if (!(sRaw > 0) || !isFinite(sRaw)) return baseFE;
    const n = ANCORAS_FE.length;
    if (sRaw <= ANCORAS_FE[0]) return Math.max(0, Math.min(1, curva[0]));
    if (sRaw >= ANCORAS_FE[n - 1]) return Math.max(0, Math.min(1, curva[n - 1]));
    for (let i = 0; i < n - 1; i++) {
      const a0 = ANCORAS_FE[i], a1 = ANCORAS_FE[i + 1];
      if (sRaw >= a0 && sRaw <= a1) {
        const t = Math.log(sRaw / a0) / Math.log(a1 / a0);
        const val = curva[i] + t * (curva[i + 1] - curva[i]);
        return Math.max(0, Math.min(1, isFinite(val) ? val : baseFE));
      }
    }
    return baseFE;
  }

  // ================================================================ te batem
  // A linha "Te batem" do painel de cartas: as mãos do range que já estão na sua frente AGORA (mão feita maior que a
  // sua, sem esperar carta), uma por mão e pela fatia do range. Até 25/10/2026 a linha pegava os 8 combos mais pesados
  // dos grupos de Ameaça: saíam oito naipes da mesma mão (A7o, A7o, A7o...), draw que hoje perde para você (97 num
  // J-T-4 contra AK) e nenhum set, porque o grupo de 0,4% ficava abaixo do corte de exibição do radar.
  //   - Os naipes de K8o são a mesma leitura: uma entrada por mão. Flush é a exceção, só o combo do naipe bate.
  //   - Draw atrás de você não te bate: ele é ameaça no radar e carta vermelha na próxima rua.
  //   - Sem corte de fatia: o set de 0,4% é exatamente o que precisa aparecer.
  // viloes: [{ combos: [{ cards, w, rotulo, score }] }]; heroScore: a sua mão (eval7Fast)
  // → { maos: [{ mao, nome, f, combos, cards, v }] (as max mais frequentes), fatia (chance de pelo menos um vilão
  //    estar na sua frente), nomes (os nomes das mãos, da maior fatia para a menor) }
  const NAIPE_IMPORTA = new Set(['Flush', 'Nut Flush', 'Straight Flush']);
  const _RANK = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J', 10: 'T' };
  const _rank = (v) => _RANK[v] || String(v);
  function maoDoCombo(cards) {
    const [a, b] = cards[0].val >= cards[1].val ? cards : [cards[1], cards[0]];
    if (a.val === b.val) return _rank(a.val) + _rank(b.val);
    return _rank(a.val) + _rank(b.val) + (a.suit === b.suit ? 's' : 'o');
  }
  function teBatem(viloes, heroScore, max = 8) {
    const porMao = new Map();
    const porNome = new Map();
    let nenhum = 1;
    viloes.forEach((v, iv) => {
      let tot = 0, bate = 0;
      const grupos = new Map();
      for (const c of v.combos) {
        if (!(c.w > 0)) continue;
        tot += c.w;
        if (!(c.score > heroScore) || !c.cards) continue;
        bate += c.w;
        const nome = nomeDaMao(c.rotulo);
        const mao = NAIPE_IMPORTA.has(nome) ? c.cards.map(x => _rank(x.val) + x.suit).join('') : maoDoCombo(c.cards);
        const g = grupos.get(mao) || { mao, w: 0, combos: 0, wMax: -1 };
        g.w += c.w;
        g.combos++;
        // A carta que a tela desenha é a do combo mais pesado, e o nome vem dele.
        if (c.w > g.wMax) Object.assign(g, { wMax: c.w, cards: c.cards, nome, score: c.score });
        grupos.set(mao, g);
      }
      if (!(tot > 0)) return;
      nenhum *= 1 - bate / tot;
      for (const g of grupos.values()) {
        const f = g.w / tot;
        const atual = porMao.get(g.mao);
        if (!atual || f > atual.f) porMao.set(g.mao, { mao: g.mao, nome: g.nome, f, combos: g.combos, cards: g.cards, v: iv, score: g.score });
        porNome.set(g.nome, (porNome.get(g.nome) || 0) + f);
      }
    });
    const maos = [...porMao.values()].sort((a, b) => b.f - a.f || b.score - a.score).slice(0, max);
    const nomes = [...porNome.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
    return { maos, fatia: 1 - nenhum, nomes };
  }

  // ================================================================ próxima carta
  // Em cada carta que pode cair, a chance de algum vilão passar a te bater (só mão feita, sem mais
  // cartas): carta ruim sobe essa chance em 15 pontos ou te tira da frente; carta boa faz o contrário.
  //   viloes: [{ combos: [{ cards, w }] }]; avaliar7(cartas) → força inteira comparável
  const DELTA_CARTA = 0.15;
  function proximasCartas(heroCards, board, viloes, avaliar7, baralho) {
    const chave = (c) => c.val + c.suit;
    const mortas = new Set([...heroCards, ...board].map(chave));
    const chanceAlguem = (bd, extra) => {
      const h = avaliar7([...heroCards, ...bd]);
      let nenhum = 1;
      for (const v of viloes) {
        let bate = 0, tot = 0;
        for (const c of v.combos) {
          if (!(c.w > 0)) continue;
          if (extra && (chave(c.cards[0]) === chave(extra) || chave(c.cards[1]) === chave(extra))) continue;
          tot += c.w;
          if (avaliar7([c.cards[0], c.cards[1], ...bd]) > h) bate += c.w;
        }
        if (tot > 0) nenhum *= 1 - bate / tot;
      }
      return 1 - nenhum;
    };
    const agora = chanceAlguem(board, null);
    const ruins = [], boas = [];
    for (const c of baralho) {
      if (mortas.has(chave(c))) continue;
      const p = chanceAlguem([...board, c], c);
      const d = p - agora;
      if (d >= DELTA_CARTA || (agora < 0.5 && p >= 0.5)) ruins.push({ carta: c, chance: p, delta: d });
      else if (d <= -DELTA_CARTA || (agora >= 0.5 && p < 0.5)) boas.push({ carta: c, chance: p, delta: d });
    }
    ruins.sort((a, b) => b.delta - a.delta);
    boas.sort((a, b) => a.delta - b.delta);
    return { agora, ruins, boas, total: baralho.length - mortas.size };
  }

  global.RangePostflop = {
    CLASSES, BASES, ACOES, CORTE_GRANDE, K_ENCOLHE, TAMANHO_REF, TAMANHO_RAISE_REF, GAMA_TAMANHO, ANCORAS_FE, TAMANHO_CATEGORIA,
    classeDaForca, classeBase, drawDaClasse, seqDoDB, acaoDoDB, chaveContexto, deslocarTamanho,
    novaTabela, novoAcumulador, acumular, mixNoTamanhoRef, fecharAcumulador, fecharTabela, carregarCalibracao, calibracaoCarregada,
    carregarModelo, modeloCarregado, probAcoes, verossimilhanca, ajustarContinuacaoPerfil, observacoesDaLinha, observacoesDoHeroi, estreitar, perfilDoRange,
    nomeDaMao, nomeDoDraw, lerRadar, feParaSizing, teBatem, maoDoCombo, proximasCartas,
    _interno: { _priorVetor, ehIniciativa, nomeContraHeroi }
  };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).RangePostflop;
}
