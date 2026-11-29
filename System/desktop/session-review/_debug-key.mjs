import { readFileSync } from 'node:fs';
import { parseFile } from './parse.mjs';
import { classificarMao } from './classify.mjs';
import { buildAppSpot } from './audit.mjs';
import { abrirApp } from './audit-driver.mjs';
import WebSocket from 'ws';

const txt = readFileSync('C:/Users/Lucas/Documents/Poker/desktop/maos.txt', 'utf8');
const hand = parseFile(txt).find(h => h.id === '262058728447');
const mao = classificarMao(hand);
const spot = buildAppSpot(mao, mao.nos.find(n => n.street === 'PREFLOP'));
console.log('spot:', JSON.stringify(spot));

const app = await abrirApp();
const r = await app.query(spot);
console.log('matchType:', r.matchType, '| matchedKey:', r.matchedKey);

// Lê o window.__dbgPre via um segundo alvo CDP (reusa a mesma page).
const list = await (await fetch('http://127.0.0.1:9412/json/list')).json();
const page = list.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const send = (m, p = {}) => new Promise(res => { const _id = ++id; const h = b => { const j = JSON.parse(b.toString()); if (j.id === _id) { ws.off('message', h); res(j.result); } }; ws.on('message', h); ws.send(JSON.stringify({ id: _id, method: m, params: p })); });
await new Promise(res => ws.on('open', res));
const ev = await send('Runtime.evaluate', { expression: 'JSON.stringify(window.__dbgPre)', returnByValue: true });
console.log('__dbgPre:', ev.result.value);
ws.close();
app.close();
process.exit(0);
