// Colunas Format e Villains (schema 27). Lançamento = célula EXATO + Villains + Format (+ tamanho em BB
// que você enfrentou, no pré-flop):
//   - o EXATO junta os lançamentos diferentes (média), nunca de Formats diferentes;
//   - NÓ é por lançamento (COBERTURA[fmt][célula|Villains|bb] = 1 com o Format escrito); a célula pré-flop
//     com 2+ vilões guarda o que já foi estudado pro selo do EXATO;
//   - o validador da planilha aponta Villains inválido, Format vazio/desconhecido e Villains vazio.
// Roda: node tests/format-villains.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { construirDB, DB_SCHEMA } = require('../server/transform.js');

let falhas = 0;
const eq = (msg, a, b) => {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) { falhas++; console.error(`FALHOU: ${msg}\n  esperado: ${sb}\n  obtido:   ${sa}`); }
};

const HDR_SQZ = ['My_Position','My_Hand','Stack_Bucket','Action_Type','PFR_Position','Num_Players_In_Pot','Bet_Raise_Size_BB','Recommended_Action','Frequency','Sizing','Bet_Raise_Category','Inferido?','Format','Villains'];
// Squeeze na BB, UTG1 abriu: 2 vilões no pote = 1 Villains, e as 6 cadeiras que agem antes de você
// (UTG LJ HJ CO BTN SB) podem estar no pote.
const sqz = (mao, acao, freq, villains, fmt = 'CHIP / EV', n = 2) =>
  ['BB', mao, 9, 'vs_Squeeze', 'UTG1', n, 2, acao, freq, acao === 'All-in' ? 'All-in' : '-', 'Open - Padrão', '', fmt, villains];
const K_AQ = 'PREFLOP_9_BB_AQs_vs_Squeeze_UTG1_2_Open - Padrão';
const cob = (DB, k, fmt = 'CHIP / EV') => (DB.COBERTURA[fmt] || {})[k];

console.log('TESTE: schema 38');
eq('DB_SCHEMA', DB_SCHEMA, 38);

console.log('TESTE: Villains vira a lista na ordem da mesa; o EXATO junta os lançamentos');
{
  const DB = construirDB({ vs_Squeeze: [HDR_SQZ,
    sqz('AQs', 'Call', 0.45, 'HJ'), sqz('AQs', 'All-in', 0.55, 'HJ'),
    sqz('AQs', 'Call', 0.2, ' btn '), sqz('AQs', 'All-in', 0.8, ' btn ')
  ] }, 'PRE');
  const linhas = DB.ABSURDA[K_AQ];
  eq('as 4 linhas na mesma célula EXATO', linhas.length, 4);
  eq('vil normalizado', linhas.map(a => a.vil), ['HJ', 'HJ', 'BTN', 'BTN']);
  eq('CHIP / EV não ganha fmt (payload)', linhas.some(a => 'fmt' in a), false);
  eq('dois lançamentos = dois dec', new Set(linhas.map(a => a.dec)).size, 2);
  eq('dec igual dentro do lançamento', linhas[0].dec === linhas[1].dec && linhas[2].dec === linhas[3].dec, true);
  eq('cobertura incompleta lista o estudado na ordem da mesa', cob(DB, K_AQ), { est: ['HJ', 'BTN'], tot: 6 });
  eq('tamanho em BB na linha', linhas.map(a => a.bb), [2, 2, 2, 2]);
  eq('cada lançamento com Format escrito é um NÓ (célula|Villains|bb)', [cob(DB, K_AQ + '|HJ|2'), cob(DB, K_AQ + '|BTN|2')], [1, 1]);
  eq('Villains não lançado não tem NÓ', cob(DB, K_AQ + '|CO|2'), undefined);
  eq('nada de validação acusada', DB._META.planilha.villainsInvalidoTotal, 0);
}

console.log('TESTE: 1 Villains = 6 cadeiras possíveis; o selo da célula conta, o NÓ é de cada lançamento');
{
  const livres = ['UTG', 'LJ', 'HJ', 'CO', 'BTN', 'SB'];
  const DB = construirDB({ vs_Squeeze: [HDR_SQZ, ...livres.map(v => sqz('AQs', 'Call', 1, v))] }, 'PRE');
  eq('completa = 6/6 no selo', cob(DB, K_AQ), { est: livres, tot: 6 });
  eq('os 6 lançamentos são NÓ', livres.map(v => cob(DB, `${K_AQ}|${v}|2`)), [1, 1, 1, 1, 1, 1]);
  const faltando = construirDB({ vs_Squeeze: [HDR_SQZ, ...livres.slice(1).map(v => sqz('AQs', 'Call', 1, v))] }, 'PRE');
  eq('faltando o UTG = 5/6', cob(faltando, K_AQ), { est: ['LJ', 'HJ', 'CO', 'BTN', 'SB'], tot: 6 });
  const semFormato = construirDB({ vs_Squeeze: [HDR_SQZ, ...livres.map((v, i) => sqz('AQs', 'Call', 1, v, i === 0 ? '' : 'CHIP / EV'))] }, 'PRE');
  eq('Format vazio aparece no selo', cob(semFormato, K_AQ), { est: livres, tot: 6, fv: 1 });
  eq('o lançamento com Format vazio não é NÓ; os outros são', [cob(semFormato, `${K_AQ}|UTG|2`), cob(semFormato, `${K_AQ}|LJ|2`)], [undefined, 1]);
}

console.log('TESTE: 3 vilões no pote = Villains com 2 posições, NÓ só com as 15 duplas');
{
  const K3 = 'PREFLOP_9_BB_AQs_vs_Squeeze_UTG1_3_Open - Padrão';
  const livres = ['UTG', 'LJ', 'HJ', 'CO', 'BTN', 'SB'];
  const duplas = [];
  for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) duplas.push(`${livres[j]} - ${livres[i]}`); // fora de ordem de propósito
  const DB = construirDB({ vs_Squeeze: [HDR_SQZ, ...duplas.map(d => sqz('AQs', 'Call', 1, d, 'CHIP / EV', 3))] }, 'PRE');
  eq('15 duplas = 15/15 no selo', [cob(DB, K3).est.length, cob(DB, K3).tot], [15, 15]);
  eq('dupla na ordem da mesa é a chave do NÓ', cob(DB, K3 + '|BTN / SB|2'), 1);
  const parcial = construirDB({ vs_Squeeze: [HDR_SQZ, sqz('AQs', 'Call', 1, 'SB / BTN', 'CHIP / EV', 3), sqz('AQs', 'Call', 1, 'UTG / LJ', 'CHIP / EV', 3)] }, 'PRE');
  eq('2 de 15', cob(parcial, K3), { est: ['UTG / LJ', 'BTN / SB'], tot: 15 });
}

console.log('TESTE: Villains só conta quem já está no pote quando a ação chega em você');
{
  const HDR = ['My_Position','My_Hand','Stack_Bucket','Action_Type','PFR_Position','Num_Players_In_Pot','Bet_Raise_Size_BB','Recommended_Action','Frequency','Sizing','Bet_Raise_Category','Inferido?','Format','Villains'];
  // Regra do Lucas (14/10/2026): no raise e 3-bet o Vilão é quem deu o 3-bet e o Villains é quem abriu.
  const rr = (hero, vil, pfr = 'CO') => [hero, 'J2o', 25, 'vs_Raise_and_3Bet', pfr, 2, 25, 'Fold', 1, '-', 'All-in Total', '', 'CHIP / EV', vil];
  // o print de 10/10/2026 (BTN; HJ abre, CO 3-beta all-in) agora é CO no Vilão e HJ no Villains
  const btn = construirDB({ vs_RRR: [HDR, rr('BTN', 'HJ')] }, 'PRE');
  eq('BTN contra o 3-bet do CO: o open veio de UTG, UTG1, LJ ou HJ (1/4)', cob(btn, 'PREFLOP_25_BTN_J2o_vs_Raise_and_3Bet_CO_2_All-in Total'), { est: ['HJ'], tot: 4 });
  eq('3-bet all-in: o NÓ não leva tamanho (o shove é o stack)', cob(btn, 'PREFLOP_25_BTN_J2o_vs_Raise_and_3Bet_CO_2_All-in Total|HJ'), 1);
  eq('linha de all-in sem bb', btn.ABSURDA['PREFLOP_25_BTN_J2o_vs_Raise_and_3Bet_CO_2_All-in Total'][0].bb, undefined);
  // contra o 3-bet do UTG1 só o UTG pode ter aberto
  const utg1 = construirDB({ vs_RRR: [HDR, rr('BTN', 'UTG', 'UTG1')] }, 'PRE');
  eq('BTN contra o 3-bet do UTG1: 1/1', cob(utg1, 'PREFLOP_25_BTN_J2o_vs_Raise_and_3Bet_UTG1_2_All-in Total'), { est: ['UTG'], tot: 1 });
  // o estudo de 14/10: CO, BTN, SB e BB contra o all-in do HJ depois do open do UTG1 (antes dava 1056 erros)
  const hoje = construirDB({ vs_RRR: [HDR, ...['CO', 'BTN', 'SB', 'BB'].map(h => rr(h, 'UTG1', 'HJ'))] }, 'PRE');
  eq('Vilão HJ com UTG1 no Villains é válido nas 4 cadeiras', hoje._META.planilha.villainsInvalidoTotal, 0);
  eq('NÓ do CO', cob(hoje, 'PREFLOP_25_CO_J2o_vs_Raise_and_3Bet_HJ_2_All-in Total|UTG1'), 1);
  // a convenção antiga (Vilão = quem abriu, o 3-bettor no Villains) e cadeira depois de você são inválidas
  const inval = construirDB({ vs_RRR: [HDR, rr('BTN', 'SB', 'HJ'), rr('BTN', 'CO', 'HJ')] }, 'PRE');
  eq('fora da ordem de ação ou na convenção antiga é inválido', inval._META.planilha.villainsInvalido.map(e => e.motivo), [
    'SB não está no pote quando a ação chega em você (vs_Raise_and_3Bet contra HJ)',
    'ninguém antes do HJ: o Vilão é quem deu o 3-bet, e o open vem de quem fala antes dele']);
  eq('inválido não fecha o NÓ', cob(inval, 'PREFLOP_25_BTN_J2o_vs_Raise_and_3Bet_HJ_2_All-in Total'), { est: [], tot: 3, sv: 2 });
  // sem Villains, a linha do frio vai para o aviso próprio (não dá para saber em que regra foi lançada)
  const semVil = construirDB({ vs_RRR: [HDR, rr('BB', '', 'HJ')] }, 'PRE');
  eq('frio sem Villains: aviso próprio', [semVil._META.planilha.villainsVazioFrio, semVil._META.planilha.villainsVazio], [{ vs_RRR: { linhas: 1, faixas: [[2, 2]] } }, {}]);
  // squeeze no CO contra o UTG1: só UTG, LJ e HJ agem antes de você
  const sq = (vil) => ['CO', 'AQs', 9, 'vs_Squeeze', 'UTG1', 2, 2, 'Call', 1, '-', 'Open - Padrão', '', 'CHIP / EV', vil];
  const co = construirDB({ vs_Squeeze: [HDR, sq('UTG'), sq('LJ'), sq('HJ')] }, 'PRE');
  eq('CO contra o UTG1: 3 combinações', cob(co, 'PREFLOP_9_CO_AQs_vs_Squeeze_UTG1_2_Open - Padrão'), { est: ['UTG', 'LJ', 'HJ'], tot: 3 });
  const coBtn = construirDB({ vs_Squeeze: [HDR, sq('BTN')] }, 'PRE');
  eq('BTN age depois do CO: inválido', coBtn._META.planilha.villainsInvalido.map(e => e.motivo),
    ['BTN não está no pote quando a ação chega em você (vs_Squeeze contra UTG1)']);
}

console.log('TESTE: pote com 0/1 vilão é NÓ só com o Format escrito na planilha');
{
  const HDR_OPEN = ['My_Position','My_Hand','Stack_Bucket','Action_Type','PFR_Position','Num_Players_In_Pot','Bet_Raise_Size_BB','Recommended_Action','Frequency','Sizing','Bet_Raise_Category','Inferido?','Format','Villains'];
  const linha = (mao, fmt) => ['BTN', mao, 20, 'vs_Raise', 'UTG', 1, 2, 'Fold', 1, '-', 'Open - Padrão', '', fmt, ''];
  const DB = construirDB({ vs_Open: [HDR_OPEN, linha('AA', 'chip/ev'), linha('KK', '')] }, 'PRE');
  eq('Format escrito (qualquer grafia) = NÓ no tamanho estudado', cob(DB, 'PREFLOP_20_BTN_AA_vs_Raise_UTG_1_Open - Padrão|2'), 1);
  eq('sem Villains, a célula não tem selo próprio', cob(DB, 'PREFLOP_20_BTN_AA_vs_Raise_UTG_1_Open - Padrão'), undefined);
  eq('Format vazio = sem entrada (EXATO)', cob(DB, 'PREFLOP_20_BTN_KK_vs_Raise_UTG_1_Open - Padrão|2'), undefined);
  const RFI = construirDB({ RFI: [['ABSURDA','My_Position','My_Hand','Stack_Bucket','Recommended_Action','Frequency','Sizing','Inferido?','Format'],
    ['17_UTG_AA_Unopened_-_0', 'UTG', 'AA', 17, 'Raise', 1, 2, '', 'CHIP / EV'],
    ['17_UTG_KK_Unopened_-_0', 'UTG', 'KK', 17, 'Raise', 1, 2, '', '']] }, 'PRE');
  eq('RFI com Format = NÓ', cob(RFI, 'PREFLOP_17_UTG_AA_Unopened_-_0'), 1);
  eq('RFI sem Format = EXATO', cob(RFI, 'PREFLOP_17_UTG_KK_Unopened_-_0'), undefined);
}

console.log('TESTE: tamanho em BB que você enfrentou separa lançamentos da mesma célula (pré-flop)');
{
  const linha = (bb, acao) => ['BTN', 'AJo', 20, 'vs_Raise', 'UTG', 1, bb, acao, 1, '-', 'Open - Padrão', '', 'CHIP / EV', ''];
  const K = 'PREFLOP_20_BTN_AJo_vs_Raise_UTG_1_Open - Padrão';
  const DB = construirDB({ vs_Open: [HDR_SQZ, linha(2, 'Call'), linha('2,3', 'Fold')] }, 'PRE');
  eq('bb em centésimos na linha', DB.ABSURDA[K].map(a => a.bb), [2, 2.3]);
  eq('dois tamanhos = dois lançamentos (dec)', new Set(DB.ABSURDA[K].map(a => a.dec)).size, 2);
  eq('um NÓ por tamanho', [cob(DB, K + '|2'), cob(DB, K + '|2.3')], [1, 1]);
  const limp = construirDB({ vs_Limp: [['My_Position','My_Hand','Stack_Bucket','PFR_Position','Num_Players_In_Pot','Recommended_Action','Frequency','Sizing','Bet_Raise_Category','Inferido?','Format','Villains'],
    ['BB', 'A10s', 17, 'SB', 1, 'Raise', 1, '3,00x', 'N/A', '', 'CHIP / EV', '']] }, 'PRE');
  eq('vs_Limp não tem tamanho: NÓ na célula', [limp.ABSURDA['PREFLOP_17_BB_A10s_vs_Limp_SB_1_N/A'][0].bb, cob(limp, 'PREFLOP_17_BB_A10s_vs_Limp_SB_1_N/A')], [undefined, 1]);
}

console.log('TESTE: Format separa; ICM ganha fmt e cobertura própria');
{
  const DB = construirDB({ vs_Squeeze: [HDR_SQZ,
    sqz('AQs', 'Call', 1, 'HJ'), sqz('AQs', 'Fold', 1, 'HJ', 'icm')
  ] }, 'PRE');
  const linhas = DB.ABSURDA[K_AQ];
  eq('ICM marcado', linhas.map(a => a.fmt), [undefined, 'ICM']);
  eq('Formats diferentes = lançamentos diferentes', linhas[0].dec !== linhas[1].dec, true);
  eq('cobertura CHIP / EV', cob(DB, K_AQ), { est: ['HJ'], tot: 6 });
  eq('cobertura ICM', cob(DB, K_AQ, 'ICM'), { est: ['HJ'], tot: 6 });
  eq('NÓ de cada Format na sua tabela', [cob(DB, K_AQ + '|HJ|2'), cob(DB, K_AQ + '|HJ|2', 'ICM')], [1, 1]);
  eq('Format desconhecido contado por aba', DB._META.planilha.formatoOutro, { vs_Squeeze: { ICM: 1 } });
}

console.log('TESTE: lançamento antigo sem Villains entra na média mas segura o NÓ');
{
  const DB = construirDB({ vs_Squeeze: [HDR_SQZ,
    sqz('AQs', 'Call', 0.3, '', ''), sqz('AQs', 'All-in', 0.7, '', ''),
    sqz('AQs', 'Call', 1, 'HJ')
  ] }, 'PRE');
  eq('3 linhas na célula', DB.ABSURDA[K_AQ].length, 3);
  eq('1 lançamento sem Villains + Format vazio', cob(DB, K_AQ), { est: ['HJ'], tot: 6, sv: 1, fv: 1 });
  eq('aviso de Villains vazio com faixa', DB._META.planilha.villainsVazio, { vs_Squeeze: { linhas: 2, faixas: [[2, 3]] } });
  eq('aviso de Format vazio com faixa', DB._META.planilha.formatoVazio, { vs_Squeeze: { linhas: 2, faixas: [[2, 3]] } });
}

console.log('TESTE: faixa de Format vazio segue as linhas de dado (freq 0 conta, linha em branco não quebra)');
{
  const DB = construirDB({ vs_Squeeze: [HDR_SQZ,
    sqz('AQs', 'Call', 1, 'HJ', ''),      // 2
    sqz('AKs', 'Fold', 0, 'HJ', ''),      // 3 freq 0: precisa do Format igual
    [],                                    // 4 linha em branco
    sqz('AJs', 'Call', 1, 'HJ', ''),      // 5
    sqz('ATs', 'Call', 1, 'HJ'),          // 6 com Format: quebra a faixa
    sqz('A9s', 'Call', 1, 'HJ', '')       // 7
  ] }, 'PRE');
  eq('faixas', DB._META.planilha.formatoVazio, { vs_Squeeze: { linhas: 4, faixas: [[2, 5], [7, 7]] } });
}

console.log('TESTE: Villains inválido vai pro validador e não marca a linha');
{
  const DB = construirDB({ vs_Squeeze: [HDR_SQZ,
    sqz('AQs', 'Call', 1, 'XX'),        // não é posição
    sqz('AKs', 'Call', 1, 'HJ / BTN'),  // 2 posições com 2 vilões no pote
    sqz('AJs', 'Call', 1, 'BB'),        // a sua posição
    sqz('ATs', 'Call', 1, 'UTG1'),      // o agressor inicial
    sqz('A9s', 'Call', 1, 'HJ / HJ', 'CHIP / EV', 3)
  ] }, 'PRE');
  const inv = DB._META.planilha.villainsInvalido;
  eq('5 inválidos', DB._META.planilha.villainsInvalidoTotal, 5);
  eq('motivos', inv.map(e => e.motivo), [
    'posição desconhecida: XX',
    '2 posição(ões) com 2 vilão(ões) no pote (esperado 1)',
    'inclui a sua posição (BB)',
    'inclui o Vilão (UTG1)',
    'posição repetida'
  ]);
  eq('linha e valor apontados', [inv[0].aba, inv[0].linha, inv[0].valor], ['vs_Squeeze', 2, 'XX']);
  eq('linha inválida fica sem vil', DB.ABSURDA[K_AQ][0].vil, undefined);
}

console.log('TESTE: aba sem a coluna Format conta como Format vazio (semColuna)');
{
  const HDR_RR = ['My_Position','My_Hand','Stack_Real','Action_Type','PFR_Position','Num_Players_In_Pot','Bet_Raise_Size_BB','Recommended_Action','Frequency','Sizing','Bet_Raise_Category','Inferido?'];
  const DB = construirDB({ vs_RR: [HDR_RR, ['UTG', 'AA', 25, 'vs_3Bet', 'BTN', 1, 6, 'All-in', 1, 'All-in', 'Alto', '']] }, 'PRE');
  eq('semColuna', DB._META.planilha.formatoVazio, { vs_RR: { linhas: 1, faixas: [[2, 2]], semColuna: true } });
}

console.log('TESTE: pós-flop — Villains só no MW, lançamentos de Villains diferentes viram decisões diferentes');
{
  const HDR_F = ['Stack_Bucket','Position_vs_Agg','Agg_Def','Board_Texture','Mao_Exata','My_Hand_Strength','Villain','Flop_Action_Seq','Bet_Raise_Category','Recommended_Action','Frequency','Sizing','Format','Villains'];
  const l = (vil, villains, acao, freq) => [9, 'IP', 'DEFENSOR', 'K-High Two-Tone Connected', 'AeJe', 'Ace-High', vil, 'PFR_3bet', 'All-in', acao, freq, '-', 'CHIP / EV', villains];
  const DB = construirDB({ F_SRP: [HDR_F,
    l('MW', 'UTG1 - HJ', 'Fold', 1),
    l('MW', 'CO / HJ', 'Fold', 0.5), l('MW', 'CO / HJ', 'Call', 0.5),
    l('BB', 'CO', 'Call', 1)
  ] }, 'POST');
  const exato = Object.entries(DB.ABSURDA).find(([k]) => k.includes('_MW_'))[1];
  eq('2 lançamentos MW na mesma célula EXATO', exato.length, 3);
  eq('Villains normalizado no pós', exato.map(a => a.vil), ['UTG1 / HJ', 'HJ / CO', 'HJ / CO']);
  eq('dec por lançamento', new Set(exato.map(a => a.dec)).size, 2);
  eq('Villains em pote heads-up é inválido', DB._META.planilha.villainsInvalido.map(e => e.motivo), ['pote heads-up não tem Villains']);
  const kMW = Object.keys(DB.ABSURDA).find(k => k.includes('_MW_'));
  const kHU = Object.keys(DB.ABSURDA).find(k => !k.includes('_MW_'));
  eq('pós-flop: HU com Format escrito = NÓ na célula; MW = NÓ por lançamento de Villains',
    Object.keys(DB.COBERTURA['CHIP / EV']).sort(), [kHU, kMW + '|HJ / CO', kMW + '|UTG1 / HJ'].sort());
  const semFormato = construirDB({ F_SRP: [HDR_F, [9, 'IP', 'DEFENSOR', 'K-High Two-Tone Connected', 'AeJe', 'Ace-High', 'BB', 'PFR_3bet', 'All-in', 'Fold', 1, '-', '', '']] }, 'POST');
  eq('pós-flop com Format vazio = EXATO (sem entrada)', semFormato.COBERTURA, {});
  const misto = construirDB({ F_SRP: [HDR_F, l('MW', 'UTG1 - HJ', 'Fold', 1), [9, 'IP', 'DEFENSOR', 'K-High Two-Tone Connected', 'AeJe', 'Ace-High', 'MW', 'PFR_3bet', 'All-in', 'Call', 1, '-', '', 'CO - HJ']] }, 'POST');
  eq('pós-flop MW: só o lançamento com Format escrito é NÓ', Object.keys(misto.COBERTURA['CHIP / EV']).map(k => k.split('|')[1]), ['UTG1 / HJ']);
  const semVil = construirDB({ F_SRP: [HDR_F, l('MW', '', 'Fold', 1)] }, 'POST');
  // R_SRP 287-289 em 12/10/2026: IP com 'UTG1 / BTN'. O BTN sempre fala por último: você não pode estar IP.
  const ipBtn = construirDB({ F_SRP: [HDR_F, l('MW', 'UTG1 / BTN', 'Fold', 1)] }, 'POST');
  eq('MW IP com o BTN nos Villains é inválido', ipBtn._META.planilha.villainsInvalido.map(e => e.motivo), ['IP com o BTN na mão: o BTN fala por último']);
  eq('pós-flop MW sem Villains na planilha não vira NÓ', semVil.COBERTURA, {});
}

console.log('\n' + (falhas === 0 ? 'TODOS PASSARAM' : `${falhas} FALHA(S)`));
process.exit(falhas === 0 ? 0 : 1);
