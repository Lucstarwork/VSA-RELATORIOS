// Só ABSURDA carrega o invariante "1 lançamento = 1 combo exato = 1 estratégia".
// PERFEITA/PRIMARIA/AUXILIAR/GENERICA agregam N combos da mesma força (ver index.html:1617),
// então soma = N×100% e N× cada tipo por design — o frontend re-normaliza (index.html:4455).
// Auditar nível agregado só gera falso positivo e enterra os erros reais de ABSURDA.
const NIVEIS_AUDITAVEIS = ['ABSURDA'];

// Freq na planilha é proporção 0–1 (1.0 = 100%). Alvo de soma por mão = 1.0 exato.
// EPSILON absorve ruído IEEE754 (0.333+0.333+0.334 = 1.0000000000000002).
const SOMA_ALVO = 1;
const EPSILON = 1e-9;

// Ação com tamanho (BET, RAISE...) repete numa decisão quando o solver mistura tamanhos: no pós-flop
// é rotina, e no pré-flop o iso do BB contra limp sai em 3x/4,5x/7x. Duplicação real é o mesmo tipo
// no MESMO tamanho. Ações sem tamanho de verdade não repetem, nem com o campo Sizing divergente.
const TIPOS_SEM_TAMANHO = new Set(['CALL', 'CHECK', 'FOLD', 'LIMP', 'ALL-IN', 'ALLIN', 'SHOVE']);

// A célula ABSURDA junta os lançamentos de Villains diferentes (o EXATO faz a média deles), então
// soma e duplicação valem por LANÇAMENTO: célula + Villains + Format + tamanho em BB do pré (mesmo id
// do transform.js; linha sem fmt é CHIP / EV, com Format escrito ou vazio). Lançamento que soma ~200%
// entrou duas vezes: vira "repetido" e sai das outras duas regras pra não acusar a mesma coisa três vezes.
const FORMATO_PADRAO = 'CHIP / EV';
const LIMIAR_REPETIDO = 1.5;

function _soma(acoes) {
  return acoes.reduce((s, a) => s + a.freq, 0);
}

// Gera { nivel, chave, vil, fmt, bb, acoes } por lançamento das células auditáveis.
function* _lancamentos(db) {
  for (const nivel of NIVEIS_AUDITAVEIS) {
    const dict = db[nivel] || {};
    for (const chave of Object.keys(dict)) {
      const porId = new Map();
      for (const a of dict[chave]) {
        const vil = a.vil || '', fmt = a.fmt || FORMATO_PADRAO, bb = a.bb != null ? a.bb : null;
        const id = vil + '|' + fmt + '|' + (bb != null ? bb : '');
        if (!porId.has(id)) porId.set(id, { nivel, chave, vil, fmt, bb, acoes: [] });
        porId.get(id).acoes.push(a);
      }
      yield* porId.values();
    }
  }
}

function _identificacao(l) {
  const out = { nivel: l.nivel, chave: l.chave };
  if (l.vil) out.villains = l.vil;
  out.formato = l.fmt;
  if (l.bb != null) out.bb = l.bb;
  return out;
}

export function auditarSomaPorMao(db) {
  const errors = [];
  let checked = 0;
  for (const l of _lancamentos(db)) {
    checked++;
    const soma = _soma(l.acoes);
    if (soma >= LIMIAR_REPETIDO) continue;
    if (Math.abs(soma - SOMA_ALVO) > EPSILON) {
      errors.push(Object.assign(_identificacao(l), {
        soma: Math.round(soma * 100000) / 100000,
        diff: Math.round((soma - SOMA_ALVO) * 100000) / 100000,
        acoes: l.acoes.map(a => ({ aba: a.aba, linha: a.linha, type: a.type, freq: a.freq }))
      }));
    }
  }
  return { checked, errors };
}

export function auditarDuplicacaoAcaoPorMao(db) {
  const errors = [];
  let checked = 0;
  for (const l of _lancamentos(db)) {
    checked++;
    if (_soma(l.acoes) >= LIMIAR_REPETIDO) continue;
    const porAcao = new Map();
    for (const acao of l.acoes) {
      const type = String(acao.type || '').toUpperCase().trim();
      if (!type) continue;
      const sizing = TIPOS_SEM_TAMANHO.has(type) ? undefined : String(acao.sizing ?? '').trim();
      const key = sizing === undefined ? type : type + '|' + sizing;
      if (!porAcao.has(key)) porAcao.set(key, { type, sizing, ocorrencias: [] });
      porAcao.get(key).ocorrencias.push(acao);
    }
    for (const { type, sizing, ocorrencias } of porAcao.values()) {
      if (ocorrencias.length < 2) continue;
      const erro = Object.assign(_identificacao(l), { type });
      if (sizing !== undefined) erro.sizing = sizing;
      erro.ocorrencias = ocorrencias.map(a => ({ aba: a.aba, linha: a.linha, freq: a.freq }));
      errors.push(erro);
    }
  }
  return { checked, errors };
}

// O mesmo spot (célula + Villains + Format) lançado mais de uma vez: a média do EXATO pesaria esse
// lançamento em dobro. Ex.: squeeze com agressor inicial HJ e Villains CO lançado duas vezes.
export function auditarLancamentoRepetido(db) {
  const errors = [];
  let checked = 0;
  for (const l of _lancamentos(db)) {
    checked++;
    const soma = _soma(l.acoes);
    if (soma < LIMIAR_REPETIDO) continue;
    errors.push(Object.assign(_identificacao(l), {
      vezes: Math.round(soma),
      soma: Math.round(soma * 100000) / 100000,
      acoes: l.acoes.map(a => ({ aba: a.aba, linha: a.linha, type: a.type, freq: a.freq }))
    }));
  }
  return { checked, errors };
}

// Coerência básica de ações pós-flop em ABSURDA: detecta ações ilegais para a sequência do nó
// (ex.: CHECK enfrentando aposta, CALL/FOLD sem aposta na frente) e sizing ausente/trocado em BET/RAISE.
// Não bloqueia linhas válidas nem gera falso positivo no acervo atual.
export function auditarCoerenciaAcoes(db) {
  const errors = [];
  let checked = 0;
  for (const l of _lancamentos(db)) {
    if (String(l.chave || '').startsWith('PREFLOP_')) continue;
    checked++;
    const partes = String(l.chave || '').split('_');
    // Chave pós-flop ABSURDA termina em ..._<SEQ>_<VILLAIN>_<STACK>_<BETCAT>
    // (SEQ pode ter 1 ou 2 partes, ex.: No_Action, PFR_Bet, PFC_Check, TR_Allin).
    const semFim = partes.slice(0, -3).join('_');
    const semAposta = semFim.endsWith('_No_Action') || /_(PFR|PFC|PFCC|FR|FC|FCC|TR|TC|TCC)_Check$/.test(semFim);
    const enfrentaAposta = /_(PFR|PFC|PFCC|FR|FC|FCC|TR|TC|TCC)_(Bet|3bet|4bet|5bet|Allin)$/i.test(semFim);
    for (const a of l.acoes) {
      const t = String(a.type || '').toUpperCase().trim();
      const sz = String(a.sizing == null ? '' : a.sizing).trim();
      let motivo = null;
      if (semAposta && (t === 'CALL' || t === 'FOLD')) {
        motivo = `${t} sem aposta enfrentada na sequência`;
      } else if (enfrentaAposta && t === 'CHECK') {
        motivo = 'CHECK enfrentando aposta na sequência';
      } else if (t === 'BET' && sz && sz.toLowerCase().includes('x')) {
        motivo = `BET com sizing em múltiplo (${sz}) em vez de %/fração do pote`;
      } else if ((t === 'RAISE' || t === '3BET' || t === '4BET') && sz && sz.includes('%')) {
        motivo = `${t} com sizing em % (${sz}) em vez de múltiplo (x)`;
      }
      if (motivo) {
        errors.push(Object.assign(_identificacao(l), {
          motivo, type: a.type, sizing: a.sizing, aba: a.aba, linha: a.linha
        }));
      }
    }
  }
  return { checked, errors };
}

// Validação linha a linha das colunas Format/Villains, feita no build (transform.js, que tem o
// cabeçalho e as cadeiras da linha). Villains inválido é erro: a linha nunca casa com o Villains
// certo. Format vazio/desconhecido, Villains vazio em pote de 2+ vilões e MW pós-flop sem Villains
// (quem segue na mão) são avisos de limpeza.
export function auditarPlanilha(db) {
  const pl = (db._META && db._META.planilha) || {};
  return {
    villains: { errors: pl.villainsInvalido || [], total: pl.villainsInvalidoTotal || 0 },
    avisos: {
      formatoVazio: pl.formatoVazio || {},
      formatoOutro: pl.formatoOutro || {},
      villainsVazio: pl.villainsVazio || {},
      villainsVazioFrio: pl.villainsVazioFrio || {},
      villainsVazioMW: pl.villainsVazioMW || {},
      boardVazio: pl.boardVazio || {},
      boardInvalido: pl.boardInvalido || {},
      boardDifere: pl.boardDifere || {},
      boardAnteriorVazio: pl.boardAnteriorVazio || {}
    }
  };
}
