// Transforma linhas brutas das abas no DB hierárquico v8 que o frontend espera.
// Porte fiel da lógica de puxarBancoDeDados (Motor.gs) — schema idêntico.

// classeTextura/familiaForca: relaxam textura (classe de board) e força (família, tira
// sufixo de draw). Fonte única compartilhada com o frontend — as chaves CLUSTER/FAMILIA
// casam dos dois lados.
const { classeTextura, familiaForca, canonizarMaoExata, transicao } = require('../public/identidade.js');
// Classe de mão / ação / sequência da calibração do range pós-flop: as mesmas funções que o app usa
// para estreitar o range do vilão (public/range-postflop.js).
const RangePostflop = require('../public/range-postflop.js');
// Ordem da mesa e quem pode ser Villains em cada nó: o mesmo módulo da grade de vilões do app.
const ViloesMao = require('../public/viloes-mao.js');
// Textura do board e força da mão a partir das cartas (coluna Board + Mao_Exata): o classificador do app.
const MaoBoard = require('../public/mao-board.js');
// Modelo aprendido do range do vilão (treinado aqui a cada carga), a tabela-base que entra no treino e o avaliador
// de mão do showdown (o mesmo ranking que o worker usa para o percentil na previsão).
const RangeModelo = require('../public/range-modelo.js');
const RangeBase = require('../public/range-base.js');
const { eval7Fast } = require('../public/showdown.js');
// Categoria do re-raise do pré-flop (3-bet, squeeze, 4-bet) pelo tamanho em BB, e os tamanhos do estudo que servem de
// régua (o open do RFI, o 3-bet do nó): a mesma conta do app.
const CategoriaPre = require('../public/categoria-pre.js');
const ApostaPadrao = require('../public/aposta-padrao.js');

const DB_SCHEMA = 38; // v38: vs_3Bet também usa degraus normais (Baixo/Médio/Alto) sem família Squeeze -
const MAX_WARNINGS_DB = 50;

// Format do estudo (coluna Format). Vazio vale CHIP / EV: todo estudo anterior à coluna é chip EV.
// A linha só ganha `fmt` quando é de OUTRO Format — as bandas nunca misturam Formats (casar filtra).
const FORMATO_PADRAO = 'CHIP / EV';
const MESA = ViloesMao.MESA;
const MAX_VILLAINS_INVALIDO = 200;
const MAX_FAIXAS = 30;

// Grafia livre do CHIP / EV ("CHIP/EV", "chip / ev") casa com o padrão; outro valor fica em caixa
// alta com a grafia da planilha. '' = vazio.
function _formato(bruto) {
  if (bruto == null || bruto === '') return '';
  const s = String(bruto).trim();
  if (!s) return '';
  const u = s.toUpperCase().replace(/\s+/g, ' ');
  return u.replace(/[^A-Z0-9]/g, '') === 'CHIPEV' ? FORMATO_PADRAO : u;
}

// Villains: os vilões além do Vilão (PFR_Position, o agressor que você enfrenta: no raise e 3-bet, quem deu o
// 3-bet). A planilha separa com '/' ('BTN / SB') ou '-' ('UTG1 - HJ'); devolve as posições na ordem da mesa,
// então 'SB / BTN' e 'BTN - SB' são o mesmo.
const SEM_VILLAINS = Object.freeze({ lista: Object.freeze([]) });
function _villains(bruto) {
  if (bruto == null || bruto === '') return SEM_VILLAINS;
  const s = String(bruto).trim();
  if (!s || s === '-') return SEM_VILLAINS;
  const toks = s.split(/[\/,\-]+/).map(t => t.trim().toUpperCase()).filter(Boolean);
  const fora = toks.filter(t => !MESA.includes(t));
  if (fora.length) return { lista: [], erro: `posição desconhecida: ${fora.join(', ')}` };
  if (new Set(toks).size !== toks.length) return { lista: [], erro: 'posição repetida' };
  return { lista: toks.sort((a, b) => MESA.indexOf(a) - MESA.indexOf(b)) };
}

// Célula com 0/1 vilão não tem Villains: a cobertura só olha o nº (não lê as cadeiras).
const CEL_SEM_VILLAINS = [Object.freeze({ n: 0 }), Object.freeze({ n: 1 })];

// Cadeiras da célula pré-flop (você, o Vilão, nº de vilões, tipo de nó), lidas só quando
// usadas: no validador de Villains e na primeira linha de cada célula (COBERTURA). RFI não tem vilão.
function _cadeiras(row, hdr, rfi, n, acao) {
  const S = nome => String(row[hdr[nome]] == null ? '' : row[hdr[nome]]).trim();
  return { hero: S('My_Position'), pfr: rfi ? '-' : S('PFR_Position'), n, acao };
}

// Coluna Board (as cartas exatas da mesa na rua, 'Ke9o8e'): a textura e a força saem do mesmo classificador do
// app (mao-board.js), não do que foi digitado. Assim um ajuste futuro na identificação só re-deriva as chaves,
// sem refazer estudo. Devolve null sem Board na linha; { erro } quando o Board não fecha com a aba e a mão.
const CARTAS_DA_RUA = { F: 3, T: 4, R: 5 };
function _doBoard(row, hdr, sheetName) {
  const bruto = String(row[hdr['Board']] == null ? '' : row[hdr['Board']]).trim();
  if (!bruto) return null;
  const board = MaoBoard.parseCartas(bruto);
  const hole = MaoBoard.parseCartas(row[hdr['Mao_Exata']]);
  const n = CARTAS_DA_RUA[sheetName[0]];
  if (!board || board.length !== n) return { erro: `Board "${bruto}" não tem ${n} cartas válidas` };
  if (!hole || hole.length !== 2) return { erro: `Mao_Exata inválida para derivar a força` };
  const chaves = new Set(board.map(c => c.r * 4 + c.s));
  if (hole.some(c => chaves.has(c.r * 4 + c.s))) return { erro: `carta repetida entre Board e Mao_Exata` };
  // Turn/river: a textura da rua de trás (Board_Flop / Board_Turn) sai das mesmas cartas, sem a última.
  const anterior = n > 3 ? MaoBoard.textura(board.slice(0, -1)).rotulo : '';
  return { textura: MaoBoard.textura(board).rotulo, forca: MaoBoard.forca(hole, board).rotulo, anterior };
}

// Tipo do nó pré-flop da linha (a vs_Limp não tem a coluna: vem do TAB_META).
function _acaoPre(row, hdr, sheetName) {
  return sheetName === 'RFI' ? 'Unopened' : _valCampo(row, hdr, 'Action_Type', TAB_META[sheetName]);
}

// Quem pode ser Villains em cada nó (só quem já está no pote quando a ação chega em você): ver
// ViloesMao.universo, que a grade de vilões do app também usa.
const _universoVillains = ViloesMao.universo;

// Nº de combinações de Villains que fecham a célula: as de n−1 cadeiras do universo (nos frios, com os
// raises de antes do Vilão entre elas).
function _totalVillains(cel) {
  return ViloesMao.combinacoes(_universoVillains(cel), cel.n - 1);
}

// A lista não fecha com a linha? Pré-flop: são os n−1 vilões além do Vilão, nunca você nem ele. Pós-flop:
// só existe em pote multiway, e IP com o BTN na mão é impossível (IP = você fala por último entre os que
// estão na mão; o BTN sempre fala por último). null = ok.
function _erroVillains(lista, ctx) {
  if (ctx.preflop) {
    const esperado = Math.max(0, ctx.n - 1);
    // vs 3-bet em cima do seu call: quem abriu vem nos Villains mesmo tendo largado o squeeze (ViloesMao.separarAbridor).
    const { abridor, noPote } = ViloesMao.separarAbridor(ctx.acao, ctx.hero, ctx.n, lista);
    if (noPote.length !== esperado) {
      return `${lista.length} posição(ões) com ${ctx.n} vilão(ões) no pote (esperado ${esperado}${ctx.acao === 'vs_3Bet' && !abridor ? ', mais quem abriu se você pagou o open' : ''})`;
    }
    if (lista.includes(ctx.hero)) return `inclui a sua posição (${ctx.hero})`;
    if (lista.includes(ctx.pfr)) return `inclui o Vilão (${ctx.pfr})`;
    const u = _universoVillains(ctx);
    const fora = lista.filter(p => !u.cadeiras.includes(p));
    if (fora.length) return `${fora.join(', ')} não está no pote quando a ação chega em você (${ctx.acao} contra ${ctx.pfr})`;
    // Frio com os raises de antes do Vilão faltando: é a convenção antiga (Vilão = quem abriu), anterior a 14/10/2026.
    if (!ViloesMao.listaValida(u, lista)) {
      return u.minAntes === 1
        ? `ninguém antes do ${ctx.pfr}: o Vilão é quem deu o 3-bet, e o open vem de quem fala antes dele`
        : `faltam os raises de antes do ${ctx.pfr}: o Vilão é quem deu o último raise, e ${u.minAntes} cadeiras dos Villains falam antes dele`;
    }
    return null;
  }
  if (!ctx.mw) return 'pote heads-up não tem Villains';
  if (ctx.ip && lista.includes('BTN')) return 'IP com o BTN na mão: o BTN fala por último';
  return null;
}

// Um lançamento = uma estratégia completa da célula EXATO: mesmo Villains, mesmo Format e, no pré-flop,
// o mesmo tamanho em BB que você enfrentou (Bet_Raise_Size_BB). A célula junta lançamentos diferentes
// (média no EXATO); dois com o mesmo id são repetição.
function _idLancamento(a) {
  return (a.vil || '') + '|' + (a.fmt || FORMATO_PADRAO) + '|' + (a.bb != null ? a.bb : '');
}

// Tamanho em BB que você enfrentou no pré-flop, arredondado em centésimos (a mesma conta do app ao montar
// a chave do NÓ). All-in fica sem: o shove é o stack, que a chave já tem; e o campo do app recebe o
// stack digitado, não o bucket da planilha. null = sem tamanho (RFI, vs_Limp, coluna vazia).
function _bbDaLinha(row, hdr, sheetName) {
  if (!('Bet_Raise_Size_BB' in hdr)) return null;
  const meta = TAB_META[sheetName];
  if (_valCampo(row, hdr, 'Action_Type', meta) === 'vs_All-in' || _valCampo(row, hdr, 'Bet_Raise_Category', meta) === 'All-in Total') return null;
  const n = Number(String(row[hdr['Bet_Raise_Size_BB']] == null ? '' : row[hdr['Bet_Raise_Size_BB']]).replace(',', '.'));
  return n > 0 ? Math.round(n * 100) / 100 : null;
}

// Categoria do re-raise da linha pré-flop (3-bet, squeeze e 4-bet; no seu open, no seu call e nos frios) re-derivada do
// tamanho em BB pela régua do app (categoria-pre.js), no lugar da coluna: a régua mudou em 20/11/2026 (vezes o open ou
// o 3-bet, squeeze em família própria) e o estudo já lançado, na planilha e no acervo, entra nela sem refazer nada. A
// coluna só vale no All-in Total e na linha sem o tamanho. Uma conta por linha em cada carga (a chave lê três vezes).
let _catPreDaLinha = new WeakMap();
function _categoriaPre(row, hdr, meta) {
  if (_catPreDaLinha.has(row)) return _catPreDaLinha.get(row);
  const S = n => (n in hdr ? String(row[hdr[n]] == null ? '' : row[hdr[n]]).trim() : '');
  const guardada = S('Bet_Raise_Category');
  const acao = _valCampo(row, hdr, 'Action_Type', meta);
  let cat = guardada;
  if (CategoriaPre.ehReRaise(acao) && guardada !== 'All-in Total') {
    const n = Number(S('Num_Players_In_Pot')) || 1;
    const hero = S('My_Position');
    const vil = _villains(row[hdr['Villains']]);
    const { abridor, noPote } = ViloesMao.separarAbridor(acao, hero, n, vil.erro ? [] : vil.lista);
    cat = CategoriaPre.categoria({
      acao, aposta: Number(S('Bet_Raise_Size_BB').replace(',', '.')), stack: Number(_valCampo(row, hdr, 'STACK', meta)),
      heroPos: hero, vilaoPos: S('PFR_Position'), qtd: n, callers: noPote, abridor
    }) || guardada;
  }
  _catPreDaLinha.set(row, cat);
  return cat;
}

// Tamanhos que o seu estudo usa no pré-flop, lidos antes das chaves: a categoria do re-raise mede o tamanho em vezes
// o open ou o 3-bet do nó, e esses saem do próprio estudo (ApostaPadrao.referenciaPre).
//   PRE  = [acao, herói, agressor, nº de vilões, stack, tamanho em BB, mãos estudadas] (coluna Bet_Raise_Size_BB);
//   OPEN = [cadeira, stack, raise do RFI em BB] (coluna Sizing do RFI: o tamanho mais lançado da cadeira no stack).
// Só estudo de verdade em CHIP / EV (fora a linha Inferido? = SIM e a de frequência 0), como o resto do PADRAO_APOSTA.
function _tamanhosDoEstudo(dadosPorAba) {
  const grupos = new Map(), opens = new Map();
  for (const sheetName of Object.keys(dadosPorAba)) {
    const config = CONFIG_ABAS[sheetName];
    const rows = dadosPorAba[sheetName];
    if (!config || config.tipo !== 'PRE' || !rows || !rows.length || !_ehCabecalho(rows[0])) continue;
    const hdr = _mapaCabecalho(rows[0]);
    const meta = TAB_META[sheetName];
    const S = (row, n) => (n in hdr ? String(row[hdr[n]] == null ? '' : row[hdr[n]]).trim() : '');
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row) continue;
      const formato = _formato(row[hdr['Format']]);
      const tipo = S(row, 'Recommended_Action').toUpperCase();
      if ((formato && formato !== FORMATO_PADRAO) || S(row, 'Inferido?').toUpperCase() === 'SIM') continue;
      if (!tipo || tipo === 'UNDEFINED' || tipo === 'NULL' || !(parseFloat(S(row, 'Frequency').replace('%', '').replace(',', '.')) > 0)) continue;
      if (sheetName === 'RFI') {
        const tam = parseFloat(S(row, 'Sizing').replace(',', '.'));
        if (tipo !== 'RAISE' || !(tam > 0)) continue;
        const id = S(row, 'My_Position') + '|' + _valCampo(row, hdr, 'STACK', meta);
        const m = opens.get(id) || new Map();
        opens.set(id, m.set(tam, (m.get(tam) || 0) + 1));
        continue;
      }
      const tam = Number(S(row, 'Bet_Raise_Size_BB').replace(',', '.'));
      if (!(tam > 0)) continue;
      const grupo = [_valCampo(row, hdr, 'Action_Type', meta), S(row, 'My_Position'), S(row, 'PFR_Position'),
        S(row, 'Num_Players_In_Pot'), _valCampo(row, hdr, 'STACK', meta), tam].join('|');
      if (!grupos.has(grupo)) grupos.set(grupo, new Set());
      grupos.get(grupo).add(S(row, 'My_Hand'));
    }
  }
  const PRE = [...grupos].map(([grupo, maos]) => {
    const [acao, hero, pfr, n, stack, tam] = grupo.split('|');
    return [acao, hero, pfr, Number(n) || 1, Number(stack), Number(tam), maos.size];
  });
  const OPEN = [...opens].map(([id, m]) => {
    const [pos, stack] = id.split('|');
    return [pos, Number(stack), [...m].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]];
  }).filter(r => r[1] > 0).sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);
  return { PRE, OPEN };
}

function _agrupar(acoes, chaveDe) {
  const m = new Map();
  for (const a of acoes) {
    const k = chaveDe(a);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(a);
  }
  return m;
}

// Linhas seguidas da planilha viram faixas [início, fim] pro validador apontar onde mexer. anterior =
// a última linha de dado da aba: a faixa só continua se nenhuma linha de dado ficou de fora no meio.
function _contarFaixa(porAba, aba, linha, anterior, extra) {
  const r = porAba[aba] || (porAba[aba] = Object.assign({ linhas: 0, faixas: [] }, extra));
  r.linhas++;
  const ult = r.faixas[r.faixas.length - 1];
  if (ult && ult[1] === anterior) ult[1] = linha;
  else if (r.faixas.length < MAX_FAIXAS) r.faixas.push([linha, linha]);
  else r.faixasCortadas = true;
}

// Todas as linhas com o Format escrito na planilha (CHIP / EV marcado em `explicitos`; outro Format
// tem `fmt`, que só existe escrito).
function _formatoEscrito(linhas, explicitos) {
  return linhas.every(a => a.fmt || explicitos.has(a));
}

// O que já foi estudado na célula EXATO pré-flop com 2+ vilões, num Format, pro selo do EXATO: os
// Villains lançados entre as combinações possíveis (n−1 cadeiras do universo), linhas sem Villains e
// Format vazio. Não decide o NÓ: ele é de um lançamento só (o dos callers que você marcou, ver
// _noDoLancamento). Célula de 0/1 vilão não tem Villains: o selo dela sai do próprio casar.
function _coberturaCelula(linhas, cel, explicitos) {
  const todosExplicitos = _formatoEscrito(linhas, explicitos);
  if (cel.n <= 1) return null;
  const tot = _totalVillains(cel);
  if (tot <= 0) return null; // nó que a ordem de ação não monta (CO contra open do HJ e 3-bet)
  const porVil = _agrupar(linhas, a => a.vil || '');
  let sv = 0;
  if (porVil.has('')) sv = Math.max(1, Math.round(porVil.get('').reduce((s, a) => s + a.freq, 0)));
  const ordem = v => v.split(' / ').map(p => MESA.indexOf(p));
  const est = [...porVil.keys()].filter(Boolean).sort((x, y) => {
    const a = ordem(x), b = ordem(y);
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  });
  const out = { est, tot };
  if (sv) out.sv = sv;
  if (!todosExplicitos) out.fv = 1;
  return out;
}

// Chave do NÓ de um lançamento: a célula EXATO + os Villains + o tamanho em BB, cada um só quando existe.
// O casar (identidade.js) monta a mesma com os callers marcados e o tamanho do lançamento deles mais perto da
// Bet Vilão (o tamanho conta pela categoria, que já está na célula: 2,1 casa o estudo de 2); bate = NÓ.
function _noDoLancamento(chave, vil, bb) {
  return chave + (vil ? '|' + vil : '') + (bb != null ? '|' + bb : '');
}

// Fonte única da verdade. Mesmo formato de Motor.gs, com .tipo (PRE/POS) por aba.
const CONFIG_ABAS = {
  "RFI": { tipo: 'PRE', colAction: 4, colFreq: 5, colSizing: 6 },
  "vs_Limp": { tipo: 'PRE', colAction: 8, colFreq: 9, colSizing: 10 },
  "vs_Open": { tipo: 'PRE', colAction: 10, colFreq: 11, colSizing: 12 },
  "vs_Squeeze": { tipo: 'PRE', colAction: 10, colFreq: 11, colSizing: 12 },
  "vs_RR": { tipo: 'PRE', colAction: 10, colFreq: 11, colSizing: 12 },
  "vs_RRR": { tipo: 'PRE', colAction: 10, colFreq: 11, colSizing: 12 },
  "F_LIMP": { tipo: 'POS', colAction: 13, colFreq: 14, colSizing: 15 },
  "F_SRP": { tipo: 'POS', colAction: 14, colFreq: 15, colSizing: 16 },
  "F_RR": { tipo: 'POS', colAction: 15, colFreq: 16, colSizing: 17 },
  "T_CHECK": { tipo: 'POS', colAction: 14, colFreq: 15, colSizing: 16 },
  "T_SRP": { tipo: 'POS', colAction: 15, colFreq: 16, colSizing: 17 },
  "T_RR": { tipo: 'POS', colAction: 16, colFreq: 17, colSizing: 18 },
  "R_CHECK": { tipo: 'POS', colAction: 14, colFreq: 15, colSizing: 16 },
  "R_SRP": { tipo: 'POS', colAction: 15, colFreq: 16, colSizing: 17 },
  "R_RR": { tipo: 'POS', colAction: 16, colFreq: 17, colSizing: 18 }
};

// PISO — nível-piso automático, abaixo de GENÉRICA (só postflop). NÃO é aba manual:
// cada linha postflop estudada também é arquivada sob a chave grossa `força_ação`
// (dropa board, stack, vilão, posição, tamanho da aposta). Vários spots colapsam nela
// e a média por tipo de ação emerge no render — igual GENÉRICA/AUXILIAR. É a média
// "o que faço com essa força nessa sequência de ação, no geral". Só cai na rede
// computada (floor-net.js) se a força+ação nunca foi estudada em board nenhum.
const ABAS_DE_DADOS = Object.keys(CONFIG_ABAS);

function _addWarning(arr, aba, linha, tipo, mensagem) {
  if (arr.length >= MAX_WARNINGS_DB) return;
  arr.push({ aba, linha, tipo, mensagem });
}

function _inserirSeExistir(chave, acaoObj, dicionarioAlvo) {
  if (!chave || chave === '' || chave === '-') return null;
  if (!dicionarioAlvo[chave]) dicionarioAlvo[chave] = [];
  dicionarioAlvo[chave].push(acaoObj);
  return dicionarioAlvo[chave];
}

function _prefixoDaAba(sheetName) {
  if (sheetName.startsWith('F_')) return 'FLOP_';
  if (sheetName.startsWith('T_')) return 'TURN_';
  if (sheetName.startsWith('R_')) return 'RIVER_';
  return 'PREFLOP_';
}

function _isPosFlop(sheetName) {
  return sheetName.startsWith('F_') || sheetName.startsWith('T_') || sheetName.startsWith('R_');
}

// ---------------------------------------------------------------------------
// COMPOSIÇÃO DE CHAVES POR CABEÇALHO (modo header)
// Substitui a leitura das colunas-chave ABSURDA…GENÉRICA por composição em código
// a partir das colunas de dimensão, lidas por NOME. Provado 100% idêntico às
// chaves antigas contra os dados (20.5k linhas). Com isso as colunas-chave
// viram deletáveis e incluir/excluir dimensão é edição só aqui.
// A ordem dos campos veio das fórmulas CONCAT do LANÇAMENTO. 'SEQ'/'STACK' resolvem
// a coluna real por nome; 'pot' é constante por aba (ou coluna Pot_Type nas RR);
// Agg_Def/Action_Type ausentes = constante por aba (NEUTRO / vs_Limp).
// ---------------------------------------------------------------------------
const KEY_FIELDS = {
  FLOP: {
    // EXATO com a força também no flop (13/10/2026): sem ela, o mesmo combo em boards diferentes da mesma textura
    // dividia a célula (AJ com sequência nuts em KQT herdava o fold de AJ em K98).
    keyAbsurda: ['Agg_Def', 'Position_vs_Agg', 'Board_Texture', 'My_Hand_Strength', 'Mao_Exata', 'SEQ', 'Villain', 'STACK', 'Bet_Raise_Category'],
    keyPerfeita: ['Agg_Def', 'Position_vs_Agg', 'Board_Texture', 'My_Hand_Strength', 'SEQ', 'Villain', 'STACK', 'Bet_Raise_Category'],
    // Villain-agnósticas (só usadas no lookup MULTIWAY): EXATO/FORTE SEM a coluna Villain — casam
    // o estudo HU do combo/força exatos, ignorando contra qual vilão você estudou.
    keyExatoVA: ['Agg_Def', 'Position_vs_Agg', 'Board_Texture', 'My_Hand_Strength', 'Mao_Exata', 'SEQ', 'STACK', 'Bet_Raise_Category'],
    keyForteVA: ['Agg_Def', 'Position_vs_Agg', 'Board_Texture', 'My_Hand_Strength', 'SEQ', 'STACK', 'Bet_Raise_Category'],
    // VILÃO/STACK: FORTE sem a textura, soltando depois o vilão (STACK) ou o stack (VILAO).
    // Villain_Class = 'HU'/'MW': o STACK junta vilões HU mas nunca mistura estudo multiway.
    keyVilaoStack: ['Agg_Def', 'Position_vs_Agg', 'My_Hand_Strength', 'SEQ', 'Villain', 'STACK', 'Bet_Raise_Category'],
    keyStack: ['Agg_Def', 'Position_vs_Agg', 'My_Hand_Strength', 'SEQ', 'Villain_Class', 'STACK', 'Bet_Raise_Category'],
    keyVilao: ['Agg_Def', 'Position_vs_Agg', 'My_Hand_Strength', 'SEQ', 'Villain', 'Bet_Raise_Category'],
    keyAuxiliar: ['Agg_Def', 'Position_vs_Agg', 'Board_Texture', 'My_Hand_Strength', 'SEQ', 'Bet_Raise_Category'],
    keyGen: ['Agg_Def', 'Position_vs_Agg', 'Board_Texture', 'My_Hand_Strength', 'SEQ'],
    keyCluster: ['Agg_Def', 'Position_vs_Agg', 'Board_Texture_Class', 'My_Hand_Strength', 'SEQ'],
    // POSIÇÃO: CLUSTER sem a textura. Segura papel+posição+pot, dropa o board.
    keyPosicao: ['Agg_Def', 'Position_vs_Agg', 'My_Hand_Strength', 'SEQ']
  },
  TR: {
    // EXATO com a textura da rua de trás (Board_Flop no turn, Board_Turn no river, 13/10/2026): o mesmo turn vindo
    // de flops diferentes é outro spot do solver. Só a EXATO: do FORTE pra baixo os flops entram na média.
    keyAbsurda: ['PFR', 'Agg_Def', 'Position_vs_Agg', 'BOARD_ANTERIOR', 'Board_Texture', 'My_Hand_Strength', 'Mao_Exata', 'SEQ', 'Villain', 'STACK', 'Bet_Raise_Category'],
    keyPerfeita: ['PFR', 'Agg_Def', 'Position_vs_Agg', 'Board_Texture', 'My_Hand_Strength', 'SEQ', 'Villain', 'STACK', 'Bet_Raise_Category'],
    // TRANSIÇÃO: a FORTE com o que a carta da rua fez (identidade.js transicao) no lugar da textura exata.
    keyTransicao: ['PFR', 'Agg_Def', 'Position_vs_Agg', 'TRANSICAO', 'My_Hand_Strength', 'SEQ', 'Villain', 'STACK', 'Bet_Raise_Category'],
    keyExatoVA: ['PFR', 'Agg_Def', 'Position_vs_Agg', 'BOARD_ANTERIOR', 'Board_Texture', 'My_Hand_Strength', 'Mao_Exata', 'SEQ', 'STACK', 'Bet_Raise_Category'],
    keyForteVA: ['PFR', 'Agg_Def', 'Position_vs_Agg', 'Board_Texture', 'My_Hand_Strength', 'SEQ', 'STACK', 'Bet_Raise_Category'],
    keyVilaoStack: ['PFR', 'Agg_Def', 'Position_vs_Agg', 'My_Hand_Strength', 'SEQ', 'Villain', 'STACK', 'Bet_Raise_Category'],
    keyStack: ['PFR', 'Agg_Def', 'Position_vs_Agg', 'My_Hand_Strength', 'SEQ', 'Villain_Class', 'STACK', 'Bet_Raise_Category'],
    keyVilao: ['PFR', 'Agg_Def', 'Position_vs_Agg', 'My_Hand_Strength', 'SEQ', 'Villain', 'Bet_Raise_Category'],
    keyAuxiliar: ['PFR', 'Agg_Def', 'Position_vs_Agg', 'Board_Texture', 'My_Hand_Strength', 'SEQ', 'Bet_Raise_Category'],
    keyGen: ['PFR', 'Agg_Def', 'Position_vs_Agg', 'Board_Texture', 'My_Hand_Strength', 'SEQ'],
    keyCluster: ['PFR', 'Agg_Def', 'Position_vs_Agg', 'Board_Texture_Class', 'My_Hand_Strength', 'SEQ'],
    keyPosicao: ['PFR', 'Agg_Def', 'Position_vs_Agg', 'My_Hand_Strength', 'SEQ']
  },
  PRE: {
    keyAbsurda: ['STACK', 'My_Position', 'My_Hand', 'Action_Type', 'PFR_Position', 'Num_Players_In_Pot', 'Bet_Raise_Category'],
    keyPreStack: ['STACK', 'My_Position', 'My_Hand', 'Action_Type', 'Bet_Raise_Category'], // mantém stack, dropa PFR+qtd
    keyAuxiliar: ['My_Position', 'My_Hand', 'Action_Type', 'Bet_Raise_Category'],
    keyGen: ['My_Hand', 'Action_Type']
  }
};

// pot: 'COL' = ler coluna Pot_Type (varia por linha nas RR); string = constante da aba.
// agg/action: constante quando a coluna não existe na aba (pote sem agressor / limp).
const TAB_META = {
  F_LIMP: { fam: 'FLOP', pot: 'LIMP', agg: 'NEUTRO' },
  F_SRP: { fam: 'FLOP', pot: 'SRP' },
  F_RR: { fam: 'FLOP', pot: 'COL' },
  // boardAnterior: a coluna com a textura da rua de trás (entra na EXATO, ver KEY_FIELDS.TR).
  T_CHECK: { fam: 'TR', pot: 'CHECK', agg: 'NEUTRO', boardAnterior: 'Board_Flop' },
  T_SRP: { fam: 'TR', pot: 'SRP', boardAnterior: 'Board_Flop' },
  T_RR: { fam: 'TR', pot: 'COL', boardAnterior: 'Board_Flop' },
  R_CHECK: { fam: 'TR', pot: 'CHECK', agg: 'NEUTRO', boardAnterior: 'Board_Turn' },
  R_SRP: { fam: 'TR', pot: 'SRP', boardAnterior: 'Board_Turn' },
  R_RR: { fam: 'TR', pot: 'COL', boardAnterior: 'Board_Turn' },
  vs_Open: { fam: 'PRE' },
  vs_Limp: { fam: 'PRE', action: 'vs_Limp' },
  vs_Squeeze: { fam: 'PRE' },
  vs_RR: { fam: 'PRE' },
  vs_RRR: { fam: 'PRE' },
  RFI: { fam: 'RFI' } // congelado: lê ABSURDA armazenada, não compõe
};

// Action_Type é digitado à mão e a chave é sensível a caixa: as 170 linhas de 4bet da vs_RR
// entraram como 'vs_4bet' e nunca casaram com o 'vs_4Bet' que o app monta (a mão caía na REDE).
// Grafia do app, casada sem caixa; token desconhecido passa intacto pra não inventar ação.
const ACOES_PRE = ['Unopened', 'vs_Raise', 'vs_3Bet', 'vs_4Bet', 'vs_5Bet', 'vs_Limp', 'vs_Squeeze',
  'vs_Raise_and_3Bet', 'vs_Raise_and_4Bet', 'vs_Raise_and_5Bet', 'vs_All-in', 'vs_SB_Limp', 'vs_SB_Raise'];
const ACAO_PRE_CANONICA = new Map(ACOES_PRE.map(a => [a.toLowerCase(), a]));

// Detecta a linha de cabeçalho (produção lê A1:Z; mocks de teste vêm sem cabeçalho).
function _ehCabecalho(row) {
  if (!row) return false;
  return row.some(c => String(c || '').trim() === 'Recommended_Action');
}

function _mapaCabecalho(row) {
  const m = {};
  row.forEach((c, i) => { const n = String(c || '').trim(); if (n && !(n in m)) m[n] = i; });
  return m;
}

function _valCampo(row, hdr, campo, meta) {
  const S = idx => (idx == null ? '' : String(row[idx] == null ? '' : row[idx]).trim());
  if (campo === 'SEQ') {
    const seq = ('Flop_Action_Seq' in hdr) ? 'Flop_Action_Seq'
      : ('Turn_Action_Seq' in hdr) ? 'Turn_Action_Seq'
        : ('River_Action_Seq' in hdr) ? 'River_Action_Seq' : null;
    return S(hdr[seq]);
  }
  if (campo === 'STACK') return S(('Stack_Real' in hdr) ? hdr['Stack_Real'] : hdr['Stack_Bucket']);
  if (campo === 'Bet_Raise_Category' && meta && meta.fam === 'PRE') return _categoriaPre(row, hdr, meta);
  if (campo === 'BOARD_ANTERIOR') return S(hdr[meta.boardAnterior]);
  if (campo === 'TRANSICAO') return transicao(S(hdr[meta.boardAnterior]), S(hdr['Board_Texture']));
  if (campo === 'Board_Texture_Class') return classeTextura(S(hdr['Board_Texture']));
  if (campo === 'Villain_Class') return S(hdr['Villain']) === 'MW' ? 'MW' : 'HU';
  // Par (rank igual) tem ordem de naipe livre na planilha; canoniza pra chave casar
  // com o exactHand canonizado do frontend. Não-par é intacto (rank já ordena).
  if (campo === 'Mao_Exata') return canonizarMaoExata(S(hdr['Mao_Exata']));
  if (campo === 'Agg_Def' && !('Agg_Def' in hdr)) return meta.agg || '';
  if (campo === 'Action_Type') {
    if (!('Action_Type' in hdr)) return meta.action || '';
    const acao = S(hdr['Action_Type']);
    return ACAO_PRE_CANONICA.get(acao.toLowerCase()) || acao;
  }
  if (campo === 'PFR' && !('PFR' in hdr)) return '';
  return S(hdr[campo]);
}

// Compõe as 5 (ou 3) chaves de uma linha a partir das dimensões. Sem prefixo de rua
// (o chamador aplica _prefixoDaAba depois, igual ao caminho legado das colunas armazenadas).
function _montarChavesHeader(row, hdr, sheetName) {
  const meta = TAB_META[sheetName];
  const fields = KEY_FIELDS[meta.fam];
  const potPart = (meta.fam === 'PRE') ? null
    : (meta.pot === 'COL') ? _valCampo(row, hdr, 'Pot_Type', meta) : meta.pot;
  const compor = niveis => {
    const parts = fields[niveis].map(f => _valCampo(row, hdr, f, meta));
    return (potPart != null ? potPart + '_' : '') + parts.join('_');
  };
  const out = { keyAbsurda: compor('keyAbsurda'), keyPerfeita: '', keyTransicao: '', keyExatoVA: '', keyForteVA: '', keyVilaoStack: '', keyStack: '', keyVilao: '', keyAuxiliar: '', keyGen: '', keyCluster: '', keyPosicao: '', keyPapel: '', keyPiso: '', keyFamilia: '', keyPreStack: '' };
  if (fields.keyPerfeita) out.keyPerfeita = compor('keyPerfeita');
  if (fields.keyTransicao && _valCampo(row, hdr, 'TRANSICAO', meta)) out.keyTransicao = compor('keyTransicao');
  if (fields.keyExatoVA) out.keyExatoVA = compor('keyExatoVA');
  if (fields.keyForteVA) out.keyForteVA = compor('keyForteVA');
  if (fields.keyVilaoStack) out.keyVilaoStack = compor('keyVilaoStack');
  if (fields.keyStack) out.keyStack = compor('keyStack');
  if (fields.keyVilao) out.keyVilao = compor('keyVilao');
  if (fields.keyAuxiliar) out.keyAuxiliar = compor('keyAuxiliar');
  if (fields.keyGen) out.keyGen = compor('keyGen');
  if (fields.keyCluster) out.keyCluster = compor('keyCluster');
  if (fields.keyPosicao) out.keyPosicao = compor('keyPosicao');
  if (fields.keyPreStack) out.keyPreStack = compor('keyPreStack');
  // PISO/FAMÍLIA (só postflop): médias grossas força+ação, sem pot/board/stack/vilão.
  // PISO usa a força exata; FAMÍLIA relaxa o sufixo de draw. Casam com keyPiso/keyFamilia
  // do frontend (prefixo de rua aplicado depois).
  if (meta.fam === 'FLOP' || meta.fam === 'TR') {
    const _forca = _valCampo(row, hdr, 'My_Hand_Strength', meta);
    const _seq = _valCampo(row, hdr, 'SEQ', meta);
    const _role = _valCampo(row, hdr, 'Agg_Def', meta);
    out.keyPiso = `${_forca}_${_seq}`;
    out.keyFamilia = `${familiaForca(_forca)}_${_seq}`;
    out.keyPapel = `${_role}_${_forca}_${_seq}`; // PAPEL: só papel + força + ação (sem pot/pos/board)
  }
  return out;
}

// Converte rows brutos -> objeto DB hierárquico { ABSURDA, PERFEITA, AUXILIAR, GENERICA, CLUSTER, PISO, FAMILIA, PRE_STACK, _META }
// PREFLOP só popula ABSURDA/AUXILIAR/GENERICA (não há board). POSFLOP popula os 5 níveis.
function construirDB(dadosPorAba, modo = 'ALL') {
  const DB = {
    _META: { linhas: 0, schema: DB_SCHEMA, warnings: [] },
    ABSURDA: {},
    PERFEITA: {},
    ABSURDA_VA: {},  // EXATO villain-agnóstico (só lookup multiway)
    PERFEITA_VA: {}, // FORTE villain-agnóstico (só lookup multiway)
    TRANSICAO: {},   // turn/river: FORTE com a mudança da rua no lugar da textura exata
    VILAO_STACK: {}, // FORTE sem textura (vilão+stack+aposta) — entre FORTE e PRÓXIMO
    STACK: {},       // sem textura nem vilão (stack+aposta, classe HU/MW)
    VILAO: {},       // sem textura nem stack (vilão+aposta)
    AUXILIAR: {},
    GENERICA: {},
    CLUSTER: {},
    POSICAO: {}, // papel + posição, sem board (entre CLUSTER e PISO)
    PAPEL: {}, // só papel (agg/def), sem pot/posição/board
    PISO: {},
    FAMILIA: {},
    PRE_STACK: {},
    // Formato -> chave do NÓ -> 1: lançamento com o Format escrito (_noDoLancamento: célula EXATO +
    // '|Villains' + '|tamanho em BB' no pré; '|Villains' no MW pós-flop; a célula pura no HU pós-flop).
    // Célula pré-flop com 2+ vilões -> { est, tot, sv?, fv? }: o que já foi estudado, pro selo do EXATO.
    COBERTURA: {},
    // Formato -> chave EXATA pré-flop -> true: célula marcada Inferido? = SIM (a mão não tem estudo possível
    // no nó, em geral porque nem chega a ele). Só a marca: a linha SIM nunca entra em banda nenhuma.
    INFERIDA: {},
    // O que o solver faz com cada classe de mão em cada contexto pós-flop (rua, papel, posição, ação
    // até a decisão, HU/MW), somado das decisões estudadas: é a verossimilhança com que o app estreita
    // o range do vilão rua a rua (public/range-postflop.js). Só CHIP / EV.
    ESTRATEGIA_POS: RangePostflop.novaTabela(),
    // O mesmo, aprendido: regressão softmax treinada nas decisões do banco + tabela-base (public/range-modelo.js).
    // O app estreita o range com ele; a ESTRATEGIA_POS fica de reserva para DB sem modelo.
    MODELO_RANGE: null,
    // Tamanhos que o seu estudo usa, para o app preencher a aposta do vilão com o padrão do spot:
    // PRE = [acao, herói, agressor, nº de vilões, stack, tamanho em BB, mãos estudadas] (coluna
    // Bet_Raise_Size_BB); POS = contexto -> { bet: [[fração do pote, peso]], raise: [[multiplicador, peso]] }.
    PADRAO_APOSTA: { PRE: [], POS: {} }
  };
  // Validação da planilha (Format/Villains), lida pela auditoria. Avisos não bloqueiam nada.
  DB._META.planilha = {
    formatoVazio: {}, formatoOutro: {}, villainsVazio: {}, villainsVazioFrio: {}, villainsVazioMW: {}, villainsInvalido: [], villainsInvalidoTotal: 0,
    boardVazio: {}, boardInvalido: {}, boardDifere: {}, boardAnteriorVazio: {}
  };
  // Cabeçalho de cada aba pós-flop até a resposta do solver: a ordem em que a faixa de cópia do app monta a linha.
  DB._META.copiaColunas = {};
  // Os tamanhos do pré antes das chaves: a categoria do re-raise (_categoriaPre) mede o tamanho contra eles.
  if (modo !== 'POST') Object.assign(DB.PADRAO_APOSTA, _tamanhosDoEstudo(dadosPorAba));
  ApostaPadrao.carregar(DB.PADRAO_APOSTA);
  _catPreDaLinha = new WeakMap();
  const estrategiaPorDecisao = new Map(); // dec do lançamento pós-flop -> { ctx, classe, freqs }
  const tamanhosPos = {};                 // contexto pós-flop -> { bet: Map, raise: Map }
  const decisoes = new Map(); // id do lançamento -> id da decisão (acaoObj.dec)
  const explicitos = new WeakSet(); // linha com CHIP / EV escrito na planilha (não vazio)
  const celulas = new Map(); // lista da célula EXATA pré-flop -> { hero, pfr, n } (chave por identidade)
  const ultimaLinhaDados = {}; // aba -> última linha de dado validada (faixas do validador)
  const percentis = new Map(); // board -> força de todas as mãos possíveis nele (percentil da mão no modelo do range)

  for (const sheetName of Object.keys(dadosPorAba)) {
    const config = CONFIG_ABAS[sheetName];
    if (!config) continue; // aba auxiliar — pula

    if (modo === 'PRE' && config.tipo !== 'PRE') continue;
    if (modo === 'POST' && config.tipo !== 'POS') continue;

    const rows = dadosPorAba[sheetName];
    if (rows === null) {
      // sheets.js sinaliza null quando aba não existe
      _addWarning(DB._META.warnings, sheetName, 1, 'AUSENTE', 'Aba listada em CONFIG_ABAS mas inexistente na planilha');
      continue;
    }
    if (!rows || rows.length === 0) continue;

    // Modo header (produção, A1:Z): compõe chaves das dimensões por nome.
    // Modo legado (mocks de teste, sem cabeçalho): índice fixo + colunas-chave armazenadas.
    const temCabecalho = _ehCabecalho(rows[0]);
    const hdr = temCabecalho ? _mapaCabecalho(rows[0]) : null;
    // Aba pós-flop com a coluna Board: textura e força derivadas das cartas. Sem as colunas digitadas, elas
    // ganham posição fora da linha (a chave lê por nome).
    if (temCabecalho && _isPosFlop(sheetName)) {
      DB._META.copiaColunas[sheetName] = rows[0].slice(0, hdr['Recommended_Action']).map(c => String(c == null ? '' : c).trim());
    }
    const comBoard = temCabecalho && _isPosFlop(sheetName) && ('Board' in hdr) && ('Mao_Exata' in hdr);
    if (comBoard) {
      const largura = rows[0].length;
      if (!('Board_Texture' in hdr)) hdr['Board_Texture'] = largura;
      if (!('My_Hand_Strength' in hdr)) hdr['My_Hand_Strength'] = largura + 1;
      const colAnterior = TAB_META[sheetName].boardAnterior;
      if (colAnterior && !(colAnterior in hdr)) hdr[colAnterior] = largura + 2;
    }
    const inicio = temCabecalho ? 1 : 0;
    const prefixo = _prefixoDaAba(sheetName);

    for (let i = inicio; i < rows.length; i++) {
      let row = rows[i];
      if (!row) continue;
      if (comBoard && row.length) {
        const d = _doBoard(row, hdr, sheetName);
        const pl = DB._META.planilha, linha = i + 1;
        if (!d) _contarFaixa(pl.boardVazio, sheetName, linha, linha - 1);
        else if (d.erro) _contarFaixa(pl.boardInvalido, sheetName, linha, linha - 1);
        else {
          const tex = String(row[hdr['Board_Texture']] == null ? '' : row[hdr['Board_Texture']]).trim();
          const frc = String(row[hdr['My_Hand_Strength']] == null ? '' : row[hdr['My_Hand_Strength']]).trim();
          const colAnterior = TAB_META[sheetName].boardAnterior;
          const ant = colAnterior ? String(row[hdr[colAnterior]] == null ? '' : row[hdr[colAnterior]]).trim() : '';
          // O "(C)" (comprometido no SPR do estudo, 24/10/2026) não sai das cartas: vem da força copiada do app e fica.
          const comC = / \(C\)$/.test(frc);
          const frcSemC = comC ? frc.slice(0, -4) : frc;
          if ((tex && tex !== d.textura) || (frcSemC && frcSemC !== d.forca) || (ant && ant !== d.anterior)) _contarFaixa(pl.boardDifere, sheetName, linha, linha - 1);
          row = row.slice();
          row[hdr['Board_Texture']] = d.textura;
          row[hdr['My_Hand_Strength']] = comC ? d.forca + ' (C)' : d.forca;
          if (colAnterior) row[hdr[colAnterior]] = d.anterior;
        }
      }

      let keyAbsurda = '', keyPerfeita = '', keyTransicao = '', keyExatoVA = '', keyForteVA = '', keyVilaoStack = '', keyStack = '', keyVilao = '', keyAuxiliar = '', keyGen = '', keyCluster = '', keyPosicao = '', keyPapel = '', keyPiso = '', keyFamilia = '', keyPreStack = '';
      let typeStr, freqBruta, sizingRaw, multiway = false, stackEstudado = NaN, inferido = false;
      // Format/Villains (só no modo header). nPote = nº de vilões da linha pré-flop (-1 no pós-flop).
      let formato = '', villains = SEM_VILLAINS, villainsBruto = '', nPote = -1;

      if (temCabecalho) {
        // RFI é congelado: lê a ABSURDA armazenada, não compõe.
        if (sheetName === 'RFI') {
          keyAbsurda = String(row[hdr['ABSURDA']] || '').trim();
        } else {
          const k = _montarChavesHeader(row, hdr, sheetName);
          keyAbsurda = k.keyAbsurda; keyPerfeita = k.keyPerfeita; keyTransicao = k.keyTransicao;
          keyExatoVA = k.keyExatoVA; keyForteVA = k.keyForteVA;
          keyVilaoStack = k.keyVilaoStack; keyStack = k.keyStack; keyVilao = k.keyVilao;
          keyAuxiliar = k.keyAuxiliar; keyGen = k.keyGen; keyCluster = k.keyCluster; keyPosicao = k.keyPosicao; keyPapel = k.keyPapel; keyPiso = k.keyPiso; keyFamilia = k.keyFamilia; keyPreStack = k.keyPreStack;
        }
        typeStr = String(row[hdr['Recommended_Action']] || '').toUpperCase().trim();
        freqBruta = row[hdr['Frequency']];
        sizingRaw = row[hdr['Sizing']];
        inferido = ('Inferido?' in hdr) && String(row[hdr['Inferido?']] || '').trim().toUpperCase() === 'SIM';
        multiway = _isPosFlop(sheetName) && ('Villain' in hdr) && String(row[hdr['Villain']] || '').trim() === 'MW';
        if (_isPosFlop(sheetName)) stackEstudado = Number(_valCampo(row, hdr, 'STACK', TAB_META[sheetName]));
        if ('Format' in hdr) formato = _formato(row[hdr['Format']]);
        if ('Villains' in hdr) {
          villains = _villains(row[hdr['Villains']]);
          if (villains !== SEM_VILLAINS) villainsBruto = String(row[hdr['Villains']]).trim();
        }
        if (!_isPosFlop(sheetName)) nPote = sheetName === 'RFI' ? 0 : (Number(row[hdr['Num_Players_In_Pot']]) || 1);
      } else {
        // --- CAMINHO LEGADO (índice fixo, colunas-chave armazenadas) ---
        if ((row.length || 0) <= config.colSizing) {
          if (i === 0 && (row.length || 0) <= config.colAction) {
            _addWarning(DB._META.warnings, sheetName, 2, 'ESTRUTURA',
              `Aba parece estreita: primeira linha tem ${row.length} cols, esperava ao menos ${config.colSizing + 1}`);
          }
        }
        const colA = String(row[0] || '').trim();
        const colB = String(row[1] || '').trim();
        const colC = String(row[2] || '').trim();
        const colD = String(row[3] || '').trim();
        const isUnopened = sheetName === 'RFI';
        if (_isPosFlop(sheetName)) {
          // Layout legado de mock: colA=ABSURDA, colB=PERFEITA, colC=(PRIMARIA, removido), colD=AUXILIAR, col4=GENÉRICA.
          keyAbsurda = colA; keyPerfeita = colB; keyAuxiliar = colD;
          keyGen = String(row[4] || '').trim();
        } else {
          keyAbsurda = colA;
          if (!isUnopened) { keyAuxiliar = colB; keyGen = colC; }
        }
        typeStr = String(row[config.colAction] || '').toUpperCase().trim();
        freqBruta = row[config.colFreq];
        sizingRaw = row[config.colSizing];
      }

      if (keyAbsurda) keyAbsurda = prefixo + keyAbsurda;
      if (keyPerfeita) keyPerfeita = prefixo + keyPerfeita;
      if (keyExatoVA) keyExatoVA = prefixo + keyExatoVA;
      if (keyForteVA) keyForteVA = prefixo + keyForteVA;
      if (keyTransicao) keyTransicao = prefixo + keyTransicao;
      if (keyVilaoStack) keyVilaoStack = prefixo + keyVilaoStack;
      if (keyStack) keyStack = prefixo + keyStack;
      if (keyVilao) keyVilao = prefixo + keyVilao;
      if (keyAuxiliar) keyAuxiliar = prefixo + keyAuxiliar;
      if (keyGen) keyGen = prefixo + keyGen;
      if (keyCluster) keyCluster = prefixo + keyCluster;
      if (keyPosicao) keyPosicao = prefixo + keyPosicao;
      if (keyPapel) keyPapel = prefixo + keyPapel;
      if (keyPiso) keyPiso = prefixo + keyPiso;
      if (keyFamilia) keyFamilia = prefixo + keyFamilia;
      if (keyPreStack) keyPreStack = prefixo + keyPreStack;

      // Inferido? = SIM (pré-flop): a mão não tem estudo possível nesse nó, em geral porque nem chega a ele
      // (fora do range que o solver leva até lá). A linha só marca a célula: a recomendação dela é enfeite e
      // nunca vira dado, média, validador nem NÓ. Estudo real lançado na mesma célula vence a marca.
      if (inferido) {
        if (keyAbsurda) (DB.INFERIDA[formato || FORMATO_PADRAO] || (DB.INFERIDA[formato || FORMATO_PADRAO] = {}))[keyAbsurda] = true;
        continue;
      }

      const sizingStr = (sizingRaw !== undefined && sizingRaw !== null && sizingRaw !== '') ? String(sizingRaw).trim() : '-';

      if (!typeStr || typeStr === 'UNDEFINED' || typeStr === 'NULL') continue;

      const freqLimpa = String(freqBruta == null ? '' : freqBruta).trim().replace('%', '').replace(',', '.');
      let frequencia = parseFloat(freqLimpa);

      // Nº da linha na planilha: header lê de A1 (linha = i+1), legado de A2 (i+2).
      const linhaPlanilha = temCabecalho ? i + 1 : i + 2;

      // Format e Villains, linha a linha (a de frequência 0 também: ela precisa do Format igual). A
      // faixa segue as linhas de dado da aba, então linha em branco no meio não quebra a sequência.
      let vilCanonico = '';
      if (temCabecalho) {
        const pl = DB._META.planilha;
        const anterior = ultimaLinhaDados[sheetName];
        if (!formato) _contarFaixa(pl.formatoVazio, sheetName, linhaPlanilha, anterior, ('Format' in hdr) ? {} : { semColuna: true });
        else if (formato !== FORMATO_PADRAO) {
          const porValor = pl.formatoOutro[sheetName] || (pl.formatoOutro[sheetName] = {});
          porValor[formato] = (porValor[formato] || 0) + 1;
        }
        // Turn/river sem a textura da rua de trás nunca casa a EXATO (só entra do FORTE pra baixo).
        const colAnterior = TAB_META[sheetName].boardAnterior;
        if (colAnterior && !_valCampo(row, hdr, 'BOARD_ANTERIOR', TAB_META[sheetName])) {
          _contarFaixa(pl.boardAnteriorVazio, sheetName, linhaPlanilha, anterior, (colAnterior in hdr) ? {} : { semColuna: true });
        }
        const erroVil = villains.erro || (villains.lista.length
          ? _erroVillains(villains.lista, nPote >= 0 ? Object.assign({ preflop: true }, _cadeiras(row, hdr, sheetName === 'RFI', nPote, _acaoPre(row, hdr, sheetName)))
            : { preflop: false, mw: multiway, ip: _valCampo(row, hdr, 'Position_vs_Agg', TAB_META[sheetName]) === 'IP' })
          : null);
        if (erroVil) {
          pl.villainsInvalidoTotal++;
          if (pl.villainsInvalido.length < MAX_VILLAINS_INVALIDO) pl.villainsInvalido.push({ aba: sheetName, linha: linhaPlanilha, valor: villainsBruto, motivo: erroVil });
        } else if (villains.lista.length) {
          vilCanonico = villains.lista.join(' / ');
        } else if (nPote >= 2) {
          // Frio sem Villains (raise e 3-bet, 4-bet frio): até 14/10/2026 o Vilão era quem abriu, e sem a lista não
          // dá para saber em qual regra a linha foi lançada. Sai num aviso próprio, que explica a regra nova.
          const frio = ViloesMao.RAISES_ANTES[_acaoPre(row, hdr, sheetName)];
          _contarFaixa(frio ? pl.villainsVazioFrio : pl.villainsVazio, sheetName, linhaPlanilha, anterior);
        } else if (multiway) {
          // MW pós-flop (regra do Lucas, 12/10/2026): Villains = quem segue na mão na rua, pelo menos um.
          // O Villain continua MW mesmo com um só. Sem ele o app não acha o lançamento dos vilões marcados.
          _contarFaixa(pl.villainsVazioMW, sheetName, linhaPlanilha, anterior, ('Villains' in hdr) ? {} : { semColuna: true });
        }
        ultimaLinhaDados[sheetName] = linhaPlanilha;
      }

      if (isNaN(frequencia)) {
        _addWarning(DB._META.warnings, sheetName, linhaPlanilha, 'FREQ',
          `Valor não-numérico: "${String(freqBruta).substring(0, 30)}"`);
        frequencia = 0;
      }

      if (frequencia <= 0) continue;

      // Cores (frontend usa direto)
      let cor = 'text-yellow-500';
      let bg = 'bg-yellow-500';
      if (typeStr.includes('RAISE') || typeStr.includes('ALL-IN') || typeStr.includes('BET')) {
        cor = 'text-green-500'; bg = 'bg-green-500';
      } else if (typeStr.includes('FOLD')) {
        cor = 'text-red-500'; bg = 'bg-red-500';
      }

      const acaoObj = { type: typeStr, freq: frequencia, sizing: sizingStr, color: cor, bg, aba: sheetName, linha: linhaPlanilha };
      // Só a linha multiway carrega a marca: o casar prefere estudo HU nas bandas sem vilão, e
      // omitir o campo nas ~200k linhas restantes mantém o payload do /api/db do mesmo tamanho.
      if (multiway) acaoObj.mw = true;

      if (vilCanonico) acaoObj.vil = vilCanonico;
      if (formato && formato !== FORMATO_PADRAO) acaoObj.fmt = formato;
      else if (formato === FORMATO_PADRAO) explicitos.add(acaoObj);
      // Pré-flop: o tamanho em BB que você enfrentou separa lançamentos da mesma célula e entra na chave
      // do NÓ (pedido do Lucas, 12/10/2026: NÓ do pré é o lançamento com tudo batendo, nunca média).
      if (nPote >= 0 && temCabecalho) {
        const bb = _bbDaLinha(row, hdr, sheetName);
        if (bb != null) acaoObj.bb = bb;
      }

      // Id da decisão estudada (o lançamento: chave EXATA + Villains + Format): nas bandas agregadas
      // o frontend conta quantas opções de tamanho cada decisão usa (opcoesDeTamanho), e o EXATO com
      // mais de um lançamento vira média. No pré-flop só ganha id a célula que precisa (passe abaixo).
      if (_isPosFlop(sheetName) && keyAbsurda) {
        const idLanc = keyAbsurda + '|' + _idLancamento(acaoObj);
        if (!decisoes.has(idLanc)) decisoes.set(idLanc, decisoes.size);
        acaoObj.dec = decisoes.get(idLanc);
      }
      // Calibração do range pós-flop e tamanhos padrão: só estudo de verdade em CHIP / EV, lido por nome.
      if (temCabecalho && (!formato || formato === FORMATO_PADRAO)) {
        const meta = TAB_META[sheetName];
        if (_isPosFlop(sheetName)) {
          const seq = RangePostflop.seqDoDB(_valCampo(row, hdr, 'SEQ', meta));
          const acao = RangePostflop.acaoDoDB(typeStr, sizingStr);
          if (seq && acao) {
            const potTipo = meta.pot === 'COL' ? _valCampo(row, hdr, 'Pot_Type', meta) : meta.pot;
            const ctx = {
              rua: prefixo.slice(0, -1), papel: _valCampo(row, hdr, 'Agg_Def', meta) || 'NEUTRO',
              pos: _valCampo(row, hdr, 'Position_vs_Agg', meta), seq, mw: multiway,
              potType: potTipo || undefined,
              tex: _valCampo(row, hdr, 'Board_Texture', meta) || undefined,
              stk: stackEstudado > 0 ? stackEstudado : undefined
            };
            let d = estrategiaPorDecisao.get(acaoObj.dec);
            if (!d) {
              const cat = _valCampo(row, hdr, 'Bet_Raise_Category', meta);
              const classe = RangePostflop.classeDaForca(_valCampo(row, hdr, 'My_Hand_Strength', meta));
              estrategiaPorDecisao.set(acaoObj.dec, d = {
                ctx, classe, freqs: {}, tamanhos: [], mao: _maoDoModelo(row, hdr, classe, percentis),
                no: _noPos(row, hdr, sheetName, meta, vilCanonico), enfrentou: RangePostflop.TAMANHO_CATEGORIA[cat]
              });
            }
            d.freqs[acao] = (d.freqs[acao] || 0) + frequencia;
            const tam = _tamanhoPos(acao, sizingStr);
            if (tam) d.tamanhos.push([tam.tipo, tam.v, frequencia]);
          }
        }
      }
      // Stack em que a linha foi estudada, só no pós-flop: as bandas que soltam o stack (e o stack
      // emprestado do limp fora da árvore) servem estudo de 14bb numa mão de 100bb, e a trava de
      // all-in precisa saber de que regime veio cada shove. O pré-flop dispensa (guardião por teto).
      if (stackEstudado > 0) acaoObj.stk = stackEstudado;

      const celula = _inserirSeExistir(keyAbsurda, acaoObj, DB.ABSURDA);
      if (nPote >= 0 && celula && !celulas.has(celula)) celulas.set(celula, nPote <= 1 ? CEL_SEM_VILLAINS[nPote] : _cadeiras(row, hdr, sheetName === 'RFI', nPote, _acaoPre(row, hdr, sheetName)));
      _inserirSeExistir(keyPerfeita, acaoObj, DB.PERFEITA);
      _inserirSeExistir(keyExatoVA, acaoObj, DB.ABSURDA_VA);
      _inserirSeExistir(keyForteVA, acaoObj, DB.PERFEITA_VA);
      _inserirSeExistir(keyTransicao, acaoObj, DB.TRANSICAO);
      _inserirSeExistir(keyVilaoStack, acaoObj, DB.VILAO_STACK);
      _inserirSeExistir(keyStack, acaoObj, DB.STACK);
      _inserirSeExistir(keyVilao, acaoObj, DB.VILAO);
      _inserirSeExistir(keyAuxiliar, acaoObj, DB.AUXILIAR);
      _inserirSeExistir(keyGen, acaoObj, DB.GENERICA);
      _inserirSeExistir(keyCluster, acaoObj, DB.CLUSTER);
      _inserirSeExistir(keyPosicao, acaoObj, DB.POSICAO);
      _inserirSeExistir(keyPapel, acaoObj, DB.PAPEL);
      _inserirSeExistir(keyPiso, acaoObj, DB.PISO);
      _inserirSeExistir(keyFamilia, acaoObj, DB.FAMILIA);
      _inserirSeExistir(keyPreStack, acaoObj, DB.PRE_STACK);

      DB._META.linhas++;
    }
  }

  // Pré-flop quase sempre tem um raise só por decisão, mas o iso do BB contra limp mistura 3x/4,5x/7x.
  // Sem id, as bandas agregadas fundiam esses tamanhos numa mediana só. Ganha id a célula com mais de
  // um lançamento (Villains/Format/tamanho em BB diferentes: o EXATO vira média) ou que repete um tipo; a de um
  // lançamento de um tamanho não muda nada, e as ~170k linhas pré seguem sem o campo. A linha é o
  // mesmo objeto em todas as bandas, então marcar aqui vale pra FORTE/PRÓXIMO/ANÁLOGO.
  const marcarNo = (fmt, k) => { (DB.COBERTURA[fmt] || (DB.COBERTURA[fmt] = {}))[k] = 1; };
  for (const chave of Object.keys(DB.ABSURDA)) {
    const acoes = DB.ABSURDA[chave];
    // Pós-flop o NÓ pode ser média (regra do Lucas, 12/10/2026). Heads-up: a célula com o Format escrito em
    // todas as linhas. Multiway: cada lançamento de Villains com o Format escrito; o app só chama de NÓ o
    // dos vilões que estão na mão, e MW sem Villains na planilha não vira NÓ.
    if (!chave.startsWith('PREFLOP_')) {
      for (const [fmt, linhas] of _agrupar(acoes, a => a.fmt || FORMATO_PADRAO)) {
        if (!linhas.some(a => a.mw)) {
          if (_formatoEscrito(linhas, explicitos)) marcarNo(fmt, chave);
          continue;
        }
        for (const [vil, doVil] of _agrupar(linhas, a => a.vil || '')) {
          if (vil && _formatoEscrito(doVil, explicitos)) marcarNo(fmt, _noDoLancamento(chave, vil, null));
        }
      }
      continue;
    }
    const cel = celulas.get(acoes);
    // Pré-flop o NÓ é um lançamento só, nunca média: o dos callers marcados (com dois tamanhos lançados, o app
    // fica com o mais perto da Bet Vilão), com o Format escrito. Com 2+ vilões o lançamento sem Villains não vira NÓ (no app os callers estão sempre
    // marcados quando o NÓ é possível). A célula guarda o que já foi estudado pro selo do EXATO.
    const cobrir = (fmt, linhas, umLancamento) => {
      if (!cel) return;
      for (const doLanc of umLancamento ? [linhas] : _agrupar(linhas, _idLancamento).values()) {
        const a = doLanc[0];
        if ((cel.n <= 1 || a.vil) && _formatoEscrito(doLanc, explicitos)) marcarNo(fmt, _noDoLancamento(chave, a.vil, a.bb));
      }
      const cob = _coberturaCelula(linhas, cel, explicitos);
      if (cob) (DB.COBERTURA[fmt] || (DB.COBERTURA[fmt] = {}))[chave] = cob;
    };
    // Quase toda célula não tem Villains nem outro Format nem dois tamanhos: um lançamento só.
    const bb0 = acoes[0].bb;
    if (!acoes.some(a => a.vil || a.fmt || a.bb !== bb0)) {
      if (new Set(acoes.map(a => a.type)).size !== acoes.length) {
        const dec = decisoes.size;
        decisoes.set(chave, dec);
        for (const a of acoes) a.dec = dec;
      }
      cobrir(FORMATO_PADRAO, acoes, true);
      continue;
    }
    const lancamentos = _agrupar(acoes, _idLancamento);
    if (lancamentos.size > 1 || new Set(acoes.map(a => a.type)).size !== acoes.length) {
      for (const [id, linhas] of lancamentos) {
        const dec = decisoes.size;
        decisoes.set(chave + '|' + id, dec);
        for (const a of linhas) a.dec = dec;
      }
    }
    for (const [fmt, linhas] of _agrupar(acoes, a => a.fmt || FORMATO_PADRAO)) cobrir(fmt, linhas);
  }

  const acumulado = RangePostflop.novoAcumulador();
  for (const d of estrategiaPorDecisao.values()) {
    RangePostflop.acumular(acumulado, d);
    // Cada decisão vale 1 no tamanho padrão, dividido entre os tamanhos que ela usa: uma decisão de
    // overbet a 90% não pesa mais que dez de 25% só por ter frequência alta.
    const ctxK = RangePostflop.chaveContexto(d.ctx);
    for (const tipo of ['bet', 'raise']) {
      const seus = d.tamanhos.filter(t => t[0] === tipo);
      const tot = seus.reduce((s, t) => s + t[2], 0);
      if (!(tot > 0)) continue;
      const t = tamanhosPos[ctxK] || (tamanhosPos[ctxK] = { bet: new Map(), raise: new Map() });
      for (const [, v, f] of seus) t[tipo].set(v, (t[tipo].get(v) || 0) + f / tot);
    }
  }
  RangePostflop.fecharAcumulador(acumulado, DB.ESTRATEGIA_POS);
  // O modelo treina no tamanho de referência, como a tabela soma (o app desloca a previsão para o tamanho enfrentado).
  DB.MODELO_RANGE = RangeModelo.montar([...estrategiaPorDecisao.values()].map(d => {
    const v = RangePostflop.mixNoTamanhoRef(d.freqs, d.ctx, d.enfrentou);
    return v ? Object.assign({}, d, { freqs: Object.fromEntries(RangePostflop.ACOES.map((a, i) => [a, v[i]])) }) : d;
  }), RangeBase);
  for (const [ctx, t] of Object.entries(tamanhosPos)) {
    const topo = (m) => [...m].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([v, p]) => [v, Math.round(p * 1000) / 1000]);
    DB.PADRAO_APOSTA.POS[ctx] = { bet: topo(t.bet), raise: topo(t.raise) };
  }

  return DB;
}

// Nó do solver de uma linha pós-flop: o spot sem a mão (as cartas da mesa quando a aba tem a coluna Board). As
// mãos de um nó dividem a mesma decisão do solver, então a calibração do range conta o nó uma vez por classe.
function _noPos(row, hdr, sheetName, meta, villains) {
  const S = n => (n in hdr ? String(row[hdr[n]] == null ? '' : row[hdr[n]]).trim() : '');
  return [sheetName, _valCampo(row, hdr, 'STACK', meta), meta.pot === 'COL' ? S('Pot_Type') : meta.pot,
    _valCampo(row, hdr, 'Position_vs_Agg', meta), _valCampo(row, hdr, 'Agg_Def', meta), _valCampo(row, hdr, 'PFR', meta),
    boardDoNo(S('Board')) || S('Board_Texture'), meta.boardAnterior ? _valCampo(row, hdr, 'BOARD_ANTERIOR', meta) : '',
    S('Villain'), villains, _valCampo(row, hdr, 'SEQ', meta), _valCampo(row, hdr, 'Bet_Raise_Category', meta)].join('|');
}

// A mão de uma decisão como o modelo do range lê: a classe, o percentil da mão feita entre todas as mãos possíveis no
// board e o draw inteiro. Sem as cartas (aba sem a coluna Board), só a classe.
const _NAIPES_APP = ['♠', '♥', '♣', '♦'];
function _maoDoModelo(row, hdr, classe, percentis) {
  const board = MaoBoard.parseCartas(row[hdr['Board']]), hole = MaoBoard.parseCartas(row[hdr['Mao_Exata']]);
  if (!board || board.length < 3 || !hole || hole.length !== 2) return { classe };
  const app = cs => cs.map(c => ({ val: c.r, suit: _NAIPES_APP[c.s] }));
  const b = app(board), kb = b.map(c => c.val + c.suit).join(',');
  let tab = percentis.get(kb);
  if (!tab) percentis.set(kb, tab = RangeModelo.tabelaPercentil(b, eval7Fast));
  return { classe, pct: RangeModelo.percentil(tab, eval7Fast([...app(hole), ...b])), draws: MaoBoard.forca(hole, board).draws };
}

// O mesmo flop digitado em outra ordem ('8e8o7e' e '7e8o8e') é o mesmo nó; o turn e o river ficam no lugar (a mesma
// carta em outra rua é outro spot). Board que não lê volta como veio.
function boardDoNo(bruto) {
  const cartas = MaoBoard.parseCartas(bruto);
  if (!cartas || cartas.length < 3) return bruto;
  const id = c => c.r * 4 + c.s;
  const flop = cartas.slice(0, 3).sort((a, b) => id(b) - id(a));
  return [...flop, ...cartas.slice(3)].map(c => c.r + 'ecpo'[c.s]).join('');
}

// Tamanho que o solver usou numa linha pós-flop: BET em fração do pote, RAISE como multiplicador ("2,68x").
function _tamanhoPos(acao, sizingStr) {
  const s = String(sizingStr || '');
  let n = parseFloat(s.replace(',', '.').replace(/[^\d.]/g, ''));
  if (!isFinite(n) || n <= 0) return null;
  if (/x/i.test(s)) return { tipo: 'raise', v: Math.round(n * 100) / 100 };
  if (acao !== 'BET_P' && acao !== 'BET_G') return null;
  if (n > 3) n /= 100;
  return { tipo: 'bet', v: Math.round(n * 100) / 100 };
}

module.exports = { CONFIG_ABAS, ABAS_DE_DADOS, DB_SCHEMA, construirDB, FORMATO_PADRAO, _formato, _villains, boardDoNo };
