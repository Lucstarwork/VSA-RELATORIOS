// desktop/public/preflop-engine.js
// Motor pré-flop: força da mão, equity e fold equity a partir dos ranges REAIS do solver.
//
// O DB já carrega as soluções GTO Wizard do grinder (RFI completo por posição x stack, defesas
// vs open, vs 3bet, vs limp, vs all-in, squeeze). Este módulo indexa esse material uma vez e
// responde, pra qualquer spot pré-flop:
//   - o range de cada vilão (quem abriu, quem deu 3bet, quem shovou, quem limpou, quem pagou);
//   - a equity exata da mão contra esses ranges (tabela 169x169 com remoção de cartas);
//   - a fold equity de uma agressão do hero (e o EV do shove), com blockers;
//   - a força da mão NO SPOT: onde ela cai dentro do range que continua ali.
//
// Onde o DB não tem o nó, entra um modelo calibrado no próprio DB (medido em 27/09/2026):
//   - all-in: pot odds puras. Reproduz o call do solver vs shove com 2,5% dos combos divergindo;
//   - defesa vs open: pot odds com fator de continuação por posição/stack/tipo de mão, ajustado
//     contra 229 nós vs open (6,3% dos combos divergindo; sem o ajuste, 26,5%);
//   - 3bet/limp/squeeze: ordenação aprendida dos nós do mesmo tipo + largura média do stack
//     (14% no vs 3bet, contra 29% da regra de pot odds, que não enxerga blefe de 4bet nem call
//     de suited em posição).
//
// Main-thread, sem DOM. Ponte CommonJS pros testes em node.

(function (global) {
  'use strict';

  const TAB = global.PreflopEquity169
    || (typeof require === 'function' ? require('./preflop-equity-169.js') : null);
  if (!TAB) throw new Error('preflop-equity-169.js não carregado');
  // viloes-mao.js carrega depois deste arquivo no index.html: lido na hora do uso.
  const viloesMao = () => global.ViloesMao || require('./viloes-mao.js');

  // ---------------------------------------------------------------- mãos
  const N = 169;
  const CLASSES = TAB.CLASSES;
  const EQ = TAB.EQ; // pontos-base: EQ[i*169+j] = equity da classe i contra a classe j
  const IDX = new Map(CLASSES.map((c, i) => [c, i]));
  const RANKS = 'AKQJT98765432';
  const RV = {}; for (let i = 0; i < 13; i++) RV[RANKS[i]] = 14 - i;
  const SUIT_IDX = { '♠': 0, '♥': 1, '♣': 2, '♦': 3 };
  const ORDEM = ['UTG', 'UTG1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'];
  const BLIND = { SB: 0.5, BB: 1 };
  // Soma dos antes da mesa — a mesma medida do pot-engine.js (142 mãos reais, set/2026).
  const ANTE = 1.1;

  const COMBOS = new Uint8Array(N);
  const COMBOS_INT = [];
  for (let i = 0; i < N; i++) {
    const c = CLASSES[i], r1 = RV[c[0]], r2 = RV[c[1]], out = [];
    if (c.length === 2) { for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) out.push([r1 * 4 + a, r1 * 4 + b]); }
    else if (c[2] === 's') { for (let a = 0; a < 4; a++) out.push([r1 * 4 + a, r2 * 4 + a]); }
    else { for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) if (a !== b) out.push([r1 * 4 + a, r2 * 4 + b]); }
    COMBOS_INT.push(out);
    COMBOS[i] = out.length;
  }
  // Combos da classe j que sobram com um combo representativo da classe i na mão (por simetria de
  // naipe, vale pra qualquer combo de i). Base da equity classe-vs-range e das melhores respostas.
  const COMPAT_REP = new Uint8Array(N * N);
  for (let i = 0; i < N; i++) {
    const H = COMBOS_INT[i][0];
    for (let j = 0; j < N; j++) {
      let n = 0;
      for (const V of COMBOS_INT[j]) if (V[0] !== H[0] && V[0] !== H[1] && V[1] !== H[0] && V[1] !== H[1]) n++;
      COMPAT_REP[i * N + j] = n;
    }
  }
  // Tipo de mão pro fator de continuação: par e suited realizam mais; offsuit com carta baixa, menos.
  const TIPO = CLASSES.map(c => c.length === 2 ? 'par' : c[2] === 's' ? 'suited' : ('AKQJT'.includes(c[1]) ? 'offBroad' : 'offLixo'));

  const UM = new Float32Array(N).fill(1);

  function cartaInt(c) { return c.val * 4 + SUIT_IDX[c.suit]; }
  function classeDe(c1, c2) {
    const hi = Math.max(c1.val, c2.val), lo = Math.min(c1.val, c2.val);
    const ch = (v) => RANKS[14 - v];
    if (hi === lo) return ch(hi) + ch(lo);
    return ch(hi) + ch(lo) + (c1.suit === c2.suit ? 's' : 'o');
  }
  // Mão no formato do DB/UI ("A10s", "1010", "109s") → notação da tabela ("ATs", "TT", "T9s").
  function normMao(h) { return String(h || '').replace(/10/g, 'T'); }

  // Combos de cada classe que sobram com as cartas REAIS do hero (blockers entram aqui).
  function compatHero(cartas) {
    const a = cartaInt(cartas[0]), b = cartaInt(cartas[1]);
    const out = new Uint8Array(N);
    for (let j = 0; j < N; j++) {
      let n = 0;
      for (const V of COMBOS_INT[j]) if (V[0] !== a && V[0] !== b && V[1] !== a && V[1] !== b) n++;
      out[j] = n;
    }
    return out;
  }

  // ---------------------------------------------------------------- equity
  // Equity (0..1) de uma classe contra um range pesado por classe, com remoção de cartas.
  function eqClasse(i, w, compat) {
    let s = 0, t = 0;
    const base = i * N;
    for (let j = 0; j < N; j++) {
      const ww = w[j];
      if (!(ww > 0)) continue;
      const m = ww * (compat ? compat[j] : COMPAT_REP[base + j]);
      s += m * EQ[base + j]; t += m;
    }
    return t > 0 ? s / t / 10000 : NaN;
  }
  // Equity de TODAS as classes contra o range (ranking de força e melhor resposta dos vilões).
  function eqTodas(w) {
    const out = new Float32Array(N);
    for (let i = 0; i < N; i++) out[i] = eqClasse(i, w, null);
    return out;
  }

  function largura(w, chegada) {
    let s = 0, t = 0;
    for (let i = 0; i < N; i++) {
      const a = (chegada ? chegada[i] : 1) * COMBOS[i];
      if (!(a > 0)) continue;
      s += (w[i] > 0 ? w[i] : 0) * a; t += a;
    }
    return t > 0 ? s / t : 0;
  }

  // Os `frac` melhores do range de chegada pela ordem `score` (fronteira fracionada).
  function topo(score, frac, chegada) {
    const ordem = [...Array(N).keys()].sort((a, b) => score[b] - score[a]);
    let tot = 0;
    for (const i of ordem) tot += (chegada ? chegada[i] : 1) * COMBOS[i];
    const alvo = Math.max(0, Math.min(1, frac)) * tot;
    const out = new Float32Array(N);
    let acc = 0;
    for (const i of ordem) {
      const a = (chegada ? chegada[i] : 1) * COMBOS[i];
      if (!(a > 0)) continue;
      out[i] = Math.max(0, Math.min(1, (alvo - acc) / a));
      acc += a;
      if (acc >= alvo) break;
    }
    return out;
  }

  const mult = (a, b) => { const o = new Float32Array(N); for (let i = 0; i < N; i++) o[i] = a[i] * b[i]; return o; };

  // ---------------------------------------------------------------- índice do DB
  const ACOES = ['RAISE', 'ALL-IN', 'LIMP', 'CALL', 'FOLD'];
  const A_RAISE = 0, A_ALLIN = 1, A_LIMP = 2, A_CALL = 3, A_FOLD = 4;
  const TOKENS = ['vs_Raise_and_3Bet', 'vs_Raise_and_4Bet', 'vs_Raise_and_5Bet', 'vs_SB_Limp', 'vs_SB_Raise',
    'vs_Squeeze', 'vs_All-in', 'vs_Raise', 'vs_3Bet', 'vs_4Bet', 'vs_5Bet', 'vs_Limp', 'Unopened'];

  let NOS = new Map();   // "acao|pos|pfr|qtd|cat" → Map(stack → { f: Float32Array(169*5), tem })
  let APR = null;        // ordenações e larguras aprendidas do DB (ver aprender())

  function chave(acao, pos, pfr, qtd, cat) { return `${acao}|${pos}|${pfr}|${qtd}|${cat}`; }

  function parseChave(k) {
    if (k.charCodeAt(0) !== 80 || !k.startsWith('PREFLOP_')) return null;
    const p = k.slice(8).split('_');
    const stack = parseFloat(p[0]);
    const resto = p.slice(3).join('_');
    const acao = TOKENS.find(t => resto === t || resto.startsWith(t + '_'));
    if (!acao || !isFinite(stack)) return null;
    const cauda = resto.slice(acao.length + 1).split('_');
    return { stack, pos: p[1], mao: normMao(p[2]), acao, pfr: cauda[0] || '-', qtd: cauda[1] || '0', cat: cauda.slice(2).join('_') };
  }

  // Constrói o índice de nós pré-flop a partir de db.ABSURDA sem alterar o estado do módulo:
  // o motor-worker extrai aqui e transfere os TypedArrays (zero-copy) pro main-thread chamar
  // carregarIndice() sem precisar de JSON.parse do DB no main-thread.
  function extrairIndice(db) {
    const mapa = new Map();
    const abs = db && db.ABSURDA;
    let n = 0;
    if (abs) {
      for (const k of Object.keys(abs)) {
        const c = parseChave(k);
        if (!c) continue;
        let lista = abs[k];
        if (!Array.isArray(lista)) continue;
        if (lista.some(a => a.fmt)) lista = lista.filter(a => !a.fmt);
        if (!lista.length) continue;
        const i = IDX.get(c.mao);
        if (i == null) continue;
        let tot = 0;
        for (const a of lista) tot += Number(a.freq) || 0;
        if (!(tot > 0)) continue;
        const ck = chave(c.acao, c.pos, c.pfr, c.qtd, c.cat);
        let porStack = mapa.get(ck);
        if (!porStack) mapa.set(ck, porStack = new Map());
        let reg = porStack.get(c.stack);
        if (!reg) porStack.set(c.stack, reg = { f: new Float32Array(N * 5), tem: new Uint8Array(N) });
        for (const a of lista) {
          const ai = ACOES.indexOf(String(a.type).toUpperCase());
          if (ai >= 0) reg.f[i * 5 + ai] += (Number(a.freq) || 0) / tot;
        }
        reg.tem[i] = 1;
        n++;
      }
    }
    const nos = [];
    for (const [ck, porStack] of mapa) {
      const stacks = [];
      for (const [stack, reg] of porStack) stacks.push([stack, reg.f, reg.tem]);
      nos.push([ck, stacks]);
    }
    return { n, nos };
  }

  // Carrega um pacote produzido por extrairIndice() (vindo do motor-worker) e roda aprender().
  function carregarIndice(pacote) {
    NOS = new Map();
    APR = null;
    if (!pacote || !Array.isArray(pacote.nos)) return 0;
    for (let i = 0; i < pacote.nos.length; i++) {
      const [ck, stacks] = pacote.nos[i];
      const porStack = new Map();
      for (let j = 0; j < stacks.length; j++) {
        const [stack, f, tem] = stacks[j];
        porStack.set(stack, { f, tem });
      }
      porStack._st = [...porStack.keys()].sort((a, b) => a - b);
      NOS.set(ck, porStack);
    }
    APR = aprender();
    return pacote.n || 0;
  }

  // Indexa o dict ABSURDA pré-flop.
  // Chamar ANTES de o main-thread soltar o DB pro worker (ou usar extrairIndice + carregarIndice).
  // Só CHIP / EV: linha de outro Format (marcada `fmt` no transform.js) não entra nos ranges. A célula
  // com vários lançamentos (Villains diferentes) vira a média deles pela divisão por `tot` abaixo.
  function indexarDB(db) {
    return carregarIndice(extrairIndice(db));
  }

  // Ordem dos botões de Vilão Original. Primeiro quem pode ter feito a ação antes de você falar:
  // no vs Raise do LJ só UTG e UTG1 abriram; no vs 3-Bet é quem fala depois do seu open; com mais
  // gente no pote (squeeze, limp, cold 3bet) o resto tem que caber entre ele e você. Os outros
  // ficam, atrás (o DB tem spot fora da árvore: o seu limp e o raise de quem fala depois). Dentro
  // de cada grupo vem antes o vilão com mais mãos estudadas no nó (os spots saem das suas mãos
  // reais: é o que mais aparece na mesa) e, no empate, a ordem da mesa — UTG é quem mais abre primeiro.
  function ordenarViloes(hero, acao, qtd) {
    const dbAcao = acao === 'Squeeze_Opp' ? 'vs_Squeeze' : acao;
    const estudo = new Map();
    for (const [ck, porStack] of NOS) {
      const [a, pos, pfr] = ck.split('|');
      if (a !== dbAcao || pos !== hero) continue;
      let maos = 0;
      for (const reg of porStack.values()) for (const t of reg.tem) maos += t;
      estudo.set(pfr, (estudo.get(pfr) || 0) + maos);
    }
    return ORDEM.filter(p => p !== hero)
      .map(p => ({ p, ok: vilaoPlausivel(hero, acao, qtd, p) ? 1 : 0, est: estudo.get(p) || 0, i: ORDEM.indexOf(p) }))
      .sort((x, y) => y.ok - x.ok || y.est - x.est || x.i - y.i)
      .map(x => x.p);
  }

  // Raises de antes do Vilão nos nós frios (o mesmo ViloesMao.RAISES_ANTES): no vs R&3B o Vilão é quem deu o
  // 3-bet e o open veio de antes dele (regra do Lucas, 14/10/2026).
  const RAISES_ANTES = { vs_Raise_and_3Bet: 1, vs_Raise_and_4Bet: 2, vs_Raise_and_5Bet: 3 };

  // O vilão pode ter feito a ação com você nessa cadeira? É o grupo da frente do ordenarViloes, e
  // também o que decide se o vilão marcado sobrevive quando você troca de cadeira.
  function vilaoPlausivel(hero, acao, qtd, vil) {
    const n = Math.max(1, parseInt(qtd, 10) || 1);
    const antesComOResto = ehAntes(vil, hero) && entre(vil, hero).length >= n - 1;
    if (acao === 'vs_3Bet') return ehAntes(hero, vil);
    // Open-shove (os outros do pote limparam antes dele ou pagaram entre ele e você), ou reshove no seu open.
    if (acao === 'vs_All-in') return (ehAntes(vil, hero) && ORDEM.filter(p => p !== vil && ehAntes(p, hero)).length >= n - 1) || ehAntes(hero, vil);
    if (RAISES_ANTES[acao]) {
      // Os raises de antes falam antes dele, e o pote inteiro (n − 1 além dele) cabe antes de você.
      const antesDoHero = ORDEM.filter(p => p !== vil && ehAntes(p, hero)).length;
      return ehAntes(vil, hero) && ORDEM.indexOf(vil) >= RAISES_ANTES[acao] && antesDoHero >= n - 1;
    }
    return antesComOResto;
  }

  // O abridor nos frios: o primeiro dos Villains marcados que fala antes do Vilão. null = não marcado.
  function abridorDe(callers, vil) {
    return (callers || []).filter(p => ehAntes(p, vil)).sort((a, b) => ORDEM.indexOf(a) - ORDEM.indexOf(b))[0] || null;
  }

  // Lê um nó no stack pedido: exato, interpolado (log-stack) entre os dois vizinhos, ou o vizinho
  // mais perto fora da faixa estudada. Devolve { f, tem, fonte, s1, s2 } ou null.
  function lerNo(ck, S) {
    const m = NOS.get(ck);
    if (!m) return null;
    const st = m._st;
    if (m.has(S)) { const r = m.get(S); return { f: r.f, tem: r.tem, fonte: 'exato', s1: S, s2: S }; }
    if (S <= st[0]) { const r = m.get(st[0]); return { f: r.f, tem: r.tem, fonte: 'vizinho', s1: st[0], s2: st[0] }; }
    const ult = st[st.length - 1];
    if (S >= ult) { const r = m.get(ult); return { f: r.f, tem: r.tem, fonte: 'vizinho', s1: ult, s2: ult }; }
    let k = 0;
    while (st[k + 1] < S) k++;
    const s1 = st[k], s2 = st[k + 1], r1 = m.get(s1), r2 = m.get(s2);
    const t = (Math.log(S) - Math.log(s1)) / (Math.log(s2) - Math.log(s1));
    const f = new Float32Array(N * 5), tem = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const a = r1.tem[i], b = r2.tem[i];
      if (!a && !b) continue;
      tem[i] = 1;
      for (let x = 0; x < 5; x++) {
        const v1 = r1.f[i * 5 + x], v2 = r2.f[i * 5 + x];
        f[i * 5 + x] = a && b ? v1 * (1 - t) + v2 * t : (a ? v1 : v2);
      }
    }
    return { f, tem, fonte: 'interp', s1, s2 };
  }

  function freq(reg, acoes) {
    const out = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (!reg.tem[i]) continue;
      let s = 0;
      for (const a of acoes) s += reg.f[i * 5 + a];
      out[i] = s;
    }
    return out;
  }

  // Primeiro nó existente entre as combinações de qtd/categoria candidatas.
  function buscarNo(acao, pos, pfr, qtds, cats, S) {
    for (const q of qtds) for (const c of cats) {
      const r = lerNo(chave(acao, pos, pfr, q, c), S);
      if (r) return Object.assign(r, { chave: chave(acao, pos, pfr, q, c) });
    }
    return null;
  }

  const banda = (S) => S <= 15 ? 0 : S <= 25 ? 1 : S <= 40 ? 2 : S <= 70 ? 3 : 4;

  // Ordenações e larguras aprendidas do DB: servem aos modelos dos nós que o DB não tem.
  function aprender() {
    const ord = () => ({ o: new Float32Array(N), n: new Float32Array(N) });
    const acc = { RFI: ord(), PUSH: ord(), TRES: ord(), CALL: ord(), Q: ord() };
    const cont = {};                   // tipo → { s, n } continue médio por classe
    const larg = {};                   // tipo → [banda] → { s, n } largura média de continue
    const larg3b = {}, largCall = {};  // pos → [banda] → { s, n }
    const soma = (o, i, v, w) => { o.o[i] += v * w; o.n[i] += w; };
    const addLarg = (tab, k, b, v) => { tab[k] = tab[k] || [0, 1, 2, 3, 4].map(() => ({ s: 0, n: 0 })); tab[k][b].s += v; tab[k][b].n++; };

    for (const [ck, m] of NOS) {
      const [acao, pos, pfr] = ck.split('|');
      for (const S of m._st) {
        const r = m.get(S), b = banda(S);
        if (acao === 'Unopened') {
          for (let i = 0; i < N; i++) if (r.tem[i]) {
            soma(acc.RFI, i, r.f[i * 5 + A_RAISE] + r.f[i * 5 + A_ALLIN] + 0.5 * r.f[i * 5 + A_LIMP], 1);
            soma(acc.PUSH, i, r.f[i * 5 + A_ALLIN], 1);
          }
          continue;
        }
        // Chegada do hero no nó: vs_3Bet só existe com as mãos que ele abriu.
        let cheg = UM;
        if (acao === 'vs_3Bet') {
          const rr = lerNo(chave('Unopened', pos, '-', '0', ''), S);
          if (rr) cheg = freq(rr, [A_RAISE]);
        }
        let sC = 0, sT = 0;
        for (let i = 0; i < N; i++) {
          if (!r.tem[i]) continue;
          const c = 1 - r.f[i * 5 + A_FOLD], ag = r.f[i * 5 + A_RAISE] + r.f[i * 5 + A_ALLIN];
          const w = cheg[i] * COMBOS[i];
          sC += c * w; sT += w;
          if (cheg[i] > 0.2) {
            cont[acao] = cont[acao] || ord();
            soma(cont[acao], i, c, 1);
          }
          if (acao === 'vs_Raise') { soma(acc.TRES, i, ag, 1); soma(acc.CALL, i, r.f[i * 5 + A_CALL], 1); }
          if ((acao === 'vs_3Bet' || acao === 'vs_Raise_and_3Bet') && cheg[i] > 0.2) soma(acc.Q, i, ag, 1);
        }
        if (sT > 0) addLarg(larg, acao, b, sC / sT);
        if (acao === 'vs_Raise' && pfr !== 'BB') {
          const w3 = freq(r, [A_RAISE, A_ALLIN]), wc = freq(r, [A_CALL]);
          addLarg(larg3b, pos, b, largura(w3)); addLarg(largCall, pos, b, largura(wc));
        }
      }
    }
    const media = (o, reserva) => { const out = new Float32Array(N); for (let i = 0; i < N; i++) out[i] = o.n[i] > 0 ? o.o[i] / o.n[i] : reserva[i]; return out; };
    // Reserva de ordenação quando a classe nunca apareceu: equity contra range aleatório.
    const eqRand = eqTodas(UM);
    const topo10 = topo(eqRand, 0.10, null);
    const eqTop = eqTodas(topo10);
    const out = {
      RFI: media(acc.RFI, eqRand), PUSH: media(acc.PUSH, eqRand),
      TRES: media(acc.TRES, eqTop), CALL: media(acc.CALL, eqRand),
      // 4bet: dado quase inexistente — mistura o pouco que há com equity vs top 10%.
      Q: (() => { const d = media(acc.Q, eqTop); const o = new Float32Array(N); for (let i = 0; i < N; i++) o[i] = 0.5 * d[i] + 0.5 * eqTop[i]; return o; })(),
      CONT: {}, LARG: {}, LARG3B: {}, LARGCALL: {}
    };
    for (const t of Object.keys(cont)) out.CONT[t] = media(cont[t], eqRand);
    // Força no RFI: equity contra os 25% de cima da ordem de open (o tipo de range que continua
    // contra um open). A ordem de RFI sozinha satura no topo — AA, KK e AKs abrem em todo spot.
    out.EQ_ABRE = eqTodas(topo(out.RFI, 0.25, null));
    const fechaLarg = (tab) => { const o = {}; for (const k of Object.keys(tab)) { const bs = tab[k]; const g = bs.reduce((s, x) => s + x.s, 0) / Math.max(1, bs.reduce((s, x) => s + x.n, 0)); o[k] = bs.map(x => x.n ? x.s / x.n : g); } return o; };
    out.LARG = fechaLarg(larg); out.LARG3B = fechaLarg(larg3b); out.LARGCALL = fechaLarg(largCall);
    return out;
  }

  // Sem DB indexado (app abriu offline): ordenações por equity e larguras de referência.
  function apr() {
    if (APR) return APR;
    APR = aprender();
    return APR;
  }

  // ---------------------------------------------------------------- modelo de continuação
  // Fatores ajustados contra 229 nós vs open do DB (27/09/2026). Não são "realização de equity"
  // pura: absorvem também quem ainda fala atrás e a dinâmica de 3bet — por isso UTG1 (6 atrás)
  // continua bem menos que o BTN com a mesma equity.
  const F_POS = { UTG: 0.60, UTG1: 0.59, LJ: 0.61, HJ: 0.69, CO: 0.69, BTN: 0.73, SB: 0.59, BB: 0.63 };
  const F_STACK = [1.06, 1.02, 0.98, 0.98, 0.98];
  const F_TIPO = { par: 1.12, suited: 1.10, offBroad: 1.0, offLixo: 0.88 };
  // Pote de 4bet/5bet sem all-in e sem dado nenhum no DB: segue o topo por equity contra o range
  // do vilão. Pot odds aqui mentem (o preço é ótimo, mas o solver larga os blefes do 3bet): quem
  // 3betou segue ~45% do range vs 4bet; frio contra 4bet/5bet, só o topo absoluto.
  const LARG_VS_4BET = 0.45;
  const LARG_FRIO_VS_4BET = 0.025;
  const LARG_FRIO_VS_5BET = 0.02;

  // Continue por classe: 'ALLIN' = pot odds puras; 'FIT' = pot odds × fator calibrado;
  // 'LARGURA' = top da ordenação aprendida; 'FIXA' = top `larguraFixa` da chegada por equity.
  function continuaModelo(tipo, eqs, req, pos, S, chegada, tipoNo, larguraFixa) {
    const out = new Float32Array(N);
    if (tipo === 'FIXA') return topo(eqs, larguraFixa, chegada);
    if (tipo === 'LARGURA') {
      const A = apr();
      const ordT = A.CONT[tipoNo];
      const lt = A.LARG[tipoNo];
      if (ordT && lt) {
        const sc = new Float32Array(N);
        for (let i = 0; i < N; i++) sc[i] = ordT[i] + eqs[i] * 1e-3;
        return topo(sc, lt[banda(S)], chegada);
      }
      tipo = 'FIT';
    }
    for (let i = 0; i < N; i++) {
      const f = tipo === 'FIT' ? (F_POS[pos] || 0.65) * F_STACK[banda(S)] * F_TIPO[TIPO[i]] : 1;
      out[i] = eqs[i] * f >= req ? 1 : 0;
    }
    return out;
  }

  // ---------------------------------------------------------------- ranges por papel
  const ehAntes = (a, b) => ORDEM.indexOf(a) < ORDEM.indexOf(b);
  const entre = (a, b) => ORDEM.filter(p => ORDEM.indexOf(p) > ORDEM.indexOf(a) && ORDEM.indexOf(p) < ORDEM.indexOf(b));
  const depois = (a) => ORDEM.slice(ORDEM.indexOf(a) + 1);

  function tamanhoOpen(pos, S) {
    if (pos === 'SB') return S <= 15 ? 2.5 : S <= 40 ? 3 : 3.5;
    return S <= 40 ? 2 : S <= 70 ? 2.1 : 2.3;
  }
  function catOpen(openerPos) { return openerPos === 'SB' ? 'SB - Curto' : 'Open - Padrão'; }
  const CATS_OPEN = ['Open - Padrão', 'Open - Alto', 'Open - Muito Alto', 'Min-Open'];

  function combosEstudados(reg) {
    if (!reg || !reg.tem) return 0;
    let t = 0;
    for (let i = 0; i < N; i++) if (reg.tem[i]) t += COMBOS[i];
    return t;
  }

  function rangeRFI(pos, S, acoes) {
    const r = lerNo(chave('Unopened', pos, '-', '0', ''), S);
    if (r) {
      const w = freq(r, acoes);
      const cEst = combosEstudados(r);
      const l = largura(w);
      if (l > 0 && (cEst < 400 || l >= 0.015)) return { w, fonte: fonteTxt(r) };
      // Ação fora da árvore (ex.: recreativo dá min-raise a 10bb onde o solver joga 100% push/fold, ou limpa SB 0%):
      if (acoes.length === 1 && acoes[0] === A_RAISE) {
        const wVpip = freq(r, [A_RAISE, A_ALLIN, A_LIMP]);
        if (largura(wVpip) >= 0.03) return { w: wVpip, fonte: fonteTxt(r) + ' (vpip fora da árvore)' };
      } else if (acoes.length === 1 && acoes[0] === A_LIMP) {
        return { w: rangeLimperRecreativo().w, fonte: 'modelo (limp fora da árvore)' };
      }
      if (l > 0) return { w, fonte: fonteTxt(r) };
    }
    // Offline ou 0% na árvore: largura de referência por posição (RFI do DB em 40bb) na ordem aprendida.
    const REF = { UTG: 0.18, UTG1: 0.20, LJ: 0.24, HJ: 0.29, CO: 0.38, BTN: 0.52, SB: 0.40 };
    return { w: topo(apr().RFI, REF[pos] || 0.25, null), fonte: 'modelo' };
  }

  // Ajusta o range de quem abriu não-allin quando o sizing denuncia força (ex.: open 3.5x–6x no micro-stakes).
  function rangeAbridor(pos, S, bet, betCat) {
    const base = rangeRFI(pos, S, [A_RAISE]);
    const lBase = largura(base.w);
    if (lBase < 0.08) return base;
    const padrao = tamanhoOpen(pos, S);
    const ehOpenGrande = (pos !== 'SB' && pos !== 'BB'
      && ((bet != null && bet >= 3.0 && bet >= padrao * 1.35) || betCat === 'Open - Alto' || betCat === 'Open - Muito Alto'))
      || (pos === 'SB' && bet != null && bet >= Math.max(4.2, padrao * 1.35));
    if (!ehOpenGrande) return base;
    const excess = (bet != null && bet > 0) ? (bet / padrao) : (betCat === 'Open - Muito Alto' ? 2.1 : 1.55);
    const fator = Math.max(0.42, Math.min(0.80, Math.pow(1.15 / Math.max(1.2, excess), 0.72)));
    const largAlvo = Math.max(0.08, lBase * fator);
    const frac = Math.min(1, largAlvo / lBase);
    if (frac >= 0.96) return base;
    return { w: mult(topo(apr().RFI, frac, base.w), base.w), fonte: base.fonte + ' (open alto)' };
  }

  // Shove de quem abre: o all-in do RFI no stack; se o solver não shova nesse stack (ele dá
  // min-raise), o push do stack menor mais perto que ainda tem shove >= 5%. Medido nos nós vs
  // all-in do DB: esse proxy erra 0,8–3% dos combos, contra 1,2–4% de usar o range de open.
  function rangeShove(pos, S) {
    const m = NOS.get(chave('Unopened', pos, '-', '0', ''));
    if (m) {
      const r = lerNo(chave('Unopened', pos, '-', '0', ''), S);
      const w = freq(r, [A_ALLIN]);
      if (largura(w) >= 0.01) return { w, fonte: fonteTxt(r) };
      const abaixo = m._st.filter(s => s <= S).reverse();
      for (const s of abaixo) {
        const w2 = freq(lerNo(chave('Unopened', pos, '-', '0', ''), s), [A_ALLIN]);
        if (largura(w2) >= 0.05) return { w: w2, fonte: `push ${s}bb` };
      }
    }
    return { w: topo(apr().PUSH, 0.12, null), fonte: 'modelo' };
  }

  // Iso-shove: o all-in do Vilão por cima de limp, do nó vs_Limp dele contra o primeiro limper (com o nº de limpers).
  // Não é o open-shove: a 17bb o RFI do CO shova só o miolo (os premiums dão min-raise), e o solver isola o limp
  // com os premiums. Medido nos 3 nós do estudo com o limper marcado (UTG1 limpa, CO shova 17bb; BTN, SB e BB):
  // contra o iso-shove o solver para de pagar entre 44% e 47% de equity, colado no preço do pote com o 1bb do
  // limper (44-45%); contra o open-shove a fronteira do BTN ficaria em 62%. Limper sem cadeira (ou sem nó): a média
  // do Vilão contra os limpers estudados que cabem antes dele; nada estudado, o open-shove.
  function rangeIsoShove(vil, limpers, S) {
    const n = String(limpers.length);
    const doNo = (L) => {
      const r = buscarNo('vs_Limp', vil, L, [n, '1'], ['N/A'], S);
      const w = r ? freq(r, [A_ALLIN]) : null;
      return w && largura(w) >= 0.005 ? { w, fonte: `${fonteTxt(r)} (iso sobre o limp do ${L})` } : null;
    };
    const marcado = limpers.find(Boolean);
    const exato = marcado ? doNo(marcado) : null;
    if (exato) return exato;
    const itens = ORDEM.filter(p => ehAntes(p, vil)).map(L => [L, doNo(L)]).filter(x => x[1]);
    if (!itens.length) return rangeShove(vil, S);
    const w = new Float32Array(N);
    for (const [, it] of itens) for (let i = 0; i < N; i++) w[i] += it.w[i] / itens.length;
    return { w, fonte: `solver (iso sobre limp, média ${itens.map(x => x[0]).join('/')})` };
  }

  // 3bet de `pos` contra o open de `opener`. Se o solver joga 0% 3-bet nesse nó, cai no modelo para não zerar o range.
  function range3bet(pos, opener, S) {
    const r = buscarNo('vs_Raise', pos, opener, ['1'], [catOpen(opener), ...CATS_OPEN], S);
    if (r) {
      const w = freq(r, [A_RAISE, A_ALLIN]);
      const l = largura(w);
      if (l > 0 && (combosEstudados(r) < 400 || l >= 0.012)) return { w, fonte: fonteTxt(r) };
    }
    const lt = apr().LARG3B[pos];
    return { w: topo(apr().TRES, Math.max(0.045, lt ? lt[banda(S)] : 0.08), null), fonte: r ? 'modelo (3-bet fora da árvore)' : 'modelo' };
  }
  // Cold-call de `pos` contra o open de `opener`. Se o solver joga 3-bet/fold (0% call ou trap < 2% só AA),
  // usa o modelo de cold-call recreativo para nunca devolver range vazio nem 100% AA no pós-flop!
  function rangeFlat(pos, opener, S) {
    const r = buscarNo('vs_Raise', pos, opener, ['1'], [catOpen(opener), ...CATS_OPEN], S);
    if (r) {
      const w = freq(r, [A_CALL]);
      const l = largura(w);
      if (l > 0 && (combosEstudados(r) < 400 || l >= 0.022)) return { w, fonte: fonteTxt(r) };
    }
    const lt = apr().LARGCALL[pos];
    const largMin = pos === 'BB' ? 0.18 : (pos === 'BTN' || pos === 'CO' ? 0.11 : 0.09);
    return { w: topo(apr().CALL, Math.max(largMin, lt ? lt[banda(S)] : 0.09), null), fonte: r ? 'modelo (flat fora da árvore)' : 'modelo' };
  }
  // Média do range de um papel entre as posições candidatas (quem 3betou/pagou no meio da mesa
  // não tem posição informada na UI).
  function mediaPosicoes(posicoes, fn) {
    const itens = posicoes.map(fn).filter(Boolean);
    if (!itens.length) return null;
    const w = new Float32Array(N);
    for (const it of itens) for (let i = 0; i < N; i++) w[i] += it.w[i] / itens.length;
    const solver = itens.filter(x => x.fonte !== 'modelo').length;
    return { w, fonte: !solver ? 'modelo' : posicoes.length === 1 ? 'solver (' + posicoes[0] + ')' : 'solver (média ' + posicoes.join('/') + ')' };
  }

  // Limper que não é o SB: o GTO não limpa fora do SB, então o range é de jogador recreativo —
  // largo e passivo, sem boa parte dos premiums (esses costumam abrir). Faixa 3–45% da ordem de
  // RFI com cauda até 55%; os 3% de cima entram a 30% (limp-trap existe, mas é minoria).
  function rangeLimperRecreativo() {
    const ord = apr().RFI;
    const idx = [...Array(N).keys()].sort((a, b) => ord[b] - ord[a]);
    const w = new Float32Array(N);
    let acc = 0;
    for (const i of idx) {
      const p = (acc + COMBOS[i] / 2) / 1326;
      acc += COMBOS[i];
      w[i] = p <= 0.03 ? 0.3 : p <= 0.45 ? 1 : p <= 0.55 ? (0.55 - p) / 0.10 : 0;
    }
    return { w, fonte: 'modelo (recreativo)' };
  }

  // Quem paga um shove com gente ainda pra falar atrás paga apertado: nos nós vs all-in do DB o
  // cold call fica em 5–11% das mãos, bem abaixo das pot odds cruas. Exigir 50% de equity contra
  // o range do shove reproduz essa faixa.
  function callerDeShove(wShove) {
    return { w: continuaModelo('ALLIN', eqTodas(wShove), 0.5, null, 20, null), fonte: 'modelo (call vs shove)' };
  }

  // Quem pagou o 3-bet frio (o seu open e o 3-bet na frente dele): o call do nó de raise e 3-bet dele no banco (Vilão =
  // o 3-bettor, a regra de 14/10/2026), no tamanho do 3-bet; sem a cadeira, a média das cadeiras depois do 3-bettor.
  // Sem o nó, as mãos com 50% contra o 3-bet (o callerDeShove): nos 11 nós de raise e 3-bet all-in do estudo
  // (26/10/2026) dá 98,5% dos combos iguais ao call do solver. Fora do all-in o solver não paga 3-bet frio (0% nesses
  // nós): quem pagou ali saiu da árvore, e o mesmo corte serve de range.
  function callerDo3Bet(cads, vil, S, qtd, cat, jam, w3) {
    const cats = jam ? ['All-in Total'] : [...new Set([cat, 'Médio', 'Alto', 'Baixo'].filter(c => c && c !== 'All-in Total'))];
    const r = cads.length ? mediaPosicoes(cads, p => {
      const x = buscarNo('vs_Raise_and_3Bet', p, vil, [String(Math.max(2, qtd)), '2'], cats, S);
      const w = x ? freq(x, jam ? [A_CALL, A_ALLIN] : [A_CALL]) : null;
      return w && largura(w) > 0 ? { w, fonte: fonteTxt(x) } : null;
    }) : null;
    return r || { w: callerDeShove(w3).w, fonte: jam ? 'modelo (call vs shove)' : 'modelo (call do 3-bet)' };
  }

  function fonteTxt(r) {
    if (!r) return 'modelo';
    if (r.fonte === 'exato') return 'solver';
    if (r.fonte === 'interp') return `solver ${r.s1}–${r.s2}bb`;
    return `solver ${r.s1}bb`;
  }

  // Largura por stack pros papéis sem dado nenhum (4bet frio, 5bet): referência de solver MTT.
  const LARG_4BET_REL = [0.30, 0.22, 0.15, 0.11, 0.08];   // fração do range de open que 4beta
  const LARG_4BET_FRIO = [0.06, 0.05, 0.04, 0.035, 0.028]; // cold 4bet, fração de todas as mãos
  const LARG_5BET = [0.035, 0.03, 0.025, 0.02, 0.018];

  // ---------------------------------------------------------------- montagem do spot
  // ctx: { acao, heroPos, vilaoPos, qtd, stack, betVilao, heroBet, betCat, cartas:[c1,c2], callers }
  // heroBet = Minha Bet (o seu open/3bet já no pote, em vs_3Bet/vs_4Bet); sem ela, tamanho de mesa.
  // callers = cadeiras de quem mais está no pote (os Villains marcados na grade): o caller sai do range
  // da cadeira dele; sem a cadeira, da média das cadeiras possíveis (CALLER '?').
  // Devolve o spot com os vilões (papel, posição, range), a chegada do hero no nó, o nó do hero
  // no DB (se houver) e o modelo de continuação a usar quando não houver.
  function montarSpot(ctx) {
    const acao = ctx.acao || 'Unopened';
    const hero = ctx.heroPos, vil = ctx.vilaoPos && ctx.vilaoPos !== '-' ? ctx.vilaoPos : null;
    const S = Math.max(1, Number(ctx.stack) || 30);
    const qtd = Math.max(0, parseInt(ctx.qtd, 10) || 0);
    const bet = Number(ctx.betVilao) > 0 ? Number(ctx.betVilao) : null;
    // All-in pelo tamanho (cobre o seu stack) ou pela categoria All-in Total que a Mira pôs: quem empurrou tinha menos
    // que você (10bb contra os seus 20), a aposta é menor que o seu stack e mesmo assim é all-in.
    const allinBet = bet != null && (bet >= S * 0.95 || ctx.betCat === 'All-in Total');
    // O range de quem foi all-in é o do stack dele, não o seu: o push de quem tem 10bb é bem mais largo que o de 20bb.
    // Com a aposta igual ao seu stack (o vs All-in à mão) dá o S de sempre.
    const Sv = allinBet || acao === 'vs_All-in' ? Math.min(S, bet || S) : S;
    const heroBet = Number(ctx.heroBet) > 0 ? Number(ctx.heroBet) : null;
    const sp = { acao, hero, vil, S, qtd, bet, allin: allinBet, viloes: [], chegada: UM, chegadaFonte: null, noHero: null, modelo: 'FIT', tipoNo: acao, heroIn: BLIND[hero] || 0 };
    const add = (papel, pos, r, extra) => sp.viloes.push(Object.assign({ papel, pos, w: r.w, fonte: r.fonte, largura: largura(r.w) }, extra || {}));
    const qtdStr = String(Math.max(1, qtd));
    const callers = (ctx.callers || []).filter(p => ORDEM.includes(p) && p !== hero && p !== vil);

    switch (acao) {
      case 'Unopened': {
        sp.noHero = lerNo(chave('Unopened', hero, '-', '0', ''), S);
        sp.modelo = null;
        break;
      }
      case 'vs_Raise': {
        if (!vil) return null;
        if (vil === 'BB') {
          // Raise do BB = isolamento do seu limp de SB: o seu range é o de limp.
          const r = buscarNo('vs_Limp', 'BB', 'SB', ['1'], ['N/A'], S);
          add('ISOLADOR', 'BB', r ? { w: freq(r, [A_RAISE, A_ALLIN]), fonte: fonteTxt(r) } : range3bet('BB', 'SB', S));
          const lr = rangeRFI('SB', S, [A_LIMP]);
          sp.chegada = lr.w; sp.chegadaFonte = 'seu limp';
          sp.heroIn = 1;
        } else if (allinBet) {
          add('SHOVE', vil, rangeShove(vil, Sv));
          sp.modelo = 'ALLIN';
        } else {
          add('ABRIDOR', vil, rangeAbridor(vil, S, bet, ctx.betCat));
        }
        sp.noHero = ctx.betCat ? buscarNo('vs_Raise', hero, vil, ['1'], [ctx.betCat], S) : null;
        if (!allinBet) sp.modelo = 'FIT';
        break;
      }
      case 'vs_All-in': {
        if (!vil) return null;
        if (ehAntes(vil, hero)) {
          // Quem mais está no pote limpou antes do shove ou pagou o shove (ViloesMao.papeisNoAllin). O limper pôs
          // 1bb e ainda fala depois de você: fica fora da sua equity (não pagou nada) e o shove é iso sobre o limp.
          const papeis = viloesMao().papeisNoAllin(hero, vil, qtd, callers);
          add('SHOVE', vil, papeis.limpers.length ? rangeIsoShove(vil, papeis.limpers, Sv) : rangeShove(vil, Sv));
          // Quem já pagou o shove antes do hero: call vs shove do meio da mesa.
          for (const cad of papeis.callers) {
            const r = mediaPosicoes(cad ? [cad] : entre(vil, hero), p => {
              const x = buscarNo('vs_All-in', p, vil, ['1'], ['All-in Total'], Sv);
              return x ? { w: freq(x, [A_CALL, A_ALLIN]), fonte: fonteTxt(x) } : null;
            });
            add('CALLER', cad || '?', r || callerDeShove(sp.viloes[0].w));
          }
          for (const cad of papeis.limpers) add('LIMPER', cad || '?', rangeLimperRecreativo(), { aindaFala: true });
        } else {
          // Re-shove sobre o SEU open: o all-in do 3bet dele (ou o 3bet inteiro, no raso).
          const x = buscarNo('vs_Raise', vil, hero, ['1'], [catOpen(hero), ...CATS_OPEN], Sv);
          let r = x ? { w: freq(x, [A_ALLIN]), fonte: fonteTxt(x) } : null;
          if (!r || largura(r.w) < 0.01) r = range3bet(vil, hero, Sv);
          add('RESHOVE', vil, r);
          for (let k = 1; k < qtd; k++) add('CALLER', callers[k - 1] || '?', callerDeShove(r.w));
          const op = rangeRFI(hero, S, [A_RAISE]);
          sp.chegada = op.w; sp.chegadaFonte = 'seu open';
          sp.heroIn = tamanhoOpen(hero, S);
        }
        sp.noHero = buscarNo('vs_All-in', hero, vil, [qtdStr, '1'], ['All-in Total'], S);
        sp.modelo = 'ALLIN';
        break;
      }
      case 'vs_3Bet': {
        if (!vil) return null;
        // Quem mais está no pote (ViloesMao.papeisNo3Bet): quem pagou o 3-bet está na mão com o call dele; o flat do seu
        // open ainda fala depois de você e fica fora da sua equity, como o limper do open all-in. Com o flat, o 3-bet é
        // squeeze: o nó vs_Squeeze do Vilão contra o seu open (open + os flats), senão o 3-bet heads-up dele.
        // Você PAGOU o open de `abr` e o 3-bet veio de trás (20/11/2026): é o squeeze do Vilão em cima do open dele com
        // você no pote (o vs_Squeeze do Vilão contra esse open), você chega com o seu call, e quem pagou o open junto
        // ainda fala depois de você ou já pagou o squeeze. Quem abriu largou (o open dele fica no pote) ou está nos callers.
        const abr = ctx.abridor && ORDEM.includes(ctx.abridor) && ctx.abridor !== vil && ehAntes(ctx.abridor, hero) ? ctx.abridor : null;
        const abriu = abr || hero;
        const papeis = viloesMao().papeisNo3Bet(hero, vil, qtd, callers);
        const noPoteDoSq = abr ? 2 + callers.filter(p => ehAntes(abr, p) && ehAntes(p, vil)).length : 1 + papeis.abertos.length;
        const sq = noPoteDoSq >= 2 ? buscarNo('vs_Squeeze', vil, abriu, [String(noPoteDoSq), '2'], [catOpen(abriu), ...CATS_OPEN], S) : null;
        sp.noSqueeze = sq;
        sp.abridor = abr;
        const r3 = sq ? { w: freq(sq, [A_RAISE, A_ALLIN]), fonte: fonteTxt(sq) + ' (squeeze)' } : range3bet(vil, abriu, S);
        if (allinBet) {
          const x = sq || buscarNo('vs_Raise', vil, abriu, ['1'], [catOpen(abriu), ...CATS_OPEN], Sv);
          const j = x ? freq(x, [A_ALLIN]) : null;
          add('3BET', vil, j && largura(j) >= 0.01 ? { w: j, fonte: fonteTxt(x) + (sq ? ' (squeeze)' : '') } : r3, { jam: true });
        } else {
          add('3BET', vil, r3);
        }
        for (const cad of papeis.pagaram) {
          const cads = cad ? [cad] : depois(vil).filter(p => p !== hero && !callers.includes(p));
          add('CALLER', cad || '?', callerDo3Bet(cads, vil, S, qtd, ctx.betCat, allinBet, sp.viloes[0].w));
        }
        for (const cad of papeis.abertos) {
          add('CALLER', cad || '?', mediaPosicoes(cad ? [cad] : entre(hero, vil), p => rangeFlat(p, abriu, S)), { aindaFala: true });
        }
        const op = abr ? rangeFlat(hero, abr, S) : rangeRFI(hero, S, [A_RAISE]);
        sp.chegada = op.w; sp.chegadaFonte = abr ? 'seu call' : 'seu open';
        sp.heroIn = heroBet || tamanhoOpen(abriu, S);
        sp.noHero = ctx.betCat ? buscarNo('vs_3Bet', hero, vil, [qtdStr, '1'], [ctx.betCat], S) : null;
        sp.modelo = (allinBet || (bet && bet >= 0.45 * S)) ? 'ALLIN' : 'LARGURA';
        break;
      }
      case 'vs_4Bet': {
        if (!vil) return null;
        // Vilão abriu, hero deu 3bet, vilão 4betou.
        const aberto = rangeRFI(vil, S, [A_RAISE]);
        const x = buscarNo('vs_3Bet', vil, hero, ['1'], ['Baixo', 'Médio', 'Alto', 'All-in Total'], S);
        const r4 = x ? { w: freq(x, [A_RAISE, A_ALLIN]), fonte: fonteTxt(x) }
                     : { w: topo(apr().Q, LARG_4BET_REL[banda(S)], aberto.w), fonte: 'modelo' };
        add('4BET', vil, r4);
        const meu3 = range3bet(hero, vil, S);
        sp.chegada = meu3.w; sp.chegadaFonte = 'seu 3bet';
        sp.heroIn = heroBet || (bet || 2.1 * 7) / 2.1;
        sp.modelo = (allinBet || (bet && bet >= 0.45 * S)) ? 'ALLIN' : 'FIXA';
        sp.larguraFixa = LARG_VS_4BET;
        break;
      }
      case 'vs_5Bet': {
        if (!vil) return null;
        // Hero deu 4-bet e vilão voltou 5-bet: range ultra-polarizado no topo (KK+, AKs ~1.8%..3.5%).
        const x5 = buscarNo('vs_4Bet', vil, hero, ['1'], ['Baixo', 'Médio', 'Alto', 'All-in Total'], S);
        const w5Db = x5 ? freq(x5, [A_RAISE, A_ALLIN]) : null;
        const r5 = (w5Db && largura(w5Db) >= 0.004)
          ? { w: w5Db, fonte: fonteTxt(x5) }
          : { w: topo(apr().Q, LARG_5BET[banda(S)], null), fonte: 'modelo (5-bet)' };
        add('5BET', vil, r5, { jam: allinBet || !!(bet && bet >= 0.42 * S) });
        sp.chegada = topo(apr().Q, LARG_4BET_FRIO[banda(S)], null);
        sp.chegadaFonte = 'seu 4bet';
        sp.heroIn = heroBet || Math.max(8, (bet || 22) / 2.3);
        sp.noHero = ctx.betCat ? buscarNo('vs_5Bet', hero, vil, ['1'], [ctx.betCat, 'All-in Total'], S) : null;
        sp.modelo = (allinBet || (bet && bet >= 0.40 * S)) ? 'ALLIN' : 'FIXA';
        sp.larguraFixa = LARG_FRIO_VS_5BET;
        break;
      }
      case 'vs_Limp': {
        if (!vil) return null;
        const n = Math.max(1, qtd);
        if (vil === 'SB' && hero === 'BB') add('LIMPER', 'SB', rangeRFI('SB', S, [A_LIMP]));
        else add('LIMPER', vil, rangeLimperRecreativo());
        for (let k = 1; k < n; k++) add('LIMPER', callers[k - 1] || '?', rangeLimperRecreativo());
        sp.noHero = buscarNo('vs_Limp', hero, vil, [String(n)], ['N/A'], S);
        sp.modelo = 'LARGURA';
        // BB contra limp nunca folda (checa de graça): tudo continua.
        if (hero === 'BB') sp.modelo = 'TUDO';
        break;
      }
      case 'Squeeze_Opp': {
        if (!vil) return null;
        add('ABRIDOR', vil, rangeAbridor(vil, S, bet, ctx.betCat));
        const cands = entre(vil, hero);
        const antesDoHero = ORDEM[Math.max(0, ORDEM.indexOf(hero) - 1)];
        for (let k = 1; k < Math.max(2, qtd); k++) {
          const cad = callers[k - 1] || null;
          add('CALLER', cad || '?', mediaPosicoes(cad ? [cad] : cands.length ? cands : [antesDoHero], p => rangeFlat(p, vil, S)));
        }
        sp.noHero = ctx.betCat ? buscarNo('vs_Squeeze', hero, vil, [String(Math.max(2, qtd))], [ctx.betCat], S) : null;
        sp.tipoNo = 'vs_Squeeze';
        sp.modelo = allinBet ? 'ALLIN' : 'LARGURA';
        break;
      }
      case 'vs_Raise_and_3Bet': {
        if (!vil) return null;
        // O Vilão é o 3-bettor (regra do Lucas, 14/10/2026) e o open veio do primeiro Villains antes dele;
        // sem ele marcado, a média de quem pode ter aberto.
        const abr = abridorDe(callers, vil);
        const cands = ORDEM.filter(p => ehAntes(p, vil));
        const r3 = mediaPosicoes(abr ? [abr] : cands.length ? cands : ['UTG'], p => range3bet(vil, p, allinBet ? Sv : S));
        add('3BET', vil, r3, { jam: allinBet });
        // O abridor ainda fala depois do hero: parte forte do open (o que segue vs 3bet).
        const aberto = abr ? rangeRFI(abr, S, [A_RAISE]) : mediaPosicoes(cands.length ? cands : ['UTG'], p => rangeRFI(p, S, [A_RAISE]));
        add('ABRIDOR', abr || '?', { w: topo(apr().Q, 0.35, aberto.w), fonte: 'modelo (open que segue vs 3bet)' }, { aindaFala: true });
        sp.noHero = ctx.betCat ? buscarNo('vs_Raise_and_3Bet', hero, vil, [String(Math.max(2, qtd))], [ctx.betCat], S) : null;
        sp.modelo = (allinBet || (bet && bet >= 0.45 * S)) ? 'ALLIN' : 'LARGURA';
        break;
      }
      case 'vs_Raise_and_4Bet':
      case 'vs_Raise_and_5Bet': {
        if (!vil) return null;
        const tab = acao === 'vs_Raise_and_4Bet' ? LARG_4BET_FRIO : LARG_5BET;
        add(acao === 'vs_Raise_and_4Bet' ? '4BET' : '5BET', vil, { w: topo(apr().Q, tab[banda(S)], null), fonte: 'modelo' }, { jam: allinBet });
        sp.modelo = (allinBet || (bet && bet >= 0.45 * S)) ? 'ALLIN' : 'FIXA';
        sp.larguraFixa = acao === 'vs_Raise_and_4Bet' ? LARG_FRIO_VS_4BET : LARG_FRIO_VS_5BET;
        break;
      }
      default:
        return null;
    }
    return sp;
  }

  // ---------------------------------------------------------------- pote e pot odds do hero
  // Mesmas suposições do pot-engine.js; o index.html passa o pote dele quando tem (fonte única
  // do que aparece na tela), aqui é só a reserva pros testes e pro EV.
  function poteSpot(sp, ctx) {
    if (ctx && ctx.pote && isFinite(ctx.pote.pot)) return { pot: Number(ctx.pote.pot), paraPagar: Number(ctx.pote.paraPagar) || 0 };
    let pot = ANTE + 1.5, pagar = 0;
    const bet = sp.bet;
    switch (sp.acao) {
      case 'vs_Raise': case 'Squeeze_Opp': {
        const b = bet || 2;
        const n = sp.acao === 'Squeeze_Opp' ? Math.max(2, sp.qtd) : 1;
        pot += n * b - (BLIND[sp.vil] || 0);
        pagar = b - (BLIND[sp.hero] || 0);
        break;
      }
      case 'vs_All-in': {
        const b = Math.min(bet || sp.S, sp.S);
        // Limper deixou 1bb; quem pagou, o shove.
        const outros = sp.viloes.slice(1).reduce((s, v) => s + (v.papel === 'LIMPER' ? 1 : b), 0);
        pot += b - (BLIND[sp.vil] || 0) + outros + (ehAntes(sp.vil, sp.hero) ? 0 : sp.heroIn - (BLIND[sp.hero] || 0));
        pagar = b - (ehAntes(sp.vil, sp.hero) ? (BLIND[sp.hero] || 0) : sp.heroIn);
        break;
      }
      case 'vs_3Bet': case 'vs_4Bet': case 'vs_5Bet': {
        const b = Math.min(bet || sp.heroIn * 3.5, sp.S);
        pot += b + sp.heroIn - (BLIND[sp.vil] || 0) - (BLIND[sp.hero] || 0);
        // vs 3-bet com mais gente: quem pagou o 3-bet pôs o 3-bet; o flat do seu open, o open.
        for (const v of sp.viloes.slice(1)) pot += (v.aindaFala ? sp.heroIn : b) - (BLIND[v.pos] || 0);
        // Squeeze em cima do seu call: quem abriu e largou deixou o open (o que você pagou) no pote.
        if (sp.abridor && !sp.viloes.some(v => v.pos === sp.abridor)) pot += sp.heroIn - (BLIND[sp.abridor] || 0);
        pagar = b - sp.heroIn;
        break;
      }
      case 'vs_Raise_and_3Bet': case 'vs_Raise_and_4Bet': case 'vs_Raise_and_5Bet': {
        const b = Math.min(bet || 7, sp.S);
        pot += b + 2 - (BLIND[sp.vil] || 0);
        pagar = b - (BLIND[sp.hero] || 0);
        break;
      }
      case 'vs_Limp': pot += Math.max(1, sp.qtd); pagar = 0; break;
      default: break;
    }
    return { pot, paraPagar: Math.max(0, Math.min(pagar, sp.S - (BLIND[sp.hero] || 0))) };
  }

  // ---------------------------------------------------------------- força
  const TIER_LABELS = { 1: 'ROCKET', 2: 'MONSTRO', 3: 'PREMIUM', 4: 'FORTE', 5: 'SÓLIDA', 6: 'JOGÁVEL', 7: 'MARGINAL', 8: 'LIXO' };
  // Cortes de r = percentil / largura do continue: o topo do range é estreito de propósito.
  const CORTES_R = [0.06, 0.15, 0.28, 0.45, 0.65, 1.0];
  // Enfrentando ação, o rótulo de cima exige equity de verdade contra o range do vilão: 99 é o
  // topo da defesa do BB vs BTN, mas contra o open do BTN é 63% — MONSTRO, não ROCKET.
  function capPorEquity(eq) {
    if (!isFinite(eq)) return 1;
    if (eq >= 0.65) return 1;
    if (eq >= 0.58) return 2;
    if (eq >= 0.53) return 3;
    if (eq >= 0.49) return 4;
    return 5;
  }
  // Piso absoluto do topo: em spot estreito (4bet frio, 2% continua) KK é a 2ª melhor mão do
  // baralho — a régua relativa sozinha a jogaria pra FORTE.
  const CORTES_ABS = [0.01, 0.025, 0.05, 0.10];

  // BB contra limp checa de graça: a régua de força ali é a região de iso-raise, não o continue.
  const ehBBvsLimp = (sp) => sp.acao === 'vs_Limp' && sp.hero === 'BB';

  // Score de força por classe: primeiro o quanto a mão continua no nó (dado do solver ou
  // modelo), depois a força — assim o blefe de 3bet (A5s) conta como "joga" mas fica embaixo
  // dentro do range, e a mão que o solver folda nunca passa de uma que ele joga.
  // Equity contra todos os vilões que já estão na mão. Em all-in multiway a mão precisa bater
  // TODOS: produto das equities contra cada range (independência). Subestima um pouco quem ganha
  // "pegando" (par baixo vira set e bate os dois), mas é o que separa call de fold certo — a
  // equity heads-up contra o shover mandava pagar 90% das mãos onde o solver paga 5%.
  function vilaoesNaMao(sp) { return sp.viloes.filter(v => !v.aindaFala); }
  function eqConjuntaTodas(sp) {
    const vs = vilaoesNaMao(sp);
    if (!vs.length) return null;
    const out = eqTodas(vs[0].w);
    if (sp.modelo === 'ALLIN') for (let k = 1; k < vs.length; k++) { const e = eqTodas(vs[k].w); for (let i = 0; i < N; i++) out[i] *= e[i]; }
    return out;
  }
  function eqConjuntaHero(sp, heroIdx, compat) {
    const vs = vilaoesNaMao(sp);
    if (!vs.length) return NaN;
    let e = eqClasse(heroIdx, vs[0].w, compat);
    if (sp.modelo === 'ALLIN') for (let k = 1; k < vs.length; k++) e *= eqClasse(heroIdx, vs[k].w, compat);
    return e;
  }

  function avaliarForca(sp, pote, heroIdx, compat) {
    const prim = sp.viloes[0] || null;
    const eqs = prim ? eqConjuntaTodas(sp) : null;
    const allin = sp.modelo === 'ALLIN';
    // Força: no RFI, equity contra um range que continua vs open; enfrentando ação, equity contra
    // o vilão × jogabilidade (em all-in a jogabilidade não existe: equity pura).
    const m = new Float32Array(N);
    if (sp.acao === 'Unopened') { const e = apr().EQ_ABRE; for (let i = 0; i < N; i++) m[i] = e[i]; }
    else for (let i = 0; i < N; i++) m[i] = (eqs[i] || 0) * (allin ? 1 : F_TIPO[TIPO[i]]);

    const req = pote.paraPagar > 0 ? pote.paraPagar / (pote.pot + pote.paraPagar) : 0;
    let cont, agg = null, fonte;
    if (sp.acao === 'Unopened' && !sp.noHero) {
      const r = rangeRFI(sp.hero, sp.S, [A_RAISE, A_ALLIN, A_LIMP]);
      cont = r.w; fonte = r.fonte;
    } else if (sp.noHero) {
      cont = new Float32Array(N); agg = new Float32Array(N);
      const r = sp.noHero;
      for (let i = 0; i < N; i++) {
        if (!r.tem[i]) continue;
        cont[i] = 1 - r.f[i * 5 + A_FOLD];
        agg[i] = r.f[i * 5 + A_RAISE] + r.f[i * 5 + A_ALLIN];
      }
      fonte = fonteTxt(r);
    } else if (sp.modelo === 'TUDO') {
      cont = UM; fonte = 'checa de graça';
    } else {
      cont = continuaModelo(sp.modelo, eqs, req, sp.hero, sp.S, sp.chegada, sp.tipoNo, sp.larguraFixa);
      fonte = 'modelo';
    }
    // Régua do rótulo: o continue do nó; no BB vs limp, a região de iso (dado ou top 30% por força).
    const regua = ehBBvsLimp(sp) ? (agg || topo(m, 0.30, null)) : cont;

    const score = new Float32Array(N);
    for (let i = 0; i < N; i++) score[i] = 2 * regua[i] + m[i];
    let tot = 0, acima = 0, c = 0;
    for (let i = 0; i < N; i++) {
      const w = sp.chegada[i] * COMBOS[i];
      if (!(w > 0)) continue;
      tot += w; c += w * regua[i];
      if (score[i] > score[heroIdx]) acima += w;
    }
    const wHero = sp.chegada[heroIdx] * COMBOS[heroIdx];
    const p = tot > 0 ? (acima + wHero / 2) / tot : 1;
    const cFrac = tot > 0 ? c / tot : 0;
    let tier;
    if (!(cFrac > 0)) tier = 8;
    else {
      const r = p / cFrac;
      tier = 7;
      for (let k = 0; k < CORTES_R.length; k++) if (r <= CORTES_R[k]) { tier = k + 1; break; }
      if (tier === 7 && p > cFrac + Math.max(0.03, 0.25 * cFrac)) tier = 8;
    }
    if (regua[heroIdx] >= 0.5) for (let k = 0; k < CORTES_ABS.length; k++) if (p <= CORTES_ABS[k]) { tier = Math.min(tier, k + 1); break; }

    // Cap de rótulo pela equity heads-up contra o vilão principal (a régua de "à frente"); o call
    // de all-in multiway já apertou pelo continue acima.
    const eqHero = prim ? eqClasse(heroIdx, prim.w, compat) : NaN;
    const eqDecisao = prim ? eqConjuntaHero(sp, heroIdx, compat) : NaN;
    if (sp.acao !== 'Unopened' && !ehBBvsLimp(sp) && tier <= 5) tier = Math.max(tier, capPorEquity(eqHero));
    // A mão que o solver joga sempre não pode sair como MARGINAL/LIXO por causa do percentil
    // (no BB vs limp "joga" é a iso — checar de graça não conta).
    if (regua[heroIdx] >= 0.9 && tier > 6) tier = 6;
    // All-in a menos de 4pp do preço é fold marginal, não lixo.
    if (allin && tier === 8 && isFinite(eqDecisao) && eqDecisao >= req - 0.04) tier = 7;
    // BB vs limp nunca é lixo: fora da iso, checa.
    if (ehBBvsLimp(sp) && tier === 8) tier = 7;

    let regiao;
    if (tier >= 8) regiao = 'FORA';
    else if (tier === 7) regiao = ehBBvsLimp(sp) ? 'CHECA' : 'MARGINAL';
    else if (agg ? (agg[heroIdx] >= 0.5 && tier <= 4) : tier <= 2) regiao = 'VALOR';
    else regiao = ehBBvsLimp(sp) && regua[heroIdx] < 0.5 ? 'CHECA' : 'CONTINUA';

    return {
      tier, label: TIER_LABELS[tier], percentil: p, continua: cFrac, contMao: cont[heroIdx],
      aggMao: agg ? agg[heroIdx] : null, regiao, fonte, eqVilao: eqHero,
      foraDaChegada: !(sp.chegada[heroIdx] > 0), reguaIso: ehBBvsLimp(sp)
    };
  }

  // ---------------------------------------------------------------- fold equity e EV
  // Oponentes que precisam foldar pra agressão do hero, na ordem em que respondem: primeiro quem
  // ainda não falou (atrás do hero), depois quem já pôs dinheiro (abridor, callers, limpers).
  function oponentesDaAgressao(sp) {
    // Enfrentando 3bet/4bet/re-shove, todo mundo já falou: só os vilões respondem.
    const ninguemAtras = sp.acao === 'vs_3Bet' || sp.acao === 'vs_4Bet' || (sp.acao === 'vs_All-in' && !ehAntes(sp.vil, sp.hero));
    const atras = ninguemAtras ? [] : depois(sp.hero).filter(p => !sp.viloes.some(v => v.pos === p));
    const ops = atras.map(p => ({ papel: 'ATRAS', pos: p, w: UM, investido: BLIND[p] || 0 }));
    for (const v of sp.viloes) {
      let investido = sp.bet || 2;
      if (v.papel === 'LIMPER') investido = 1;
      if (v.papel === 'ABRIDOR' && v.aindaFala) investido = 2;
      if (v.papel === 'CALLER' && v.aindaFala) investido = sp.heroIn; // o flat do seu open no vs 3-bet
      ops.push({ papel: v.papel, pos: v.pos, w: v.w, investido: Math.min(investido, sp.S), aindaFala: !!v.aindaFala });
    }
    return ops;
  }

  // Range do hero pra essa agressão (o que o oponente enfrenta).
  function rangeAgressaoHero(sp, jam) {
    const S = sp.S;
    if (sp.acao === 'Unopened') {
      if (jam) return rangeShove(sp.hero, S).w;
      return rangeRFI(sp.hero, S, [A_RAISE]).w;
    }
    if (sp.noHero) {
      const w = freq(sp.noHero, jam ? [A_ALLIN] : [A_RAISE, A_ALLIN]);
      if (largura(w, sp.chegada) >= 0.005) return mult(w, sp.chegada);
      const w2 = freq(sp.noHero, [A_RAISE, A_ALLIN]);
      if (largura(w2, sp.chegada) >= 0.005) return mult(w2, sp.chegada);
    }
    // Sem dado: o topo da chegada pela ordem de 3bet/4bet (valor + blefe com blocker).
    const ord = (sp.acao === 'vs_3Bet' || sp.acao === 'vs_4Bet' || sp.acao.startsWith('vs_Raise_and')) ? apr().Q : apr().TRES;
    const frac = sp.acao === 'vs_Limp' ? 0.2 : sp.acao === 'Unopened' ? 0.2 : 0.1;
    return topo(ord, frac, sp.chegada);
  }

  // Probabilidade de continuar por classe do oponente contra a agressão do hero.
  function continuaOponente(sp, op, hRange, nivel, jam, pot1) {
    const S = sp.S;
    const call = Math.max(0, Math.min(nivel, S) - op.investido);
    const req = call / (pot1 + call);
    // Dado do solver: o oponente enfrentando o SEU open/shove sem ação na frente.
    if (sp.acao === 'Unopened' && op.papel === 'ATRAS') {
      const r = jam
        ? buscarNo('vs_All-in', op.pos, sp.hero, ['1'], ['All-in Total'], S)
        : buscarNo('vs_Raise', op.pos, sp.hero, ['1'], [catOpen(sp.hero), ...CATS_OPEN], S);
      if (r) { const f = freq(r, [A_FOLD]); const o = new Float32Array(N); for (let i = 0; i < N; i++) o[i] = r.tem[i] ? 1 - f[i] : 0; return { cont: o, fonte: fonteTxt(r) }; }
    }
    const eqs = eqTodas(hRange);
    if (jam) return { cont: continuaModelo('ALLIN', eqs, req, op.pos, S, op.w), fonte: 'pot odds' };
    if (op.papel === 'ATRAS' && sp.acao !== 'Unopened') {
      // Frio contra open + raise: só o topo continua (4bet frio / call de set-mine fundo).
      return { cont: topo(apr().Q, S > 60 ? 0.035 : 0.025, null), fonte: 'modelo' };
    }
    if (sp.acao === 'Unopened') return { cont: continuaModelo('FIT', eqs, req, op.pos, S, op.w), fonte: 'modelo' };
    // Quem já investiu, enfrentando 3bet/squeeze/4bet/iso do hero: ordenação aprendida vs 3bet,
    // com a fração que segue por papel. Abridor vs 3bet usa a largura medida no DB (~55–65%);
    // vs squeeze aperta (callers atrás dele); 3bettor vs 4bet segue ~40% (solver MTT: folda
    // 55–65% do 3bet); limper recreativo paga iso com ~45%; caller capado, ~20%.
    const lt = apr().LARG['vs_3Bet'];
    const vs3 = lt ? lt[banda(S)] : 0.6;
    let frac;
    if (op.papel === 'LIMPER') frac = 0.45;
    else if (op.papel === 'CALLER') frac = 0.2;
    else if (op.papel === '3BET' || op.papel === '4BET') frac = 0.4;
    else if (op.papel === 'ABRIDOR' && op.aindaFala) frac = 0.5;
    else if (op.papel === 'ABRIDOR' && sp.acao === 'Squeeze_Opp') frac = 0.85 * vs3;
    else if (op.papel === 'ISOLADOR') frac = 0.5;
    else frac = vs3;
    const ord = apr().CONT['vs_3Bet'] || apr().Q;
    const sc = new Float32Array(N);
    for (let i = 0; i < N; i++) sc[i] = ord[i] + eqs[i] * 1e-3;
    return { cont: topo(sc, frac, op.w), fonte: 'modelo' };
  }

  // FE de uma agressão do hero até `nivel` BB (raise-to). jam = all-in. Devolve { fe, breakeven,
  // ev (só jam), eqPago, porOponente:[{pos, papel, fold, fonte}] }. Blockers: a prob. de fold de
  // cada oponente usa só os combos dele compatíveis com as cartas reais do hero.
  function foldEquity(sp, pote, heroIdx, compat, nivel, jam) {
    const S = sp.S;
    const hRange = rangeAgressaoHero(sp, jam);
    const risco = Math.max(0, Math.min(nivel, S) - sp.heroIn);
    const pot1 = pote.pot + risco;
    const ops = oponentesDaAgressao(sp);
    let pTodos = 1, ev = 0, eqPagoNum = 0, eqPagoDen = 0;
    const porOponente = [];
    // Range de quem continua, misturado pela chance de cada oponente ser o que continua (Radar).
    const contAgregado = new Float32Array(N);
    for (const op of ops) {
      const { cont, fonte } = continuaOponente(sp, op, hRange, nivel, jam, pot1);
      let wf = 0, wt = 0;
      const contW = new Float32Array(N);
      for (let x = 0; x < N; x++) {
        const a = op.w[x] * compat[x];
        if (!(a > 0)) continue;
        wt += a; wf += a * (1 - cont[x]);
        contW[x] = op.w[x] * cont[x];
      }
      const pFold = wt > 0 ? wf / wt : 1;
      const pPrimeiro = pTodos * (1 - pFold);
      if (pPrimeiro > 0 && largura(contW) > 0) {
        const eq = eqClasse(heroIdx, contW, compat);
        eqPagoNum += pPrimeiro * eq; eqPagoDen += pPrimeiro;
        let massa = 0;
        for (let x = 0; x < N; x++) massa += contW[x] * compat[x];
        if (massa > 0) for (let x = 0; x < N; x++) contAgregado[x] += pPrimeiro * contW[x] / massa;
        if (jam) {
          const call = Math.max(0, S - op.investido);
          ev += pPrimeiro * (eq * (pote.pot + risco + call) - risco);
        }
      }
      pTodos *= pFold;
      porOponente.push({ pos: op.pos, papel: op.papel, fold: pFold, fonte });
    }
    if (jam) ev += pTodos * pote.pot;
    return {
      fe: pTodos,
      breakeven: risco / (risco + pote.pot),
      ev: jam ? ev : null,
      eqPago: eqPagoDen > 0 ? eqPagoNum / eqPagoDen : NaN,
      porOponente, nivel: Math.min(nivel, S), jam, contAgregado
    };
  }

  // Agressão padrão do nó (quando o painel não mostrou uma): tamanho da mesa do solver.
  function agressaoPadrao(sp, forca) {
    const S = sp.S;
    const b = sp.bet || 2;
    let nivel, jam = false;
    switch (sp.acao) {
      case 'Unopened': {
        nivel = tamanhoOpen(sp.hero, S);
        // O solver decide shove x min-raise mão a mão no raso: segue o dado quando existe.
        const i = forca ? forca.heroIdx : -1;
        jam = sp.noHero && i >= 0 ? sp.noHero.f[i * 5 + A_ALLIN] > sp.noHero.f[i * 5 + A_RAISE] : S <= 12;
        break;
      }
      case 'vs_Limp': nivel = (sp.hero === 'BB' ? 3 : 4) + Math.max(1, sp.qtd); jam = S <= 15; break;
      case 'vs_Raise': nivel = b * (sp.hero === 'SB' || sp.hero === 'BB' ? 4.2 : 3.5); jam = S <= 25; break;
      case 'Squeeze_Opp': nivel = b * 4 + b * Math.max(1, sp.qtd - 1); jam = S <= 30; break;
      case 'vs_3Bet': nivel = b * 2.2; jam = S <= 45; break;
      case 'vs_Raise_and_3Bet': nivel = b * 2.3; jam = S <= 50; break;
      default: return null;
    }
    if (jam || nivel >= S * 0.6) return { nivel: S, jam: true };
    return { nivel, jam: false };
  }

  // ---------------------------------------------------------------- grupos (radar pré-flop)
  function familia(code) {
    const r1 = code[0], r2 = code[1], par = code.length === 2, s = code[2] === 's';
    const v1 = RV[r1], v2 = RV[r2];
    if (par) return v1 >= 12 ? 'QQ+' : v1 >= 10 ? 'JJ–TT' : v1 >= 7 ? '99–77' : '66–22';
    if (r1 === 'A') return r2 === 'K' ? 'AK' : r2 === 'Q' ? 'AQ' : (r2 === 'J' || r2 === 'T') ? 'AJ–AT' : (s ? 'Ax suited' : 'Ax offsuit');
    if (r1 === 'K') return r2 === 'Q' ? 'KQ' : (r2 === 'J' || r2 === 'T') ? 'KJ–KT' : (s ? 'Kx suited' : 'Kx offsuit');
    if (v1 >= 10 && v2 >= 10) return s ? 'Broadway suited' : 'Broadway offsuit';
    if (s) return (v1 - v2) <= 2 ? 'Conectores suited' : 'Suited fracas';
    return (v1 - v2) <= 1 ? 'Conectores offsuit' : 'Lixo offsuit';
  }
  // Quebra do range de cada vilão na mão por família: fatia do range e a sua equity contra cada uma. ws = um range ou a
  // lista deles. Multiway (até 26/10/2026 o radar lia só o primeiro: o BB que pagou o all-in do SB sumia) a fatia é a
  // chance de pelo menos um ter a família, a régua do radar pós-flop, e a equity é a média entre eles pela fatia.
  // teDomina = chance de algum ter mão que te domina (as Ameaças); domina = chance de você dominar todos (Targets).
  // Par no grupo do seu par sai sozinho: com 88, o 99 te bate (81%) e o 77 perde (19%), e a média do 99–77 (60%) punha o
  // 99 do BB que pagou o all-in entre os Targets.
  function familiaContra(code, heroCode) {
    const f = familia(code);
    return code.length === 2 && heroCode.length === 2 && familia(heroCode) === f ? code : f;
  }
  function gruposVsRange(heroIdx, ws, compat) {
    const por = new Map(), fatiasDe = [];
    for (const w of Array.isArray(ws) ? ws : [ws]) {
      const g = new Map();
      let tot = 0;
      for (let j = 0; j < N; j++) {
        const m = (w[j] > 0 ? w[j] : 0) * compat[j];
        if (!(m > 0)) continue;
        const f = familiaContra(CLASSES[j], CLASSES[heroIdx]);
        const it = g.get(f) || { peso: 0, eqNum: 0 };
        it.peso += m; it.eqNum += m * EQ[heroIdx * N + j] / 10000;
        g.set(f, it); tot += m;
      }
      if (!(tot > 0)) continue;
      const fat = new Map();
      for (const [nome, x] of g) {
        const fatia = x.peso / tot;
        fat.set(nome, fatia);
        const it = por.get(nome) || { nome, semNinguem: 1, soma: 0, eqNum: 0 };
        it.semNinguem *= 1 - fatia; it.soma += fatia; it.eqNum += fatia * x.eqNum / x.peso;
        por.set(nome, it);
      }
      fatiasDe.push(fat);
    }
    const lista = [...por.values()].map(x => ({ nome: x.nome, fatia: 1 - x.semNinguem, eq: x.eqNum / x.soma }));
    const porFatia = (a, b) => b.fatia - a.fatia;
    const ameacas = lista.filter(x => x.eq < 0.45).sort(porFatia), alvos = lista.filter(x => x.eq > 0.55).sort(porFatia);
    const flips = lista.filter(x => x.eq >= 0.45 && x.eq <= 0.55);
    const doVilao = (fat, grupo) => grupo.reduce((s, x) => s + (fat.get(x.nome) || 0), 0);
    const algum = (grupo) => 1 - fatiasDe.reduce((p, fat) => p * (1 - doVilao(fat, grupo)), 1);
    return {
      ameacas, alvos, flips: algum(flips), teDomina: algum(ameacas),
      domina: fatiasDe.length ? fatiasDe.reduce((p, fat) => p * doVilao(fat, alvos), 1) : 0
    };
  }

  // Combos pesados de um range (pro Monte Carlo multiway do index.html), sem as cartas mortas.
  const SUITS = ['♠', '♥', '♣', '♦'];
  function combosDoRange(w, mortas) {
    const dead = new Set((mortas || []).filter(Boolean).map(cartaInt));
    const out = [];
    for (let j = 0; j < N; j++) {
      if (!(w[j] > 0)) continue;
      for (const [a, b] of COMBOS_INT[j]) {
        if (dead.has(a) || dead.has(b)) continue;
        out.push({ cards: [{ val: a >> 2, suit: SUITS[a & 3] }, { val: b >> 2, suit: SUITS[b & 3] }], weight: w[j] });
      }
    }
    return out;
  }

  // As mãos mais pesadas dos ranges dos vilões na mão que te batem (a sua equity contra a classe abaixo de 45%, a
  // régua das Ameaças), sem as cartas mortas: o painel de cartas do pré-flop. f = fatia do range sem as mortas.
  // Uma entrada por mão (AA, AKs): os naipes de uma classe são a mesma leitura (até 25/10/2026 a linha saía com
  // os oito naipes de AA e KK). As cartas desenhadas são de um combo vivo da classe; combos = quantos sobram vivos.
  // Multiway a mão fica com a maior fatia entre os vilões e pos diz de quem é (como o teBatem do pós-flop).
  function combosQueBatem(an, cartas, max = 8) {
    const vs = an && an.spot ? vilaoesNaMao(an.spot) : [];
    if (!vs.length || an.heroIdx == null) return [];
    const dead = new Set((cartas || []).filter(Boolean).map(cartaInt));
    const porMao = new Map();
    for (const v of vs) {
      const bate = [];
      let tot = 0;
      for (let j = 0; j < N; j++) {
        if (!(v.w[j] > 0)) continue;
        let vivos = 0, rep = null;
        for (const [a, b] of COMBOS_INT[j]) {
          if (dead.has(a) || dead.has(b)) continue;
          vivos++;
          if (!rep) rep = [a, b];
        }
        tot += v.w[j] * vivos;
        if (vivos && EQ[an.heroIdx * N + j] / 10000 < 0.45) bate.push({ j, w: v.w[j] * vivos, vivos, rep });
      }
      if (!(tot > 0)) continue;
      for (const x of bate) {
        const f = x.w / tot, atual = porMao.get(x.j);
        if (atual && atual.f >= f) continue;
        porMao.set(x.j, { mao: CLASSES[x.j], cards: x.rep.map(c => ({ val: c >> 2, suit: SUITS[c & 3] })), combos: x.vivos, nome: familia(CLASSES[x.j]), f, pos: v.pos });
      }
    }
    return [...porMao.values()].sort((x, y) => y.f - x.f).slice(0, max);
  }

  // ---------------------------------------------------------------- API
  // Análise completa do spot pré-flop pra mão do hero. ctx.acaoHeroi (opcional): { nivel, jam }
  // da agressão que o painel exibiu; sem ela, usa a agressão padrão do nó.
  function analisar(ctx) {
    if (!ctx || !ctx.cartas || !ctx.cartas[0] || !ctx.cartas[1] || !ctx.heroPos || ctx.heroPos === '-') return null;
    const sp = montarSpot(ctx);
    if (!sp) return null;
    // Simula o miss do DB (a REDE só roda quando o nó não existe): força pelo modelo.
    if (ctx.ignorarNoHero && sp.acao !== 'Unopened') sp.noHero = null;
    const mao = classeDe(ctx.cartas[0], ctx.cartas[1]);
    const heroIdx = IDX.get(mao);
    const compat = compatHero(ctx.cartas);
    const pote = poteSpot(sp, ctx);
    const forca = avaliarForca(sp, pote, heroIdx, compat);
    forca.heroIdx = heroIdx;

    const prim = sp.viloes[0] || null;
    const multi = vilaoesNaMao(sp).length >= 2;
    let equity = null, grupos = null;
    if (prim) {
      // Multiway: a equity exata sai do Monte Carlo do index.html; aqui vai a estimativa (HU
      // contra o principal, ou o produto no all-in) pra tela não ficar vazia até ele chegar.
      const hu = eqClasse(heroIdx, prim.w, compat);
      const valor = multi && sp.modelo === 'ALLIN' ? eqConjuntaHero(sp, heroIdx, compat) : hu;
      equity = { valor, hu, exata: !multi, vs: prim, multi };
      grupos = gruposVsRange(heroIdx, multi ? vilaoesNaMao(sp).map(v => v.w) : prim.w, compat);
    }

    let fe = null;
    const ag = ctx.acaoHeroi && ctx.acaoHeroi.nivel > 0 ? ctx.acaoHeroi : agressaoPadrao(sp, forca);
    if (ag && !contraAllin(sp) && sp.acao !== 'vs_5Bet' && sp.acao !== 'vs_Raise_and_4Bet' && sp.acao !== 'vs_Raise_and_5Bet') {
      const jam = !!ag.jam || ag.nivel >= sp.S * 0.95;
      fe = foldEquity(sp, pote, heroIdx, compat, jam ? sp.S : ag.nivel, jam);
    }
    // RFI: a equity relevante é a de quando pagam o seu open, não contra mão aleatória.
    if (sp.acao === 'Unopened' && fe && isFinite(fe.eqPago)) {
      equity = { valor: fe.eqPago, exata: true, vs: null, multi: false, quandoPago: true };
      grupos = gruposVsRange(heroIdx, fe.contAgregado, compat);
    }

    const an = { mao, heroIdx, compat, spot: sp, pote, forca, equity, grupos, fe, veredito: null };
    an.veredito = calcularVeredito(an);
    return an;
  }

  // Veredito por pot odds enfrentando aposta (call vs fold). All-in: equity pura. Defesa vs open:
  // equity × fator de continuação calibrado. Nós de largura aprendida (3bet, squeeze...) não têm
  // fator medido — mostra equity e preço sem cravar paga/folda.
  function calcularVeredito(an) {
    const { pote, spot: sp, equity, heroIdx } = an;
    if (!(pote.paraPagar > 0) || !equity || !isFinite(equity.valor)) return null;
    const req = pote.paraPagar / (pote.pot + pote.paraPagar);
    const allin = sp.modelo === 'ALLIN';
    const fator = allin ? 1 : sp.modelo === 'FIT' ? (F_POS[sp.hero] || 0.65) * F_STACK[banda(sp.S)] * F_TIPO[TIPO[heroIdx]] : null;
    const eqR = fator != null ? equity.valor * fator : null;
    return {
      req, allin, eq: equity.valor, eqRealizada: allin ? null : eqR, paga: eqR != null ? eqR >= req : null,
      evCall: allin ? equity.valor * (pote.pot + pote.paraPagar) - pote.paraPagar : null
    };
  }

  // ---------------------------------------------------------------- chegada ao flop
  // Com que range cada vilão (e você) chega ao flop, pelo nó do pré e pelo que você fez nele. É a base
  // do range pós-flop: range-postflop.js estreita daqui rua a rua pela ação de cada um.
  //   ctx: o de analisar() + heroModo ('agride' | 'passa') + naMao: posições dos vilões que seguiram
  //        para o flop (as que você marcou; vazio = o vilão do nó, ou o BB contra o seu open)
  // → { viloes: [{ pos, papel, w, fonte }], heroi: { w, fonte } | null } ou null (nó sem flop)
  const CATS_VS_3BET = ['Baixo', 'Médio', 'Alto', 'All-in Total'];
  const CATS_VS_SQUEEZE = ['Squeeze - Médio', 'Squeeze - Alto', 'Squeeze - Baixo', 'All-in Total'];

  // Parte "pagou" de quem seguiu contra o seu raise. Nó dele no banco (CALL) sobre o range com que ele
  // chegou; sem nó, o topo da ordem de quem continua contra 3-bet, tirando a ponta que re-aumenta.
  function _pagou(no, chegada, frac, S) {
    // Nunca empresta um range de stack curto (ex.: 15bb) para um pote deep (ex.: 75bb):
    // a 15bb o solver shova AA/KK/QQ/AK/AQ/TT pré-flop e deixa o call cheio de suited lixo,
    // inflando falsamente a equidade do herói no pós-flop (regressão #72 JJ em A-K-T!).
    const foraRegime = no && no.fonte === 'vizinho' && S > 0 && no.s1 > 0
      && Math.max(S / no.s1, no.s1 / S) > 2.0;
    if (no && !foraRegime) {
      const c = freq(no, [A_CALL]);
      if (largura(c, chegada) >= 0.002) return { w: mult(c, chegada), fonte: fonteTxt(no) };
    }
    const ord = apr().CONT['vs_3Bet'] || apr().Q;
    const segue = topo(ord, frac, chegada);
    const reaumenta = topo(ord, frac * 0.2, chegada);
    const w = new Float32Array(N);
    for (let i = 0; i < N; i++) w[i] = chegada[i] * Math.max(0, segue[i] - 0.7 * reaumenta[i]);
    return { w, fonte: 'modelo (paga o raise)' };
  }

  function rangesNoFlop(ctx) {
    const sp = montarSpot(ctx);
    if (!sp || sp.acao === 'vs_All-in') return null;
    const S = sp.S, hero = sp.hero, vil = sp.vil;
    const agride = ctx.heroModo === 'agride';
    const naMao = (ctx.naMao || []).filter(p => p && p !== hero && ORDEM.includes(p));
    const out = { viloes: [], heroi: null };
    const add = (pos, papel, r) => { if (r && largura(r.w) > 0) out.viloes.push({ pos, papel, w: r.w, fonte: r.fonte }); };
    // Quem do nó está na mão: o vilão principal sempre; posições extras pelo que você marcou.
    const posicoes = naMao.length ? naMao : [vil || 'BB'];
    const doNo = (pos) => sp.viloes.find(v => v.pos === pos) || null;
    const papelNo = sp.viloes.length ? sp.viloes[0].papel : null;

    switch (sp.acao) {
      case 'Unopened': {
        if (agride) {
          // Seu open pago: o call de cada um contra o seu open (nó dele no banco).
          for (const p of posicoes) add(p, 'CALLER', rangeFlat(p, hero, S));
          out.heroi = rangeRFI(hero, S, [A_RAISE]);
        } else {
          // Seu limp: o BB checa tudo o que não isola; quem mais entrou, limp recreativo.
          for (const p of posicoes) {
            if (p === 'BB') {
              const r = buscarNo('vs_Limp', 'BB', hero, ['1'], ['N/A'], S);
              const w = new Float32Array(N).fill(1);
              if (r) for (let i = 0; i < N; i++) if (r.tem[i]) w[i] = Math.max(0, 1 - r.f[i * 5 + A_RAISE] - r.f[i * 5 + A_ALLIN]);
              add(p, 'CHECK', { w, fonte: r ? fonteTxt(r) + ' (check)' : 'modelo (check)' });
            } else add(p, 'LIMPER', rangeLimperRecreativo());
          }
          out.heroi = rangeRFI(hero, S, [A_LIMP]);
        }
        break;
      }
      case 'vs_Raise':
      case 'Squeeze_Opp':
      case 'vs_Limp': {
        for (const p of posicoes) {
          const v = doNo(p);
          let base;
          if (v) base = { w: v.w, fonte: v.fonte };
          else if (sp.acao === 'vs_Limp') base = p === 'BB' ? { w: new Float32Array(N).fill(1), fonte: 'checa' } : rangeLimperRecreativo();
          else base = rangeFlat(p, vil, S); // caller entre o abridor e você, ou overcall atrás
          const papel = v ? v.papel : (sp.acao === 'vs_Limp' ? 'LIMPER' : 'CALLER');
          if (!agride) { add(p, papel, base); continue; }
          // Você agrediu (3-bet, squeeze, iso) e ele pagou. O squeeze: o nó de quem abriu contra squeeze (vs_3Bet com
          // o flat no pote, família Squeeze), senão o 3-bet heads-up dele.
          if (p === vil && sp.acao !== 'vs_Limp') {
            const no = (sp.acao === 'Squeeze_Opp' ? buscarNo('vs_3Bet', vil, hero, [String(Math.max(2, sp.qtd)), '2'], CATS_VS_SQUEEZE, S) : null)
              || buscarNo('vs_3Bet', vil, hero, ['1'], CATS_VS_3BET, S);
            add(p, papel, _pagou(no, base.w, 0.5, S));
          } else if (sp.acao === 'vs_Limp' && p === 'SB') {
            const no = buscarNo('vs_Raise', 'SB', hero, ['1'], ['Iso - Padrão', 'Iso - Médio', 'Iso - Alto', 'Min-Iso', 'Iso - Overbet'], S);
            add(p, papel, _pagou(no, base.w, 0.45, S));
          } else add(p, papel, _pagou(null, base.w, papel === 'LIMPER' ? 0.45 : 0.25, S));
        }
        out.heroi = _rangeHeroi(sp, agride);
        break;
      }
      case 'vs_3Bet':
      case 'vs_4Bet':
      case 'vs_5Bet': {
        const v = sp.viloes[0];
        if (!v) return null;
        let w = v.w;
        // 3-bet que não foi all-in (o call de shove não tem pós-flop): tira a parte de all-in do nó dele.
        const abriu = sp.abridor || hero;
        if (sp.acao === 'vs_3Bet') {
          const x = sp.noSqueeze || buscarNo('vs_Raise', vil, abriu, ['1'], [catOpen(abriu), ...CATS_OPEN], S);
          if (x) { const r = freq(x, [A_RAISE]); if (largura(r) >= 0.005) w = r; }
        }
        const base = { w, fonte: v.fonte };
        add(vil, papelNo, agride ? _pagou(null, base.w, 0.4) : base);
        // Quem já tinha pago o 3-bet chega com o call dele (montarSpot); o flat do open ainda pagou o 3-bet depois.
        for (const p of posicoes) {
          if (p === vil) continue;
          const c = doNo(p);
          if (c && !c.aindaFala) add(p, 'CALLER', agride ? _pagou(null, c.w, 0.4) : { w: c.w, fonte: c.fonte });
          else add(p, 'CALLER', _pagou(null, rangeFlat(p, abriu, S).w, 0.3));
        }
        out.heroi = _rangeHeroi(sp, agride);
        break;
      }
      case 'vs_Raise_and_3Bet':
      case 'vs_Raise_and_4Bet':
      case 'vs_Raise_and_5Bet': {
        // Agora as cadeiras são conhecidas: o Vilão é o 3-bettor (regra de 14/10/2026); quem mais foi ao flop abriu
        // (ou pagou o open) e pagou o 3-bet.
        const abr = abridorDe(ctx.callers || [], vil) || posicoes.find(p => p !== vil && ehAntes(p, vil)) || null;
        for (const p of posicoes) {
          if (p === vil) {
            const r3 = abr ? range3bet(vil, abr, S) : mediaPosicoes(ORDEM.filter(x => ehAntes(x, vil)), x => range3bet(vil, x, S)) || range3bet(vil, 'UTG', S);
            add(p, '3BET', agride ? _pagou(null, r3.w, 0.4) : r3);
          } else {
            const aberto = rangeRFI(p, S, [A_RAISE]);
            add(p, 'ABRIDOR', { w: mult(topo(apr().Q, 0.35, aberto.w), aberto.w), fonte: 'modelo (open que paga o 3-bet)' });
          }
        }
        out.heroi = _rangeHeroi(sp, agride);
        break;
      }
      default:
        return null;
    }
    return out;
  }

  // Seu range no flop: a parte do seu nó no banco que fez o que você fez (pagou ou aumentou), sobre o
  // range com que você chegou nele. Sem o nó, usa o modelo correspondente ao spot (flat, limp/complete SB,
  // check BB) para o painel "Fortes Você" nunca ficar vazio em potes limpados ou cold-calls.
  function _rangeHeroi(sp, agride) {
    if (sp.noHero) {
      const w = freq(sp.noHero, agride ? [A_RAISE] : [A_CALL]);
      if (sp.acao === 'vs_Limp' && sp.hero === 'BB' && !agride) {
        for (let i = 0; i < N; i++) w[i] = sp.noHero.tem[i] ? Math.max(0, 1 - sp.noHero.f[i * 5 + A_RAISE] - sp.noHero.f[i * 5 + A_ALLIN]) : 1;
      }
      const r = mult(w, sp.chegada);
      if (largura(r) > 0) return { w: r, fonte: fonteTxt(sp.noHero) };
    }
    if (!agride && (sp.acao === 'vs_Raise' || sp.acao === 'Squeeze_Opp') && sp.vil) return rangeFlat(sp.hero, sp.vil, sp.S);
    if (!agride && sp.acao === 'vs_Limp') {
      if (sp.hero === 'BB') return { w: new Float32Array(N).fill(1), fonte: 'checa' };
      if (sp.hero === 'SB') {
        const limpSB = rangeRFI('SB', sp.S, [A_LIMP]);
        if (largura(limpSB.w) >= 0.02) return limpSB;
      }
      return rangeLimperRecreativo();
    }
    return null;
  }

  // Equity multiway exata (Monte Carlo do index.html) substitui a estimativa e refaz o veredito.
  function atualizarEquity(an, eq) {
    if (!an || !an.equity || !isFinite(eq)) return;
    an.equity.valor = eq;
    an.equity.mc = true;
    an.veredito = calcularVeredito(an);
  }

  // Contra all-in não há fold equity: o jam é o call (o veredito já mostra o EV dele). O 3-bet all-in do vs 3-bet saía
  // "FE 0% · JAM +11BB" contra o 3-bettor só, sem o BB que tinha pago (26/10/2026).
  function contraAllin(sp) { return sp.acao === 'vs_All-in' || (sp.acao !== 'Unopened' && sp.bet != null && (sp.bet >= sp.S * 0.95 || !!sp.allin)); }

  // Fold equity da agressão que o painel exibiu ({ nivel: raise-to em BB, jam }).
  function feDaAcao(an, ag) {
    if (!an || !ag || contraAllin(an.spot)) return null;
    const jam = !!ag.jam || ag.nivel >= an.spot.S * 0.95;
    if (!jam && !(ag.nivel > an.spot.heroIn)) return null;
    return foldEquity(an.spot, an.pote, an.heroIdx, an.compat, jam ? an.spot.S : ag.nivel, jam);
  }

  global.PreflopEngine = {
    indexarDB, extrairIndice, carregarIndice, analisar, atualizarEquity, feDaAcao, combosDoRange, combosQueBatem, classeDe, normMao, TIER_LABELS,
    ordenarViloes, vilaoPlausivel, rangesNoFlop,
    indexado: () => NOS.size > 0,
    _interno: { CLASSES, IDX, COMBOS, eqClasse, eqTodas, compatHero, lerNo, montarSpot, avaliarForca, foldEquity,
      poteSpot, largura, topo, rangeRFI, rangeAbridor, rangeShove, range3bet, rangeFlat, continuaModelo, agressaoPadrao, gruposVsRange, parseChave,
      nos: () => NOS, apr }
  };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).PreflopEngine;
}
