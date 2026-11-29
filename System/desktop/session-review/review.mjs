// CLI: lê um hand history do PokerStars e gera o relatório HTML de revisão.
//   node session-review/review.mjs [caminho/maos.txt] [saida.html] [--audit]
// Com --audit, sobe o app headless (server:3000 tem que estar no ar) e anexa o
// veredito do Motor (🔴/↔/🟡/🟢) a cada spot mapeável. Sem --audit é só o worklist.

import { readFileSync, writeFileSync } from 'node:fs';
import { parseFile } from './parse.mjs';
import { classificarSessao } from './classify.mjs';
import { renderHTML } from './render.mjs';

const args = process.argv.slice(2);
const auditar = args.includes('--audit');
const posicionais = args.filter(a => !a.startsWith('--'));
const entrada = posicionais[0] || 'maos.txt';
const saida = posicionais[1] || 'session-review.html';

const hands = parseFile(readFileSync(entrada, 'utf8'));
if (!hands.length) { console.error(`Nenhuma mão encontrada em ${entrada}.`); process.exit(1); }

const sess = classificarSessao(hands);

if (auditar) {
  const { abrirApp } = await import('./audit-driver.mjs');
  const { auditarSessao } = await import('./audit.mjs');
  console.log('Auditando contra o Motor real (app headless)...');
  const app = await abrirApp();
  const contagem = await auditarSessao(sess, app.query);
  app.close();
  console.log('Veredito:', Object.entries(contagem).map(([k, v]) => `${k}=${v}`).join('  ') || '(nenhum spot mapeável)');
}

const meta = { torneio: hands[0].torneio, buyin: hands[0].buyin, data: hands[0].data };
writeFileSync(saida, renderHTML(sess, meta), 'utf8');

const spots = sess.reduce((s, m) => s + m.nos.length, 0);
console.log(`${hands.length} mãos · ${spots} spots · relatório: ${saida}`);
