// Testa as bandas ÁRVORE / PROFUNDIDADE / CONFRONTO (dicts VILAO_STACK / STACK / VILAO, entre FORTE e
// PRÓXIMO) e a marca `mw`. Três eixos:
//  1) o DB (transform) e o candidato (identidade) compõem a MESMA chave — casam cross-side;
//  2) cada banda segura o eixo que promete: VILAO_STACK funde texturas mas separa vilão e stack;
//     STACK funde vilões mas nunca mistura HU com MW; VILAO funde stacks mas separa vilões;
//  3) só linha multiway carrega `mw: true` (o casar usa isso pra preferir estudo HU).
// Roda: node tests/vilao-stack-bands.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { construirDB, DB_SCHEMA } = require('../server/transform.js');
const { gerarCandidatosPostflop, casar } = require('../public/identidade.js');

let falhas = 0;
function assert(cond, msg) { if (!cond) { falhas++; console.error('FALHOU:', msg); } }
function eq(msg, a, b) { if (a !== b) { falhas++; console.error(`FALHOU: ${msg}\n  esperado: ${b}\n  obtido:   ${a}`); } }

const HDR_F = ['Stack_Bucket','Position_vs_Agg','Agg_Def','Board_Texture','Mao_Exata','My_Hand_Strength','Villain','Flop_Action_Seq','Bet_Raise_Category','Recommended_Action','Frequency','Sizing'];
const lF = ({ stack = 35, tex = 'A-High Rainbow Dry', vil = 'BB', action = 'Bet', bet = 'N/A' }) =>
  [stack, 'IP', 'AGRESSOR', tex, 'AhKh', 'TPTK', vil, 'PFR_Bet', bet, action, 1, '-'];
const cand = (o) => gerarCandidatosPostflop({
  street: 'FLOP', macroState: 'SRP', heroRole: 'AGRESSOR', heroPos: 'IP',
  texture: 'A-High Rainbow Dry', strength: 'TPTK', exactHand: 'AhKh',
  action: 'PFR_Bet', villain: 'BB', stack: '35', betcat: 'N/A', ...o
});
const chave = (cands, mt) => cands.find(c => c.matchType === mt).key;

console.log('TESTE: schema do DB subiu (dicts novos invalidam o cache do cliente)');
eq('DB_SCHEMA >= 21 (dicts das bandas existem desde a v21)', DB_SCHEMA >= 21, true);

console.log('TESTE: cross-side FLOP — as 3 chaves do candidato existem no DB');
{
  const DB = construirDB({ F_SRP: [HDR_F, lF({})] }, 'POST');
  const c = cand({});
  assert(DB.VILAO_STACK[chave(c, 'VILAO_STACK')], 'VILAO_STACK cross-side');
  assert(DB.STACK[chave(c, 'STACK')], 'STACK cross-side');
  assert(DB.VILAO[chave(c, 'VILAO')], 'VILAO cross-side');
}

console.log('TESTE: cross-side TURN — macroState empacota pot+PFR');
{
  const HDR_T = ['Stack_Bucket','Position_vs_Agg','PFR','Agg_Def','Board_Texture','Mao_Exata','My_Hand_Strength','Villain','Turn_Action_Seq','Bet_Raise_Category','Recommended_Action','Frequency','Sizing'];
  const DB = construirDB({ T_SRP: [HDR_T, [40, 'IP', 'UTG', 'AGRESSOR', 'A-High Rainbow Dry', 'AhKh', 'OVP+', 'BB', 'FC_Bet', 'Bet_Small', 'Bet', 1, '33']] }, 'POST');
  const c = gerarCandidatosPostflop({
    street: 'TURN', macroState: 'SRP_UTG', heroRole: 'AGRESSOR', heroPos: 'IP',
    texture: 'A-High Rainbow Dry', strength: 'OVP+', exactHand: 'AhKh',
    action: 'FC_Bet', villain: 'BB', stack: '40', betcat: 'Bet_Small'
  });
  eq('TR VILAO_STACK candidato = chave do DB', chave(c, 'VILAO_STACK'), 'TURN_SRP_UTG_AGRESSOR_IP_OVP+_FC_Bet_BB_40_Bet_Small');
  assert(DB.VILAO_STACK[chave(c, 'VILAO_STACK')], 'VILAO_STACK TR cross-side');
  assert(DB.STACK[chave(c, 'STACK')], 'STACK TR cross-side');
  assert(DB.VILAO[chave(c, 'VILAO')], 'VILAO TR cross-side');
}

console.log('TESTE: VILAO_STACK funde texturas, separa vilão e stack');
{
  const DB = construirDB({ F_SRP: [HDR_F,
    lF({ tex: 'A-High Rainbow Dry' }), lF({ tex: 'K-High Two-Tone Dynamic', action: 'Check' }),
    lF({ vil: 'BTN' }), lF({ stack: 80 })
  ] }, 'POST');
  eq('2 texturas mesmo vilão+stack = 1 chave com 2 linhas', DB.VILAO_STACK['FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet_BB_35_N/A'].length, 2);
  eq('vilão e stack diferentes viram chaves próprias', Object.keys(DB.VILAO_STACK).length, 3);
}

console.log('TESTE: STACK funde vilões HU mas nunca junta HU com MW');
{
  const DB = construirDB({ F_SRP: [HDR_F, lF({ vil: 'BB' }), lF({ vil: 'BTN' }), lF({ vil: 'MW', action: 'Check' })] }, 'POST');
  eq('BB+BTN no mesmo stack = 1 chave HU com 2 linhas', DB.STACK['FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet_HU_35_N/A'].length, 2);
  eq('MW fica na chave própria', DB.STACK['FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet_MW_35_N/A'].length, 1);
  const r = casar(cand({ villain: 'CO' }), DB);
  eq('vilão CO nunca estudado cai no STACK', r.matchType, 'STACK');
  assert(r.actionsList.every(a => !a.mw), 'STACK de consulta HU não serve linha MW');
}

console.log('TESTE: VILAO funde stacks, separa vilões');
{
  const DB = construirDB({ F_SRP: [HDR_F, lF({ stack: 35 }), lF({ stack: 80 }), lF({ vil: 'BTN' })] }, 'POST');
  eq('mesmo vilão em 2 stacks = 1 chave com 2 linhas', DB.VILAO['FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet_BB_N/A'].length, 2);
  eq('vilão diferente vira chave própria', Object.keys(DB.VILAO).length, 2);
}

console.log('TESTE: marca mw só em linha multiway (payload enxuto)');
{
  const DB = construirDB({ F_SRP: [HDR_F, lF({ vil: 'BB' }), lF({ vil: 'MW' })] }, 'POST');
  const linhas = DB.AUXILIAR['FLOP_SRP_AGRESSOR_IP_A-High Rainbow Dry_TPTK_PFR_Bet_N/A'];
  eq('PRÓXIMO tem as 2 linhas (pool continua, filtro é no casar)', linhas.length, 2);
  eq('linha MW marcada', linhas.filter(a => a.mw === true).length, 1);
  assert(linhas.filter(a => !a.mw).every(a => !('mw' in a)), 'linha HU não carrega a chave mw');
}

console.log('TESTE: preflop não popula as bandas novas');
{
  const HDR_PRE = ['My_Position','My_Hand','Stack_Bucket','Action_Type','PFR_Position','Num_Players_In_Pot','Bet_Raise_Category','Recommended_Action','Frequency','Sizing','Inferido?'];
  const DB = construirDB({ vs_Open: [HDR_PRE, ['CO','K9s',11,'vs_3Bet','BB',1,'Alto','Call',1,'-','']] }, 'PRE');
  eq('preflop VILAO_STACK vazio', Object.keys(DB.VILAO_STACK).length, 0);
  eq('preflop STACK vazio', Object.keys(DB.STACK).length, 0);
  eq('preflop VILAO vazio', Object.keys(DB.VILAO).length, 0);
}

console.log('\n' + (falhas === 0 ? 'TODOS PASSARAM' : `${falhas} FALHA(S)`));
process.exit(falhas === 0 ? 0 : 1);
