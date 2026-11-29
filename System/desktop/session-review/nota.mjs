// Nota da jogada (pura). Duas fontes conforme o spot:
//   - bb de EV REAL: só em decisão call/fold enfrentando aposta/all-in, onde a engine
//     dá equity e dá pra derivar o custo em big blinds. Fórmula: EV(call) rel. fold.
//   - categórica: onde não há EV (agredir/checar, sizing, frequência), herda o veredito
//     do audit.mjs (SPEW/DESVIO/JULGA/CONFIA) — nunca finge um bb sem lastro.
// A revisão pós-estudo (EV loss real do GTO Wizard) entra por notaBB direto, virando a
// nota definitiva. Sem I/O.

// Cortes de faixa em bb perdidos (calibração inicial MTT; ajustar aqui é o único lugar).
const CORTES = { otimo: 0.2, ok: 0.5, imprecisao: 1.5, erro: 4 };

const META = {
  otimo:      { label: 'Ótimo',      icone: '🟢', cor: 'green' },
  ok:         { label: 'OK',         icone: '🟢', cor: 'green' },
  imprecisao: { label: 'Imprecisão', icone: '🟡', cor: 'amber' },
  erro:       { label: 'Erro',       icone: '🟠', cor: 'orange' },
  blunder:    { label: 'Blunder',    icone: '🔴', cor: 'red' },
};

function _meta(nota) {
  return { nota, ...META[nota] };
}

// bb perdido -> faixa de nota. Espera evLossBB >= 0.
function faixaNota(evLossBB) {
  const v = Math.max(0, Number(evLossBB) || 0);
  if (v < CORTES.otimo) return 'otimo';
  if (v < CORTES.ok) return 'ok';
  if (v < CORTES.imprecisao) return 'imprecisao';
  if (v < CORTES.erro) return 'erro';
  return 'blunder';
}

// Nota a partir de um bb de EV perdido (call/fold vs aposta, equity real da engine).
function notaBB(evLossBB) {
  const v = Math.max(0, Math.round((Number(evLossBB) || 0) * 100) / 100);
  return { tipo: 'bb', evLossBB: v, ..._meta(faixaNota(v)) };
}

// Custo em bb de uma decisão call/fold enfrentando aposta/all-in.
//   equity: 0..100 (equity do herói vs range do vilão)
//   betVilao, pot: em bb — pot já INCLUI a aposta do vilão (contrato fisica.potTotal do app)
//   heroKind: 'call' | 'fold' | 'raise' (raise vs all-in = comprometer = tratado como call)
// EV(call) rel. fold, em bb = e·(pot + betVilao) − betVilao. O custo é |EV(call)| quando
// o herói escolheu o lado pior; 0 quando escolheu o melhor.
function evLossCallFold({ equity, betVilao, pot, heroKind }) {
  const e = Number(equity);
  const B = Number(betVilao);
  const P = Number(pot);
  if (!isFinite(e) || !isFinite(B) || !isFinite(P) || B <= 0) return null;
  const final = P + B;                 // pote depois do call do herói
  const evCall = (e / 100) * final - B; // bb, relativo a foldar (fold = 0)
  const foldou = String(heroKind).toLowerCase() === 'fold';
  // Herói foldou: perde o EV+ que abriu mão. Herói pagou: perde o EV− que assumiu.
  const evLoss = foldou ? Math.max(0, evCall) : Math.max(0, -evCall);
  return {
    evLossBB: Math.round(evLoss * 100) / 100,
    evCallBB: Math.round(evCall * 100) / 100,
    escolhaCerta: evLoss < CORTES.otimo,
  };
}

// Nota categórica a partir do tag do veredito do audit.mjs.
//   overAgg: herói foi mais agressivo que o Motor (o vazamento clássico) -> pesa mais.
function notaCategorica(tag, { overAgg = false } = {}) {
  const map = {
    CONFIA: 'otimo',
    JULGA: 'ok',
    DESVIO: overAgg ? 'erro' : 'imprecisao',
    SPEW: 'blunder',
  };
  const nota = map[tag];
  if (!nota) return { tipo: 'sem_dados', nota: null, label: 'Sem nota', icone: '·', cor: 'dim' };
  return { tipo: 'categorica', ..._meta(nota) };
}

export { CORTES, faixaNota, notaBB, evLossCallFold, notaCategorica };
