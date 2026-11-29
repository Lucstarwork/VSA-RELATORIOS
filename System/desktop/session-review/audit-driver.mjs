// Driver headless do app real via CDP. Sobe o Chrome, carrega o MotorPoker
// (localhost:3000), espera o DB do Sheets carregar e expõe query(spot) que chama
// o seam window.__auditSpot — mesma pipeline de decisão da UI. Sem reimplementar
// nada do motor.

import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

async function _getJSON(url) {
  const res = await fetch(url);
  return res.json();
}

// Cliente CDP mínimo sobre um alvo (page).
function _cdp(wsUrl) {
  const ws = new WebSocket(wsUrl, { maxPayload: 256 * 1024 * 1024 });
  let id = 0;
  const pend = new Map();
  ws.on('message', buf => {
    const m = JSON.parse(buf.toString());
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  });
  const ready = new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const _id = ++id;
    pend.set(_id, m => m.error ? rej(new Error(m.error.message)) : res(m.result));
    ws.send(JSON.stringify({ id: _id, method, params }));
  });
  return { ready, send, close: () => ws.close() };
}

// Avalia uma expressão que resolve numa Promise no browser, devolve o valor.
async function _evalAsync(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
  return r.result.value;
}

// Sobe o app, espera ficar pronto e entrega { query, close }.
async function abrirApp({ port = 9412, appUrl = 'http://localhost:3000', timeoutMs = 60000 } = {}) {
  const userDir = `${process.env.LOCALAPPDATA}/Temp/motorpoker-audit-${port}`;
  const proc = spawn(CHROME, [
    '--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDir}`, '--no-first-run', '--no-default-browser-check', appUrl,
  ], { stdio: 'ignore' });

  // Descobre o alvo page.
  let target = null;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(300);
    try {
      const list = await _getJSON(`http://127.0.0.1:${port}/json/list`);
      target = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    } catch { /* chrome ainda subindo */ }
  }
  if (!target) { proc.kill(); throw new Error('Chrome não expôs alvo CDP'); }

  const cdp = _cdp(target.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Runtime.enable');

  // Espera o app + DB do Sheets: canário AA UTG Unopened tem que devolver ação.
  const canario = JSON.stringify({ street: 'PREFLOP', pos: 'UTG', hand: ['Ac', 'Ad'], stackBB: 100, acao: 'Unopened', qtd: 0 });
  const t0 = Date.now();
  let pronto = false;
  while (Date.now() - t0 < timeoutMs) {
    await sleep(500);
    const temSeam = await _evalAsync(cdp, `typeof window.__auditSpot === 'function'`).catch(() => false);
    if (!temSeam) continue;
    const r = await _evalAsync(cdp, `window.__auditSpot(${canario})`).catch(() => null);
    if (r && r.actionsList && r.actionsList.length) { pronto = true; break; }
  }
  if (!pronto) { cdp.close(); proc.kill(); throw new Error('App/DB não ficou pronto no tempo limite'); }

  return {
    query: spot => _evalAsync(cdp, `window.__auditSpot(${JSON.stringify(spot)})`),
    close: () => { cdp.close(); proc.kill(); },
  };
}

export { abrirApp };
