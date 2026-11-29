import { readFileSync } from 'node:fs';
import { parseFile } from './parse.mjs';
import { classificarMao } from './classify.mjs';
import { buildAppSpot } from './audit.mjs';
import { abrirApp } from './audit-driver.mjs';

const txt = readFileSync('C:/Users/Lucas/Documents/Poker/desktop/maos.txt', 'utf8');
const hand = parseFile(txt).find(h => h.id === '262058728447');
const mao = classificarMao(hand);
const noPre = mao.nos.find(n => n.street === 'PREFLOP');
const spotAudit = buildAppSpot(mao, noPre);
console.log('heroKind:', noPre.heroKind, '| heroPos:', mao.heroPos, '| bb:', mao.bb);
console.log('spot montado pelo audit:', JSON.stringify(spotAudit));

const app = await abrirApp();
const show = async (label, spot) => {
  const r = await app.query(spot);
  const top = (r.actionsList || []).map(a => `${a.type} ${Math.round((a.freq || 0) * 100)}%`).join(', ');
  console.log(`\n[${label}]  matchedKey: ${r.matchedKey}`);
  console.log(`  matchType: ${r.matchType} | forca: ${r.forca} | actions: ${top || '(vazio)'}`);
};

await show('AUDIT buildAppSpot', spotAudit);
await show('MANUAL 8h7c', { street: 'PREFLOP', pos: 'SB', hand: ['8h', '7c'], stackBB: 50, acao: 'vs_Raise', vilao: 'CO', qtd: 1, betVilao: 2 });
app.close();
process.exit(0);
