// Força com "(C)" (comprometido no SPR, 24/10/2026): escada com a outra versão da força em cada banda, família com o
// (C), transform guardando o (C) da força copiada. Roda: node tests/compromisso-c.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Identidade = require('../public/identidade.js');
const { construirDB } = require('../server/transform.js');

let pass = 0, fail = 0;
const eq = (nome, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) console.error(`FALHOU: ${nome}\n   esperado: ${JSON.stringify(b)}\n   obtido:   ${JSON.stringify(a)}`);
  ok ? pass++ : fail++;
};

const d = { street: 'FLOP', macroState: 'SRP', heroRole: 'AGRESSOR', heroPos: 'IP', texture: 'K-High Rainbow Dry', texturaAnterior: '',
  strength: 'TPTK (C)', exactHand: 'AeKo', action: 'No_Action', villain: 'BB', stack: '20', betcat: 'N/A', multiway: false };

// Escada: a mesma de sempre, com a outra versão da força logo depois de cada banda.
const comC = Identidade.candidatosComCompromisso(d);
const base = Identidade.gerarCandidatosPostflop(d);
eq('as bandas da força da mão seguem na ordem de sempre', comC.filter(c => !c.trocaC).map(c => c.key), base.map(c => c.key));
eq('cada banda é seguida da mesma banda sem o (C)', comC[1].dict === comC[0].dict && comC[1].trocaC === 'sem' && comC[1].key === comC[0].key.replace('TPTK (C)', 'TPTK'), true);
const semC = Identidade.candidatosComCompromisso(Object.assign({}, d, { strength: 'TPTK' }));
eq('sem (C), a troca é para a versão com (C)', semC[1].trocaC === 'com' && semC[1].key.includes('TPTK (C)'), true);

// Família: o (C) fica, o draw sai.
eq('família tira o draw e mantém o (C)', Identidade.familiaForca('Ace-High (NFD + GS) (C)'), 'Ace-High (C)');
eq('família sem (C) segue igual', Identidade.familiaForca('Ace-High (NFD + GS)'), 'Ace-High');

// Transform: a força copiada com (C) fica na chave mesmo quando o rótulo sai das cartas, sem acusar board diferente.
const CAB = ['Stack_Bucket', 'Position_vs_Agg', 'Agg_Def', 'Board', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Villains',
  'Flop_Action_Seq', 'Bet_Raise_Category', 'Recommended_Action', 'Frequency', 'Sizing', 'Format'];
const linha = (forca, mao, acao) => ['20', 'IP', 'AGRESSOR', 'Kp8e3c', '', mao, forca, 'BB', '', 'No_Action', 'N/A', acao, '1', acao === 'Bet' ? '0.33' : '-', 'CHIP / EV'];
const DB = construirDB({ F_SRP: [CAB, linha('TPTK (C)', 'AeKo', 'Bet'), linha('TPTK', 'AcKo', 'Check')] }, 'POST');
const chaves = Object.keys(DB.ABSURDA);
eq('linha com (C) entra na chave com (C)', chaves.some(k => k.includes('_TPTK (C)_AeKo_')), true);
eq('linha sem (C) entra sem', chaves.some(k => k.includes('_TPTK_AcKo_')), true);
const difere = DB._META && DB._META.planilha && DB._META.planilha.boardDifere;
eq('o (C) não conta como força diferente da do board', JSON.stringify(difere || {}).includes('F_SRP'), false);

// Busca: com (C) e só estudo sem (C), responde a mesma banda pela outra versão.
const dBusca = Object.assign({}, d, { texture: DB && chaves.length ? chaves[0].split('_').slice(4, 5)[0] : d.texture });
const cand = Identidade.candidatosComCompromisso(Object.assign({}, dBusca, { strength: 'TPTK (C)', exactHand: 'AcKo' }));
const r = Identidade.casar(cand, DB, 'CHIP / EV', null, null);
const usada = cand.find(c => c.key === r.matchedKey);
eq('spot (C) sem estudo (C): responde o estudo sem (C) da mesma banda', !!(usada && usada.trocaC === 'sem' && r.actionsList.length), true);

console.log(`\ncompromisso-c: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
