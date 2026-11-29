// Regressão do rótulo da ação (rotuloAcaoFacingBet, extraído de index.html).
// Bug: enfrentando aposta viva do vilão (betVilao > 0) o painel mostrava "BET" para a
// agressão do hero. Não se aposta sobre uma aposta — se aumenta. O dado grava a resposta do
// defensor como "Bet" (sizing em % do pote), então só o RÓTULO vira RAISE; o tipo cru segue
// alimentando sizing/cor. Sem aposta viva (betVilao 0 = donk/c-bet) continua "Bet".
// Roda: node tests/rotulo-facing-bet.mjs
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

function extractFn(name) {
  const needle = `function ${name}(`;
  const start = html.indexOf(needle);
  if (start === -1) throw new Error(`${name} não encontrado`);
  const bodyStart = html.indexOf('{', start);
  let depth = 0, end = -1;
  for (let i = bodyStart; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  return eval('(' + html.slice(start, end).replace(`function ${name}`, 'function') + ')');
}

const rotuloAcaoFacingBet = extractFn('rotuloAcaoFacingBet');

let pass = 0, fail = 0;
function check(nome, got, esperado) {
  if (got === esperado) pass++;
  else { fail++; console.error(`FALHOU: ${nome} → got=${JSON.stringify(got)} esperado=${JSON.stringify(esperado)}`); }
}

// === O FIX: enfrentando aposta, BET puro vira RAISE (o bug do print) ===
check("DB 'Bet' facing bet 4.1 → Raise",   rotuloAcaoFacingBet('Bet', 4.1).toUpperCase(), 'RAISE');
check("DB 'BET' facing bet 4.1 → RAISE",   rotuloAcaoFacingBet('BET', 4.1).toUpperCase(), 'RAISE');
check("Overbet facing bet → OverRaise",    rotuloAcaoFacingBet('Overbet', 4.1).toUpperCase(), 'OVERRAISE');

// === Sem aposta viva (donk/c-bet/RFI) o Bet continua Bet ===
check("'Bet' sem aposta viva → Bet",       rotuloAcaoFacingBet('Bet', 0), 'Bet');
check("'Bet' betVilao undefined → Bet",    rotuloAcaoFacingBet('Bet', undefined), 'Bet');

// === Call que paga com o stack todo (>= efetivo) vira ALL-IN (call off / all-in por cima) ===
check("'Call' pagando o stack todo (bet 16 >= ef 16) → All-in", rotuloAcaoFacingBet('Call', 16, 16), 'All-in');
check("'Call' bet ACIMA do efetivo (20 >= 16) → All-in",        rotuloAcaoFacingBet('Call', 20, 16), 'All-in');
check("'Call' de aposta menor que o efetivo (8 < 16) → Call",   rotuloAcaoFacingBet('Call', 8, 16), 'Call');
check("'Call' sem stackEfetivo → Call (retrocompat 2 args)",    rotuloAcaoFacingBet('Call', 16), 'Call');
check("'Call' sem aposta viva → Call",                          rotuloAcaoFacingBet('Call', 0, 16), 'Call');

// === Ações que já são raise/check/call/fold/all-in NÃO mudam ===
check("'Raise' inalterado",                rotuloAcaoFacingBet('Raise', 4.1), 'Raise');
check("'Check-Raise' inalterado",          rotuloAcaoFacingBet('Check-Raise', 4.1), 'Check-Raise');
check("'3Bet' inalterado",                 rotuloAcaoFacingBet('3Bet', 4.1), '3Bet');
check("'4Bet' inalterado",                 rotuloAcaoFacingBet('4Bet', 4.1), '4Bet');
check("'All-in' inalterado",               rotuloAcaoFacingBet('All-in', 4.1), 'All-in');
check("'Call' inalterado",                 rotuloAcaoFacingBet('Call', 4.1), 'Call');
check("'Fold' inalterado",                 rotuloAcaoFacingBet('Fold', 4.1), 'Fold');
check("'Check' inalterado",                rotuloAcaoFacingBet('Check', 0), 'Check');

console.log(`${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
