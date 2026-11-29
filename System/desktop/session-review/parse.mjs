// Parser de hand history PT-BR do PokerStars (torneio Hold'em No Limit).
// Puro: recebe o texto cru e devolve mãos estruturadas. Sem I/O.
//
// O herói é sempre o jogador que "recebe [cartas]" — o Stars só revela os
// cartões do dono do arquivo. Não hardcodamos o nick.

const RANKS = '23456789TJQKA';

// Uma ação de um jogador numa rua.
// tipo: 'fold' | 'check' | 'call' | 'bet' | 'raise'
// valor: para call/bet = quantia; para raise = "para" (total). allin: bool.
function _parseAcao(actor, resto) {
  const s = resto.trim();
  const allin = /est[áa] all-in/.test(s);
  if (/^desiste/.test(s)) return { actor, tipo: 'fold' };
  if (/^passa/.test(s)) return { actor, tipo: 'check' };
  let m;
  if ((m = s.match(/^iguala\s+(\d+)/))) return { actor, tipo: 'call', valor: +m[1], allin };
  if ((m = s.match(/^aposta\s+(\d+)/))) return { actor, tipo: 'bet', valor: +m[1], allin };
  if ((m = s.match(/^aumenta\s+\d+\s+para\s+(\d+)/))) return { actor, tipo: 'raise', valor: +m[1], allin };
  return null; // "está sem ligação", "gastou o tempo", "voltou", "não mostra a mão", etc.
}

function _cartas(str) {
  // "[7c 8h]" ou "[6h 4s 5c]" -> ['7c','8h']
  const m = str.match(/\[([^\]]+)\]/);
  if (!m) return [];
  return m[1].trim().split(/\s+/).filter(c => c.length === 2 && RANKS.includes(c[0]));
}

// Ordena os assentos ativos no sentido horário e nomeia as posições relativas
// ao botão (padrão 8-max: UTG..CO, BTN, SB, BB). Devolve mapa seat -> label.
function _posicoes(seats, botaoSeat) {
  const asc = seats.slice().sort((a, b) => a - b);
  const n = asc.length;
  const bIdx = asc.indexOf(botaoSeat);
  const label = {};
  if (bIdx < 0 || n < 3) {
    // Sem botão identificável ou mesa curta demais: nomeia o que der.
    asc.forEach(s => { label[s] = '?'; });
    if (bIdx >= 0) label[botaoSeat] = 'BTN';
    return label;
  }
  label[asc[bIdx]] = 'BTN';
  label[asc[(bIdx + 1) % n]] = 'SB';
  label[asc[(bIdx + 2) % n]] = 'BB';
  // Do assento antes do botão pra trás: as posições tardias primeiro.
  const tardias = ['CO', 'HJ', 'LJ', 'UTG+1', 'UTG', 'UTG-1', 'UTG-2', 'UTG-3'];
  const meio = n - 3;
  for (let j = 0; j < meio; j++) {
    const seat = asc[(bIdx - 1 - j + n) % n];
    label[seat] = tardias[j] || `EP${meio - j}`;
  }
  return label;
}

// Divide o arquivo em blocos de mão. Cada mão começa em "Mão PokerStars #".
function _blocos(texto) {
  return texto
    .split(/(?=^Mão PokerStars #)/m)
    .map(b => b.trim())
    .filter(b => b.startsWith('Mão PokerStars #'));
}

function parseHand(bloco) {
  const linhas = bloco.split(/\r?\n/);
  const hand = {
    id: '', torneio: '', buyin: '', data: '', heroiBusted: false,
    nivel: '', sb: 0, bb: 0, botaoSeat: 0, maxMesa: '',
    jogadores: {}, // seat -> { nome, fichas }
    heroi: '', heroiSeat: 0, heroiCartas: [],
    posSB: '', posBB: '',
    board: [], // cartas comunitárias acumuladas
    ruas: { PREFLOP: [], FLOP: [], TURN: [], RIVER: [] },
    jogadoresNoFlop: 0,
    posicoes: {}, // seat -> label (preenchido no fim)
  };

  let rua = null;
  for (const raw of linhas) {
    const linha = raw.trim();
    if (!linha) continue;
    let m;

    if ((m = linha.match(/^Mão PokerStars #(\d+):/))) { hand.id = m[1]; }
    if ((m = linha.match(/Torneio #(\d+),\s+(.+?USD)\s+Hold'em/))) { hand.torneio = m[1]; hand.buyin = m[2].trim(); }
    if ((m = linha.match(/-\s+(\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}) BRT/))) { hand.data = m[1]; }
    if ((m = linha.match(/Nível\s+([IVXLC]+)\s+\((\d+)\/(\d+)\)/))) {
      hand.nivel = m[1]; hand.sb = +m[2]; hand.bb = +m[3];
    }
    if ((m = linha.match(/^Mesa '[^']+'\s+(\S+-max)\s+Lugar #(\d+) é o botão/))) {
      hand.maxMesa = m[1]; hand.botaoSeat = +m[2];
    }
    if ((m = linha.match(/^Lugar (\d+):\s+(.+?)\s+\((\d+) em fichas\)/))) {
      hand.jogadores[+m[1]] = { nome: m[2].trim(), fichas: +m[3] };
    }
    if ((m = linha.match(/^(.+?):\s+paga o small blind/))) hand.posSB = m[1].trim();
    if ((m = linha.match(/^(.+?):\s+paga o big blind/))) hand.posBB = m[1].trim();
    if ((m = linha.match(/^(.+?) recebe \[/))) {
      hand.heroi = m[1].trim();
      hand.heroiCartas = _cartas(linha);
    }

    // Delimitadores de rua.
    if (/^\*\*\* CARTAS DA MÃO \*\*\*/.test(linha)) { rua = 'PREFLOP'; continue; }
    if ((m = linha.match(/^\*\*\* FLOP \*\*\* (\[.+\])/)))  { rua = 'FLOP';  hand.board = _cartas(m[1]); continue; }
    if ((m = linha.match(/^\*\*\* TURN \*\*\* \[.+\] (\[.+\])/))) { rua = 'TURN'; hand.board = hand.board.concat(_cartas(m[1])); continue; }
    if ((m = linha.match(/^\*\*\* RIVER \*\*\* \[.+\] (\[.+\])/))) { rua = 'RIVER'; hand.board = hand.board.concat(_cartas(m[1])); continue; }
    if (/^\*\*\* (SHOW DOWN|SUMÁRIO) \*\*\*/.test(linha)) { rua = null; continue; }

    // Linhas de ação (só dentro de uma rua).
    if (rua && (m = linha.match(/^(.+?):\s+(desiste|passa|iguala|aposta|aumenta)(.*)$/))) {
      const acao = _parseAcao(m[1].trim(), m[2] + (m[3] || ''));
      if (acao) hand.ruas[rua].push(acao);
    }
  }

  // Herói: seat.
  for (const [seat, j] of Object.entries(hand.jogadores)) {
    if (j.nome === hand.heroi) hand.heroiSeat = +seat;
  }
  hand.heroiBusted = linhas.some(l => l.includes(`${hand.heroi} terminou o torneio`));
  hand.posicoes = _posicoes(Object.keys(hand.jogadores).map(Number), hand.botaoSeat);

  // Jogadores que viram o flop = quem não deu fold no preflop.
  const foldPre = new Set(hand.ruas.PREFLOP.filter(a => a.tipo === 'fold').map(a => a.actor));
  const nomes = new Set(Object.values(hand.jogadores).map(j => j.nome));
  hand.jogadoresNoFlop = hand.board.length ? [...nomes].filter(n => !foldPre.has(n)).length : 0;

  return hand;
}

function parseFile(texto) {
  return _blocos(texto).map(parseHand);
}

export { parseFile, parseHand, _posicoes };
