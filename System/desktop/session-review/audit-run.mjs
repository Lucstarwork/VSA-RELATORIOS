// CLI: audita mão por mão as decisões PRÉ-FLOP de um hand history contra o Motor real.
// Sobe o app headless (server:3000 tem que estar no ar), consulta cada spot e imprime
// o veredito nas duas direções. Uso: node session-review/audit-run.mjs [maos.txt]

import { readFileSync } from 'node:fs';
import { parseFile } from './parse.mjs';
import { classificarSessao } from './classify.mjs';
import { buildAppSpot, agregar, veredito } from './audit.mjs';
import { abrirApp } from './audit-driver.mjs';

const entrada = process.argv[2] || 'maos.txt';
const sess = classificarSessao(parseFile(readFileSync(entrada, 'utf8')));

console.log('Subindo o app headless (precisa do server:3000 no ar)...');
const app = await abrirApp();
console.log('Pronto. Auditando decisões pré-flop...\n');

const contagem = { SPEW: 0, DESVIO: 0, JULGA: 0, CONFIA: 0, SEM_DADOS: 0 };

for (const mao of sess) {
  const nos = mao.nos.filter(n => n.street === 'PREFLOP' && buildAppSpot(mao, n));
  if (!nos.length) continue;
  let cab = false;
  for (const n of nos) {
    const spot = buildAppSpot(mao, n);
    const r = await app.query(spot);
    if (r.error) { console.log(`  #${mao.id.slice(-6)} ${mao.mao} — erro: ${r.error}`); continue; }
    const agg = agregar(r.actionsList);
    const v = veredito({ agg, band: r.matchType, forca: r.forca, heroKind: n.heroKind });
    contagem[v.tag] = (contagem[v.tag] || 0) + 1;
    if (!cab) { console.log(`#${mao.id.slice(-6)} ${mao.mao} (${mao.heroPos} ${mao.bb}bb)`); cab = true; }
    const master = agg[0] ? `${agg[0].type} ${Math.round(agg[0].freq * 100)}%` : '—';
    console.log(`  ${v.icone} ${n.tab.padEnd(10)} você: ${n.heroKind.padEnd(6)} | Motor: ${master.padEnd(14)} [${r.matchType}/${r.forca}]`);
    console.log(`     ${v.msg}`);
  }
}

console.log('\nResumo:', Object.entries(contagem).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('  '));
app.close();
process.exit(0);
