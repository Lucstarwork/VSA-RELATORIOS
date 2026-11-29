// public/mao-board.js: força da mão e textura do board pós-flop. Roda: node tests/mao-board.mjs
// 1. Um caso por bug achado na auditoria de 13/10/2026 (classificador antigo x oráculo de força bruta).
// 2. Amostra contra o oráculo (fixtures/oraculo-mao.mjs, sem nada do app): contribuição, categoria e draws.
//    A verificação completa (1755 flops x todas as mãos, 902 mil mãos de turn, 540 mil de river) deu 0.
import { createRequire } from 'module';
import * as O from './fixtures/oraculo-mao.mjs';
const require = createRequire(import.meta.url);
const MB = require('../public/mao-board.js');

let pass = 0, fail = 0;
const eq = (nome, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) console.error(`FALHOU: ${nome}\n   esperado: ${JSON.stringify(b)}\n   obtido:   ${JSON.stringify(a)}`);
  ok ? pass++ : fail++;
};
const P = (t) => MB.parseCartas(t);
const forca = (mao, board) => MB.forca(P(mao), P(board)).rotulo;
const tex = (board) => MB.textura(P(board)).rotulo;

// ---- força: os bugs do classificador antigo
eq('river: 9 na mão repete a sequência da mesa = Board Straight', forca('9c2p', '5e6o7p8c9e'), 'Board Straight');
eq('turn: 2 de espadas com 4 espadas na mesa faz flush (não é Board Flush)', forca('2e2c', 'Ke9e7e8e'), 'Low Flush');
eq('turn: gutshot da mesa não é seu (9 repetido)', forca('2e9e', 'JeTc9pKc').includes('GS'), false);
eq('turn: OESD da mesa não é seu', forca('2e4e', '6e5c4p7o').includes('OESD'), false);
eq('river: kicker e qualificador ficam', forca('2c2p', 'AeJe5e5oTe'), 'Two Pair (Underpair-Lo + Board)');
eq('river: board full house com carta repetida na mão', forca('5o2p', 'KeKcKo5p5e'), 'Board Full House');
eq('kicker relativo: AQ em A-K-7 é top kicker', forca('AcQp', 'AeKo7p'), 'TPTK');
eq('kicker relativo: KT em K-Q-2 é GK (e tem J+A ou J+9 de runner-runner)', forca('KcTp', 'KeQo2p'), 'TPGK (BDSD)');
eq('set de cima é Top Set (não "Nut Set")', forca('7e7c', '7o4p2e'), 'Top Set');
eq('flush draw relativo: T9 de copas com A e K de copas na mesa = HFD', forca('TcTc'.slice(0, 2) + '9c', 'AcKc2p'), 'No Pair (HFD)');
eq('NFD com o A do naipe', forca('Ac5c', 'KcTc2p'), 'Ace-High (NFD)');
eq('par abaixo de todas as cartas da mesa = Underpair (colado no J = Hi)', forca('TeTc', 'KoQpJe'), 'Underpair-Hi (OESD)');
eq('par que bate a carta de baixo = 3º par pela posição (longe do Q = Lo)', forca('6e6c', 'KoQp5e'), '3rd PP-Lo');
eq('board trips com A = TK', forca('AcQe', '2e2c2o'), 'Board Trips (TK)');
eq('backdoor de sequência só com 2+ runner-runner', forca('3eAc', '2e2c2o'), 'Board Trips (TK)');
eq('rótulo não depende de SPR (sem COMMIT)', forca('AcAp', 'Ke7o2p').includes('COMMIT'), false);

// ---- kicker que joga de fato (21/10/2026): no turn/river a mesa já preenche os kickers
eq('river: A3 em A-K-J-7-2 joga A-A-K-J-7 (só A8, A9, AT, AQ passam) = TPMK', forca('Ac3p', 'AeKoJp7c2e'), 'TPMK');
eq('turn: 98 em 8-8-Q-A joga 8-8-8-A-Q (só o K passa) = Trips (GK)', forca('9o8o', '8c8eQeAp'), 'Trips (GK)');
eq('turn: K8 em 8-8-7-A é o melhor kicker', forca('Kc8c', '7e8o8eAp'), 'Trips (TK)');
eq('flop: kicker sempre joga (98 em 8-8-Q = MK)', forca('9o8o', '8c8eQe'), 'Trips (MK)');
eq('river: 43 em 9-9-5-5-K joga a mesa com o K; só o A passa = Board Two Pair (GK)', forca('4c3p', '9e9o5c5pKe'), 'Board Two Pair (GK)');
eq('river: QT em 9-2-4-K-4 (o Q joga) segue GK, e o Q♠ é o 3º bloqueador das espadas', forca('Qe10c', '9e2e4eKo4p'), 'Board Pair (GK) (3NB)');

// ---- bloqueador no turn com dois naipes de duas cartas: os dois naipes contam
eq('K♦ em 9♦7♣6♦T♣ bloqueia como o K♣', forca('KoQe', '9o7p6o10p'), '2 Overcards (K-High) (2NB) (GS)');
eq('K♣ em 9♦7♣6♦T♣ (já era 2NB)', forca('KpQe', '9o7p6o10p'), '2 Overcards (K-High) (2NB) (GS)');
eq('A de um naipe e K do outro: NFB vale mais', forca('ApKo', '9o7p6o10p'), '2 Overcards (AK) (NFB)');

// ---- textura: conexão pela sequência possível, naipes por rua
eq('K-9-8: nenhuma sequência, mas OESD possível', tex('Ke9o8p'), 'K-High Rainbow OESD');
eq('Q-T-8: J9 faz sequência = Connected', tex('QeTo8p'), 'Q-High Rainbow Connected');
eq('7-8-9: 3+ pares fazem sequência = Heavy-Conn', tex('7e8o9p'), 'Mid Rainbow Heavy-Conn');
eq('A-2-3: só a roda = Wheel', tex('Ae2o3p'), 'A-High Rainbow Wheel');
eq('A-K-Q: broadway = Connected (sem selo)', tex('AeKoQp'), 'A-High Rainbow Connected');
eq('A-8-2: Dry', tex('Ae8e2o'), 'A-High Two-Tone Dry');
eq('turn 5-6-7-8: uma carta faz sequência', tex('5e6o7p8c'), 'Mid Rainbow 4-Straight');
eq('turn: 3 do naipe = 3-Flush', tex('Ac6c9c2p'), 'A-High 3-Flush OESD');
eq('river: mesa é sequência', tex('5e6o7p8c9e'), 'Mid No-Flush Board-Straight');
eq('pareamento: K-K-5', tex('KeKo5p'), 'K-High Top-Paired Rainbow Dry');
eq('parseCartas recusa carta repetida', MB.parseCartas('KeKe5p'), null);

// ---- amostra contra o oráculo
let rng = 99;
const aleat = () => { rng = (rng * 1103515245 + 12345) & 0x7fffffff; return rng / 0x7fffffff; };
const baralho = [];
for (let r = 2; r <= 14; r++) for (let s = 0; s < 4; s++) baralho.push({ r, s });
let casos = 0, erros = 0;
for (const [n, boards] of [[3, 30], [4, 15], [5, 8]]) {
  for (let b = 0; b < boards; b++) {
    const d = baralho.slice();
    const board = [];
    for (let k = 0; k < n; k++) board.push(d.splice(Math.floor(aleat() * d.length), 1)[0]);
    for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++) {
      const hole = [d[i], d[j]];
      const r = MB.forca(hole, board);
      const h = O.melhor([...hole, ...board]);
      casos++;
      let ok = r.cat === h[0] && /^Board /.test(r.rotulo) === (!O.contribui(hole, board) && h[0] >= O.CAT.PAIR);
      if (ok && n < 5 && h[0] < O.CAT.STRAIGHT) {
        const od = O.draws(hole, board);
        const sd = od.outsSeq.length >= 2 ? 'OESD' : od.outsSeq.length === 1 ? 'GS' : '';
        ok = r.draws.outsSeq === od.outsSeq.length && !!r.draws.fd === !!od.fd && (!sd || r.rotulo.includes(sd))
          && r.draws.bdfd === od.bdfd;
      }
      if (!ok && erros++ < 3) console.error('DIVERGÊNCIA', JSON.stringify(hole), JSON.stringify(board), r.rotulo);
    }
  }
}
eq(`amostra contra o oráculo: ${casos} mãos sem divergência`, erros, 0);

// ---- kicker contra o oráculo: em mesa sem sequência nem flush possível, o tier tem de contar os ranks que te
// passam de verdade (com a carta do seu par/trinca e o kicker x, todo combo de naipe fica no mesmo par e te bate).
const cmpK = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; };
function kickersQuePassam(hole, board) {
  const v = O.melhor([...hole, ...board]), p = v[1], rb = board.map(c => c.r);
  const vis = new Set([...hole, ...board].map(c => c.r * 4 + c.s));
  const livres = (r) => [0, 1, 2, 3].map(s => ({ r, s })).filter(c => !vis.has(c.r * 4 + c.s));
  let n = 0;
  for (let x = 2; x <= 14; x++) {
    if (x === p || rb.includes(x)) continue;
    const lp = livres(p), lx = livres(x);
    let todos = lp.length > 0 && lx.length > 0;
    for (const a of lp) for (const b of lx) { const vv = O.melhor([a, b, ...board]); if (!(vv[0] === v[0] && vv[1] === p && cmpK(vv, v) > 0)) todos = false; }
    if (todos) n++;
  }
  return n;
}
let kCasos = 0, kErros = 0;
for (const [n, boards] of [[3, 25], [4, 60], [5, 60]]) {
  for (let b = 0; b < boards; b++) {
    const d = baralho.slice();
    const board = [];
    for (let k = 0; k < n; k++) board.push(d.splice(Math.floor(aleat() * d.length), 1)[0]);
    const naipeMax = Math.max(...[0, 1, 2, 3].map(s => board.filter(c => c.s === s).length));
    if (MB.textura(board).conexao !== 'Dry' || naipeMax > 2) continue;
    for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++) {
      const hole = [d[i], d[j]];
      if (hole[0].r === hole[1].r) continue;
      const m = MB.forca(hole, board).base.match(/^(TP|MP|BP)([TGMW]K)$|^Trips \(([TGMW]K)\)$/);
      if (!m) continue;
      const q = kickersQuePassam(hole, board);
      const esperado = m[1] === 'MP' || m[1] === 'BP' ? (q <= 1 ? 'GK' : q <= 3 ? 'MK' : 'WK') : (q === 0 ? 'TK' : q <= 2 ? 'GK' : q <= 4 ? 'MK' : 'WK');
      kCasos++;
      if ((m[2] || m[3]) !== esperado && kErros++ < 3) console.error('KICKER', JSON.stringify(hole), JSON.stringify(board), m[0], 'esperado', esperado);
    }
  }
}
eq(`kicker contra o oráculo: ${kCasos} mãos (flop, turn e river) sem divergência`, kErros, 0);

// ---- revisão de 22/10/2026: bloqueador de flush no turn e no river, em qualquer mão (estudo no acervo)
eq('pedido: A♣T no river de 3 paus = Board Pair (TK) (NFB) (solver: check 95%)', forca('Ap10o', '8cQp6p3o3p'), 'Board Pair (TK) (NFB)');
eq('pedido: A♠T no mesmo river = Board Pair (TK) (solver: all-in 98%)', forca('Ae10o', '8cQp6p3o3p'), 'Board Pair (TK)');
eq('river: T♣ é a 4ª de paus que falta, não bloqueia (solver: igual ao A♠T)', forca('Ae10p', '8cQp6p3o3p'), 'Board Pair (TK)');
eq('river: J♥ com A♥ e K♥ fora = 3NB (solver: check 99%)', forca('Jc8e', 'Qc5c2o6e9c'), 'J-High (3NB)');
eq('river: 8♥ é baixa demais pra bloquear', forca('Je8c', 'Qc5c2o6e9c'), 'J-High');
eq('turn: carta baixa do naipe de 2 bloqueia (K♥6♠ aposta 79%, K♥6♣ 23%)', forca('Kc6e', 'Jc4e7p8e'), 'K-High (LFB) (GS)');
eq('turn: sem carta do naipe, sem bloqueador', forca('Kc6p', 'Jc4e7p8e'), 'K-High (GS)');
eq('turn: mão feita também leva bloqueador (A♣T check 95%, outros 54%)', forca('Ap10e', '10p4o9c6p'), 'TPTK (NFB)');
eq('turn: board pair com o A do naipe (paga 84%, sem ele larga 68%)', forca('AeJc', '9c3p2e9e'), 'Board Pair (TK) (NFB)');
eq('turn com 3 do naipe: uma carta é projeto, não bloqueador', forca('Ac5o', 'Kc9c2c7e'), 'Ace-High (NFD)');
eq('relativo à mesa: com o A♠ na mesa o K♠ é o NFB', forca('KeQc', 'Ae7e2p'), 'K-High (NFB) (BDFD)');
eq('flop: mão feita sua não leva bloqueador (a carta do naipe já é BDFD)', forca('AeKc', 'KeQe2o'), 'TPTK (BDFD)');
eq('river com 4 do naipe: carta do naipe faz flush, sem bloqueador', forca('AeKc', 'Qe9e5e2eKo'), 'Nut Flush');
eq('river com 4 do naipe sem carta dele', forca('KcQc', 'Qe9e5e2eKo'), 'Top Two Pair');

// ---- revisão de 22/10/2026: par abaixo do topo pela posição no board
eq('QQ em K-9-5: 2º par de bolso colado no K', forca('QeQc', 'Ko9p5e'), '2nd PP-Hi');
eq('88 em K-9-5: 3º par de bolso colado no 9', forca('8e8c', 'Ko9p5e'), '3rd PP-Hi');
eq('33 em K-9-5: abaixo de todas, colado no 5', forca('3e3c', 'Ko9p5e'), 'Underpair-Hi');
eq('22 em K-9-6: abaixo de todas, longe do 6', forca('2e2c', 'Ko9p6e'), 'Underpair-Lo');
eq('A8 em K-8-4: 2º par com kicker acima da mesa', forca('Ae8c', 'Ko8p4e'), '2nd Pair (OK)');
eq('Q8 em K-8-4: 2º par, kicker abaixo do K', forca('Qe8c', 'Ko8p4e'), '2nd Pair');
eq('K4 em A-8-4: 3º par (o K não passa o A)', forca('Ke4c', 'Ao8p4e'), '3rd Pair');
eq('river: A2 em K-Q-J-9-2 = 5º par com kicker acima', forca('Ae2c', 'KoQpJe9c2o'), '5th Pair (OK)');
eq('board pareado: A5 em 9-9-5', forca('Ae5c', '9o9p5e'), '2nd Pair + Board Pair (OK)');
eq('board pareado: 85 em 9-9-5', forca('8e5c', '9o9p5e'), '2nd Pair + Board Pair');
eq('board pareado: 77 em 9-9-5', forca('7e7c', '9o9p5e'), 'Two Pair (2nd PP-Hi + Board)');

// Definição escrita x rótulo, por amostra (o cálculo de referência aqui é independente do mao-board.js):
//   par de bolso: posição = cartas distintas da mesa acima, Hi/Lo = distância até a de cima <= 2;
//   par da mão: posição = índice da carta pareada entre as distintas, (OK) = kicker acima da maior;
//   bloqueador: carta do naipe e quantas maiores desse naipe estão fora da mesa.
{
  const ORD = ['', '', '2nd', '3rd', '4th', '5th'];
  let casosDef = 0, errosDef = 0;
  const confere = (nome, ok, hole, board, r) => { casosDef++; if (!ok && errosDef++ < 3) console.error('DEFINIÇÃO', nome, JSON.stringify(hole), JSON.stringify(board), r.rotulo); };
  for (const [n, boards] of [[3, 25], [4, 25], [5, 25]]) {
    for (let b = 0; b < boards; b++) {
      const d = baralho.slice();
      const board = [];
      for (let k = 0; k < n; k++) board.push(d.splice(Math.floor(aleat() * d.length), 1)[0]);
      const rb = board.map(c => c.r), ub = [...new Set(rb)].sort((x, y) => y - x);
      const cont = [0, 1, 2, 3].map(s => board.filter(c => c.s === s).length);
      for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++) {
        const hole = [d[i], d[j]];
        const r = MB.forca(hole, board);
        const h = O.melhor([...hole, ...board]);
        const hr = hole.map(c => c.r).sort((x, y) => y - x);
        if (h[0] === O.CAT.PAIR && O.contribui(hole, board)) {
          let esperado = null;
          if (hr[0] === hr[1]) {
            const acima = ub.filter(x => x > hr[0]);
            if (acima.length) {
              const alt = acima[acima.length - 1] - hr[0] <= 2 ? '-Hi' : '-Lo';
              esperado = (hr[0] < ub[ub.length - 1] ? 'Underpair' : ORD[acima.length + 1] + ' PP') + alt;
            }
          } else {
            const p = hr.find(x => rb.includes(x)), k = hr.find(x => x !== p);
            if (p !== ub[0]) esperado = ORD[ub.indexOf(p) + 1] + ' Pair' + (k > ub[0] ? ' (OK)' : '');
          }
          if (esperado) confere('par', r.base.replace(/ \((NFB|2NB|3NB|LFB)\)$/, '') === esperado, hole, board, r);
        }
        // Bloqueador: só confere mão sem flush feito e sem projeto de flush.
        if (h[0] >= O.CAT.FLUSH || (n < 5 && r.draws && r.draws.fd)) continue;
        let tagEsp = '';
        const pesos = { NFB: 0, '2NB': 1, '3NB': 2, LFB: 3 };
        for (let s = 0; s < 4; s++) {
          const minhas = hole.filter(c => c.s === s);
          if (!minhas.length) continue;
          const vale = n < 5 ? cont[s] >= 2 && minhas.length + cont[s] < 4 : cont[s] >= 3;
          if (!vale) continue;
          const top = Math.max(...minhas.map(c => c.r));
          let maiores = 0;
          for (let x = top + 1; x <= 14; x++) if (!board.some(c => c.s === s && c.r === x)) maiores++;
          const t = maiores === 0 ? 'NFB' : maiores === 1 ? '2NB' : n === 3 ? '' : maiores === 2 ? '3NB' : n === 4 ? 'LFB' : '';
          if (t && (!tagEsp || pesos[t] < pesos[tagEsp])) tagEsp = t;
        }
        if (n === 3 && h[0] !== O.CAT.HIGH && O.contribui(hole, board)) tagEsp = '';
        const m = r.base.match(/\((NFB|2NB|3NB|LFB)\)$/) || r.base.match(/^(?:A-High (NFB)|K-High (2NB))$/);
        const tagObt = m ? (m[1] || m[2]) : '';
        confere('bloqueador', tagObt === tagEsp, hole, board, r);
      }
    }
  }
  eq(`definição de par e bloqueador: ${casosDef} conferências sem divergência`, errosDef, 0);
}

// Comprometido "(C)" (24/10/2026): equity da família contra o range que empilha no SPR x preço s/(1+2s) do all-in.
{
  const C = (h, b, spr, n = 1) => { const r = MB.compromisso(P(h), P(b), spr, n); return r && r.comprometido; };
  eq('set no flop: comprometido até com SPR 10', C('KeKc', 'Ko7e2c', 10), true);
  eq('TPTK no flop: comprometido com SPR 4', C('AeKo', 'Kc8e3p', 4), true);
  eq('TPTK no flop: não com SPR 8 (o vilão empilha o top 10%)', C('AeKo', 'Kc8e3p', 8), false);
  eq('TPTK multiway (2 vilões) com SPR 4: não', C('AeKo', 'Kc8e3p', 4, 2), false);
  eq('TPMK: comprometido com SPR 1,5, não com 2,5', [C('Ke9o', 'Kc8e3p', 1.5), C('Ke9o', 'Kc8e3p', 2.5)], [true, false]);
  eq('flush draw sem par: SPR 1 sim, SPR 2 não', [C('9e8e', 'Ke7e2o', 1), C('9e8e', 'Ke7e2o', 2)], [true, false]);
  eq('set no river: SPR 4 sim, SPR 8 não (o range que empilha vira sequência e flush)', [C('8e8c', 'Ke8o2c6p3e', 4), C('8e8c', 'Ke8o2c6p3e', 8)], [true, false]);
  eq('sem SPR ou sem board: nada', [MB.compromisso(P('AeKo'), P('Kc8e3p'), 0), MB.compromisso(P('AeKo'), [], 3)], [null, null]);
}

console.log(`\nmao-board: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
