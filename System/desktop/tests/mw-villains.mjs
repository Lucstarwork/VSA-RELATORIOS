// Multiway pós-flop com Villains (quem segue na mão): pote pelo nº de vilões, busca pelo lançamento dos
// mesmos Villains, aviso de MW sem Villains, tabelas novas do transform (calibração do range e tamanhos
// padrão) e a chegada ao flop pelo motor pré-flop. Roda: node tests/mw-villains.mjs
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
require('../public/pot-engine.js'); // sem module.exports: registra globalThis.PotEngine
const Pot = globalThis.PotEngine;
const Identidade = require('../public/identidade.js');
const { construirDB } = require('../server/transform.js');
const Pre = require('../public/preflop-engine.js');

let pass = 0, fail = 0;
function check(nome, cond, extra) { if (cond) pass++; else { fail++; console.error('FALHOU:', nome, extra !== undefined ? '→ ' + JSON.stringify(extra) : ''); } }

// ---- pote: crescer a rua pelo nº de quem pagou
check('HU cresce 2x o nível (padrão)', Pot.crescerPoteRua({ potAtual: 10, villainBet: 5, heroAcao: { tipo: 'Call' } }).pot === 20);
check('MW com 2 vilões na mão cresce 3x', Pot.crescerPoteRua({ potAtual: 10, villainBet: 5, heroAcao: { tipo: 'Call' }, multiway: true, jogadores: 3 }).pot === 25);
const base = { acao: 'Squeeze_Opp', qtd: 2, heroPos: 'BB', villainPos: 'HJ', villainBet: 2, stack: 40, heroAcao: { tipo: 'Call' } };
const p3 = Pot.estimarPotePreFlop(Object.assign({}, base, { multiway: true }));
const p4 = Pot.estimarPotePreFlop(Object.assign({}, base, { multiway: true, nViloes: 3 }));
check('MW marcado com 3 vilões põe mais um no pote', p4.jogadores === 4 && p4.pot > p3.pot, [p3, p4]);
check('cadeiras conhecidas de quem continua', Array.isArray(p3.posicoes) && p3.posicoes.includes('HJ'), p3.posicoes);
const limp = Pot.estimarPotePreFlop({ acao: 'Unopened', heroPos: 'SB', stack: 30, heroAcao: { tipo: 'Limp' } });
check('limp do SB: o BB segue (cadeira conhecida)', limp.posicoes.includes('BB'), limp);

// ---- busca: o lançamento dos mesmos Villains vence a média da célula
const lista = [
  { type: 'BET', freq: 1, vil: 'UTG1 / HJ', dec: 1 },
  { type: 'CHECK', freq: 1, vil: 'HJ', dec: 2 }
];
check('doVillains fica com o lançamento dos vilões na mão', Identidade.doVillains(lista, 'HJ').length === 1 && Identidade.doVillains(lista, 'HJ')[0].type === 'CHECK');
check('sem lançamento desses vilões: os lançamentos com o mesmo nº de vilões', Identidade.doVillains(lista, 'CO').length === 1 && Identidade.doVillains(lista, 'CO')[0].vil === 'HJ');
check('sem o mesmo nº de vilões: a célula inteira (média)', Identidade.doVillains(lista, 'UTG / HJ / CO').length === 2);
check('sem villains (heads-up/pré): intocado', Identidade.doVillains(lista, null) === lista);
const DB = { ABSURDA: { K: lista } };
const r = Identidade.casar([{ matchType: 'ABSURDA', dict: 'ABSURDA', key: 'K' }], DB, 'CHIP / EV', 'UTG1 / HJ');
check('casar com villains devolve só o lançamento deles', r.actionsList.length === 1 && r.actionsList[0].type === 'BET', r);
const workerJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'motor-worker.js'), 'utf8');
check('motor-worker importa identidade.js e passa msg.villains e msg.bb',
  /importScripts\([\s\S]*?'identidade\.js'/.test(workerJs)
  && workerJs.includes('Identidade.casar(msg.candidatos, self.DB, msg.formato, msg.villains, msg.bb)'));

// ---- transform: calibração, tamanhos e aviso de MW sem Villains
const HP = ['Stack_Bucket', 'Position_vs_Agg', 'Agg_Def', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Flop_Action_Seq', 'Bet_Raise_Category', 'Recommended_Action', 'Frequency', 'Sizing', 'Format', 'Villains'];
const HL = ['Stack_Bucket', 'Position_vs_Agg', 'Board_Texture', 'Mao_Exata', 'My_Hand_Strength', 'Villain', 'Flop_Action_Seq', 'Bet_Raise_Category', 'Recommended_Action', 'Frequency', 'Sizing', 'Format'];
const HO = ['My_Position', 'My_Hand', 'Stack_Bucket', 'Action_Type', 'PFR_Position', 'Num_Players_In_Pot', 'Bet_Raise_Size_BB', 'Recommended_Action', 'Frequency', 'Sizing', 'Bet_Raise_Category', 'Inferido?', 'Format', 'Villains'];
const dados = {
  F_SRP: [HP,
    ['30', 'IP', 'AGRESSOR', 'K-High Rainbow Dry', 'AeKo', 'TPTK', 'BB', 'PFC_Check', 'N/A', 'Bet', '0.8', '0.25', 'CHIP / EV', ''],
    ['30', 'IP', 'AGRESSOR', 'K-High Rainbow Dry', 'AeKo', 'TPTK', 'BB', 'PFC_Check', 'N/A', 'Check', '0.2', '-', 'CHIP / EV', ''],
    ['30', 'IP', 'AGRESSOR', 'K-High Rainbow Dry', '5o4e', 'No Pair', 'BB', 'PFC_Check', 'N/A', 'Bet', '1', '0.25', 'CHIP / EV', ''],
    ['30', 'OPP', 'DEFENSOR', 'K-High Rainbow Dry', 'QcJc', 'Q-High (BDFD)', 'MW', 'PFR_Bet', 'Bet_Small', 'Call', '1', '-', 'CHIP / EV', 'UTG1 / HJ'],
    ['30', 'OPP', 'DEFENSOR', 'K-High Rainbow Dry', 'QoJo', 'Q-High', 'MW', 'PFR_Bet', 'Bet_Small', 'Fold', '1', '-', 'CHIP / EV', '']
  ],
  F_LIMP: [HL, ['30', 'OPP', 'K-High Rainbow Dry', '9o8o', 'No Pair', 'MW', 'No_Action', 'N/A', 'Check', '1', '-', 'CHIP / EV']],
  vs_Open: [HO,
    ['BB', 'A2s', '30', 'vs_Raise', 'CO', '1', '2', 'CALL', '1', '-', 'Open - Padrão', '', 'CHIP / EV', ''],
    ['BB', 'A3s', '30', 'vs_Raise', 'CO', '1', '2', 'CALL', '1', '-', 'Open - Padrão', '', 'CHIP / EV', '']
  ]
};
const db = construirDB(dados, 'ALL');
const tab = db.ESTRATEGIA_POS.ctx['FLOP|AGRESSOR|IP|CHECK|HU'];
check('calibração: TPTK aposta 80%, uma decisão', tab && tab.FORTE && tab.FORTE[0] === 1 && Math.abs(tab.FORTE[2] - 0.8) < 1e-9, tab);
check('calibração: ar com 1 decisão, aposta 100%', tab && tab.AR && tab.AR[2] === 1, tab);
check('calibração MW separada', !!db.ESTRATEGIA_POS.ctx['FLOP|DEFENSOR|OPP|BET|MW']);
check('tamanho pós: c-bet 25%', db.PADRAO_APOSTA.POS['FLOP|AGRESSOR|IP|CHECK|HU'].bet[0][0] === 0.25, db.PADRAO_APOSTA.POS);
const pre = db.PADRAO_APOSTA.PRE.find(t => t[0] === 'vs_Raise' && t[2] === 'CO');
check('tamanho pré: open de 2 do CO a 30bb, 2 mãos', pre && pre[5] === 2 && pre[4] === 30 && pre[6] === 2, db.PADRAO_APOSTA.PRE);
const av = db._META.planilha.villainsVazioMW;
check('aviso: MW sem Villains em F_SRP (1 linha) e F_LIMP sem a coluna', av.F_SRP && av.F_SRP.linhas === 1 && av.F_LIMP && av.F_LIMP.semColuna === true, av);
check('MW com Villains não é erro nem aviso', db._META.planilha.villainsInvalidoTotal === 0);

// ---- chegada ao flop pelo motor pré-flop (fixture do DB)
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'preflop-db-mini.json'), 'utf8'));
const TIPOS = { R: 'RAISE', A: 'ALL-IN', L: 'LIMP', C: 'CALL', F: 'FOLD' };
const dbPre = { ABSURDA: {} };
for (const [k, l] of Object.entries(fx.ABSURDA)) dbPre.ABSURDA['PREFLOP_' + k] = l.map(([t, f]) => ({ type: TIPOS[t], freq: f }));
Pre.indexarDB(dbPre);
const larg = Pre._interno.largura;
const cartas = [{ val: 14, suit: '♠' }, { val: 13, suit: '♦' }];
const def = Pre.rangesNoFlop({ acao: 'vs_Raise', heroPos: 'BB', vilaoPos: 'UTG', qtd: 1, stack: 20, betVilao: 2, heroModo: 'passa', cartas });
check('BB paga o open do UTG: vilão = range de open do UTG (solver)', def && def.viloes.length === 1 && def.viloes[0].pos === 'UTG' && def.viloes[0].papel === 'ABRIDOR' && larg(def.viloes[0].w) > 0.05 && larg(def.viloes[0].w) < 0.4, def && def.viloes.map(v => [v.pos, v.papel, larg(v.w)]));
check('seu range (BB que pagou) sai do nó do solver', def.heroi && larg(def.heroi.w) > 0.1);
const ab = Pre.rangesNoFlop({ acao: 'Unopened', heroPos: 'UTG', vilaoPos: '-', qtd: 0, stack: 20, heroModo: 'agride', naMao: ['BB'], cartas });
check('UTG abre e o BB paga: range de call do BB contra o UTG', ab.viloes[0].pos === 'BB' && ab.viloes[0].papel === 'CALLER' && /solver/.test(ab.viloes[0].fonte), ab.viloes.map(v => [v.pos, v.papel, v.fonte]));
const mw = Pre.rangesNoFlop({ acao: 'vs_Raise', heroPos: 'BTN', vilaoPos: 'UTG', qtd: 1, stack: 20, betVilao: 2, heroModo: 'passa', naMao: ['UTG', 'BB'], cartas });
check('multiway: overcall do BB entra com o range de call dele', mw.viloes.length === 2 && mw.viloes[1].pos === 'BB' && mw.viloes[1].papel === 'CALLER');
check('vs All-in não tem flop', Pre.rangesNoFlop({ acao: 'vs_All-in', heroPos: 'BB', vilaoPos: 'UTG', qtd: 1, stack: 10, heroModo: 'passa', cartas }) === null);

console.log(`\nmw-villains: ${pass} passaram, ${fail} falharam`);
if (fail) process.exit(1);
