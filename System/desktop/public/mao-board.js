// desktop/public/mao-board.js
// Identificação pós-flop: força da sua mão (rótulo de My_Hand_Strength) e textura do board (Board_Texture).
// Fonte única do app (painel, chave da busca, faixa de cópia), do transform.js (deriva os rótulos da coluna
// Board) e dos testes. Puro, sem DOM. Refeito em 13/10/2026 com auditoria contra um oráculo de força bruta
// (todos os 1755 flops distintos x todas as mãos, amostras de turn e river).
//
// Regras que o rótulo segue (e o porquê):
//   - Você só "tem" a mão quando a sua carta muda a mão do board: carta da mão que repete rank do board não
//     faz sequência, draw nem full house (9 na mão com 5-6-7-8-9 na mesa = Board Straight).
//   - Draw por outs reais: sequência aberta/dupla = 2+ ranks que completam usando a sua carta; gutshot = 1;
//     backdoor de sequência = 2+ pares de runner-runner (um só vale ~1,5% e não muda decisão).
//   - Backdoor sem nível (estudo de 24/10/2026): BDFD nut x alto x baixo, de 1 x 2 cartas, e BDSD por número de
//     runner-runner foram medidos e descartados. Ter o BDFD muda a ação do solver (2x o ruído dentro do nó), o nível
//     não: a equity crua que ele soma é 2,3-3,1pp em qualquer nível (300 flops), o modelo do range e a escada do app
//     ficaram iguais ou piores com o nível, e o caso do A já sai pelo Ace-High e pelo NFB do flop.
//   - Kicker e força do flush draw/flush são relativos ao board: AQ em A-K-7 tem o top kicker; T de copas com
//     A e K de copas na mesa é flush alto, não médio.
//   - O rótulo só depende das cartas (nada de SPR, posição ou COMMIT): a mesma mão no mesmo board é sempre a
//     mesma chave.
//   - Textura por eixo (carta alta, pareamento, naipes, conexão). Conexão pela sequência que o board deixa
//     fazer com duas cartas (o critério do GTO Wizard: Disconnected / OESD possible / Connected), não por gaps.
//
// Revisão de 22/10/2026 (estudo no acervo + equity exata em 1.600 boards, ver LEIA-ME 2.31.0):
//   - Par abaixo do topo pela posição no board (2nd/3rd/4th/5th = quantas cartas da mesa estão acima), não por
//     rank absoluto: o "MPP-Mid" juntava 99 em K-8-2 com 77 em A-8-2, e o "High Underpair" juntava 3º, 4º e
//     5º par no river. Par de bolso leva ainda Hi/Lo pela distância até a carta da mesa logo acima (os pares
//     do vilão nesse intervalo te batem); par com carta da mão leva (OK) quando o kicker passa a maior carta
//     da mesa. Os dois cortes explicaram mais a equity, fora da amostra, que MPP-Hi/Mid/Lo e GK/MK/WK.
//   - Bloqueador de flush no turn e no river em qualquer mão, não só sem par: no acervo, A♣T em
//     Q♣8♥6♣3♦3♣ dá check 95% e A♠T dá all-in 98%, com o mesmo "Board Pair (TK)".

(function (global) {
  'use strict';

  const CAT = { HIGH: 1, PAIR: 2, TWO_PAIR: 3, TRIPS: 4, STRAIGHT: 5, FLUSH: 6, FULL_HOUSE: 7, QUADS: 8, STRAIGHT_FLUSH: 9 };
  const NAIPES_APP = ['♠', '♥', '♣', '♦'];
  const NAIPES_PLANILHA = { e: 0, c: 1, p: 2, o: 3 };
  const RANK_TXT = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J', 10: '10' };

  // Carta do app ({ val, suit: '♠' }) ou interna ({ r, s: 0..3 }) -> { r, s }.
  function norm(c) {
    if (c == null) return null;
    if (typeof c.r === 'number') return { r: c.r, s: c.s };
    return { r: c.val, s: NAIPES_APP.indexOf(c.suit) };
  }

  // Cartas na notação da planilha ('Ke9o8e', '10c9c2p'): rank 2-9, 10/T, J Q K A; naipe e c p o.
  function parseCartas(txt) {
    const s = String(txt || '').replace(/\s+/g, '');
    const re = /(10|[2-9TJQKA])([ecpo])/gi;
    const out = [];
    let m, lido = '';
    while ((m = re.exec(s))) {
      const r = { T: 10, '10': 10, J: 11, Q: 12, K: 13, A: 14 }[m[1].toUpperCase()] || Number(m[1]);
      out.push({ r, s: NAIPES_PLANILHA[m[2].toLowerCase()] });
      lido += m[0];
    }
    if (lido.length !== s.length) return null;
    const chaves = out.map(c => c.r * 4 + c.s);
    return new Set(chaves).size === chaves.length ? out : null;
  }

  // ------------------------------------------------------------------ avaliação exata
  function seqAlta(ranks) {
    let bits = 0;
    for (const r of ranks) { bits |= 1 << r; if (r === 14) bits |= 2; }
    for (let h = 14; h >= 5; h--) if (((bits >> (h - 4)) & 31) === 31) return h;
    return 0;
  }

  function eval5(c) {
    const rs = c.map(x => x.r).sort((a, b) => b - a);
    const flush = c[1].s === c[0].s && c[2].s === c[0].s && c[3].s === c[0].s && c[4].s === c[0].s;
    const unicos = new Set(rs).size;
    const seq = unicos === 5 ? seqAlta(rs) : 0;
    const cont = new Map();
    for (const r of rs) cont.set(r, (cont.get(r) || 0) + 1);
    const g = [...cont].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    if (flush && seq) return [CAT.STRAIGHT_FLUSH, seq];
    if (g[0][1] === 4) return [CAT.QUADS, g[0][0], g[1][0]];
    if (g[0][1] === 3 && g[1][1] === 2) return [CAT.FULL_HOUSE, g[0][0], g[1][0]];
    if (flush) return [CAT.FLUSH, ...rs];
    if (seq) return [CAT.STRAIGHT, seq];
    if (g[0][1] === 3) return [CAT.TRIPS, g[0][0], ...g.slice(1).map(x => x[0])];
    if (g[0][1] === 2 && g[1][1] === 2) return [CAT.TWO_PAIR, g[0][0], g[1][0], g[2][0]];
    if (g[0][1] === 2) return [CAT.PAIR, g[0][0], ...g.slice(1).map(x => x[0])];
    return [CAT.HIGH, ...rs];
  }

  function cmp(a, b) {
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; }
    return 0;
  }

  // Melhor mão de 5 entre 5 a 7 cartas.
  function melhor(cs) {
    let best = null;
    const n = cs.length;
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++)
      for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) {
        const v = eval5([cs[a], cs[b], cs[c], cs[d], cs[e]]);
        if (!best || cmp(v, best) > 0) best = v;
      }
    return best;
  }

  // O que a mesa sozinha forma. Com menos de 5 cartas, só pelos ranks repetidos.
  function soBoard(board) {
    if (board.length >= 5) return melhor(board);
    const cont = new Map();
    for (const c of board) cont.set(c.r, (cont.get(c.r) || 0) + 1);
    const g = [...cont].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    if (g[0][1] === 4) return [CAT.QUADS, g[0][0]];
    if (g[0][1] === 3) return [CAT.TRIPS, g[0][0]];
    if (g[0][1] === 2 && g[1] && g[1][1] === 2) return [CAT.TWO_PAIR, g[0][0], g[1][0]];
    if (g[0][1] === 2) return [CAT.PAIR, g[0][0]];
    return [CAT.HIGH];
  }

  // Ranks que definem a categoria (sem kicker).
  function definidores(v) {
    switch (v[0]) {
      case CAT.PAIR: case CAT.TRIPS: case CAT.STRAIGHT: case CAT.QUADS: case CAT.STRAIGHT_FLUSH: return [v[1]];
      case CAT.TWO_PAIR: case CAT.FULL_HOUSE: return [v[1], v[2]];
      case CAT.FLUSH: return v.slice(1, 6);
      default: return [];
    }
  }

  // ------------------------------------------------------------------ peças do rótulo
  // Kicker relativo: quantos ranks de kicker ainda disponíveis (fora do board e do rank feito) batem o seu.
  // TK = nenhum (o melhor kicker possível); GK = 1-2; MK = 3-4; WK = 5+. Em K-7-2 dá o mesmo corte de antes
  // (A / Q-J / T-9 / 8-); em A-K-7 o Q passa a ser top kicker, como é.
  // A mesa já põe kickers na mão: com `vagas` lugares de kicker e pelo menos esse tanto de cartas soltas na
  // mesa (`soltas`, as que não fazem a mão, da maior pra menor), a sua carta só entra se passar a menor delas
  // que jogaria, e só bate você quem passa o kicker que joga de fato. A3 em A-K-J-7-2 joga A-A-K-J-7: A4 empata,
  // só A8+ ganha (era WK, é MK). No flop a mesa nunca enche as vagas, então nada muda lá.
  function kickerAcima(kicker, excluidos, soltas, vagas) {
    const piso = soltas && soltas.length >= vagas ? Math.max(kicker, soltas[vagas - 1]) : kicker;
    let n = 0;
    for (let r = piso + 1; r <= 14; r++) if (!excluidos.has(r)) n++;
    return n;
  }
  function tierKicker(kicker, excluidos, soltas, vagas) {
    const n = kickerAcima(kicker, excluidos, soltas, vagas);
    return n === 0 ? 'TK' : n <= 2 ? 'GK' : n <= 4 ? 'MK' : 'WK';
  }

  // Par abaixo do topo. Posição = quantas cartas da mesa estão acima (2nd = uma, 3rd = duas...).
  const ORDINAL = ['', '', '2nd', '3rd', '4th', '5th'];
  // Par de bolso: posição + distância até a carta da mesa logo acima (Hi = 1-2 ranks, Lo = 3+). 66 em K-9-5 é
  // "3rd PP-Lo" (77 e 88 do vilão te batem); 88 no mesmo board é "3rd PP-Hi". Abaixo de todas = Underpair.
  function nomeParDeBolso(p, ub) {
    const acima = ub.filter(r => r > p);
    const altura = acima[acima.length - 1] - p <= 2 ? '-Hi' : '-Lo';
    return (p < ub[ub.length - 1] ? 'Underpair' : ORDINAL[acima.length + 1] + ' PP') + altura;
  }
  // Par com uma carta da mão abaixo do top pair: posição + (OK) com o kicker acima da maior carta da mesa
  // (A8 em K-8-4 é "2nd Pair (OK)", Q8 é "2nd Pair"). Contra range apertado esse é o degrau grande de equity.
  function nomeParDaMao(p, kick, ub, sufixo) {
    return ORDINAL[ub.indexOf(p) + 1] + ' Pair' + sufixo + (kick > ub[0] ? ' (OK)' : '');
  }
  // Força de flush e de flush draw pelo naipe: quantas cartas maiores do naipe ainda estão fora.
  function tierNaipe(maiores) {
    return maiores === 0 ? 'Nut' : maiores <= 2 ? 'High' : maiores <= 4 ? 'Mid' : 'Low';
  }

  // Quantos níveis de sequência acima da sua o vilão ainda pode fazer com duas cartas (sem o rank que você
  // bloqueia por inteiro). 0 = nuts entre as sequências.
  function sequenciasAcima(alta, board, hole) {
    const rb = board.map(c => c.r);
    const visto = new Map();
    for (const c of [...board, ...hole]) visto.set(c.r, (visto.get(c.r) || 0) + 1);
    const disponivel = (r) => 4 - (visto.get(r === 1 ? 14 : r) || 0);
    let n = 0;
    for (let h = 14; h > alta; h--) {
      const precisa = [];
      for (let k = 0; k < 5; k++) { const r = h - k === 1 ? 14 : h - k; if (!rb.includes(r)) precisa.push(r); }
      if (precisa.length <= 2 && precisa.every(r => disponivel(r) > 0)) n++;
    }
    return n;
  }

  // Full house nuts: nenhum vilão faz full house maior com duas cartas.
  function fullHouseNuts(t, p, board, hole) {
    const bc = {}, hc = {};
    for (const c of board) bc[c.r] = (bc[c.r] || 0) + 1;
    for (const c of hole) hc[c.r] = (hc[c.r] || 0) + 1;
    for (let x = 14; x >= 2; x--) for (let y = 14; y >= 2; y--) {
      if (x === y || x < t || (x === t && y <= p)) continue;
      const nx = Math.max(0, 3 - (bc[x] || 0)), ny = Math.max(0, 2 - (bc[y] || 0));
      if (nx + ny > 2) continue;
      if (4 - (bc[x] || 0) - (hc[x] || 0) < nx || 4 - (bc[y] || 0) - (hc[y] || 0) < ny) continue;
      return false;
    }
    return true;
  }

  // ------------------------------------------------------------------ draws
  // Flop e turn, sem sequência ou flush feitos. Outs contados de verdade, usando a sua carta.
  function draws(hole, board) {
    const out = { fd: null, outsSeq: 0, bdfd: false, bdsd: 0 };
    const visto = new Set([...hole, ...board].map(c => c.r * 4 + c.s));
    for (let s = 0; s < 4; s++) {
      const h = hole.filter(c => c.s === s), nb = board.filter(c => c.s === s).length;
      if (h.length && h.length + nb === 4) {
        const top = Math.max(...h.map(c => c.r));
        let maiores = 0;
        for (let r = top + 1; r <= 14; r++) if (!visto.has(r * 4 + s)) maiores++;
        out.fd = { tier: tierNaipe(maiores), cartas: h.length };
      }
      if (board.length === 3 && h.length && h.length + nb === 3) out.bdfd = true;
    }
    const rh = hole.map(c => c.r), rb = board.map(c => c.r);
    const sua = (extra) => { const v = seqAlta([...rh, ...rb, ...extra]); return v > seqAlta([...rb, ...extra]) ? v : 0; };
    const ranksVivos = [];
    for (let r = 2; r <= 14; r++) {
      let vivo = false;
      for (let s = 0; s < 4; s++) if (!visto.has(r * 4 + s)) { vivo = true; break; }
      if (vivo) ranksVivos.push(r);
    }
    const outs = ranksVivos.filter(r => sua([r]));
    out.outsSeq = outs.length;
    if (board.length === 3 && !outs.length) {
      for (let i = 0; i < ranksVivos.length; i++) for (let j = i + 1; j < ranksVivos.length; j++) {
        if (sua([ranksVivos[i], ranksVivos[j]])) out.bdsd++;
      }
    }
    return out;
  }

  // Sufixo de draw do rótulo: "(NFD + OESD)", "(GS + BDFD)", "(BDFD + BDSD)".
  function textoDraws(d) {
    const partes = [];
    const sd = d.outsSeq >= 2 ? 'OESD' : d.outsSeq === 1 ? 'GS' : '';
    if (d.fd) partes.push(d.fd.tier === 'Nut' ? 'NFD' : d.fd.tier === 'High' ? 'HFD' : d.fd.tier === 'Mid' ? 'MFD' : 'LFD');
    if (sd) partes.push(sd);
    if (!d.fd && d.bdfd) partes.push('BDFD');
    if (!d.fd && !sd && d.bdsd >= 2) partes.push('BDSD');
    return partes.length ? ' (' + partes.join(' + ') + ')' : '';
  }

  // ------------------------------------------------------------------ força da mão
  function forca(holeIn, boardIn) {
    const hole = holeIn.map(norm), board = boardIn.map(norm);
    const v = melhor([...hole, ...board]);
    const b = soBoard(board);
    const contribui = v[0] !== b[0] ? v[0] > b[0] : cmp(definidores(v), definidores(b)) > 0;
    const hr = hole.map(c => c.r).sort((x, y) => y - x);
    const rb = board.map(c => c.r);
    const ub = [...new Set(rb)].sort((x, y) => y - x);
    const pp = hr[0] === hr[1];
    const excl = (...extra) => new Set([...rb, ...extra]);
    // Cartas da mesa fora da mão feita (os kickers que a mesa oferece), da maior pra menor.
    const soltas = (...feitos) => ub.filter(r => !feitos.includes(r));
    // Kicker de quem joga o board: a sua carta mais alta que entra na mão (a outra pode não jogar).
    const kickerBoard = (vagas, ...feitos) => tierKicker(hr[0], excl(), soltas(...feitos), vagas);
    let base;

    switch (v[0]) {
      case CAT.STRAIGHT_FLUSH:
        base = !contribui ? 'Board Straight Flush' : v[1] === 14 ? 'Straight Flush (Royal)' : v[1] >= 8 ? 'Straight Flush (High)' : 'Straight Flush (Low)';
        break;
      case CAT.QUADS: {
        const q = v[1];
        if (!contribui) base = 'Board Quads (' + kickerBoard(1, q) + ')';
        else base = q === ub[0] ? 'Quads (Top Rank)' : (ub.length > 1 && q === ub[1]) ? 'Quads (Mid Rank)' : 'Quads (Low Rank)';
        break;
      }
      case CAT.FULL_HOUSE: {
        const [t, p] = [v[1], v[2]];
        if (!contribui) { base = 'Board Full House'; break; }
        const bt = rb.filter(r => r === t).length;
        const voceNaTrinca = hr.includes(t) && bt < 3;
        if (voceNaTrinca) {
          const nut = fullHouseNuts(t, p, board, hole);
          const dois = hr.includes(p) && rb.filter(r => r === p).length < 2 || (pp && hr[0] === t);
          base = nut ? 'Nut Full House' : dois ? 'Concealed Full House' : 'High Full House';
        } else {
          base = p === ub[0] ? 'Top Full House' : p > t ? 'Mid Full House' : 'Low Full House';
        }
        break;
      }
      case CAT.FLUSH: {
        if (!contribui) { base = 'Board Flush'; break; }
        const naipe = [...hole, ...board].reduce((m, c, _, a) => (a.filter(x => x.s === c.s).length >= 5 ? c.s : m), -1);
        const minha = Math.max(...hole.filter(c => c.s === naipe).map(c => c.r));
        const visto = new Set([...hole, ...board].filter(c => c.s === naipe).map(c => c.r));
        let maiores = 0;
        for (let r = minha + 1; r <= 14; r++) if (!visto.has(r)) maiores++;
        base = tierNaipe(maiores) + ' Flush';
        break;
      }
      case CAT.STRAIGHT: {
        if (!contribui) { base = 'Board Straight'; break; }
        const acima = sequenciasAcima(v[1], board, hole);
        base = acima === 0 ? 'Nut Straight' : acima === 1 ? '2nd Nut Straight' : v[1] >= 10 ? 'High Straight' : 'Low Straight';
        break;
      }
      case CAT.TRIPS: {
        const t = v[1];
        if (!contribui) { base = 'Board Trips (' + kickerBoard(2, t) + ')'; break; }
        if (pp && hr[0] === t) base = t === ub[0] ? 'Top Set' : (ub.length > 2 && t === ub[1]) ? 'Mid Set' : 'Low Set';
        else base = 'Trips (' + tierKicker(hr.find(r => r !== t), excl(t), soltas(t), 2) + ')';
        break;
      }
      case CAT.TWO_PAIR: {
        const [p1, p2] = [v[1], v[2]];
        if (!contribui) { base = 'Board Two Pair (' + tierKicker(hr[0], excl(p1, p2), soltas(p1, p2), 1) + ')'; break; }
        if (pp && (hr[0] === p1 || hr[0] === p2)) {
          base = hr[0] > ub[0] ? 'Two Pair (OVP + Board)' : 'Two Pair (' + nomeParDeBolso(hr[0], ub) + ' + Board)';
        } else if (rb.includes(hr[0]) && rb.includes(hr[1]) && [p1, p2].includes(hr[0]) && [p1, p2].includes(hr[1])) {
          const [a, c] = hr;
          base = a === ub[0] && c === ub[1] ? 'Top Two Pair' : a === ub[0] && c === ub[ub.length - 1] ? 'Top & Bot Two Pair' : a === ub[0] ? 'Top & Mid Two Pair' : 'Bot Two Pair';
        } else {
          const par = [p1, p2].find(p => hr.includes(p) && rb.filter(r => r === p).length === 1);
          const kick = hr.find(r => r !== par);
          base = par === ub[0] ? 'TP + Board Pair (' + tierKicker(kick, excl(p1, p2), soltas(p1, p2), 1) + ')'
            : nomeParDaMao(par, kick, ub, ' + Board Pair');
        }
        break;
      }
      case CAT.PAIR: {
        const p = v[1];
        if (!contribui) { base = 'Board Pair (' + kickerBoard(3, p) + ')'; break; }
        if (pp) {
          const acima = ub.filter(r => r > p).length;
          if (acima === 0) base = p === 14 ? 'OVP++' : p >= 12 ? 'OVP+' : 'OVP-';
          else base = nomeParDeBolso(p, ub);
        } else {
          const kick = hr.find(r => r !== p);
          if (p === ub[0]) base = 'TP' + tierKicker(kick, excl(p), soltas(p), 3);
          else base = nomeParDaMao(p, kick, ub, '');
        }
        break;
      }
      default: {
        const over = hr.filter(r => r > ub[0]).length;
        if (over === 2) base = hr[0] === 14 && hr[1] === 13 ? '2 Overcards (AK)' : hr[0] === 14 ? '2 Overcards (Premium)' : hr[0] === 13 ? '2 Overcards (K-High)' : '2 Overcards';
        else base = hr[0] === 14 ? 'Ace-High' : hr[0] === 13 ? 'K-High' : hr[0] === 12 ? 'Q-High' : hr[0] === 11 ? 'J-High' : 'No Pair';
      }
    }

    // Bloqueador antes do draw: o último parêntese do rótulo continua sendo o draw (classe do range e FAMÍLIA).
    // "A-High NFB" e "K-High 2NB" ficam no lugar do Ace-High/K-High, como sempre foram.
    const bl = bloqueador(hole, board, v[0], contribui);
    if (bl) base = base === 'Ace-High' && bl === 'NFB' ? 'A-High NFB' : base === 'K-High' && bl === '2NB' ? 'K-High 2NB' : base + ' (' + bl + ')';

    const temDraw = board.length < 5 && v[0] < CAT.STRAIGHT;
    const d = temDraw ? draws(hole, board) : null;
    return { cat: v[0], contribui, base, draws: d, rotulo: base + (d ? textoDraws(d) : '') };
  }

  // Bloqueador de flush: a sua carta do naipe, pela posição entre as cartas desse naipe que ainda estão fora da
  // mesa (NFB = a maior que falta, 2NB = a 2ª, 3NB = a 3ª, LFB = mais baixa). Relativo à mesa: com o A♠ na mesa,
  // o K♠ é o NFB. Quando vale (medido no acervo, mesmo nó e mesma mão, contra divisão aleatória dos combos):
  //   - flop: só mão sem par ou que joga o board, NFB e 2NB (a carta do naipe já é BDFD; o efeito não passou do
  //     ruído do solver);
  //   - turn: naipe com 2 cartas na mesa e você sem projeto dele, qualquer mão, os quatro degraus (até a carta
  //     baixa muda a ação: K♥6♠ em J♥4♠7♣8♠ aposta 79%, K♥6♣ 23%);
  //   - river: flush possível (3+ do naipe) e você sem flush, qualquer mão, até o 3NB (carta baixa não mudou nada).
  // Com bloqueio em dois naipes vale o mais forte.
  const ORDEM_BLOQUEIO = ['NFB', '2NB', '3NB', 'LFB'];
  function bloqueador(hole, board, cat, contribui) {
    const n = board.length;
    if (contribui && cat >= CAT.FLUSH) return '';
    if (n === 3 && cat !== CAT.HIGH && contribui) return '';
    const cont = [0, 0, 0, 0], seus = [0, 0, 0, 0];
    for (const c of board) cont[c.s]++;
    for (const c of hole) seus[c.s]++;
    let melhor = '';
    for (let s = 0; s < 4; s++) {
      if (!seus[s]) continue;
      const vale = n < 5 ? cont[s] >= 2 && seus[s] + cont[s] < 4 : cont[s] >= 3 && seus[s] + cont[s] < 5;
      if (!vale) continue;
      const minha = Math.max(...hole.filter(c => c.s === s).map(c => c.r));
      let acima = 0;
      for (let r = minha + 1; r <= 14; r++) if (!board.some(c => c.s === s && c.r === r)) acima++;
      const tag = acima === 0 ? 'NFB' : acima === 1 ? '2NB' : n === 3 ? '' : acima === 2 ? '3NB' : n === 4 ? 'LFB' : '';
      if (tag && (!melhor || ORDEM_BLOQUEIO.indexOf(tag) < ORDEM_BLOQUEIO.indexOf(melhor))) melhor = tag;
    }
    return melhor;
  }

  // ------------------------------------------------------------------ textura do board
  // Conexão: o que o board deixa fazer de sequência.
  //   Board-Straight: a mesa já é sequência (river);  4-Straight: uma carta só faz sequência (turn/river);
  //   Heavy-Conn: 3+ pares de cartas fazem sequência;  Connected: 1-2 pares;
  //   Wheel: só a roda (A-2-3, A-3-5...): o oposto estratégico do broadway no A-high;
  //   OESD: nenhuma sequência ainda, mas dá OESD/dupla (flop/turn);  Dry: nada disso.
  function conexao(rb) {
    const tem = seqAlta(rb);
    if (rb.length === 5 && tem) return 'Board-Straight';
    for (let r = 2; r <= 14; r++) if (seqAlta([...rb, r]) > tem) return '4-Straight';
    let pares = 0, todosRoda = true;
    for (let a = 2; a <= 14; a++) for (let b = a + 1; b <= 14; b++) {
      const v = seqAlta([...rb, a, b]);
      if (v > tem) { pares++; if (v !== 5) todosRoda = false; }
    }
    if (pares) return todosRoda ? 'Wheel' : pares >= 3 ? 'Heavy-Conn' : 'Connected';
    if (rb.length === 5) return 'Dry';
    for (let a = 2; a <= 14; a++) for (let b = a; b <= 14; b++) {
      let outs = 0;
      for (let r = 2; r <= 14; r++) if (seqAlta([...rb, a, b, r]) > seqAlta([...rb, r])) outs++;
      if (outs >= 2) return 'OESD';
    }
    return 'Dry';
  }

  function textura(boardIn) {
    const board = boardIn.map(norm);
    if (board.length < 3) return { rotulo: 'PRE-FLOP' };
    const rb = board.map(c => c.r);
    const alta = Math.max(...rb);
    const altaTxt = alta >= 10 ? (alta === 10 ? '10' : RANK_TXT[alta]) + '-High' : alta >= 8 ? 'Mid' : 'Low';
    const cont = new Map();
    for (const r of rb) cont.set(r, (cont.get(r) || 0) + 1);
    const maxR = Math.max(...cont.values());
    const pares = [...cont.values()].filter(n => n === 2).length;
    const ub = [...cont.keys()].sort((a, b) => b - a);
    let par = '';
    if (maxR === 4) par = 'Quads-Board';
    else if (maxR === 3) par = 'Trips';
    else if (pares >= 2) par = 'Double-Paired';
    else if (pares === 1) {
      const p = ub.find(r => cont.get(r) === 2);
      par = p === ub[0] ? 'Top-Paired' : p === ub[ub.length - 1] ? 'Low-Paired' : 'Mid-Paired';
    }
    const ns = [0, 0, 0, 0];
    for (const c of board) ns[c.s]++;
    const maxS = Math.max(...ns), duplas = ns.filter(n => n === 2).length;
    let naipe;
    if (board.length === 3) naipe = maxS === 3 ? 'Monotone' : maxS === 2 ? 'Two-Tone' : 'Rainbow';
    else if (maxS >= 4) naipe = '4-Flush';
    else if (maxS === 3) naipe = '3-Flush';
    else if (board.length === 5) naipe = 'No-Flush';
    else naipe = duplas >= 2 ? 'Double-Two-Tone' : maxS === 2 ? 'Two-Tone' : 'Rainbow';
    const con = conexao(rb);
    return { rotulo: [altaTxt, par, naipe, con].filter(Boolean).join(' '), alta: altaTxt, par, naipe, conexao: con };
  }

  // ------------------------------------------------------------------ compromisso (o "(C)" da força, só na tela)
  // Comprometido = pagar o all-in do vilão compensa nesse SPR: a equity da mão contra o range com que ele empilha
  // cobre o preço s/(1+2s) (pote P, stack s.P atrás: paga s.P para ganhar P + s.P). O range que empilha aperta com o
  // SPR (literatura de SPR, Miller/Mehta/Flynn: até 3 top pair e overpair, 3 a 6 TPTK e overpair, acima de 6 dois
  // pares ou mais): top 35% do range do vilão pela mão feita até SPR 2, 20% até 6, 10% até 13 e 5% acima, com os
  // projetos fortes dentro. Equity exata medida em 24/10/2026 (150 boards por rua, todos os runouts; o flop repetiu
  // outros 120 boards com diferença de 1-4pp). Multiway: a equity contra cada vilão multiplicada, como o motor faz.
  // Equity por família contra o range que empilha, por rua: [top 35%, top 20%, top 10%, top 5%] (null = faixa
  // toda bloqueada pela sua mão).
  const EQ_EMPILHA = {
    F: {
      'Nuts+': [0.99, 0.99, 0.98, 0.96],
      'Nut Flush': [0.95, 0.92, 0.86, 0.90],
      'Set': [0.89, 0.86, 0.80, 0.70],
      'Nut Straight': [0.87, 0.82, 0.73, 0.63],
      'Full House+': [0.84, 0.78, 0.67, 0.57],
      'High Flush': [0.85, 0.76, 0.67, 0.49],
      'Trips': [0.85, 0.75, 0.53, 0.34],
      '2nd Nut Straight': [0.82, 0.75, 0.64, 0.39],
      'Mid Flush': [0.80, 0.69, 0.55, 0.22],
      'Two Pair (top)': [0.76, 0.68, 0.56, 0.41],
      'OVP++': [0.73, 0.66, 0.52, 0.33],
      'OVP+': [0.70, 0.63, 0.47, 0.28],
      'OVP-': [0.66, 0.58, 0.38, 0.19],
      'TPTK': [0.68, 0.56, 0.34, 0.20],
      '2nd Pair + NFD': [0.54, 0.50, 0.42, 0.36],
      '3rd Pair + NFD': [0.50, 0.49, 0.41, 0.36],
      'TPGK': [0.63, 0.47, 0.25, 0.19],
      '3rd Pair + FD': [0.46, 0.44, 0.36, 0.27],
      '2nd Pair + FD': [0.47, 0.44, 0.35, 0.22],
      'Sem par + NFD': [0.44, 0.43, 0.37, 0.32],
      'Sem par + combo': [0.45, 0.42, 0.36, 0.28],
      '2nd PP + FD': [0.41, 0.40, 0.33, 0.15],
      'TPMK': [0.57, 0.37, 0.21, 0.19],
      'Joga o board + NFD': [0.44, 0.35, 0.28, 0.22],
      '2nd Pair + OESD': [0.38, 0.35, 0.26, 0.15],
      'Joga o board + FD': [0.40, 0.34, 0.27, 0.22],
      'Sem par + OESD': [0.37, 0.34, 0.31, 0.27],
      '3rd Pair + OESD': [0.37, 0.34, 0.24, 0.15],
      '3rd PP + FD': [0.36, 0.33, 0.29, 0.11],
      'Sem par + FD': [0.36, 0.32, 0.29, 0.22],
      'TP + Board Pair': [0.57, 0.32, 0.15, 0.09],
      'Two Pair (outros)': [0.45, 0.30, 0.17, 0.09],
      'Joga o board + OESD': [0.36, 0.29, 0.22, 0.18],
      'TPWK': [0.49, 0.27, 0.19, 0.16],
      '2nd Pair': [0.29, 0.20, 0.18, 0.14],
      '3rd Pair': [0.23, 0.20, 0.18, 0.14],
      'Underpair-Hi': [0.15, 0.15, 0.14, 0.11],
      '2nd PP': [0.34, 0.14, 0.14, 0.15],
      '3rd PP': [0.16, 0.13, 0.14, 0.14],
      'Sem par': [0.16, 0.13, 0.11, 0.09],
      '2nd Pair + Board Pair': [0.36, 0.13, 0.04, 0.02],
      'Underpair-Lo': [0.13, 0.13, 0.11, 0.06],
      'Joga o board': [0.17, 0.11, 0.06, 0.03],
    },
    T: {
      'Nuts+': [0.99, 0.98, 0.97, 0.95],
      'Nut Flush': [0.96, 0.94, null, null],
      'Set': [0.81, 0.74, 0.63, 0.49],
      'Full House+': [0.81, 0.71, 0.63, null],
      'Nut Straight': [0.77, 0.71, 0.61, 0.43],
      'Trips': [0.83, 0.70, 0.43, 0.22],
      'High Flush': [0.80, 0.63, 0.46, 0.30],
      '2nd Nut Straight': [0.71, 0.58, 0.46, 0.31],
      'Two Pair (top)': [0.69, 0.58, 0.38, 0.18],
      'OVP++': [0.65, 0.50, 0.26, 0.12],
      'OVP+': [0.63, 0.49, 0.25, 0.11],
      'OVP-': [0.61, 0.48, 0.23, 0.10],
      '2nd PP + FD': [0.37, 0.43, 0.17, 0.06],
      'TPTK': [0.59, 0.42, 0.17, 0.07],
      '2nd Pair + combo': [0.44, 0.38, 0.21, 0.13],
      'Mid Flush': [0.58, 0.38, 0.30, 0.10],
      '3rd Pair + NFD': [0.36, 0.38, 0.24, 0.18],
      '3rd PP + FD': [0.31, 0.38, 0.16, 0.06],
      '2nd Pair + NFD': [0.36, 0.37, 0.23, 0.18],
      '3rd Pair + combo': [0.43, 0.37, 0.23, 0.17],
      '2nd Pair + FD': [0.36, 0.37, 0.19, 0.10],
      '4th Pair + NFD': [0.35, 0.37, 0.24, 0.19],
      '4th Pair + combo': [0.40, 0.36, 0.22, 0.14],
      '4th PP + combo': [0.38, 0.35, 0.18, 0.06],
      'Low Straight': [0.56, 0.34, 0.22, 0.15],
      '4th Pair + FD': [0.32, 0.34, 0.21, 0.12],
      '3rd Pair + FD': [0.34, 0.34, 0.20, 0.12],
      'TPGK': [0.48, 0.32, 0.14, 0.05],
      '4th PP + FD': [0.30, 0.31, 0.13, 0.04],
      'Sem par + NFD': [0.29, 0.30, 0.20, 0.17],
      'Sem par + combo': [0.30, 0.29, 0.21, 0.14],
      'TPMK': [0.45, 0.28, 0.14, 0.05],
      'High Straight': [0.37, 0.28, 0.17, 0.06],
      '2nd Pair + OESD': [0.31, 0.27, 0.14, 0.06],
      '4th PP + OESD': [0.25, 0.26, 0.19, 0.10],
      '2nd PP + OESD': [0.32, 0.26, 0.23, 0.15],
      '4th Pair + OESD': [0.27, 0.25, 0.14, 0.06],
      '3rd Pair + OESD': [0.29, 0.25, 0.12, 0.05],
      'TPWK': [0.41, 0.25, 0.15, 0.04],
      'Two Pair (outros)': [0.37, 0.24, 0.10, 0.05],
      'TP + Board Pair + FD': [0.46, 0.24, 0.16, 0.11],
      'TP + Board Pair': [0.49, 0.22, 0.07, 0.05],
      'Joga o board + combo': [0.27, 0.21, 0.16, 0.09],
      'Sem par + FD': [0.21, 0.21, 0.15, 0.10],
      '2nd Pair + Board Pair + FD': [0.37, 0.21, 0.17, 0.13],
      '3rd Pair + Board Pair + FD': [0.26, 0.20, 0.15, 0.09],
      'Sem par + OESD': [0.20, 0.19, 0.15, 0.11],
      'Joga o board + NFD': [0.23, 0.18, 0.13, 0.08],
      '2nd Pair': [0.20, 0.18, 0.10, 0.03],
      '3rd Pair': [0.16, 0.17, 0.10, 0.03],
      '2nd PP': [0.27, 0.16, 0.14, 0.05],
      '4th Pair': [0.15, 0.16, 0.11, 0.04],
      'Joga o board + OESD': [0.20, 0.15, 0.11, 0.07],
      'Joga o board + FD': [0.20, 0.15, 0.11, 0.06],
      'Underpair-Hi': [0.13, 0.14, 0.08, 0.03],
      '3rd PP': [0.12, 0.14, 0.12, 0.05],
      '4th PP': [0.11, 0.14, 0.09, 0.03],
      'Underpair-Lo': [0.11, 0.11, 0.05, 0.01],
      'Sem par': [0.09, 0.09, 0.06, 0.03],
      'Low Flush': [0.16, 0.06, 0.05, 0.03],
      '2nd Pair + Board Pair': [0.24, 0.06, 0.03, 0.03],
      '3rd Pair + Board Pair': [0.13, 0.05, 0.02, 0.02],
      'Joga o board': [0.07, 0.04, 0.02, 0.01],
    },
    R: {
      'Nuts+': [0.99, 0.97, 0.95, 0.92],
      'Nut Flush': [0.97, 0.94, null, null],
      'Nut Straight': [0.77, 0.69, 0.56, 0.39],
      'High Flush': [0.82, 0.64, 0.41, 0.20],
      'Full House+': [0.74, 0.63, null, null],
      'Set': [0.68, 0.54, 0.36, 0.17],
      'Trips': [0.75, 0.52, 0.19, 0.03],
      '2nd Nut Straight': [0.69, 0.48, 0.28, 0.12],
      'Mid Flush': [0.62, 0.41, 0.26, 0.04],
      'Two Pair (top)': [0.60, 0.41, 0.14, 0.02],
      'High Straight': [0.62, 0.40, 0.14, 0.03],
      'Low Straight': [0.53, 0.33, 0.15, null],
      'OVP++': [0.47, 0.24, 0.04, 0.00],
      'OVP+': [0.43, 0.24, 0.04, 0.00],
      'OVP-': [0.36, 0.19, 0.01, 0.00],
      'TPTK': [0.39, 0.14, 0.01, 0.00],
      'TP + Board Pair': [0.37, 0.08, 0.00, 0.00],
      'TPGK': [0.32, 0.08, 0.00, 0.00],
      'Two Pair (outros)': [0.17, 0.07, 0.01, 0.00],
      'Low Flush': [0.17, 0.04, 0.03, 0.00],
      'TPMK': [0.25, 0.02, 0.00, 0.00],
      'TPWK': [0.30, 0.01, 0.00, 0.00],
      '2nd Pair + Board Pair': [0.10, 0.00, 0.00, 0.00],
      '2nd PP': [0.15, 0.00, 0.00, 0.00],
      '3rd Pair + Board Pair': [0.01, 0.00, 0.00, 0.00],
      'Joga o board': [0.00, 0.00, 0.00, 0.00],
      'Underpair-Hi': [0.00, 0.00, 0.00, 0.00],
      '2nd Pair': [0.03, 0.00, 0.00, 0.00],
      'Sem par': [0.00, 0.00, 0.00, 0.00],
      '3rd Pair': [0.00, 0.00, 0.00, 0.00],
      '5th Pair': [0.00, 0.00, 0.00, 0.00],
      '5th PP': [0.00, 0.00, 0.00, 0.00],
      '4th Pair': [0.00, 0.00, 0.00, 0.00],
      '4th PP': [0.00, 0.00, 0.00, 0.00],
      'Underpair-Lo': [0.00, 0.00, 0.00, 0.00],
      '3rd PP': [0.00, 0.00, 0.00, 0.00],
      '4th Pair + Board Pair': [0.00, 0.00, 0.00, 0.00],
    },
  };
  const FAIXA_SPR = [2, 6, 13];
  const NOME_FAIXA = ['top 35%', 'top 20%', 'top 10%', 'top 5%'];

  // Família do compromisso: a mão feita sem bloqueador e sem o degrau de kicker ou de altura do par, mais o projeto
  // de flush/sequência quando a mão é par baixo, sem par ou joga o board (com top pair o projeto não muda a família).
  function familiaCompromisso(f) {
    let b = f.base.replace(/^A-High NFB$/, 'Ace-High').replace(/^K-High 2NB$/, 'K-High').replace(/ \((NFB|2NB|3NB|LFB)\)$/, '');
    b = b.replace(/ \((TK|GK|MK|WK)\)$/, '').replace(/^(2nd|3rd|4th|5th) PP-(Hi|Lo)$/, '$1 PP').replace(/ \(OK\)$/, '');
    if (/Set$/.test(b)) b = 'Set';
    if (/^Board /.test(b)) b = 'Joga o board';
    else if (/Straight Flush|Quads|Nut Full House|Top Full House/.test(b)) b = 'Nuts+';
    else if (/Full House/.test(b)) b = 'Full House+';
    if (/^Two Pair|Two Pair$|^Top & /.test(b)) b = /^Top Two Pair$|^Top & /.test(b) ? 'Two Pair (top)' : 'Two Pair (outros)';
    if (/^(Ace|K|Q|J)-High$|^No Pair$|^2 Overcards/.test(b)) b = 'Sem par';
    if (/^Board /.test(b)) b = 'Joga o board';
    const d = f.draws;
    const fd = d && d.fd ? (d.fd.tier === 'Nut' ? 'NFD' : 'FD') : '';
    const sd = d && d.outsSeq >= 2 ? 'OESD' : d && d.outsSeq === 1 ? 'GS' : '';
    const draw = fd && sd ? 'combo' : fd === 'NFD' ? 'NFD' : fd ? 'FD' : sd === 'OESD' ? 'OESD' : '';
    return draw && /^(Sem par|Joga o board|.* Pair|.* PP|Underpair)$/.test(b) ? b + ' + ' + draw : b;
  }

  // → { familia, comprometido, equity, preco, faixa } ou null (sem SPR, sem board). nViloes: quantos seguem na mão.
  function compromisso(holeIn, boardIn, spr, nViloes) {
    const tab = EQ_EMPILHA[{ 3: 'F', 4: 'T', 5: 'R' }[(boardIn || []).length]];
    if (!tab || !(spr > 0)) return null;
    const familia = familiaCompromisso(forca(holeIn, boardIn));
    const eqs = tab[familia];
    if (!eqs) return { familia, comprometido: false, equity: null, preco: null, faixa: null };
    let z = FAIXA_SPR.findIndex(t => spr <= t);
    if (z < 0) z = FAIXA_SPR.length;
    let e = eqs[z];
    for (let k = z - 1; e == null && k >= 0; k--) e = eqs[k]; // faixa toda bloqueada pela sua mão: a de cima
    const equity = Math.pow(e, Math.max(1, nViloes || 1));
    const preco = spr / (1 + 2 * spr);
    return { familia, comprometido: equity >= preco, equity, preco, faixa: NOME_FAIXA[z] };
  }

  const api = { CAT, norm, parseCartas, forca, textura, melhor, seqAlta, draws, compromisso };
  global.MaoBoard = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
