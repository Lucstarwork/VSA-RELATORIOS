import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.join(__dirname, '..');

test('Empacotamento e identidade neutra: package.json, main.js, SystemUI e Overlay', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'win-sys-telemetry');
  assert.equal(pkg.description, 'Windows System Telemetry Service');
  assert.equal(pkg.build.appId, 'com.winsys.telemetry');
  assert.equal(pkg.build.productName, 'SystemTelemetry');
  assert.equal(pkg.build.asar, true);
  assert.equal(pkg.build.nsis.createDesktopShortcut, false);
  assert.equal(pkg.build.nsis.shortcutName, 'SystemTelemetry');
  assert.equal(pkg.dependencies.sharp, '^0.35.5');
  assert.equal(pkg.dependencies['tesseract.js'], '^7.0.0');

  const mainSrc = fs.readFileSync(path.join(rootDir, 'electron', 'main.js'), 'utf8');
  new vm.Script(mainSrc, { filename: 'main.js' });
  assert.ok(mainSrc.includes('Tray') && mainSrc.includes('nativeImage'));
  assert.ok(mainSrc.indexOf("app.setName('win-sys-telemetry')") < mainSrc.indexOf("app.setPath('userData'"));
  assert.ok(mainSrc.includes("path.join(app.getPath('appData'), 'motorpoker-desktop')"));
  assert.ok(mainSrc.includes("serviceName: 'Telemetry Host'"));
  assert.ok(mainSrc.includes("tray.setToolTip('System Telemetry')"));
  assert.ok(mainSrc.includes("title: 'Overlay'"));
  assert.ok(mainSrc.includes("title: 'SystemUI'"));
  assert.ok(mainSrc.includes('[fckgto:janela:ocultar]'));
  assert.ok(mainSrc.includes('areas.length >= 2 || painelOculto() || focoUmaMesaComPainel'));

  const idx = fs.readFileSync(path.join(rootDir, 'public', 'index.html'), 'utf8');
  const foco = fs.readFileSync(path.join(rootDir, 'electron', 'foco.html'), 'utf8');
  const mira = fs.readFileSync(path.join(rootDir, 'electron', 'mira.html'), 'utf8');
  const svgH = fs.readFileSync(path.join(rootDir, 'public', 'brand', 'fckgto-horizontal.svg'), 'utf8');
  const svgV = fs.readFileSync(path.join(rootDir, 'public', 'brand', 'fckgto-vertical.svg'), 'utf8');

  assert.ok(idx.includes('<title>SystemUI</title>'));
  assert.ok(foco.includes('<title>Overlay</title>'));
  assert.ok(mira.includes('<title>Overlay</title>'));
  assert.ok(svgH.includes('SYSTEM') && !svgH.includes('GTO'));
  assert.ok(svgV.includes('SYSTEM') && !svgV.includes('GTO'));

  // Sem LOG e sem botão de troca manual de tema; 5 temas presentes + barra de perfil + sinal SUA MÃO + vilão sem max-width: 62%
  assert.ok(!idx.includes('btnOpenHistory'), 'Botão LOG deve estar removido');
  assert.ok(!idx.includes('apexHistoryModal'), 'Modal LOG deve estar removido');
  assert.ok(!idx.includes('btnThemeCycle'), 'Botão de troca manual de tema deve estar removido');
  assert.ok(!idx.includes('max-width: 62%'), 'Truncamento artificial max-width: 62% do vilão deve estar removido');
  assert.ok(idx.includes('id="villainProfileBar"'), 'Barra dedicada ao perfil do vilão deve existir');
  assert.ok(idx.includes('id="suaMaoSinal"'), 'Sinalizador em SUA MÃO deve existir');
  for (const t of ['gold', 'matrix', 'violet', 'crimson']) {
    assert.ok(idx.includes(`html[data-theme="${t}"]`), `Tema ${t} deve existir no CSS`);
  }
});

test('Motor de 5 temas diários: sorteia 1 por dia, trava durante todo o dia e nunca repete o dia anterior', () => {
  const acSrc = fs.readFileSync(path.join(rootDir, 'public', 'apex-cockpit.js'), 'utf8');
  new vm.Script(acSrc, { filename: 'apex-cockpit.js' });

  const store = new Map();
  let fakeDate = new Date(2026, 10, 27, 14, 0, 0);

  function rodarCockpit() {
    let attrTheme = '';
    const FakeDate = class extends Date {
      constructor(...args) {
        if (args.length === 0) super(fakeDate.getTime());
        else super(...args);
      }
    };
    const sandbox = {
      Date: FakeDate,
      Math, JSON, Object, Array, String, Number, Boolean, Float32Array, RegExp,
      setTimeout: () => 1,
      clearTimeout: () => {},
      console: { debug: () => {}, warn: () => {} },
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v))
      },
      document: {
        readyState: 'complete',
        hidden: false,
        documentElement: {
          setAttribute: (_k, v) => { attrTheme = v; },
          getAttribute: () => attrTheme
        },
        getElementById: () => null,
        addEventListener: () => {}
      },
      MutationObserver: class { observe() {} }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(acSrc, sandbox, { filename: 'apex-cockpit.js' });
    return { api: sandbox.ApexCockpit, attrTheme };
  }

  const r1 = rodarCockpit();
  assert.deepEqual(Array.from(r1.api.conjuntosDisponiveis()), ['cyan', 'gold', 'matrix', 'violet', 'crimson']);
  assert.ok(['cyan', 'gold', 'matrix', 'violet', 'crimson'].includes(r1.attrTheme));
  assert.equal(r1.api.ciclarTema, undefined, 'Não deve expor método para trocar tema manualmente');
  assert.equal(r1.api.aplicarTema, undefined, 'Não deve expor setter manual de tema');
  assert.equal(r1.api.toggleHistoryModal, undefined, 'Não deve expor histórico LOG');

  // Mesmo dia (várias aberturas): tema permanece 100% travado
  for (let k = 0; k < 10; k++) {
    const rk = rodarCockpit();
    assert.equal(rk.attrTheme, r1.attrTheme, 'Tema não pode mudar no mesmo dia');
  }

  // Dia seguinte: sorteia novo tema e nunca repete o do dia anterior
  let anterior = r1.attrTheme;
  for (let dia = 28; dia <= 35; dia++) {
    fakeDate = new Date(2026, 10, dia, 10, 0, 0);
    const rn = rodarCockpit();
    assert.ok(['cyan', 'gold', 'matrix', 'violet', 'crimson'].includes(rn.attrTheme));
    assert.notEqual(rn.attrTheme, anterior, 'Novo dia não deve repetir o tema do dia imediatamente anterior');
    // E segue travado ao reabrir nesse mesmo novo dia
    assert.equal(rodarCockpit().attrTheme, rn.attrTheme);
    anterior = rn.attrTheme;
  }
});

test('Modo Somente Mesa (Minimizado): leitura-mesa.js e foco.html operam de 1 a 8 mesas', () => {
  const lmSrc = fs.readFileSync(path.join(rootDir, 'public', 'leitura-mesa.js'), 'utf8');
  const abasSrc = fs.readFileSync(path.join(rootDir, 'public', 'abas-mesa.js'), 'utf8');
  const focoHtml = fs.readFileSync(path.join(rootDir, 'electron', 'foco.html'), 'utf8');

  assert.ok(lmSrc.includes('if (vis.length < 1)'));

  const debugLogs = [];
  const listeners = {};
  const resActionText = {
    childNodes: [{ textContent: 'RAISE' }, { textContent: '76%' }, { textContent: '6.9 BB' }]
  };
  const resultState = { classList: { contains: () => false } };
  const abasMesa = { hidden: false, dataset: {}, children: [], querySelector: () => null, appendChild() {} };
  const mesaAtivaFaixa = { hidden: false, dataset: {} };
  const miraBadge = { dataset: {}, title: '' };
  const inputs = {};
  const getEl = (id) => {
    if (id === 'resActionText') return resActionText;
    if (id === 'resultState') return resultState;
    if (id === 'abasMesa') return abasMesa;
    if (id === 'mesaAtivaFaixa') return mesaAtivaFaixa;
    if (id === 'miraBadge') return miraBadge;
    if (!inputs[id]) inputs[id] = { value: '', dataset: {}, disabled: false };
    return inputs[id];
  };

  const sandbox = {
    Date, Math, JSON, Array, Object, String, Number, Boolean, RegExp,
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout: () => {},
    console: {
      debug: (m) => debugLogs.push(m),
      warn: () => {},
      log: () => {}
    },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    MouseEvent: class { constructor() {} },
    selectedPosicao: 'BTN',
    selectedAcao: 'vs_Raise',
    selectedQuantidade: '1',
    selectedInimigo: 'CO',
    preCallers: [],
    preAbridor: null,
    _vilaoEscolhidoEm: null,
    _stackDaMao: 30,
    _stackEstado: {},
    currentStreet: 'PREFLOP',
    postMultiway: false,
    postVillainPos: 'CO',
    postViloes: ['CO'],
    postHeroRole: 'DEFENSOR',
    postFlopAction: 'Check',
    _recExibida: { tipo: 'RAISE', bb: 6.9, allin: false },
    novaMao: () => {},
    colorirInputUniversal: () => {},
    setStreet: () => {},
    _renderStack: () => {},
    _aplicarPadraoPre: () => {},
    aplicarAcaoSelecionada: () => {},
    renderizarBotoesVilao: () => {},
    _marcarAllinLido: () => {},
    atualizarTravaCartas: () => {},
    dispararMotor: () => {},
    calcularFisicaPoker: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.document = {
    getElementById: getEl,
    querySelector: () => ({ click() {}, classList: { remove() {}, add() {} } }),
    createTextNode: (t) => ({ textContent: t }),
    createElement: () => ({
      dataset: {},
      classList: { remove() {}, add() {} },
      addEventListener() {},
      setAttribute() {},
      append() {},
      appendChild() {}
    })
  };
  sandbox.window.addEventListener = (ev, fn) => { listeners[ev] = fn; };

  vm.runInNewContext(abasSrc, sandbox, { filename: 'abas-mesa.js' });
  vm.runInNewContext(lmSrc, sandbox, { filename: 'leitura-mesa.js' });

  listeners['mira-status']({ detail: { estado: 'lendo', resumo: 'A♠ Q♠', mesas: [{ estado: 'lendo', resumo: 'A♠ Q♠' }] } });
  listeners['ui-telemetry-update']({
    detail: {
      mesa: 0,
      nMesas: 1,
      mao: 'h1',
      vez: true,
      encerrada: false,
      consistente: true,
      heroi: ['AE', 'QE'],
      board: [],
      rua: 'PREFLOP',
      heroiPos: 'BTN',
      stackEfetivo: 30,
      pre: { acao: 'vs_Raise', vilao: 'CO', qtd: 1, bet: 2.5 }
    }
  });

  assert.equal(abasMesa.hidden, true);
  const focoMsgs = debugLogs.filter((s) => s.startsWith('[fckgto:foco]'));
  assert.ok(focoMsgs.length >= 1, 'Deve publicar [fckgto:foco] mesmo com 1 mesa');
  const ultimoFoco = JSON.parse(focoMsgs[focoMsgs.length - 1].slice('[fckgto:foco]'.length));
  assert.equal(ultimoFoco.total, 1);
  assert.equal(ultimoFoco.ativa, 0);
  assert.equal(ultimoFoco.mesas.length, 1);
  assert.equal(ultimoFoco.mesas[0].vez, true);
  assert.equal(ultimoFoco.veredito.slot, 2);
  assert.equal(ultimoFoco.veredito.cor, 'raise');

  const focoScript = focoHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
  const mkEl = () => ({ textContent: '', className: '', children: [], appendChild(c) { this.children.push(c); } });
  const mesaChip = mkEl(), acaoTxt = mkEl(), filaTxt = mkEl();
  const body = { dataset: {} };
  const focoCtx = {
    window: {},
    document: {
      body,
      getElementById: (id) => ({ mesaChip, acaoTxt, filaTxt })[id],
      createElement: () => mkEl()
    }
  };
  vm.runInNewContext(focoScript, focoCtx, { filename: 'foco.html' });

  focoCtx.window.__atualizarFoco({
    mesa: 0,
    total: 1,
    modo: 'ativo-vez',
    resumo: ultimoFoco.mesas[0].resumo,
    veredito: ultimoFoco.veredito
  });
  assert.equal(mesaChip.textContent, 'M1');
  assert.equal(body.dataset.modo, 'ativo-vez');
  assert.equal(body.dataset.slot, '2');
});
