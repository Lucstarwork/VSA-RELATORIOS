// Testa as bandas POSICAO/PAPEL (entre CLUSTER e BASE). Dois eixos:
//  1) o DB (transform) e o candidato (identidade) compõem a MESMA chave — casam cross-side;
//  2) a banda colapsa boards/posições diferentes numa média que PRESERVA o papel (agg/def) —
//     o ponto do estudo: o BASE misturava agressor/defensor, o PAPEL não mistura.
// Roda: node tests/papel-bands.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { construirDB } = require('../server/transform.js');
const { gerarCandidatosPostflop } = require('../public/identidade.js');

let falhas = 0;
function assert(cond, msg) { if (!cond) { falhas++; console.error('FALHOU:', msg); } }
function eq(msg, a, b) { if (a !== b) { falhas++; console.error(`FALHOU: ${msg}\n  esperado: ${b}\n  obtido:   ${a}`); } }

// F_SRP em modo header (produção lê A1:Z). macroState do FLOP = pot (SRP).
const HDR_F = ['Stack_Bucket','Position_vs_Agg','Agg_Def','Board_Texture','Mao_Exata','My_Hand_Strength','Villain','Flop_Action_Seq','Bet_Raise_Category','Recommended_Action','Frequency','Sizing'];
const lF = ({ pos='IP', agg='AGRESSOR', tex, mao='AhKh', forca='TPTK', seq='PFR_Bet', action, freq=1 }) =>
  [35, pos, agg, tex, mao, forca, 'BB', seq, 'N/A', action, freq, '-'];

console.log('TESTE: POSIÇÃO colapsa 2 boards distintos (mesmo pot+papel+pos+força+seq)');
{
  const DB = construirDB({ F_SRP: [HDR_F,
    lF({ tex: 'A-High Dry',      action: 'Bet' }),
    lF({ tex: 'K-High Two-Tone', action: 'Check' })
  ] }, 'POST');
  const k = 'FLOP_SRP_AGRESSOR_IP_TPTK_PFR_Bet';
  assert(DB.POSICAO[k], 'chave POSIÇÃO existe (dropa board, mantém pot+papel+pos)');
  eq('POSIÇÃO funde os 2 boards numa chave', DB.POSICAO[k].length, 2);
  assert(DB.PAPEL['FLOP_AGRESSOR_TPTK_PFR_Bet'], 'chave PAPEL existe (só papel)');
}

console.log('TESTE: PAPEL funde posições diferentes; POSIÇÃO as separa');
{
  const DB = construirDB({ F_SRP: [HDR_F,
    lF({ pos: 'IP',  tex: 'A-High Dry', action: 'Bet' }),
    lF({ pos: 'OPP', tex: 'A-High Dry', action: 'Check' })
  ] }, 'POST');
  eq('POSIÇÃO separa IP de OPP (2 chaves)', Object.keys(DB.POSICAO).length, 2);
  eq('PAPEL funde IP+OPP (1 chave)', Object.keys(DB.PAPEL).length, 1);
  eq('PAPEL agrega as 2 posições', DB.PAPEL['FLOP_AGRESSOR_TPTK_PFR_Bet'].length, 2);
}

console.log('TESTE: AGRESSOR e DEFENSOR NÃO se misturam no PAPEL (o ponto do estudo vs BASE)');
{
  const DB = construirDB({ F_SRP: [HDR_F,
    lF({ agg: 'AGRESSOR', tex: 'A-High Dry', action: 'Bet' }),
    lF({ agg: 'DEFENSOR', tex: 'A-High Dry', action: 'Check' })
  ] }, 'POST');
  eq('PAPEL separa AGRESSOR de DEFENSOR (2 chaves)', Object.keys(DB.PAPEL).length, 2);
  assert(DB.PAPEL['FLOP_AGRESSOR_TPTK_PFR_Bet'], 'PAPEL agressor isolado');
  assert(DB.PAPEL['FLOP_DEFENSOR_TPTK_PFR_Bet'], 'PAPEL defensor isolado');
  // no BASE (força+seq) os dois colapsam numa chave só — é justamente o que as bandas novas corrigem
  eq('BASE ainda mistura os dois (contraste)', Object.keys(DB.PISO).length, 1);
}

console.log('TESTE: cross-side FLOP — candidato (identidade) casa a chave do DB (transform)');
{
  const DB = construirDB({ F_SRP: [HDR_F, lF({ tex: 'A-High Dry', action: 'Bet' })] }, 'POST');
  const cands = gerarCandidatosPostflop({
    street: 'FLOP', macroState: 'SRP', heroRole: 'AGRESSOR', heroPos: 'IP',
    texture: 'A-High Dry', strength: 'TPTK', exactHand: 'AhKh',
    action: 'PFR_Bet', villain: 'BB', stack: '35', betcat: 'N/A'
  });
  const cPP = cands.find(c => c.matchType === 'POSICAO');
  const cP  = cands.find(c => c.matchType === 'PAPEL');
  assert(DB.POSICAO[cPP.key], 'chave POSIÇÃO do candidato existe no DB (cross-side)');
  assert(DB.PAPEL[cP.key], 'chave PAPEL do candidato existe no DB (cross-side)');
}

console.log('TESTE: cross-side TURN — macroState empacota pot+PFR, casa o DB TR');
{
  const HDR_T = ['Stack_Bucket','Position_vs_Agg','PFR','Agg_Def','Board_Texture','Mao_Exata','My_Hand_Strength','Villain','Turn_Action_Seq','Bet_Raise_Category','Recommended_Action','Frequency','Sizing'];
  const rowT = [35, 'IP', 'BTN', 'AGRESSOR', 'A-High Rainbow Dry', 'AhKh', 'OVP+', 'BB', 'TC_Bet', 'N/A', 'Bet', 1, '-'];
  const DB = construirDB({ T_SRP: [HDR_T, rowT] }, 'POST');
  const cands = gerarCandidatosPostflop({
    street: 'TURN', macroState: 'SRP_BTN', heroRole: 'AGRESSOR', heroPos: 'IP',
    texture: 'A-High Rainbow Dry', strength: 'OVP+', exactHand: 'AhKh',
    action: 'TC_Bet', villain: 'BB', stack: '35', betcat: 'N/A'
  });
  const cPP = cands.find(c => c.matchType === 'POSICAO');
  const cP  = cands.find(c => c.matchType === 'PAPEL');
  eq('TR POSIÇÃO candidato = chave TR do DB', cPP.key, 'TURN_SRP_BTN_AGRESSOR_IP_OVP+_TC_Bet');
  assert(DB.POSICAO[cPP.key], 'chave POSIÇÃO TR do candidato existe no DB (cross-side)');
  assert(DB.PAPEL[cP.key], 'chave PAPEL TR do candidato existe no DB (cross-side)');
}

console.log('TESTE: preflop não popula POSICAO/PAPEL (são só postflop)');
{
  const HDR_PRE = ['My_Position','My_Hand','Stack_Bucket','Action_Type','PFR_Position','Num_Players_In_Pot','Bet_Raise_Category','Recommended_Action','Frequency','Sizing','Inferido?'];
  const DB = construirDB({ vs_Open: [HDR_PRE, ['CO','K9s',11,'vs_3Bet','BB',1,'Alto','Call',1,'-','']] }, 'PRE');
  eq('preflop POSICAO vazio', Object.keys(DB.POSICAO).length, 0);
  eq('preflop PAPEL vazio', Object.keys(DB.PAPEL).length, 0);
}

console.log('\n' + (falhas === 0 ? 'TODOS PASSARAM' : `${falhas} FALHA(S)`));
process.exit(falhas === 0 ? 0 : 1);
