// Testes da rede de segurança (floor-net.js). Roda: node tests/floor-net.mjs
// Reescrito no estudo tight/EQ-aware (set/2026): trap dos nuts, no-donk OOP (check-raise),
// c-bet por textura/posição, overfold OOP, pote capado (3bet) e multiway size-down, mais o
// refino da agressão marginal pela equity real (refinarVsEquity). Calibrado por solver (GTO
// Wizard/Upswing) — ver a tabela de fontes na entrega.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { computeNet, refinarVsEquity, deveSubstituirBandaGrossa, escolherAcaoEV, filtrarAcoesNegativoEV, tamanhoRaise } = require('../public/floor-net.js');

let pass = 0, fail = 0;
function check(nome, cond) {
  if (cond) { pass++; }
  else { fail++; console.error('FALHOU:', nome); }
}
function tipo(input) { const r = computeNet(input); return r && r[0] ? r[0].type : null; }
function size(input) { const r = computeNet(input); return r && r[0] ? r[0].sizing : null; }
function marg(input) { const r = computeNet(input); return r && r[0] ? (r[0].marginal || null) : null; }

// --- Contrato base ---
check('sempre devolve algo (pós, sem tier)', tipo({ isPreflop: false }) !== null);
check('facing bet + forte (tier2) = Raise valor',
  tipo({ isPreflop: false, facingBet: true, tier: 2, potTotal: 10, betVilao: 5 }) === 'Raise');
check('facing bet + mão média (tier3) = Call',
  tipo({ isPreflop: false, facingBet: true, tier: 3, potTotal: 10, betVilao: 5 }) === 'Call');
check('facing bet sem tier = Fold (conservador)',
  tipo({ isPreflop: false, facingBet: true }) === 'Fold');
check('sem aposta sem tier = Check', tipo({ isPreflop: false, facingBet: false }) === 'Check');

// --- Q1: TRAP dos nuts (tier 1) enfrentando aposta ---
const NUT = { isPreflop: false, facingBet: true, tier: 1, potTotal: 10 };
check('nuts vs aposta GRANDE em board SECO = Call (trap)',
  tipo({ ...NUT, betVilao: 10, texture: 'K-High Rainbow Dry' }) === 'Call'); // req 0.5
check('nuts vs aposta grande em SEMI-DRY = Call (trap)',
  tipo({ ...NUT, betVilao: 10, texture: 'A-High Two-Tone Semi-Dry' }) === 'Call');
check('nuts vs aposta PEQUENA = Raise (constrói pote)',
  tipo({ ...NUT, betVilao: 2, texture: 'K-High Rainbow Dry' }) === 'Raise'); // req 0.17
check('nuts vs aposta grande em board MOLHADO = Raise (proteção)',
  tipo({ ...NUT, betVilao: 10, texture: 'J-High Two-Tone Connected' }) === 'Raise');
check('nuts no RIVER = Raise (nada a trapear)',
  tipo({ ...NUT, betVilao: 10, texture: 'K-High Rainbow Dry', street: 'RIVER' }) === 'Raise');
check('nuts MULTIWAY = Raise (não trapa MW)',
  tipo({ ...NUT, betVilao: 10, texture: 'K-High Rainbow Dry', multiway: true }) === 'Raise');

// --- Facing bet: semi-blefe (draw forte) só HU + (IP ou board molhado) ---
const SB = { isPreflop: false, facingBet: true, tier: 5, drawStatus: 'OESD', potTotal: 10, betVilao: 5 }; // req 0.33
check('semi-blefe IP = Raise', tipo({ ...SB, heroPos: 'IP' }) === 'Raise');
check('semi-blefe OOP em board molhado = Raise', tipo({ ...SB, heroPos: 'OPP', texture: 'J-High Two-Tone Connected' }) === 'Raise');
check('semi-blefe OOP em board seco/semi = Call (não sobe OOP)', tipo({ ...SB, heroPos: 'OPP', texture: 'A-High Two-Tone Semi-Dry' }) === 'Call');
check('semi-blefe MULTIWAY = Call (semi-blefe off)', tipo({ ...SB, multiway: true }) === 'Call'); // 0.33<=0.45*0.85
check('semi-blefe marca SEMIBLUFF', marg({ ...SB, heroPos: 'IP' }) === 'SEMIBLUFF');

// --- Facing bet: value fino (tier3) protege só em VWET não-river HU ---
check('tier3 vs bet VWET = Raise (protege, THIN_VALUE)',
  tipo({ isPreflop: false, facingBet: true, tier: 3, potTotal: 10, betVilao: 5, texture: 'Q-High Monotone Dynamic' }) === 'Raise');
check('tier3 raise VWET marca THIN_VALUE',
  marg({ isPreflop: false, facingBet: true, tier: 3, potTotal: 10, betVilao: 5, texture: 'Q-High Monotone Dynamic' }) === 'THIN_VALUE');
check('tier3 vs bet em seco = Call',
  tipo({ isPreflop: false, facingBet: true, tier: 3, potTotal: 10, betVilao: 5, texture: 'K-High Rainbow Dry' }) === 'Call');
check('tier3 vs bet VWET no RIVER = Call',
  tipo({ isPreflop: false, facingBet: true, tier: 3, potTotal: 10, betVilao: 5, texture: 'Q-High Monotone Dynamic', street: 'RIVER' }) === 'Call');

// --- Facing bet: overfold OOP (mesmo spot: IP paga, OOP folda) ---
const BC = { isPreflop: false, facingBet: true, tier: 4, potTotal: 10, betVilao: 6 }; // req 0.375
check('bluffcatch tier4 req 0.375 IP = Call (defende ~MDF)', tipo({ ...BC, heroPos: 'IP' }) === 'Call');
check('bluffcatch tier4 req 0.375 OOP = Fold (overfold OOP)', tipo({ ...BC, heroPos: 'OPP' }) === 'Fold');
check('lixo (tier6) sem draw = Fold', tipo({ isPreflop: false, facingBet: true, tier: 6, potTotal: 10, betVilao: 5 }) === 'Fold');

// --- Q2: OOP DEFENSOR no Flop/Turn nunca donka; NEUTRO (CHECK/LIMP) faz Probe Bet / River Lead! ---
const OOP_ND = { isPreflop: false, facingBet: false, heroPos: 'OPP', street: 'FLOP' };
check('OOP defensor tier2 flop sem aposta = Check (não donka)', tipo({ ...OOP_ND, heroRole: 'DEFENSOR', tier: 2 }) === 'Check');
check('OOP defensor tier3 flop sem aposta = Check (não donka)', tipo({ ...OOP_ND, heroRole: 'DEFENSOR', tier: 3, texture: 'K-High Rainbow Dry' }) === 'Check');
check('OOP neutro tier1 (pote LIMP/CHECK) sem aposta = Bet de valor (Probe/Lead, não Check passivo!)',
  tipo({ ...OOP_ND, heroRole: 'NEUTRO', potType: 'LIMP', tier: 1 }) === 'Bet');
check('OOP defensor draw forte flop sem aposta = Check (não donka)', tipo({ ...OOP_ND, heroRole: 'DEFENSOR', tier: 5, drawStatus: 'NFD' }) === 'Check');
check('MAO_AF: OOP NEUTRO RIVER MW tier1 (Nut Full House) = Bet 75% (nunca Check 100%!)',
  tipo({ isPreflop: false, facingBet: false, heroRole: 'NEUTRO', heroPos: 'OPP', street: 'RIVER', potType: 'CHECK', multiway: true, tier: 1, spr: 7 }) === 'Bet'
  && size({ isPreflop: false, facingBet: false, heroRole: 'NEUTRO', heroPos: 'OPP', street: 'RIVER', potType: 'CHECK', multiway: true, tier: 1, spr: 7 }) === '75%');
check('OOP DEFENSOR RIVER tier1 (Nuts) = Bet valor (river lead)',
  tipo({ isPreflop: false, facingBet: false, heroRole: 'DEFENSOR', heroPos: 'OPP', street: 'RIVER', potType: 'SRP', tier: 1, spr: 5 }) === 'Bet');

// --- AGRESSOR c-bet flop/turn: largura por textura + posição ---
const AGG = { isPreflop: false, facingBet: false, heroRole: 'AGRESSOR', heroPos: 'IP', street: 'FLOP', tier: 2 };
check('agressor flop seco value = c-bet 33%', size({ ...AGG, texture: 'K-High Rainbow Dry' }) === '33%');
check('agressor flop monotone value = c-bet 33% (size-down real de Monotone)', size({ ...AGG, texture: 'Q-High Monotone Dynamic' }) === '33%');
check('agressor flop connected value = c-bet 66%', size({ ...AGG, texture: 'J-High Two-Tone Connected' }) === '66%');
check('agressor flop semi-dry value = c-bet 50%', size({ ...AGG, texture: 'A-High Two-Tone Semi-Dry' }) === '50%');
check('agressor flop SECO tier3 = c-bet (value largo em seco)', tipo({ ...AGG, tier: 3, texture: 'K-High Rainbow Dry' }) === 'Bet');
check('agressor flop tier3 seco marca THIN_VALUE', marg({ ...AGG, tier: 3, texture: 'K-High Rainbow Dry' }) === 'THIN_VALUE');
check('agressor flop MOLHADO IP tier3 = c-bet fino (THIN_VALUE)', tipo({ ...AGG, tier: 3, texture: 'J-High Two-Tone Connected' }) === 'Bet' && marg({ ...AGG, tier: 3, texture: 'J-High Two-Tone Connected' }) === 'THIN_VALUE');
check('agressor flop MOLHADO OOP tier3 = Check (aperta OOP em molhado)', tipo({ ...AGG, heroPos: 'OPP', tier: 3, texture: 'J-High Two-Tone Connected' }) === 'Check');
check('agressor flop draw forte = Bet 66% semi-blefe (connected)', size({ ...AGG, tier: 5, drawStatus: 'NFD', texture: 'J-High Two-Tone Connected' }) === '66%');
check('agressor flop draw forte marca SEMIBLUFF', marg({ ...AGG, tier: 5, drawStatus: 'NFD', texture: 'J-High Two-Tone Connected' }) === 'SEMIBLUFF');
check('agressor IP flop seco ar = range c-bet 33%', size({ ...AGG, tier: 6, drawStatus: 'CLEAN', texture: 'K-High Rainbow Dry' }) === '33%');
check('agressor OOP flop seco ar = Check (OOP não range-c-beta ar)', tipo({ ...AGG, heroPos: 'OPP', tier: 6, drawStatus: 'CLEAN', texture: 'K-High Rainbow Dry' }) === 'Check');
check('agressor OOP flop value ainda c-beta', tipo({ ...AGG, heroPos: 'OPP', tier: 2, texture: 'K-High Rainbow Dry' }) === 'Bet');
check('agressor turn mão fraca = Check (give-up barrel)', tipo({ ...AGG, street: 'TURN', tier: 5, drawStatus: 'CLEAN', texture: 'A-High Two-Tone Semi-Dry' }) === 'Check');

// --- AGRESSOR river polarizado ---
const AGR = { ...AGG, street: 'RIVER' };
check('agressor river nuts = Overbet 125%', size({ ...AGR, tier: 1 }) === '125%' && tipo({ ...AGR, tier: 1 }) === 'Overbet');
check('agressor river nuts com SPR 0.6 vira All-in (nunca Overbet > stack)', tipo({ ...AGR, tier: 1, spr: 0.6 }) === 'All-in');
check('agressor river value forte = Bet 75%', size({ ...AGR, tier: 2 }) === '75%');
check('agressor river value fino IP = Bet 50% (THIN_VALUE)', size({ ...AGR, tier: 3 }) === '50%' && marg({ ...AGR, tier: 3 }) === 'THIN_VALUE');
check('agressor river value fino OOP HU = Bet 50% (THIN_VALUE, não mais Check passivo!)',
  size({ ...AGR, tier: 3, heroPos: 'OPP' }) === '50%' && marg({ ...AGR, tier: 3, heroPos: 'OPP' }) === 'THIN_VALUE');
check('agressor river ar IP = blefe polar 66%', size({ ...AGR, tier: 6, drawStatus: 'CLEAN' }) === '66%');
check('agressor river ar OOP = Check', tipo({ ...AGR, tier: 6, drawStatus: 'CLEAN', heroPos: 'OPP' }) === 'Check');

// --- DEFENSOR/NEUTRO IP stab (o vilão checou) ---
const PROBE = { isPreflop: false, facingBet: false, heroRole: 'DEFENSOR', heroPos: 'IP', street: 'FLOP' };
check('stab IP value seco = Bet 40%', size({ ...PROBE, tier: 3, texture: 'K-High Rainbow Dry' }) === '40%');
check('stab IP value não-seco = Bet 60%', size({ ...PROBE, tier: 3, texture: 'A-High Two-Tone Semi-Dry' }) === '60%');
check('stab IP tier3 marca THIN_VALUE', marg({ ...PROBE, tier: 3, texture: 'K-High Rainbow Dry' }) === 'THIN_VALUE');
check('stab IP ar em seco = Bet 40%', size({ ...PROBE, tier: 6, drawStatus: 'CLEAN', texture: 'K-High Rainbow Dry' }) === '40%');
check('stab IP ar em VWET = Check (board não convida blefe)', tipo({ ...PROBE, tier: 6, drawStatus: 'CLEAN', texture: 'Q-High Monotone Dynamic' }) === 'Check');
check('stab IP draw forte = Bet 50% (SEMIBLUFF)', size({ ...PROBE, tier: 5, drawStatus: 'OESD' }) === '50%' && marg({ ...PROBE, tier: 5, drawStatus: 'OESD' }) === 'SEMIBLUFF');
check('DEFENSOR river IP nuts (tier1) = Bet 100% (não capado em 50%)', size({ ...PROBE, street: 'RIVER', tier: 1 }) === '100%');
check('DEFENSOR river IP forte (tier2) = Bet 75%', size({ ...PROBE, street: 'RIVER', tier: 2 }) === '75%');
check('DEFENSOR river IP ar = Bet 66% (give-up do vilão)', size({ ...PROBE, street: 'RIVER', tier: 6, drawStatus: 'CLEAN' }) === '66%');
check('facing river overbet 2x pot com tier2 = Call (não dá raise suicida)',
  tipo({ isPreflop: false, facingBet: true, street: 'RIVER', tier: 2, potTotal: 30, betVilao: 20, paraPagar: 20, spr: 4 }) === 'Call');

// --- MULTIWAY: tight + size-down ---
check('mw facing bet nuts ainda sobe (não trapa)', tipo({ ...NUT, betVilao: 5, multiway: true }) === 'Raise');
check('mw agressor flop tier3 = Check (só tier<=2 MW)', tipo({ ...AGG, tier: 3, texture: 'K-High Rainbow Dry', multiway: true }) === 'Check');
check('mw agressor flop tier2 connected = c-bet 50% (size-down de 66%)', size({ ...AGG, tier: 2, texture: 'J-High Two-Tone Connected', multiway: true }) === '50%');
check('mw defensor IP stab tier3 = Check (só value forte pune MW)', tipo({ ...PROBE, tier: 3, texture: 'K-High Rainbow Dry', multiway: true }) === 'Check');
check('mw agressor river ar IP = Check (blefe off MW)', tipo({ ...AGR, tier: 6, drawStatus: 'CLEAN', multiway: true }) === 'Check');

// --- POTE CAPADO (3bet/4bet): c-bet pequeno + sem overbet ---
check('capado agressor flop tier2 connected = c-bet 40% (teto capado)',
  size({ ...AGG, tier: 2, texture: 'J-High Two-Tone Connected', potType: '3BET' }) === '40%');
check('capado agressor river nuts = Bet 100% (sem overbet)',
  size({ ...AGR, tier: 1, potType: '3BET' }) === '100%' && tipo({ ...AGR, tier: 1, potType: '3BET' }) === 'Bet');
check('SRP agressor river nuts ainda overbeta', size({ ...AGR, tier: 1, potType: 'SRP' }) === '125%');

// --- Raise sizing por SPR (inalterado) ---
check('raise pós sem SPR = 3x (fallback)', size({ isPreflop: false, facingBet: true, tier: 2, potTotal: 10, betVilao: 5 }) === '3x');
check('raise pós SPR raso = All-in', tipo({ isPreflop: false, facingBet: true, tier: 2, potTotal: 10, betVilao: 5, spr: 1.5 }) === 'All-in');
check('raise pós SPR médio = 3x', size({ isPreflop: false, facingBet: true, tier: 2, potTotal: 10, betVilao: 5, spr: 4 }) === '3x');
check('raise pós SPR profundo = 4x', size({ isPreflop: false, facingBet: true, tier: 2, potTotal: 10, betVilao: 5, spr: 9 }) === '4x');

// --- Pré-flop: decide pela região da mão no spot (motor pré-flop) ---
const PRE = { isPreflop: true };
check('pré VALOR enfrentando raise = Raise 3x', tipo({ ...PRE, regiao: 'VALOR', facingBet: true, betVilao: 2, stackBB: 60 }) === 'Raise'
  && size({ ...PRE, regiao: 'VALOR', facingBet: true, betVilao: 2, stackBB: 60 }) === '3x');
check('pré VALOR raso (<=25bb) = shove', size({ ...PRE, regiao: 'VALOR', facingBet: true, betVilao: 2, stackBB: 20 }) === 'ALL-IN');
check('pré VALOR contra open gigante (>=5bb) = shove', size({ ...PRE, regiao: 'VALOR', facingBet: true, betVilao: 10, stackBB: 60 }) === 'ALL-IN');
check('pré CONTINUA enfrentando = Call', tipo({ ...PRE, regiao: 'CONTINUA', facingBet: true, betVilao: 2, stackBB: 40 }) === 'Call');
check('pré MARGINAL enfrentando = Fold', tipo({ ...PRE, regiao: 'MARGINAL', facingBet: true, betVilao: 2, stackBB: 40 }) === 'Fold');
check('pré FORA = Fold', tipo({ ...PRE, regiao: 'FORA', facingBet: true, betVilao: 2, stackBB: 40 }) === 'Fold');
check('pré vs all-in: joga = Call, fora = Fold',
  tipo({ ...PRE, regiao: 'CONTINUA', facingBet: true, facingAllin: true, stackBB: 10 }) === 'Call'
  && tipo({ ...PRE, regiao: 'MARGINAL', facingBet: true, facingAllin: true, stackBB: 10 }) === 'Fold');
check('pré unopened joga = open 2bb', tipo({ ...PRE, regiao: 'CONTINUA', facingBet: false, stackBB: 40, heroPos: 'CO' }) === 'Raise'
  && size({ ...PRE, regiao: 'CONTINUA', facingBet: false, stackBB: 40, heroPos: 'CO' }) === '2');
check('pré unopened do SB = open 3bb', size({ ...PRE, regiao: 'VALOR', facingBet: false, stackBB: 40, heroPos: 'SB' }) === '3');
check('pré unopened push/fold (<=12bb) = shove', size({ ...PRE, regiao: 'CONTINUA', facingBet: false, stackBB: 10, heroPos: 'BTN' }) === 'ALL-IN');
check('pré unopened fora = Fold', tipo({ ...PRE, regiao: 'FORA', facingBet: false, stackBB: 40 }) === 'Fold');
check('pré limp: VALOR isola 4 + limpers', size({ ...PRE, regiao: 'VALOR', isLimp: true, facingBet: true, players: 2, stackBB: 40 }) === '6');
check('pré limp raso: VALOR isola de shove', size({ ...PRE, regiao: 'VALOR', isLimp: true, facingBet: true, players: 1, stackBB: 12 }) === 'ALL-IN');
check('pré limp: BB fora da iso checa', tipo({ ...PRE, regiao: 'CHECA', isLimp: true, facingBet: true, players: 1, stackBB: 40, heroPos: 'BB' }) === 'Check');
check('pré limp: CONTINUA fundo overlimpa, raso folda',
  tipo({ ...PRE, regiao: 'CONTINUA', isLimp: true, facingBet: true, players: 1, stackBB: 40, heroPos: 'BTN' }) === 'Call'
  && tipo({ ...PRE, regiao: 'CONTINUA', isLimp: true, facingBet: true, players: 1, stackBB: 20, heroPos: 'BTN' }) === 'Fold');
check('pré sem região deriva do tier (1 valor, 6 continua, 7 marginal)',
  tipo({ ...PRE, tier: 1, facingBet: true, betVilao: 2, stackBB: 60 }) === 'Raise'
  && tipo({ ...PRE, tier: 6, facingBet: true, betVilao: 2, stackBB: 60 }) === 'Call'
  && tipo({ ...PRE, tier: 7, facingBet: true, betVilao: 2, stackBB: 60 }) === 'Fold');
check('pré sem região nem tier = Fold', tipo({ ...PRE, facingBet: true }) === 'Fold');

// --- Contrato de saída ---
const r = computeNet({ isPreflop: false, facingBet: false, heroRole: 'DEFENSOR', heroPos: 'IP', tier: 3 });
check('freq é proporção 0-1', r[0].freq === 1.0);
check('marca heuristica=true', r[0].heuristica === true);
check('value forte NÃO marca marginal', marg({ ...AGG, tier: 2, texture: 'K-High Rainbow Dry' }) === null);
check('Raise (facing bet) tem cor verde',
  computeNet({ isPreflop: false, facingBet: true, tier: 2, potTotal: 10, betVilao: 5 })[0].color === 'text-green-500');
check('input nulo devolve null', computeNet(null) === null);

// --- Enfrentando RAISE: a sua bet da rua já está no pote, só a diferença (paraPagar) sai do bolso ---
// Pote 10, você bet 5, vilão sobe pra 15: potTotal 30 (10+5+15), paga 10 → req 10/40 = 25%.
const RAISE_NA_FRENTE = { isPreflop: false, facingBet: true, tier: 5, potTotal: 30, betVilao: 15, heroPos: 'IP' };
check('vs raise com paraPagar: req 25% → tier 5 IP paga',
  tipo({ ...RAISE_NA_FRENTE, paraPagar: 10 }) === 'Call');
check('sem paraPagar (contrato antigo) cobra a aposta inteira: req 33% → fold',
  tipo(RAISE_NA_FRENTE) === 'Fold');

// --- refinarVsEquity: (1) call/fold segue o veredito (retrocompatível, 2 args) ---
check('Fold(tier) vira CALL quando a equity manda pagar', refinarVsEquity('Fold', 'CALL') === 'CALL');
check('Call(tier) vira FOLD quando a equity manda largar', refinarVsEquity('Call', 'FOLD') === 'FOLD');
check('call que a equity confirma continua CALL', refinarVsEquity('Call', 'CALL') === 'CALL');
check('sem veredito → mantém', refinarVsEquity('Fold', null) === null);

// --- refinarVsEquity: (2) agressão marginal rebaixada pela equity real ---
check('THIN_VALUE bet com EQ baixa (40) → CHECK', refinarVsEquity('Bet', null, { marginal: 'THIN_VALUE', equity: 40 }) === 'CHECK');
check('THIN_VALUE bet com EQ ok (60) → mantém', refinarVsEquity('Bet', null, { marginal: 'THIN_VALUE', equity: 60 }) === null);
check('THIN_VALUE raise com EQ baixa + veredito FOLD → FOLD', refinarVsEquity('Raise', 'FOLD', { marginal: 'THIN_VALUE', equity: 40 }) === 'FOLD');
check('THIN_VALUE raise com EQ baixa sem veredito → FOLD', refinarVsEquity('Raise', null, { marginal: 'THIN_VALUE', equity: 40 }) === 'FOLD');
check('SEMIBLUFF raise DOMINADO (20) → cai pro veredito', refinarVsEquity('Raise', 'FOLD', { marginal: 'SEMIBLUFF', equity: 20 }) === 'FOLD');
check('SEMIBLUFF raise saudável (35) → MANTÉM (FE, não showdown)', refinarVsEquity('Raise', 'FOLD', { marginal: 'SEMIBLUFF', equity: 35 }) === null);
check('SEMIBLUFF bet dominado (20) → CHECK', refinarVsEquity('Bet', null, { marginal: 'SEMIBLUFF', equity: 20 }) === 'CHECK');
check('agressão SEM flag marginal é mantida', refinarVsEquity('Raise', 'FOLD') === null && refinarVsEquity('Bet', 'CALL') === null);
check('value forte (Overbet, sem flag) nunca rebaixa', refinarVsEquity('Overbet', null, { equity: 5 }) === null);
check('marginal sem equity (NaN) → mantém', refinarVsEquity('Bet', null, { marginal: 'THIN_VALUE' }) === null);

// --- Tamanho do raise exportado: a trava de all-in (trava-allin.js) usa o mesmo da REDE ---
check('tamanhoRaise SPR 3 = 3x', tamanhoRaise(3) === '3x');
check('tamanhoRaise SPR 6 = 3x', tamanhoRaise(6) === '3x');
check('tamanhoRaise SPR 57 = 4x', tamanhoRaise(57) === '4x');

// --- Vocabulário de textura do mao-board.js (13/10/2026): os rótulos novos caem na classe certa ---
// 3-Flush (flush possível no turn/river), 4-Straight e Board-Straight são boards muito molhados; Connected e Wheel
// já deixam sequência feita; OESD é o board de projeto sem sequência possível (o antigo Dynamic/Semi-Dry).
check('turn 3-Flush value = c-bet 66% (era seco: 33%)', size({ ...AGG, street: 'TURN', texture: 'K-High 3-Flush Dry' }) === '66%');
check('turn 4-Straight value = c-bet 66%', size({ ...AGG, street: 'TURN', texture: 'Q-High Rainbow 4-Straight' }) === '66%');
check('flop Wheel value = c-bet 66% (sequência feita possível)', size({ ...AGG, texture: 'A-High Rainbow Wheel' }) === '66%');
check('flop OESD value = c-bet 50% (projeto, sem sequência feita)', size({ ...AGG, texture: 'K-High Rainbow OESD' }) === '50%');
check('turn Rainbow Dry segue c-bet 33%', size({ ...AGG, street: 'TURN', texture: 'K-High Rainbow Dry' }) === '33%');
check('stab IP ar com 4-Straight no turn = Check', tipo({ ...PROBE, street: 'TURN', tier: 6, drawStatus: 'CLEAN', texture: 'Q-High Rainbow 4-Straight' }) === 'Check');
check('stab IP ar com flush possível no turn = Check (board não convida blefe)', tipo({ ...PROBE, street: 'TURN', tier: 6, drawStatus: 'CLEAN', texture: 'K-High 3-Flush Dry' }) === 'Check');

// --- refinarVsEquity: (3) PROMOÇÃO BIDIRECIONAL (CHECK -> BET quando equity real é dominante) ---
check('CHECK no river com 98% equity (caso MAO_AF) → promove para BET',
  refinarVsEquity('Check', null, { facingBet: false, isRiver: true, equity: 98, isNeutro: true }) === 'BET');
check('CHECK no river IP com 70% equity e alvos pagando → promove para BET',
  refinarVsEquity('Check', null, { facingBet: false, isRiver: true, equity: 70, isIP: true, alvosFatia: 0.25 }) === 'BET');
check('CHECK no river com 50% equity → mantém CHECK',
  refinarVsEquity('Check', null, { facingBet: false, isRiver: true, equity: 50, isIP: true }) === null);
check('CHECK no turn OOP DEFENSOR com 85% equity → mantém CHECK (não donka turn)',
  refinarVsEquity('Check', null, { facingBet: false, isRiver: false, street: 'TURN', equity: 85, isIP: false, isNeutro: false, isAgg: false }) === null);

// --- REDE v2 HÍBRIDA (com modeloProbs do RangeModelo): produz mix normalizado e respeita guardrails ---
{
  const mixAF = computeNet({
    isPreflop: false, facingBet: false, heroRole: 'NEUTRO', heroPos: 'OPP', street: 'RIVER',
    potType: 'CHECK', multiway: true, tier: 1, spr: 7,
    modeloProbs: { CHECK: 0.60, BET_P: 0.06, BET_G: 0.34, CALL: 0, RAISE: 0, FOLD: 0, ALLIN: 0 }, modeloNos: 280
  });
  const betTotAF = mixAF.filter(a => a.type !== 'Check').reduce((s, a) => s + a.freq, 0);
  check('REDE v2 híbrida na MAO_AF: guardrail de nuts no river garante Bet >= 80%', betTotAF >= 0.80);
  check('REDE v2 híbrida normaliza soma para 1.0', Math.abs(mixAF.reduce((s, a) => s + a.freq, 0) - 1) < 1e-6);

  const mixAgg = computeNet({
    isPreflop: false, facingBet: false, heroRole: 'AGRESSOR', heroPos: 'IP', street: 'FLOP',
    potType: 'SRP', texture: 'A-High Two-Tone Semi-Dry', tier: 4, spr: 5,
    modeloProbs: { CHECK: 0.35, BET_P: 0.55, BET_G: 0.10, CALL: 0, RAISE: 0, FOLD: 0, ALLIN: 0 }, modeloNos: 280
  });
  check('REDE v2 híbrida gera mix real Bet + Check', mixAgg.length >= 2 && mixAgg[0].type === 'Bet');

  // --- 4-way+ Multiway e Falso 2-Pares de Board Pareado ---
  check('MW falso 2-pares (tier 3 + falsoDoisPares) vs Bet Pot vira Fold (não call incondicional)',
    tipo({ isPreflop: false, facingBet: true, tier: 3, multiway: true, nViloesFlop: 3, falsoDoisPares: true, potTotal: 27, betVilao: 23, paraPagar: 23, heroPos: 'OPP', street: 'TURN' }) === 'Fold');
  check('MW 4-way+ (nViloes=3) aperta tier 4 OOP vs bet 50% (Fold)',
    tipo({ isPreflop: false, facingBet: true, tier: 4, multiway: true, nViloes: 3, potTotal: 15, betVilao: 5, paraPagar: 5, heroPos: 'OPP', street: 'FLOP' }) === 'Fold');
  const mix4W = computeNet({
    isPreflop: false, facingBet: true, street: 'TURN', tier: 4, multiway: true, nViloesFlop: 3,
    falsoDoisPares: true, potTotal: 38, betVilao: 19, paraPagar: 19, heroPos: 'OPP', spr: 2,
    modeloProbs: { CHECK: 0, BET_P: 0, BET_G: 0, CALL: 0.70, RAISE: 0.10, FOLD: 0.20, ALLIN: 0 }, modeloNos: 300
  });
  check('REDE v2 híbrida: guardrail 4-way+ / falso 2-pares vs pot bet desloca para Fold',
    mix4W && mix4W[0] && mix4W[0].type === 'Fold');

  // --- Regressões reais de 26/11/2026 (T4049888752 #15/#34/#50 e T4049889498 #54) ---
  // #15 TURN: K-High (GS) enfrentando bet 50% no Turn em pote 3BET -> Fold 100% (nunca Raise 3x nem Call!)
  const m15T = computeNet({
    isPreflop: false, facingBet: true, street: 'TURN', potType: '3BET', heroRole: 'DEFENSOR', heroPos: 'IP',
    tier: 5, drawStatus: 'GSSD', texture: 'A-High Double-Two-Tone Wheel', potTotal: 30.2, betVilao: 10.15, paraPagar: 10.15, spr: 2.3,
    modeloProbs: { CALL: 0.38, RAISE: 0.16, FOLD: 0.46 }, modeloNos: 358
  });
  check('#15 TURN: K-High (GS) vs bet 50% no Turn = Fold 100% (sem spew-raise)',
    m15T && m15T.length === 1 && m15T[0].type === 'Fold');

  // #15 RIVER: K-High IP vs check com SPR 0.18 -> Check 100% (nunca blefe-shove sem fold equity!)
  const m15R = computeNet({
    isPreflop: false, facingBet: false, street: 'RIVER', potType: '3BET', heroRole: 'AGRESSOR', heroPos: 'IP',
    tier: 6, drawStatus: 'CLEAN', texture: 'A-High No-Flush Wheel', potTotal: 81.5, betVilao: 0, spr: 0.18,
    modeloProbs: { CHECK: 0.56, BET_P: 0.03, BET_G: 0.41 }, modeloNos: 358
  });
  check('#15 RIVER: K-High IP em SPR 0.18 = Check 100% (nunca All-in de ar)',
    m15R && m15R.length === 1 && m15R[0].type === 'Check');

  // #34 TURN: K-High vs Overbet All-in 2.25x pot -> Fold 100% mesmo com RangeModelo 70% Call
  const m34T = computeNet({
    isPreflop: false, facingBet: true, facingAllin: true, street: 'TURN', potType: 'SRP', heroRole: 'AGRESSOR', heroPos: 'IP',
    tier: 6, drawStatus: 'CLEAN', texture: 'A-High Rainbow Connected', potTotal: 42.5, betVilao: 29.3, paraPagar: 29.3, spr: 1.0,
    modeloProbs: { CALL: 0.70, RAISE: 0, FOLD: 0.30 }, modeloNos: 358
  });
  check('#34 TURN: K-High vs Overbet All-in = Fold 100%',
    m34T && m34T.length === 1 && m34T[0].type === 'Fold');

  // #54 TURN & RIVER: K-High 3-way em 3-Flush / 4-Flush -> Fold 100%
  const m54T = computeNet({
    isPreflop: false, facingBet: true, street: 'TURN', potType: 'SRP', heroRole: 'DEFENSOR', heroPos: 'IP',
    tier: 5, drawStatus: 'GSSD', multiway: true, nViloes: 2, texture: 'A-High 3-Flush Connected',
    potTotal: 32.8, betVilao: 10.9, paraPagar: 10.9, spr: 0.7,
    modeloProbs: { CALL: 0.17, RAISE: 0.15, FOLD: 0.68 }, modeloNos: 358
  });
  check('#54 TURN: K-High (GS) MW em 3-Flush vs bet 50% = Fold 100%',
    m54T && m54T.length === 1 && m54T[0].type === 'Fold');

  const m54R = computeNet({
    isPreflop: false, facingBet: true, facingAllin: true, street: 'RIVER', potType: 'SRP', heroRole: 'DEFENSOR', heroPos: 'IP',
    tier: 6, drawStatus: 'CLEAN', multiway: true, nViloes: 2, texture: 'A-High 4-Flush Connected',
    potTotal: 47.4, betVilao: 3.6, paraPagar: 3.6, spr: 0.08,
    modeloProbs: { CALL: 0.27, RAISE: 0, FOLD: 0.73 }, modeloNos: 358
  });
  check('#54 RIVER: K-High sem ouros em 4-Flush vs All-in = Fold 100%',
    m54R && m54R.length === 1 && m54R[0].type === 'Fold');

  // #50 FLOP: 3rd Pair 4-way LIMP vs All-in -> Fold 100%
  const m50F = computeNet({
    isPreflop: false, facingBet: true, facingAllin: true, street: 'FLOP', potType: 'LIMP', heroRole: 'NEUTRO', heroPos: 'OPP',
    tier: 5, drawStatus: 'BDSD', multiway: true, nViloes: 3, texture: 'K-High Rainbow OESD',
    potTotal: 20.0, betVilao: 11.0, paraPagar: 9.0, spr: 0.9,
    modeloProbs: { CALL: 0.62, RAISE: 0, FOLD: 0.38 }, modeloNos: 358
  });
  check('#50 FLOP: 3rd Pair 4-way LIMP vs All-in = Fold 100%',
    m50F && m50F.length === 1 && m50F[0].type === 'Fold');

  // Sanity: Top Two Pair (tier 2) vs Turn All-in = Call dominante e estritamente legal (sem Raise/All-in ilegal)
  const mGood = computeNet({
    isPreflop: false, facingBet: true, facingAllin: true, street: 'TURN', potType: 'SRP', heroRole: 'AGRESSOR', heroPos: 'IP',
    tier: 2, drawStatus: 'CLEAN', multiway: true, nViloes: 2, texture: 'A-High Two-Tone Connected',
    potTotal: 52.0, betVilao: 29.8, paraPagar: 23.0, spr: 1.5,
    modeloProbs: { CALL: 0.70, RAISE: 0.18, FOLD: 0.12 }, modeloNos: 358
  });
  check('Sanity: Top Two Pair (tier 2) vs All-in = Call dominante (>= 85%) e só ações legais',
    mGood && mGood[0].type === 'Call' && mGood[0].freq >= 0.85 && mGood.every(a => a.type === 'Call' || a.type === 'Fold'));

  // Guarda de bandas grossas cegas a betcat/board/MW (deveSubstituirBandaGrossa)
  check('deveSubstituirBandaGrossa: FAMÍLIA vs All-in (#34 TURN) = true',
    deveSubstituirBandaGrossa('FAMÍLIA', [{ type: 'CALL', freq: 0.91 }], { isPreflop: false, facingBet: true, facingAllin: true, tier: 6, street: 'TURN', potTotal: 42.5, betVilao: 29.3, paraPagar: 29.3 }) === true);
  check('deveSubstituirBandaGrossa: PISO vs 80% donk com K-High (#34 FLOP) = true',
    deveSubstituirBandaGrossa('PISO', [{ type: 'CALL', freq: 0.47 }], { isPreflop: false, facingBet: true, tier: 6, street: 'FLOP', potTotal: 9.25, betVilao: 4, paraPagar: 4 }) === true);
  check('deveSubstituirBandaGrossa: PAPEL vs bet 50% em 3-Flush MW (#54 TURN) = true',
    deveSubstituirBandaGrossa('PAPEL', [{ type: 'RAISE', freq: 0.54 }], { isPreflop: false, facingBet: true, tier: 5, drawStatus: 'GSSD', multiway: true, street: 'TURN', texture: 'A-High 3-Flush Connected', potTotal: 32.8, betVilao: 10.9, paraPagar: 10.9 }) === true);
  check('deveSubstituirBandaGrossa: NÓ / EXATO / AUXILIAR (com betcat) NUNCA são substituídos',
    deveSubstituirBandaGrossa('NO', [{ type: 'CALL', freq: 1 }], { isPreflop: false, facingBet: true, facingAllin: true, tier: 6, street: 'TURN', potTotal: 42.5, betVilao: 29.3 }) === false
    && deveSubstituirBandaGrossa('EXATO', [{ type: 'CALL', freq: 1 }], { isPreflop: false, facingBet: true, facingAllin: true, tier: 6, street: 'TURN', potTotal: 42.5, betVilao: 29.3 }) === false
    && deveSubstituirBandaGrossa('AUXILIAR', [{ type: 'CALL', freq: 1 }], { isPreflop: false, facingBet: true, facingAllin: true, tier: 6, street: 'TURN', potTotal: 42.5, betVilao: 29.3 }) === false);

  // --- Seletor EV+ (escolherAcaoEV): RNG só em equilíbrio GTO (NÓ/ABSURDA 1 lançamento); resto = MAX_EV ---
  const mixViz = [{ type: 'Fold', finalFreq: 76 }, { type: 'Call', finalFreq: 24 }];
  const selViz = escolherAcaoEV(mixViz, { matchType: 'VIZINHO', umLancamento: true, ajusteAplicado: false, roll: 95 });
  check('escolherAcaoEV: banda aproximada (VIZINHO) escolhe sempre MAX_EV (nunca sorteia cauda 24% -EV)',
    selViz.modo === 'MAX_EV' && selViz.acao.type === 'Fold');
  const selRede = escolherAcaoEV(mixViz, { matchType: 'HEURISTICA', umLancamento: true, ajusteAplicado: false, roll: 99 });
  check('escolherAcaoEV: REDE/HEURISTICA escolhe sempre MAX_EV',
    selRede.modo === 'MAX_EV' && selRede.acao.type === 'Fold');
  const selExp = escolherAcaoEV([{ type: 'Call', finalFreq: 52 }, { type: 'Raise', finalFreq: 48 }], { matchType: 'NO', umLancamento: true, ajusteAplicado: true, roll: 90 });
  check('escolherAcaoEV: NÓ com ajuste exploratório (2ª Camada) escolhe MAX_EV',
    selExp.modo === 'MAX_EV' && selExp.acao.type === 'Call');
  const selNo = escolherAcaoEV([{ type: 'Call', finalFreq: 52 }, { type: 'Raise', finalFreq: 48 }], { matchType: 'NO', umLancamento: true, ajusteAplicado: false, roll: 80 });
  check('escolherAcaoEV: NÓ puro de equilíbrio GTO mantém RNG entre ações indiferentes em EV',
    selNo.modo === 'RNG' && selNo.acao.type === 'Raise');
  const selPoeira = escolherAcaoEV([{ type: 'Fold', finalFreq: 97 }, { type: 'Call', finalFreq: 3 }], { matchType: 'NO', umLancamento: true, ajusteAplicado: false, roll: 99 });
  check('escolherAcaoEV: NÓ poda poeira < 5% do solver (PURO, não sorteia 3%)',
    selPoeira.modo === 'PURO' && selPoeira.acao.type === 'Fold');

  // --- Portão EV real na Fase 2 (filtrarAcoesNegativoEV) para bandas aproximadas ---
  const evCallNeg = filtrarAcoesNegativoEV([{ type: 'Call', freq: 0.65 }, { type: 'Fold', freq: 0.35 }], {
    matchType: 'AUXILIAR', facingBet: true, facingAllin: false, equity: 12, potOdds: 33, verdictDecision: 'FOLD', tier: 5
  });
  check('filtrarAcoesNegativoEV: banda aproximada com Call -EV (12% vs 33%) vira Fold 100%',
    evCallNeg.alterou === true && evCallNeg.actionsList.length === 1 && evCallNeg.actionsList[0].type === 'Fold');
  const evNoIntocado = filtrarAcoesNegativoEV([{ type: 'Call', freq: 0.65 }, { type: 'Fold', freq: 0.35 }], {
    matchType: 'NO', facingBet: true, facingAllin: false, equity: 12, potOdds: 33, verdictDecision: 'FOLD', tier: 5
  });
  check('filtrarAcoesNegativoEV: NÓ estudado NUNCA é sobrescrito', evNoIntocado.alterou === false);
  const evBluffNeg = filtrarAcoesNegativoEV([{ type: 'Bet', freq: 0.70, sizing: '66%' }, { type: 'Check', freq: 0.30 }], {
    matchType: 'HEURISTICA', facingBet: false, facingAllin: false, equity: 8, tier: 6, feReal: 0.12, sizingPct: 0.66
  });
  check('filtrarAcoesNegativoEV: blefe puro -EV (FE 12% para bet 66%, eq 8%) vira Check 100%',
    evBluffNeg.alterou === true && evBluffNeg.actionsList[0].type === 'Check');

  // Regressão #72 (JJ em A-K-T rainbow connected OOP): gutshot puro (4 outs) OOP em flop WET não força semi-bluff c-bet
  const jjOopWet = computeNet({
    isPreflop: false, tier: 5, drawStatus: 'GSSD', facingBet: false, facingAllin: false,
    potTotal: 35, betVilao: 0, paraPagar: 0, spr: 1.6, isLimp: false,
    heroRole: 'AGRESSOR', heroPos: 'OPP', texture: 'A-High Rainbow Connected',
    street: 'FLOP', potType: '3BET', multiway: false, nViloes: 1, nViloesFlop: 1
  });
  check('OOP flop WET com 3rd PP-Hi (GSSD apenas) prioriza Check, não força c-bet semi-bluff',
    jjOopWet && jjOopWet[0] && jjOopWet[0].type === 'Check');
}

console.log(`\nfloor-net: ${pass} passaram, ${fail} falharam`);
process.exit(fail === 0 ? 0 : 1);
