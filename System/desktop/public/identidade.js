// desktop/public/identidade.js
// Identificação de mão e casamento por bandas de confiança.
//
// Substitui a escada hardcoded do worker (else-if ABSURDA→PERFEITA→PRIMÁRIA→
// AUXILIAR→GENÉRICA→PISO) por uma LISTA ORDENADA DE CANDIDATOS gerada no
// main-thread e um casamento genérico que tenta em ordem, 1º hit vence.
//
// Por que main-thread: a ordem de relaxamento vai ser dependente do nó
// (enfrentando aposta vs. primeiro a agir; SPR baixo/alto) — decisão que precisa
// de gtoAnalysis/DOM. O worker só tem o self.DB isolado, então ele recebe os
// candidatos prontos e apenas resolve o lookup O(1). Ver [[reference_worker_blob_pattern]]:
// a função `casar` é espelhada byte-a-byte dentro do <script id="gto-worker">.
//
// ROADMAP (o código abaixo é só a F1 — nada especulativo):
//   F1 (aqui) refactor de paridade: mesma ordem de hoje MENOS o nível morto
//            PRIMÁRIA (provado: não funde nenhuma chave na POKER.xlsx). matchType
//            legado preservado (badge/telemetria intactos).
//   F2 CLUSTER (textura por eixo) + ANÁLOGO por família de força.
//   F3 ordem de candidatos dependente do nó (SPR / enfrentando aposta).
//   F4 rename dos matchType p/ bandas de confiança (EXATO/FORTE/PRÓXIMO/...).
//
// EXATO (atual ABSURDA): combo+board exatos. Com mais de um lançamento na célula (Villains
// diferentes, schema 26) vira a média deles, sempre dentro do mesmo Format.

(function (global) {
  'use strict';

  // --- TEXTURA POR EIXO (derivada — não muda o dado) --------------------------
  // A string de textura é gerada por index.html como `highCard [pairing] suits
  // connectedness [badges]` (ver gerador ~3548-3621). Decompor em eixos permite
  // relaxar a conexão (o eixo mais contínuo) mantendo highCard+pairing+suits — a
  // "classe de board" que o GTO Wizard usa pra agrupar flops estrategicamente
  // similares. Usado no build do DB (transform.js) E no frontend: MESMA função,
  // então a chave CLUSTER casa dos dois lados.
  const _TEX_HIGH = new Set(['A-High', 'K-High', 'Q-High', 'J-High', '10-High', 'Mid', 'Low']);
  const _TEX_PAIR = new Set(['Quads-Board', 'Trips', 'Double-Paired', 'Top-Paired', 'Mid-Paired', 'Low-Paired']);
  // Vocabulário do mao-board.js (textura por eixo, 13/10/2026): naipes por rua e conexão pela sequência possível.
  const _TEX_SUIT = new Set(['Rainbow', 'Two-Tone', 'Double-Two-Tone', 'Monotone', '3-Flush', '4-Flush', 'No-Flush']);
  const _TEX_CONN = new Set(['Board-Straight', '4-Straight', 'Heavy-Conn', 'Connected', 'Wheel', 'OESD', 'Dry']);

  function parseTextura(str) {
    const out = { highCard: '', pairing: '', suits: '', connectedness: '', badges: [] };
    if (!str) return out;
    for (const tok of String(str).trim().split(/\s+/)) {
      if (_TEX_HIGH.has(tok)) out.highCard = tok;
      else if (_TEX_PAIR.has(tok)) out.pairing = tok;
      else if (_TEX_SUIT.has(tok)) out.suits = tok;
      else if (_TEX_CONN.has(tok)) out.connectedness = tok;
      else if (tok[0] === '[') out.badges.push(tok);
    }
    return out;
  }

  // Classe de board: dropa conexão + badges, mantém highCard [pairing] suits.
  // Formato inesperado (sem highCard ou sem suits) → devolve a string original
  // (não relaxa; evita colapsar boards diferentes numa classe degenerada).
  function classeTextura(str) {
    const p = parseTextura(str);
    if (!p.highCard || !p.suits) return String(str || '').trim();
    return p.pairing ? `${p.highCard} ${p.pairing} ${p.suits}` : `${p.highCard} ${p.suits}`;
  }

  // --- TRANSIÇÃO (turn/river; derivada — não muda o dado) ---------------------
  // O que a carta da rua fez com o board, lido da textura da rua de trás (Board_Flop / Board_Turn) e da atual. É
  // o eixo pelo qual o solver organiza o turn (overcard favorece o agressor do pré; carta que pareia ou completa
  // projeto favorece quem pagou). Uma categoria por precedência; '' sem as duas texturas. O pareamento conta por
  // nível: overcard num board pareado troca "Top-Paired" por "Mid-Paired" sem parear nada.
  const _ALTA = ['Low', 'Mid', '10-High', 'J-High', 'Q-High', 'K-High', 'A-High'];
  const _NIVEL_NAIPE = { 'Rainbow': 1, 'No-Flush': 1, 'Two-Tone': 2, 'Double-Two-Tone': 2, 'Monotone': 3, '3-Flush': 3, '4-Flush': 4 };
  const _NIVEL_PAR = { '': 0, 'Top-Paired': 1, 'Mid-Paired': 1, 'Low-Paired': 1, 'Double-Paired': 2, 'Trips': 2, 'Quads-Board': 3 };
  const _SEQ_FEITA = ['Wheel', 'Connected', 'Heavy-Conn', '4-Straight', 'Board-Straight'];
  function transicao(anterior, atual) {
    const a = parseTextura(anterior), b = parseTextura(atual);
    if (!a.highCard || !a.suits || !b.highCard || !b.suits) return '';
    const na = _NIVEL_NAIPE[a.suits], nb = _NIVEL_NAIPE[b.suits];
    if (nb >= 3 && nb > na) return 'FLUSH';
    if (_SEQ_FEITA.indexOf(b.connectedness) > _SEQ_FEITA.indexOf(a.connectedness)) return 'SEQUENCIA';
    if (_NIVEL_PAR[b.pairing] > _NIVEL_PAR[a.pairing]) return 'PAREOU';
    if (_ALTA.indexOf(b.highCard) > _ALTA.indexOf(a.highCard)) return 'OVERCARD';
    // Projeto novo = o de flush. Projeto de sequência que aparece num board seco é quase toda carta baixa: brick.
    if ((na === 1 && nb === 2) || (b.suits === 'Double-Two-Tone' && a.suits !== 'Double-Two-Tone')) return 'DRAW';
    return 'BRICK';
  }

  // --- FORÇA-FAMÍLIA (derivada — não muda o dado) ------------------------------
  // Família de força: tira o sufixo de draw do fim (whitelist), mantendo kicker/COMMIT/etc.
  // "Board Pair (A-Kicker) (GS)" → "Board Pair (A-Kicker)"; "Ace-High (NFD)" → "Ace-High".
  // Densifica o piso sem tocar no rótulo/tier de força (que o Lucas não quer mexer).
  // Medição na POKER.xlsx: 33/181 grupos (rua+família+ação) têm >1 força-exata — reach
  // real além do PISO (força exata). É o piso final do DB, abaixo do PISO e antes da rede.
  // O sufixo pode juntar draws ("(NFD + OESD)", "(GS + BDFD)"): sai inteiro quando todas as partes são draw.
  // Parêntese de kicker ("Trips (TK)") fica: não é draw.
  // Bloqueador de flush ("(NFB)", "(3NB)", "A-High NFB") também sai (22/10/2026): o efeito dele muda de sinal com
  // o spot (no acervo, com o A do naipe o solver larga o blefe num river e aposta mais em outro), e a FAMÍLIA não
  // tem spot nenhum na chave; com ele a banda só ficava mais rala.
  const _DRAW_TAGS = new Set(['NFD', 'HFD', 'FD', 'MFD', 'LFD', 'OESD', 'GSSD', 'GS', 'BDFD', 'BDSD', 'COMBO', 'NFB', '2NB', '3NB', 'LFB']);
  // O "(C)" do comprometido (24/10/2026) fica na família: comprometido x não é decisão diferente, não variante de draw.
  function familiaForca(str) {
    let s = String(str || '').trim();
    const comC = / \(C\)$/.test(s);
    if (comC) s = s.slice(0, -4).trim();
    let m;
    while ((m = s.match(/\s*\(([^()]+)\)\s*$/)) && m[1].split('+').every(t => _DRAW_TAGS.has(t.trim()))) {
      s = s.slice(0, m.index).trim();
    }
    return s.replace(/^A-High NFB$/, 'Ace-High').replace(/^K-High 2NB$/, 'K-High') + (comC ? ' (C)' : '');
  }

  // --- MÃO EXATA CANÔNICA (postflop) ------------------------------------------
  // A chave EXATA/ABSURDA embute o combo com naipe ("AoAp"). O rank maior sempre
  // vem primeiro — dos dois lados (frontend exactHand e build do DB Mao_Exata) —
  // então mão não-pareada já casava. Mas num PAR (rank igual) a ordem do naipe
  // ficava a critério de quem digitou (frontend) ou da fórmula da planilha (DB):
  // "AoAp" e "ApAo" viravam chaves diferentes e o EXATO não casava. Impõe uma
  // ordem fixa de naipe no desempate, aplicada IDÊNTICA nos dois produtores da
  // string (mesmo motivo de classeTextura/familiaForca viverem aqui). Fora do
  // formato esperado → devolve intacto (degrada pro miss de hoje, não corrompe).
  const _NAIPE_ORD = { e: 0, c: 1, o: 2, p: 3 }; // arbitrária; só precisa ser a MESMA dos dois lados
  const _RANK_VAL = { '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14 };
  function canonizarMaoExata(mao) {
    const str = String(mao == null ? '' : mao).trim();
    const m = str.match(/^(10|[2-9JQKA])([ecop])(10|[2-9JQKA])([ecop])$/);
    if (!m) return str;
    const a = { r: m[1], n: m[2] };
    const b = { r: m[3], n: m[4] };
    const va = _RANK_VAL[a.r], vb = _RANK_VAL[b.r];
    const aPrimeiro = (va !== vb) ? (va > vb) : (_NAIPE_ORD[a.n] <= _NAIPE_ORD[b.n]);
    const [x, y] = aPrimeiro ? [a, b] : [b, a];
    return x.r + x.n + y.r + y.n;
  }

  // Monta as chaves postflop e devolve a lista ORDENADA de candidatos (mais específico →
  // mais grosso). EXATO/FORTE reproduzem byte-a-byte as chaves do transform.js.
  //   FLOP:       ...textura_força_mãoExata_ação_vilão_stack_aposta
  //   TURN/RIVER: ...texturaAnterior_textura_força_mãoExata_ação_vilão_stack_aposta
  //
  // Por que o ladder do DB NÃO é reordenado por nó (SPR/enfrentar aposta): no LOOKUP você
  // sempre quer o match mais específico disponível — o nó não muda isso. A node-adaptividade
  // que importa (pot odds, commit, semi-blefe) vive na camada de DECISÃO (floor-net.js, que
  // já recebe spr/facingBet/drawStatus). Medição na POKER.xlsx matou STACKTIER (só 3 células
  // em 284 têm multi-regime de stack) e CLUSTER_BET (betcat é N/A em ~84% do estudo postflop)
  // — seriam níveis mortos. Sobrou FAMÍLIA, que os dados sustentam.
  // Força com "(C)" (comprometido no SPR da mão, pedido do Lucas de 24/10/2026: TPTK (C) e TPTK são estudos diferentes):
  // em cada banda vem primeiro a célula com a mesma marca e, sem ela, a mesma banda com a outra versão da força
  // (trocaC: 'sem' = você está (C) e o estudo não; 'com' = o contrário), antes de descer de banda. Sem isso o estudo
  // lançado antes do (C) ficava fora de toda banda para o spot comprometido.
  function candidatosComCompromisso(d) {
    const s = String(d.strength || '');
    const comC = / \(C\)$/.test(s);
    const prim = gerarCandidatosPostflop(d);
    const alt = gerarCandidatosPostflop(Object.assign({}, d, { strength: comC ? s.slice(0, -4) : s + ' (C)' }));
    const out = [];
    prim.forEach((c, i) => {
      out.push(c);
      if (alt[i] && alt[i].key !== c.key) out.push(Object.assign({}, alt[i], { trocaC: comC ? 'sem' : 'com' }));
    });
    return out;
  }

  // Stack antigo (d.stackAntigo, 25/10/2026): até essa data o pós-flop heads-up ia pra grade velha (…60/80/100, 130
  // virava 100) e todo o estudo pós-flop lançado até ali está nela. A chave agora usa o stack do pré-flop (d.stack);
  // quando a grade velha dá outro stack, cada banda com stack na chave ganha logo atrás a mesma banda no stack antigo.
  // O lançado no stack novo vence; sem ele, a mão casa o mesmo estudo de antes. keyNovo = a mesma banda no stack novo
  // (é nela que a lacuna fica registrada: o spot é lançado lá daqui pra frente).
  function gerarCandidatosPostflop(d) {
    if (d.stackAntigo != null) {
      const novo = gerarCandidatosPostflop(Object.assign({}, d, { stackAntigo: null }));
      const antigo = gerarCandidatosPostflop(Object.assign({}, d, { stack: d.stackAntigo, stackAntigo: null }));
      const out = [];
      novo.forEach((c, i) => {
        out.push(c);
        if (antigo[i].key !== c.key) out.push(Object.assign({}, antigo[i], { stackAntigo: d.stackAntigo, keyNovo: c.key }));
      });
      return out;
    }
    const base = `${d.street}_${d.macroState}_${d.heroRole}_${d.heroPos}_${d.texture}`;
    const base2 = `${d.street}_${d.macroState}_${d.heroRole}_${d.heroPos}`;
    // EXATO leva a força nas três ruas (13/10/2026): sem ela, no flop o mesmo combo em boards diferentes da
    // mesma textura caía na mesma célula (AJ com sequência nuts em KQT herdava o fold de AJ em K98).
    // No turn/river leva também a textura da rua de trás (Board_Flop / Board_Turn da planilha): o mesmo turn
    // vindo de flops diferentes é outro spot do solver. Só a EXATO; do FORTE pra baixo os flops viram média.
    const baseExato = d.street === 'FLOP' ? base : `${base2}_${d.texturaAnterior || ''}_${d.texture}`;
    const exato = `${baseExato}_${d.strength}_${d.exactHand}_${d.action}_${d.villain}_${d.stack}_${d.betcat}`;
    const forte = `${base}_${d.strength}_${d.action}_${d.villain}_${d.stack}_${d.betcat}`;
    // TRANSIÇÃO (turn/river): a FORTE com o que a carta da rua fez no lugar da textura exata. A textura exata do turn
    // tem 517 rótulos e quase nunca se repete num banco novo; a ÁRVORE larga o board inteiro. Fica entre as duas.
    const trans = d.street === 'FLOP' ? '' : transicao(d.texturaAnterior, d.texture);
    const transicaoBanda = trans ? [{ matchType: 'TRANSICAO', dict: 'TRANSICAO', key: `${base2}_${trans}_${d.strength}_${d.action}_${d.villain}_${d.stack}_${d.betcat}` }] : [];
    // Villain-agnósticas (só multiway): EXATO/FORTE SEM o vilão na chave. Casam o estudo HU do
    // combo/força exatos ignorando contra qual vilão você estudou. Byte-a-byte com keyExatoVA/
    // keyForteVA do transform.js (dicts ABSURDA_VA/PERFEITA_VA).
    const exatoVA = `${baseExato}_${d.strength}_${d.exactHand}_${d.action}_${d.stack}_${d.betcat}`;
    const forteVA = `${base}_${d.strength}_${d.action}_${d.stack}_${d.betcat}`;
    // ÁRVORE / PROFUNDIDADE / CONFRONTO (dicts VILAO_STACK / STACK / VILAO): o degrau entre FORTE e PRÓXIMO. O PRÓXIMO larga vilão e stack juntos e
    // segura a textura exata — a ordem inversa do valor. Medido na planilha (leave-one-out, 1.761
    // spots HU): em 730 de 741 células do PRÓXIMO só existe UM vilão/stack estudado, então uma banda
    // "textura exata + stack" nunca muda a resposta (seria nível morto, como a PRIMÁRIA). O que
    // muda é soltar a TEXTURA e segurar vilão/stack: quando o nó não foi estudado, o PRÓXIMO erra a
    // ação principal em ~53% dos casos, e o estudo do mesmo vilão+stack em outra textura acerta mais
    // (a textura já era irrelevante em 82% dado força+papel+posição+seq, estudo de 19/09).
    // A aposta (pot odds) fica em todas: nada acima do PRÓXIMO relaxa o tamanho da aposta.
    // PROFUNDIDADE vem antes de CONFRONTO: os dados empatam, e o erro caro no MTT é servir estudo de outro
    // regime de stack (commit/SPR), não de outro vilão. PROFUNDIDADE marca 'HU' no lugar do vilão pra não
    // puxar estudo multiway (a coluna Villain='MW' vira a classe 'MW' no transform.js).
    const vilaoStack = `${base2}_${d.strength}_${d.action}_${d.villain}_${d.stack}_${d.betcat}`; // ÁRVORE: dropa só a textura
    const stackHU = `${base2}_${d.strength}_${d.action}_HU_${d.stack}_${d.betcat}`;          // PROFUNDIDADE: dropa textura+vilão
    const stackMW = `${base2}_${d.strength}_${d.action}_MW_${d.stack}_${d.betcat}`;          // PROFUNDIDADE-MW: mesmo stack MW, dropa textura
    const vilao = `${base2}_${d.strength}_${d.action}_${d.villain}_${d.betcat}`;           // CONFRONTO: dropa textura+stack
    const proximo = `${base}_${d.strength}_${d.action}_${d.betcat}`;            // AUXILIAR: dropa vilão+stack
    const analogo = `${base}_${d.strength}_${d.action}`;                        // GENÉRICA: textura exata, sem aposta
    const cluster = `${base2}_${classeTextura(d.texture)}_${d.strength}_${d.action}`; // classe de board
    // Bandas papel/pos: o degrau que faltava entre CLUSTER e BASE. Dropam a textura (medido na
    // POKER.xlsx: 82% irrelevante dado força+papel+posição+seq) mas SEGURAM o eixo que de fato
    // vira a decisão — papel (agg/def muda a ação em ~53-67%) e posição (~55%). Sem elas, o
    // CLUSTER cai direto no BASE, que é cego a papel/pos. Não tocam a força (fica exata).
    const posicao = `${base2}_${d.strength}_${d.action}`;                      // POSIÇÃO: pot+papel+posição, sem board
    const papel = `${d.street}_${d.heroRole}_${d.strength}_${d.action}`;     // PAPEL: só papel (agg/def), sem pot/posição/board
    const piso = `${d.street}_${d.strength}_${d.action}`;                    // força exata + ação
    const familia = `${d.street}_${familiaForca(d.strength)}_${d.action}`;      // família de força + ação
    // preferirHU: bandas sem vilão na chave juntam estudo HU e multiway. Pote HU prefere as linhas
    // HU da banda; as MW só servem se a banda não tiver nenhuma HU (medido: o estudo MW servido a
    // spot HU ainda acerta mais que a REDE, mas empurra agressão pra check — 12 de 46 viram passivo).
    const ordem = [
      { matchType: 'ABSURDA', dict: 'ABSURDA', key: exato },
      { matchType: 'EXATO', dict: 'PERFEITA', key: forte },
      ...transicaoBanda,
      { matchType: 'VILAO_STACK', dict: 'VILAO_STACK', key: vilaoStack },
      { matchType: 'STACK', dict: 'STACK', key: stackHU },
      { matchType: 'VILAO', dict: 'VILAO', key: vilao },
      { matchType: 'AUXILIAR', dict: 'AUXILIAR', key: proximo, preferirHU: true },
      { matchType: 'GENÉRICA', dict: 'GENERICA', key: analogo, preferirHU: true },
      { matchType: 'CLUSTER', dict: 'CLUSTER', key: cluster, preferirHU: true },
      { matchType: 'POSICAO', dict: 'POSICAO', key: posicao, preferirHU: true },
      { matchType: 'PAPEL', dict: 'PAPEL', key: papel, preferirHU: true },
      { matchType: 'PISO', dict: 'PISO', key: piso, preferirHU: true },
    ];
    // FAMÍLIA funde variantes de draw da mesma família (No Pair + No Pair (MFD) + ...).
    // Pra MÃO FEITA isso é ótimo; pra mão com DRAW FORTE a média fica cega ao draw e a
    // rede computada (draw-aware, semi-blefa) é melhor. Então só oferece FAMÍLIA quando
    // não há draw relevante — com draw forte/médio pula pro floor-net. Backdoor (BDFD/BDSD)
    // é fraco o bastante pra não estragar a média. Mesma classificação do floor-net.js.
    const draw = String(d.drawStatus || 'CLEAN').toUpperCase();
    const drawRelevante = draw === 'COMBO' || draw === 'NFD' || draw === 'FD' || draw === 'OESD' || draw === 'GSSD';

    // Pote MULTIWAY: prioriza TODO o estudo MW próprio (exato e força) antes de cair no estudo HU
    // villain-agnóstico. Ordem (pedido do Lucas): EXATO-MW → FORTE-MW → EXATO → FORTE → PRÓXIMO↓.
    //   EXATO-MW / FORTE-MW  (villain='MW')            → seu estudo multiway (combo, depois força)
    //   EXATO / FORTE        (villain-agnóstico)       → seu estudo HU sem vilão (combo, depois força)
    //   PRÓXIMO → ANÁLOGO → CLUSTER → BASE → [FAMÍLIA] → REDE
    // EXATO-MW/FORTE-MW usam d.villain='MW' (vindo do caller); EXATO/FORTE dropam o vilão da chave.
    // O sufixo -MW no badge sai de a chave conter '_MW_' (só as 2 bandas MW têm). Decisão (floor-net)
    // e equity (p^N) já são multiway-aware por cima do que casar aqui.
    if (d.multiway) {
      const mwOrdem = [
        { matchType: 'ABSURDA', dict: 'ABSURDA', key: exato },   // EXATO-MW (villain=MW)
        { matchType: 'EXATO', dict: 'PERFEITA', key: forte },   // FORTE-MW (villain=MW)
        ...transicaoBanda,                                            // TRANSIÇÃO-MW (villain=MW)
        { matchType: 'STACK', dict: 'STACK', key: stackMW },          // PROFUNDIDADE-MW (mesmo stack MW, solta textura)
        { matchType: 'ABSURDA', dict: 'ABSURDA_VA', key: exatoVA }, // EXATO (villain-agnóstico)
        { matchType: 'EXATO', dict: 'PERFEITA_VA', key: forteVA }, // FORTE (villain-agnóstico)
        { matchType: 'AUXILIAR', dict: 'AUXILIAR', key: proximo },
        { matchType: 'GENÉRICA', dict: 'GENERICA', key: analogo },
        { matchType: 'CLUSTER', dict: 'CLUSTER', key: cluster },
        { matchType: 'POSICAO', dict: 'POSICAO', key: posicao }, // villain-agnósticas por natureza (base2 não tem vilão)
        { matchType: 'PAPEL', dict: 'PAPEL', key: papel },
        { matchType: 'PISO', dict: 'PISO', key: piso },
      ];
      if (!drawRelevante) mwOrdem.push({ matchType: 'FAMÍLIA', dict: 'FAMILIA', key: familia });
      return mwOrdem;
    }

    // FAMÍLIA funde variantes de draw da mesma família (No Pair + No Pair (MFD) + ...).
    // Pra MÃO FEITA isso é ótimo; pra mão com DRAW FORTE a média fica cega ao draw e a
    // rede computada (draw-aware, semi-blefa) é melhor. Então só oferece FAMÍLIA quando
    // não há draw relevante — com draw forte/médio pula pro floor-net.
    if (!drawRelevante) {
      ordem.push({ matchType: 'FAMÍLIA', dict: 'FAMILIA', key: familia, preferirHU: true });
    }
    return ordem;
  }

  // Pré-flop: sem board. Ladder EXATO→VIZINHO→FORTE→PRÓXIMO→ANÁLOGO.
  // A banda FORTE (PRE_STACK) mantém o STACK + posição + mão + ação + categoria de aposta,
  // soltando só quem abriu (PFR) e o nº de jogadores. Motivo (medido na POKER.xlsx): a
  // AUXILIAR larga o stack de uma vez e 62% das células dela misturam regimes de stack
  // diferentes (RASO×PROFUNDO) — média que destrói a decisão de push/fold do MTT. Manter o
  // stack é o ganho nº1; PFR e qtd de jogadores são o contexto que se sacrifica primeiro.
  // keyPreStack null (ex.: Unopened→RFI congelado) → banda pulada por casar.
  function gerarCandidatosPreflop(d) {
    const out = [{ matchType: 'ABSURDA', dict: 'ABSURDA', key: d.keyAbsurda }];
    // IRMÃOS DE TAMANHO DE APOSTA: mesma keyAbsurda variando só o betcat, na escada ordenada e
    // mais-próximo-primeiro (montados no main-thread, onde vive o betCategory + a escada). São
    // chaves ABSURDA reais de OUTRO tamanho estudado. O eixo de tamanho é monotônico
    // (aposta maior = defesa mais tight), então o tamanho vizinho estudado é a melhor fonte,
    // muito acima da média cega a tamanho/posição. `casar` só os consome quando o EXATO da mão
    // está vazio (banda VIZINHO).
    if (d.keyIrmaosAposta && d.keyIrmaosAposta.length) {
      for (const k of d.keyIrmaosAposta) {
        out.push({ matchType: 'VIZINHO', dict: 'ABSURDA', key: k, betSizeSibling: true });
      }
    }
    // VIZINHOS DE STACK (mesmo spot em outro stack) e DE VILÃO (outro vilão, mesmo nº de jogadores e
    // tamanho, stack próximo). Também só servem à VIZINHO; quem decide a ordem e o peso é o casar.
    // ln = log(stack do vizinho / seu stack); cadeira = distância do vilão ao que você marcou.
    for (const v of d.vizinhosStack || []) {
      out.push({ matchType: 'VIZINHO', dict: 'ABSURDA', key: v.key, stackSibling: true, ln: v.ln, stack: v.stack });
    }
    for (const v of d.vizinhosVilao || []) {
      out.push({ matchType: 'VIZINHO', dict: 'ABSURDA', key: v.key, vilaoSibling: true, ln: v.ln, stack: v.stack, vilao: v.vilao, cadeira: v.cadeira });
    }
    if (d.keyPreStack) out.push({ matchType: 'PRE_STACK', dict: 'PRE_STACK', key: d.keyPreStack });
    out.push(
      { matchType: 'AUXILIAR', dict: 'AUXILIAR', key: d.keyAuxiliar },
      { matchType: 'GENÉRICA', dict: 'GENERICA', key: d.keyGen }
    );
    return out;
  }

  // Empréstimo da VIZINHO pré-flop (a mão sem estudo no EXATO). Medido na base em 06/10/2026:
  // 113 mil decisões vs_*, tirando uma por vez (e o stack inteiro da posição+ação, como num stack fora
  // da árvore) e reconstruindo pelas outras. O stack é o eixo que mais muda a resposta; o vilão vem depois:
  //   - mesmo spot até 1,6x de stack erra menos que o mesmo stack com outro vilão (3,3 x 7,8);
  //   - outro vilão em stack até 1,6x (peso pela distância de stack e de cadeira) erra menos que
  //     o PRE_STACK, que junta os vilões do stack sem olhar cadeira nem nº de jogadores;
  //   - a média que solta o stack (AUXILIAR) só ganha do mesmo spot quando ele está a mais de 2,5x.
  // Até 30/10/2026 só o spot marcado Inferido? = SIM usava esta cascata; mão sem estudo ia direto ao
  // PRE_STACK. Remedido nesse dia em 147.522 chaves estudadas, uma por vez (tools/medir-vizinho.mjs):
  // erro médio (TVD fold/call/agressão) de 8,6 para 4,4 e erro grave (solver folda e a fonte continua,
  // ou o contrário) de 4,9% para 2,3%, sem piorar nenhuma ação. Por isso vale para toda mão sem estudo.
  const EMPRESTIMO = { perto: Math.log(1.6), longe: Math.log(2.5), sigma: 0.2, cadeira: 0.5 };

  // Format do estudo (coluna Format). Linha sem `fmt` é CHIP / EV, inclusive a de Format vazio na
  // planilha (todo estudo anterior à coluna): o transform.js só marca a linha de outro Format.
  const FORMATO_PADRAO = 'CHIP / EV';

  // Só as linhas do Format da mão: nenhuma banda mistura ICM com CHIP / EV. Sem cópia quando a lista
  // inteira já é do Format (o caso comum).
  function doFormato(lista, formato) {
    if (!lista) return lista;
    const ok = a => (a.fmt || FORMATO_PADRAO) === formato;
    return lista.every(ok) ? lista : lista.filter(ok);
  }

  // Linhas da banda no Format da mão; null quando não há estudo nela.
  function listaReal(DB, c, formato) {
    const lista = doFormato(c.key && DB[c.dict] ? DB[c.dict][c.key] : null, formato);
    return lista && lista.length ? lista : null;
  }

  // Junta decisões de fontes diferentes: cada decisão vale o seu peso, não o nº de linhas (o
  // painel soma freq por tipo). Copia as linhas; fonte única volta como está.
  function misturar(fontes) {
    if (fontes.length === 1) return fontes[0].lista;
    const total = fontes.reduce((s, f) => s + f.peso, 0);
    const out = [];
    for (const f of fontes) {
      const soma = f.lista.reduce((s, a) => s + a.freq, 0);
      for (const a of f.lista) out.push(Object.assign({}, a, { freq: a.freq * f.peso / (total * soma) }));
    }
    return out;
  }

  // Mesmo spot em outro stack, até o teto (em log). Cercado dos dois lados: interpola em log-stack
  // (20bb entre 17 e 22 pesa mais o 22). Um lado só: esse lado. A chave exibida é a de maior peso.
  function porStack(vizinhos, DB, teto, formato) {
    let ab = null, ac = null;
    for (const c of vizinhos) {
      if (Math.abs(c.ln) > teto + 1e-9) continue;
      const lista = listaReal(DB, c, formato);
      if (!lista) continue;
      if (c.ln < 0 && (!ab || c.ln > ab.c.ln)) ab = { c, lista };
      if (c.ln > 0 && (!ac || c.ln < ac.c.ln)) ac = { c, lista };
    }
    if (!ab && !ac) return null;
    if (!ab || !ac) { const s = ab || ac; return { lista: s.lista, key: s.c.key, origem: `mesmo spot a ${s.c.stack}bb` }; }
    const t = -ab.c.ln / (ac.c.ln - ab.c.ln);
    return {
      lista: misturar([{ lista: ab.lista, peso: 1 - t }, { lista: ac.lista, peso: t }]),
      key: (t > 0.5 ? ac : ab).c.key,
      origem: `mesmo spot entre ${ab.c.stack}bb e ${ac.c.stack}bb`
    };
  }

  // Outros vilões (mesmo nº de jogadores e tamanho) em stack até 1,6x: peso gaussiano na distância
  // de stack (log) e metade a cada cadeira de distância do vilão marcado.
  function porVilao(vizinhos, DB, formato) {
    const fontes = [];
    for (const c of vizinhos) {
      if (Math.abs(c.ln) > EMPRESTIMO.perto + 1e-9) continue;
      const lista = listaReal(DB, c, formato);
      if (!lista) continue;
      const z = c.ln / EMPRESTIMO.sigma;
      fontes.push({ lista, c, peso: Math.exp(-0.5 * z * z) * Math.pow(EMPRESTIMO.cadeira, c.cadeira - 1) });
    }
    if (!fontes.length) return null;
    const top = fontes.reduce((a, b) => (b.peso > a.peso ? b : a));
    return { lista: misturar(fontes), key: top.c.key, origem: `outro vilão perto do seu stack (${top.c.vilao} a ${top.c.stack}bb)` };
  }

  // Multiway pós-flop: o estudo mais parecido com a mão primeiro, em toda banda. Mesmos Villains (quem segue na
  // mão) > mesmo nº de vilões > qualquer multiway > heads-up. Medido no estudo de 13/10/2026: nas bandas de baixo,
  // estudo MW acerta bem mais que HU numa mão MW (BASE no river 88,9% x 53,1%). villains = 'UTG1 / HJ' na ordem
  // da mesa (a mesma do transform.js). Só o pós-flop MW passa.
  function doVillains(lista, villains) {
    if (!villains || !lista) return lista;
    const mesmos = lista.filter(a => a.vil === villains);
    if (mesmos.length) return mesmos;
    const n = villains.split(' / ').length;
    const mesmoN = lista.filter(a => a.vil && a.vil.split(' / ').length === n);
    if (mesmoN.length) return mesmoN;
    const mw = lista.filter(a => a.mw);
    return mw.length ? mw : lista;
  }

  // Tamanho em BB na chave do NÓ: centésimos, a mesma conta do transform.js (_bbDaLinha). '' = sem tamanho.
  function bbChave(bb) {
    const n = Number(bb);
    return n > 0 ? String(Math.round(n * 100) / 100) : '';
  }

  // Valores distintos de um campo das linhas, na ordem em que aparecem (selo do EXATO).
  function distintos(lista, campo) {
    return [...new Set(lista.map(a => a[campo]).filter(v => v != null && v !== ''))];
  }

  // Tamanho em BB (bbChave) do lançamento mais perto da Bet Vilão, em razão: 2,1 fica com o de 2, não com
  // o de 2,3. No banco de 01/11/2026 nenhum lançamento divide a célula com outro tamanho, então é sempre o
  // único que há. Sem Bet Vilão, o primeiro lançado.
  function tamanhoMaisPerto(lista, bb) {
    const alvo = Number(bb);
    let tam = bbChave(lista[0].bb), dist = Infinity;
    if (!(alvo > 0)) return tam;
    for (const a of lista) {
      const n = Number(a.bb);
      if (!(n > 0)) continue;
      const d = Math.abs(Math.log(n / alvo));
      if (d < dist) { dist = d; tam = bbChave(n); }
    }
    return tam;
  }

  // Banda EXATO (dict ABSURDA): vira NÓ quando o lançamento da mão foi estudado com o Format escrito na
  // planilha (DB.COBERTURA, montado no transform.js). Senão segue EXATO e leva o motivo pro selo.
  //   Pré-flop, o NÓ é um lançamento só, nunca média (pedido do Lucas, 12/10/2026): mesmos Villains
  //   (os callers marcados; '' com 0/1 vilão) e Format escrito. O tamanho que conta é a categoria, que já
  //   está na chave da célula: Open - Padrão junta os opens de 2 a 2,3 BB da biblioteca, e a Bet Vilão de
  //   2,1 casa o estudo de 2 (pedido do Lucas, 01/11/2026: ele lança por categoria, nunca por centésimo).
  //   Sem os Villains da mão, a média da célula.
  //   Pós-flop o NÓ pode ser média: heads-up, a célula com o Format escrito; multiway, o lançamento dos
  //   vilões que estão na mão (MW sem Villains na planilha não vira NÓ).
  // pendente = { motivo, est? }: callers (faltam marcar), villains (esses Villains não foram lançados),
  // semVillains (MW sem a coluna preenchida), format (Format vazio).
  function casarExato(c, lista, DB, formato, villains, bb) {
    const cob = (DB.COBERTURA && DB.COBERTURA[formato]) || {};
    const r = { actionsList: lista, matchType: c.matchType, matchedKey: c.key, dict: c.dict };
    const pendente = (motivo, est) => { r.pendente = est && est.length ? { motivo, est } : { motivo }; return r; };
    if (String(c.key).startsWith('PREFLOP_')) {
      if (cob[c.key] && typeof cob[c.key] === 'object') r.cobertura = cob[c.key];
      if (villains == null) return pendente('callers');
      const doVil = lista.filter(a => (a.vil || '') === villains);
      if (!doVil.length) return pendente('villains', distintos(lista, 'vil'));
      const tam = tamanhoMaisPerto(doVil, bb);
      r.actionsList = doVil.filter(a => bbChave(a.bb) === tam);
      if (cob[c.key + (villains ? '|' + villains : '') + (tam ? '|' + tam : '')] !== 1) return pendente('format');
      r.matchType = 'NO';
      return r;
    }
    if (villains) {
      const doVil = lista.filter(a => a.vil === villains);
      if (!doVil.length) { r.actionsList = doVillains(lista, villains); return lista.some(a => a.vil) ? pendente('villains', distintos(lista, 'vil')) : pendente('semVillains'); }
      r.actionsList = doVil;
      if (cob[c.key + '|' + villains] !== 1) return pendente('format');
    } else if (cob[c.key] !== 1) {
      return pendente('format');
    }
    r.matchType = 'NO';
    return r;
  }

  // Pré-flop. Mão com estudo no EXATO: casarExato (NÓ ou EXATO). Sem ele, do mais parecido ao mais
  // grosso (ordem medida, ver EMPRESTIMO):
  //   1. irmão de tamanho: mesmo stack e vilão, outro tamanho de aposta (eixo monotônico);
  //   2. mesmo spot até 1,6x de stack;
  //   3. outros vilões até 1,6x de stack;
  //   4. PRE_STACK: mesmo stack, vilões juntos;
  //   5. mesmo spot até 2,5x de stack;
  //   6. médias que soltam o stack: PRÓXIMO (AUXILIAR), depois ANÁLOGO (GENÉRICA).
  // Sem estudo no EXATO, tudo é empréstimo e sai com o selo dele (pedido do Lucas, 31/10/2026): INFERIDA
  // quando a célula está marcada Inferido? = SIM (sem estudo possível, não é lacuna), VIZINHO quando só
  // falta estudar. O PRE_STACK era FORTE e contava como sólido; agora é VIZINHO/INFERIDA com dict
  // PRE_STACK (o guardião de stack não mexe: a fonte é do mesmo stack). As médias seguem PRÓXIMO/ANÁLOGO
  // na mão sem estudo e viram INFERIDA na célula marcada. Estudo lançado na célula vence a marca.
  // As bandas abaixo do EXATO juntam células de agressores e nº de vilões diferentes: os Villains de lá
  // não são os da sua mão, então o pré-flop não filtra por eles. `origem` diz de onde veio o empréstimo.
  const DEGRAU_BETCAT_PRE = {
    'Min-Open': 0, 'Open - Padrão': 1, 'Open - Alto': 2, 'Open - Muito Alto': 3,
    'Min-Iso': 0, 'Iso - Padrão': 1, 'Iso - Médio': 2, 'Iso - Alto': 3, 'Iso - Overbet': 4,
    'SB - Min': 0, 'SB - Curto': 1, 'SB - Longo': 2,
    'Baixo': 0, 'Médio': 1, 'Alto': 2,
    'Squeeze - Baixo': 0, 'Squeeze - Médio': 1, 'Squeeze - Alto': 2
  };

  function _degrauBetcatDaChavePre(key) {
    const s = String(key || '');
    if (!s.startsWith('PREFLOP_')) return null;
    const iUlt = s.lastIndexOf('_');
    if (iUlt < 0) return null;
    const cat = s.slice(iUlt + 1);
    return Object.prototype.hasOwnProperty.call(DEGRAU_BETCAT_PRE, cat) ? { cat, degrau: DEGRAU_BETCAT_PRE[cat] } : null;
  }

  function _ehFoldDominantePre(lista) {
    if (!Array.isArray(lista) || !lista.length) return false;
    let tot = 0, fold = 0;
    for (const a of lista) {
      const f = Number(a && a.freq) || 0;
      tot += f;
      if (String((a && a.type) || '').toUpperCase().includes('FOLD')) fold += f;
    }
    return tot > 0 && (fold / tot) >= 0.60;
  }

  function casarPreflop(candidatos, DB, formato, villains, bb) {
    const exato = candidatos[0];
    const doExato = exato.dict === 'ABSURDA' ? listaReal(DB, exato, formato) : null;
    if (doExato) return casarExato(exato, doExato, DB, formato, villains, bb);
    const inferida = !!(DB.INFERIDA && DB.INFERIDA[formato] && DB.INFERIDA[formato][exato.key]);
    const emprestimo = r => Object.assign({ actionsList: r.lista, matchType: inferida ? 'INFERIDA' : 'VIZINHO', matchedKey: r.key, origem: r.origem }, r.dict ? { dict: r.dict } : {});
    const banda = (...dicts) => {
      for (const c of candidatos) {
        if (!dicts.includes(c.dict)) continue;
        const lista = listaReal(DB, c, formato);
        if (lista) return { actionsList: lista, matchType: c.matchType, matchedKey: c.key, dict: c.dict };
      }
      return null;
    };
    const infoAlvo = _degrauBetcatDaChavePre(exato.key);
    for (const c of candidatos) {
      if (!c.betSizeSibling) continue;
      const lista = listaReal(DB, c, formato);
      if (!lista) continue;
      // Monotonicidade estrita no eixo de tamanho de aposta:
      // Se você enfrenta uma aposta MAIOR que a estudada no irmão (dAlvo > dIrmao):
      //   - Herdar FOLD é sempre monotônico (se já folda contra 2x, também folda contra 3.5x/5x!).
      //   - Herdar CALL/RAISE/ALL-IN pulando >= 2 degraus (ex.: Open - Padrão -> Open - Muito Alto, Baixo -> Alto)
      //     ou entrando em overbet de abertura (Open - Muito Alto / Iso - Overbet) a partir de sizing menor é proibido!
      const infoIrmao = infoAlvo ? _degrauBetcatDaChavePre(c.key) : null;
      if (infoAlvo && infoIrmao && infoAlvo.degrau > infoIrmao.degrau && !_ehFoldDominantePre(lista)) {
        const salto = infoAlvo.degrau - infoIrmao.degrau;
        const ehTopoOverbet = infoAlvo.cat === 'Open - Muito Alto' || infoAlvo.cat === 'Iso - Overbet';
        if (salto >= 2 || ehTopoOverbet) continue;
      }
      return emprestimo({ lista, key: c.key, origem: 'mesmo spot, outro tamanho de aposta' });
    }
    const doStack = candidatos.filter(c => c.stackSibling === true);
    const perto = porStack(doStack, DB, EMPRESTIMO.perto, formato);
    if (perto) return emprestimo(perto);
    const outroVilao = porVilao(candidatos.filter(c => c.vilaoSibling === true), DB, formato);
    if (outroVilao) return emprestimo(outroVilao);
    const forte = banda('PRE_STACK');
    if (forte) return emprestimo({ lista: forte.actionsList, key: forte.matchedKey, origem: 'mesmo stack, vilões juntos', dict: 'PRE_STACK' });
    const longe = porStack(doStack, DB, EMPRESTIMO.longe, formato);
    if (longe) return emprestimo(longe);
    const media = banda('AUXILIAR', 'GENERICA');
    if (media && inferida) return emprestimo({ lista: media.actionsList, key: media.matchedKey, origem: media.dict === 'AUXILIAR' ? 'média de todos os stacks e vilões' : 'média da mão em qualquer posição' });
    // Célula marcada sem nada para emprestar: a REDE do app responde, e o selo segue INFERIDA.
    return media || { actionsList: [], matchType: inferida ? 'INFERIDA' : '', matchedKey: inferida ? exato.key : '' };
  }

  // Casamento genérico: tenta os candidatos em ordem, 1º hit vence. Puro (recebe o
  // DB), pra ser testável e espelhável no worker. O pré-flop tem a cascata própria (casarPreflop).
  //
  // formato: o Format da mão (seletor do app). Toda banda usa só as linhas dele.
  // villains: os vilões além do agressor, na ordem da mesa ('UTG1 / HJ'). Pré-flop: '' com 0/1 vilão,
  //   os callers marcados quando completos, null quando falta marcar. Pós-flop: quem segue na mão no
  //   multiway, null no heads-up.
  // bb: pré-flop, a aposta que você enfrenta em BB (Bet Vilão); null sem tamanho (RFI, limp, all-in).
  // NÓ: o lançamento da mão estudado com o Format escrito (casarExato) sai como matchType 'NO'.
  function casar(candidatos, DB, formato, villains, bb) {
    if (!candidatos || !candidatos.length) return { actionsList: [], matchType: '', matchedKey: '' };
    formato = formato || FORMATO_PADRAO;
    if (String(candidatos[0].key || '').startsWith('PREFLOP_')) return casarPreflop(candidatos, DB, formato, villains, bb);
    for (const c of candidatos) {
      let lista = doFormato(c.key && DB[c.dict] ? DB[c.dict][c.key] : null, formato);
      if (lista && lista.length && c.preferirHU) {
        const soHU = lista.filter(a => !a.mw); // pote HU: estudo multiway só se a banda não tiver HU
        if (soHU.length) lista = soHU;
      }
      if (!lista || !lista.length) continue;
      if (c.dict === 'ABSURDA') return casarExato(c, lista, DB, formato, villains, bb);
      return { actionsList: doVillains(lista, villains), matchType: c.matchType, matchedKey: c.key, dict: c.dict };
    }
    return { actionsList: [], matchType: '', matchedKey: '' };
  }

  global.Identidade = { gerarCandidatosPostflop, candidatosComCompromisso, gerarCandidatosPreflop, casar, doVillains, bbChave, parseTextura, classeTextura, transicao, familiaForca, canonizarMaoExata, FORMATO_PADRAO };
})(typeof window !== 'undefined' ? window : globalThis);

// Ponte CommonJS pros testes em node.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).Identidade;
}
