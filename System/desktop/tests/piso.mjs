// Testa o PISO computado: cada linha postflop também cai na média grossa força+ação.
// Roda: node tests/piso.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { construirDB } = require('../server/transform.js');

let falhas = 0;
function assert(cond, msg) { if (!cond) { falhas++; console.error('FALHOU:', msg); } }

// Monta dados F_SRP em MODO HEADER (linha 0 = cabeçalho), que é como produção lê (A1:Z).
// Layout real pós-migração do F_SRP (sem colunas-chave):
// Stack_Bucket|Position_vs_Agg|Agg_Def|Board_Texture|Mao_Exata|My_Hand_Strength|Villain|Flop_Action_Seq|Bet_Raise_Category|Recommended_Action|Frequency|Sizing
const HEADER = ['Stack_Bucket','Position_vs_Agg','Agg_Def','Board_Texture','Mao_Exata','My_Hand_Strength','Villain','Flop_Action_Seq','Bet_Raise_Category','Recommended_Action','Frequency','Sizing'];
function linha({ stack=25, pos='OPP', agg='DEFENSOR', tex, mao='AhKh', forca, seq, cat='N/A', action, freq, sizing='-' }) {
  return [stack, pos, agg, tex, mao, forca, 'UTG', seq, cat, action, freq, sizing];
}

console.log('TESTE: duas texturas diferentes, mesma força+ação → colapsam numa chave PISO (média)');
{
  const dados = {
    F_SRP: [
      HEADER,
      // Top Pair, cbet, em dois boards distintos → mesma chave PISO FLOP_Top Pair_PFR_Bet
      linha({ tex: 'A-High Dry',            forca: 'Top Pair', seq: 'PFR_Bet', action: 'Bet',   freq: 1, sizing: '50%' }),
      linha({ tex: 'K-High Two-Tone',        forca: 'Top Pair', seq: 'PFR_Bet', action: 'Check', freq: 1 })
    ]
  };
  const DB = construirDB(dados, 'POST');
  const k = 'FLOP_Top Pair_PFR_Bet';
  assert(DB.PISO[k], 'chave PISO força+ação existe (sem board/stack/vilão)');
  assert(DB.PISO[k].length === 2, 'as duas linhas de boards diferentes empilham no MESMO PISO (vira média)');
  assert(DB.PISO[k].some(a => a.type === 'BET') && DB.PISO[k].some(a => a.type === 'CHECK'), 'pool tem Bet e Check pra média por tipo');
}

console.log('\nTESTE: ABSURDA continua específica (board separa), PISO agrega');
{
  const dados = {
    F_SRP: [
      HEADER,
      linha({ tex: 'A-High Dry',     forca: 'Top Pair', seq: 'PFR_Bet', action: 'Bet', freq: 1 }),
      linha({ tex: 'K-High Two-Tone', forca: 'Top Pair', seq: 'PFR_Bet', action: 'Bet', freq: 1 })
    ]
  };
  const DB = construirDB(dados, 'POST');
  assert(Object.keys(DB.ABSURDA).length === 2, 'ABSURDA mantém 2 chaves distintas (board no meio)');
  assert(Object.keys(DB.PISO).length === 1, 'PISO colapsa as 2 numa chave só (dropa board)');
}

console.log('\nTESTE: pré-flop não entra no PISO (a GENÉRICA já é o piso do pré)');
{
  const HEADER_PRE = ['My_Position','My_Hand','Stack_Bucket','Action_Type','PFR_Position','Num_Players_In_Pot','Bet_Raise_Category','Recommended_Action','Frequency','Sizing','Inferido?'];
  // preflop não tem PISO computado — garante que DB.PISO fica sem chaves preflop
  const dados = { vs_Open: [HEADER_PRE, ['CO','K9s',11,'vs_3Bet','BB',1,'Alto','Call',1,'-','']] };
  const DB = construirDB(dados, 'PRE');
  assert(Object.keys(DB.PISO).length === 0, 'preflop não popula PISO (GENÉRICA já é o piso do pré)');
}

console.log('\nTESTE: modo legado (sem cabeçalho) não popula PISO nem quebra');
{
  const row = new Array(17).fill('');
  row[0]='FLOP_x'; row[14]='Bet'; row[15]=1; row[16]='-'; // F_SRP legado por índice
  const DB = construirDB({ F_SRP: [row] }, 'POST');
  assert(Object.keys(DB.PISO).length === 0, 'legado não tenta compor PISO');
  assert(DB.ABSURDA['FLOP_FLOP_x'], 'legado ainda arquiva ABSURDA pela coluna armazenada');
}

console.log('\n' + (falhas === 0 ? 'TODOS PASSARAM' : `${falhas} FALHA(S)`));
process.exit(falhas === 0 ? 0 : 1);
