// Testes da entrada de cartas (só digitação, sem dropdown): aplicarTeclaCarta (o que cada tecla
// faz com o campo) e lerCartasColadas (colar várias cartas de uma vez). Roda: node tests/card-input.mjs
// Extrai as funções reais do index.html (mesmo padrão de eval7fast.mjs) pra não duplicar lógica.
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

function extractFn(name) {
  const funcNeedle = `function ${name}(`;
  const start = html.indexOf(funcNeedle);
  if (start === -1) throw new Error(`${name} não encontrado`);
  const bodyStart = html.indexOf('{', start);
  let depth = 0, end = -1;
  for (let i = bodyStart; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  return eval('(' + html.slice(start, end).replace(`function ${name}`, 'function') + ')');
}

globalThis.lerTeclaCarta = extractFn('lerTeclaCarta');
globalThis.aplicarTeclaCarta = extractFn('aplicarTeclaCarta');
globalThis.lerCartasColadas = extractFn('lerCartasColadas');
const { aplicarTeclaCarta, lerCartasColadas } = globalThis;

let pass = 0, fail = 0;
function check(nome, cond) { if (cond) pass++; else { fail++; console.error('FALHOU:', nome); } }
function tecla(atual, ch, valor, erro = null) {
  const r = aplicarTeclaCarta(atual, ch);
  check(`'${atual}' + '${ch}' → '${valor}'${erro ? ' (recusa ' + erro + ')' : ''}`, r.valor === valor && r.erro === erro);
}
function colar(texto, esperado) {
  const got = lerCartasColadas(texto);
  check(`colar '${texto}' → [${esperado.join(',')}] (veio [${got.join(',')}])`, got.join(',') === esperado.join(','));
}

// Valor: 2–9, T (vira 10), J Q K A — maiúscula ou minúscula.
tecla('', 'a', 'A');
tecla('', 'T', '10');
tecla('', 't', '10');
tecla('', '7', '7');
tecla('', 'q', 'Q');

// Naipe PT fecha a carta: E espadas, C copas, P paus, O ouros.
tecla('A', 'e', 'A♠');
tecla('K', 'C', 'K♥');
tecla('10', 'p', '10♣');
tecla('Q', 'o', 'Q♦');

// Campo já preenchido: valor novo começa outra carta; naipe troca só o naipe.
tecla('A♠', 'K', 'K');
tecla('A', 'K', 'K');
tecla('A♠', 'c', 'A♥');
tecla('10♠', 'o', '10♦');

// Recusas: o campo fica como estava.
tecla('', 'e', '', 'sem-valor');      // naipe sem valor
tecla('', '1', '', 'tecla');          // 10 é T
tecla('', '0', '', 'tecla');
tecla('A', 's', 'A', 'tecla');        // notação EN não vale mais
tecla('A', 'h', 'A', 'tecla');
tecla('A', 'd', 'A', 'tecla');
tecla('A', 'x', 'A', 'tecla');
tecla('A', '♠', 'A', 'tecla');        // símbolo não se digita
tecla('A♠', 'É', 'A♠', 'tecla');      // tecla morta do ABNT2 (´ + e)
tecla('A', 'AK', 'A', 'tecla');       // texto de mais de 1 caractere não é tecla

// Colar: separa as cartas na ordem; aceita o próprio formato do app (símbolo e "10").
colar('AeKc', ['A♠', 'K♥']);
colar('qe2p', ['Q♠', '2♣']);
colar('A♠ K♥', ['A♠', 'K♥']);
colar('10♣9o', ['10♣', '9♦']);
colar('Te Jo Qp', ['10♠', 'J♦', 'Q♣']);
colar('Ts Kh', []);                   // EN: nenhum naipe válido
colar('', []);
colar('AKE', ['K♠']);                 // valor repetido: vale o último antes do naipe

console.log(`\ncard-input: ${pass} passaram, ${fail} falharam`);
process.exit(fail === 0 ? 0 : 1);
