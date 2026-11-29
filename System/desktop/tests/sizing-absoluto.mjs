// Regressão do sizing em fichas reais (calcularSizingAbsoluto, extraído de index.html).
// Invariante crítico: ações da REDE/EXPLOIT vêm capitalizadas ('Bet'/'Raise'/'Check-Raise'/
// 'Overbet') e as do DB em MAIÚSCULO — a conversão pra BB tem que funcionar nos DOIS casos.
// Antes o teste .includes('BET') era case-sensitive e 'Bet' devolvia null (mostrava "50%" cru).
// Roda: node tests/sizing-absoluto.mjs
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

const calcularSizingAbsoluto = extractFn('calcularSizingAbsoluto');

let pass = 0, fail = 0;
function check(nome, got, esperado) {
  if (got === esperado) pass++;
  else { fail++; console.error(`FALHOU: ${nome} → got=${JSON.stringify(got)} esperado=${JSON.stringify(esperado)}`); }
}

// === O FIX: ações capitalizadas da REDE convertem (antes davam null) ===
check("REDE 'Bet' 60% do pote (pot 10)",         calcularSizingAbsoluto({ type: 'Bet', sizing: '60%' }, 10, 0), '6 BB');
check("REDE 'Bet' 50% do pote (pot 5)",          calcularSizingAbsoluto({ type: 'Bet', sizing: '50%' }, 5, 0),  '2.5 BB');
check("REDE 'Raise' 3x a aposta (bet 2)",        calcularSizingAbsoluto({ type: 'Raise', sizing: '3x' }, 10, 2), '6 BB');
check("REDE 'Check-Raise' 3x a aposta (bet 2)",  calcularSizingAbsoluto({ type: 'Check-Raise', sizing: '3x' }, 10, 2), '6 BB');
check("REDE 'Overbet' 125% do pote (pot 8)",     calcularSizingAbsoluto({ type: 'Overbet', sizing: '125%' }, 8, 0), '10 BB');

// === DB em MAIÚSCULO continua funcionando ===
check("DB 'RAISE' bruto 3 (bet 2)",              calcularSizingAbsoluto({ type: 'RAISE', sizing: '3' }, 10, 2), '6 BB');
check("DB 'BET' bruto 0.66 (pot 10)",            calcularSizingAbsoluto({ type: 'BET', sizing: '0.66' }, 10, 0), '6.6 BB');

// === Arredondamento pra 0,1 BB, sem decimal supérfluo ===
check("raise-to arredonda pra 0,1 (bet 2.33, 3x)", calcularSizingAbsoluto({ type: 'Raise', sizing: '3x' }, 10, 2.33), '7 BB');

// === Ações sem sizing absoluto devolvem null (mostram token/nada) ===
check("'ALL-IN' não é numérico → null",          calcularSizingAbsoluto({ type: 'Raise', sizing: 'ALL-IN' }, 10, 5), null);
check("'Call' → null",                           calcularSizingAbsoluto({ type: 'Call', sizing: '-' }, 10, 5), null);
check("'Check' → null",                          calcularSizingAbsoluto({ type: 'Check', sizing: '-' }, 10, 0), null);
check("'Fold' → null",                           calcularSizingAbsoluto({ type: 'Fold', sizing: '-' }, 10, 5), null);

// === CLAMP no stack efetivo (bug: sizing estudado/computado passava do stack) ===
// Turn real: vilão bet 3.03, raise-to ~21.3 (7x) com efetivo 11 → all-in.
check("raise-to 21.2 (7x) > efetivo 11 → all-in",   calcularSizingAbsoluto({ type: 'RAISE', sizing: '7x' }, 9.03, 3.03, 11), '11 BB (ALL-IN)');
// River real: bet 50% do pote 19.4 = 9.7 com efetivo 4.3 → all-in.
check("bet 9.7 (50% de 19.4) > efetivo 4.3 → all-in", calcularSizingAbsoluto({ type: 'BET', sizing: '50%' }, 19.4, 0, 4.3), '4.3 BB (ALL-IN)');
check("overbet 125% (10) > efetivo 8 → all-in",     calcularSizingAbsoluto({ type: 'Overbet', sizing: '125%' }, 8, 0, 8), '8 BB (ALL-IN)');
check("bet abaixo do efetivo NÃO clampa",           calcularSizingAbsoluto({ type: 'Bet', sizing: '50%' }, 10, 0, 11), '5 BB');
check("bet == efetivo vira all-in",                 calcularSizingAbsoluto({ type: 'Bet', sizing: '100%' }, 5, 0, 5), '5 BB (ALL-IN)');
check("sem stackEfetivo (3 args) → sem clamp (retrocompat)", calcularSizingAbsoluto({ type: 'Bet', sizing: '50%' }, 100, 0), '50 BB');
check("stackEfetivo 0 → sem clamp (evita all-in fantasma)",  calcularSizingAbsoluto({ type: 'Bet', sizing: '50%' }, 10, 0, 0), '5 BB');

// === PISO de 1 BB (menor aposta legal no NL) ===
// Bug real: banda de MÉDIA (BASE/PRÓXIMO/FORTE...) aplicava o sizing médio em % num pote pequeno → 0,5 BB.
check("BASE: bet médio 10% num pote 5 (0.5) → 1 BB",       calcularSizingAbsoluto({ type: 'BET', sizing: '10%' }, 5, 0, 30), '1 BB');
check("DB bruto 0.1 do pote 5.6 (0.56) → 1 BB",            calcularSizingAbsoluto({ type: 'BET', sizing: '0.1' }, 5.6, 0, 30), '1 BB');
check("REDE 'Bet' 25% de pote 3 (0.75) → 1 BB",            calcularSizingAbsoluto({ type: 'Bet', sizing: '25%' }, 3, 0, 30), '1 BB');
check("raise em % abaixo de 1 BB (0.6) → 1 BB",            calcularSizingAbsoluto({ type: 'Raise', sizing: '20%' }, 3, 0, 30), '1 BB');
check("piso não mexe em bet >= 1 BB (20% de 5.6 = 1.1)",   calcularSizingAbsoluto({ type: 'BET', sizing: '20%' }, 5.6, 0, 30), '1.1 BB');
check("piso sem stackEfetivo (3 args) também vale",         calcularSizingAbsoluto({ type: 'BET', sizing: '10%' }, 5, 0), '1 BB');
check("menos de 1 BB atrás: all-in pelo que sobra (clamp vence o piso)", calcularSizingAbsoluto({ type: 'BET', sizing: '10%' }, 5, 0, 0.6), '0.6 BB (ALL-IN)');
check("pré-flop intocado: RFI 2,00x → 2 BB",                calcularSizingAbsoluto({ type: 'RAISE', sizing: '2,00x' }, 2.6, 0, 30), '2 BB');

console.log(`\nsizing-absoluto: ${pass} passaram, ${fail} falharam`);
process.exit(fail === 0 ? 0 : 1);
