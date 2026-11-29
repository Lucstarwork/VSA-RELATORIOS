// Electron main process: prepara env, sobe o servidor e o leitor da mesa em processos próprios,
// abre a Mira (calibração da área da mesa) e a janela do fckGTO.
//
// Regra do processo principal: ele entrega mouse, teclado e o arraste de TODAS as janelas, então
// não faz trabalho pesado. Servidor, OCR e captura de tela moram em outros processos.

const { app, BrowserWindow, Menu, Tray, nativeImage, ipcMain, screen, session, utilityProcess, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { Captura } = require('./captura');
const layout = require('./leitor/layout-opengto');
const { guias9Max } = require('./leitor/leitor-mesa');
const { HHTracker, PASTA_RAIZ_PADRAO } = require('./hh-tracker');

// Porta FIXA. IndexedDB e localStorage são por origem (localhost:PORTA): com porta aleatória
// cada abertura era uma origem nova, o cache do DB nunca era reaproveitado (planilha inteira
// baixada toda vez) e a Cobertura GTO zerava. Abaixo de 49152 pra fugir da faixa efêmera do Windows.
const PORTA_APP = 38917;

app.setName('win-sys-telemetry');

// Pasta de dados FIXA. O Electron deriva o userData do nome do app; com o produto renomeado
// pra fckGTO, o cache do DB (IndexedDB) e o localStorage cairiam numa pasta nova e vazia.
// Esta é a pasta que dev e instalado sempre usaram. Tem de vir antes do requestSingleInstanceLock,
// que também grava nela.
app.setPath('userData', path.join(app.getPath('appData'), 'motorpoker-desktop'));

// Em prod (.exe empacotado) recursos extras ficam em process.resourcesPath.
// Em dev caem na raiz do projeto.
const resBase = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');

// Carrega .env do local correto (extraResource em prod) ANTES de subir o servidor.
const envPath = path.join(resBase, '.env');
if (fs.existsSync(envPath)) {
  require('dotenv').config({ path: envPath });
}

// Em prod o caminho do credentials.json muda — força o env var pra apontar pro arquivo empacotado.
if (app.isPackaged) {
  const credPath = path.join(resBase, 'credentials.json');
  if (fs.existsSync(credPath)) {
    process.env.GOOGLE_CREDENTIALS_PATH = credPath;
  }
}

const MAX_MESAS = 4;

let mainWindow = null;
let tray = null;
let appCarregado = false;
const miras = Array(MAX_MESAS).fill(null);
const focos = Array(MAX_MESAS).fill(null);
let estadoFoco = null;     // { ativa, total, mesas: [{ vez, resumo }] } vindo do painel do fckGTO
let captura = null;
let hhTracker = null;
let serverPort = null;
let servidor = null;
let saindo = false;
let reinicios = 0;

// Servidor em utilityProcess: o construirDB (~0,9 s síncrono) e o JSON de ~100 MB rodavam no
// processo principal, que é o que entrega clique e teclado pra janela — a tela congelava junto.
function subirServidor() {
  return new Promise((resolve, reject) => {
    servidor = utilityProcess.fork(path.join(__dirname, '..', 'server', 'processo.js'), [], {
      env: { ...process.env, PORTA_APP: String(PORTA_APP) },
      serviceName: 'Telemetry Host'
    });
    servidor.once('message', m => (m && m.porta) ? resolve(m.porta) : reject(new Error((m && m.erro) || 'servidor sem porta')));
    servidor.once('exit', code => {
      reject(new Error('servidor encerrou (código ' + code + ')'));
      // Caiu com o app aberto: sobe de novo na mesma porta, a janela segue funcionando.
      // Teto de 3 pra não entrar em laço se ele cair sempre ao subir.
      if (!saindo && serverPort && reinicios++ < 3) {
        subirServidor().catch(err => console.error('[servidor] não voltou:', err.message));
      }
    });
  });
}

// Origens das versões com porta aleatória (até 2.14.x): cada abertura deixou um cache de DB
// de 30–100 MB numa origem que nunca mais é aberta. Remove tudo que não é a origem em uso.
async function limparOrigensAntigas() {
  let nomes = [];
  try { nomes = fs.readdirSync(path.join(app.getPath('userData'), 'IndexedDB')); } catch (_) { return; }
  const portas = new Set();
  for (const nome of nomes) {
    const m = nome.match(/^http_localhost_(\d+)\.indexeddb\./);
    if (m && +m[1] !== PORTA_APP && +m[1] !== serverPort) portas.add(m[1]);
  }
  if (!portas.size) return;
  const ses = session.defaultSession;
  for (const p of portas) await ses.clearStorageData({ origin: 'http://localhost:' + p });
  await ses.clearCache();
  await ses.clearCodeCaches({});
  console.log(`[limpeza] ${portas.size} origem(ns) antiga(s) removida(s)`);
}

// ------------------------------------------------------------------ área da mesa (calibração)

// Mira: barra de 40 px em cima + borda de 2 px nos lados e embaixo; o resto da janela é a área lida.
// Os mesmos números estão no CSS da mira.html (--barra, --borda).
const BARRA = 40;
const BORDA = 2;
const PROPORCAO = layout.ALTURA / layout.LARGURA;
const LARGURA_MIN = 480;

// Áreas fixadas, em DIP da tela: uma por mesa, da esquerda para a direita (mesa 1, mesa 2). A segunda existe quando a
// detecção acha outra mesa na tela ao fixar (dois estudos lado a lado no replayer).
let areas = [];
let desativada = false;    // Mira desligada pelo botão Desativar (processo do leitor e janela de captura parados)
// Por mesa: o estado da leitura, a última resposta do leitor (Mira e reenvio ao app) e o JSON da última decisão
// entregue ao app.
let leituras = [];
let fixando = false;       // Fixar procurando a outra mesa: leitura nenhuma vai ao app

function leituraDa(i) {
  while (leituras.length <= i) leituras.push({ estado: { estado: 'sem-mesa', resumo: '' }, ultima: null, ultimaDec: null });
  return leituras[i];
}

const arqCalibracao = () => path.join(app.getPath('userData'), 'mira.json');
const arqConfigHH = () => path.join(app.getPath('userData'), 'hh-config.json');

function lerPastaHH() {
  if (process.env.FCKGTO_HH_DIR) return process.env.FCKGTO_HH_DIR;
  try {
    const raw = JSON.parse(fs.readFileSync(arqConfigHH(), 'utf8'));
    if (raw && typeof raw.pasta === 'string' && raw.pasta.trim()) return raw.pasta.trim();
  } catch (_) { }
  return PASTA_RAIZ_PADRAO;
}

function salvarPastaHH(pasta) {
  try {
    fs.writeFileSync(arqConfigHH(), JSON.stringify({ pasta }, null, 2), 'utf8');
  } catch (err) {
    console.warn('[hh] não salvou pasta:', err.message);
  }
}

function areaValida(r) {
  return !!r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width >= LARGURA_MIN && r.height >= Math.round(LARGURA_MIN * PROPORCAO);
}

function garantirCaptura() {
  if (captura) return captura;
  captura = new Captura({ tessdata: resBase });
  captura.on('leitura', aoLer);
  captura.on('aviso', msg => console.warn('[mira]', msg));
  captura.iniciar();
  return captura;
}

function pararCaptura() {
  if (!captura) return;
  captura.parar();
  captura = null;
}

// `area` fica no arquivo (a primeira mesa) para uma versão anterior do app ainda abrir a calibração.
function lerCalibracao() {
  try {
    const j = JSON.parse(fs.readFileSync(arqCalibracao(), 'utf8'));
    return (Array.isArray(j.areas) ? j.areas : [j.area]).filter(areaValida).slice(0, MAX_MESAS);
  } catch (_) {
    return [];
  }
}

// Ordem natural de leitura (lado a lado ou grade 2×2): por monitor, depois linha superior antes da inferior
// (tolerância de 45% da altura da mesa) e esquerda antes da direita.
function ordenarAreas(lista) {
  const telaDe = (a) => {
    try { return screen.getDisplayMatching(normalizarArea(a)).bounds; } catch (_) { return { x: 0, y: 0 }; }
  };
  return lista.filter(Boolean).slice().sort((a, b) => {
    const ta = telaDe(a), tb = telaDe(b);
    if (ta.x !== tb.x) return ta.x - tb.x;
    if (ta.y !== tb.y) return ta.y - tb.y;
    const cyA = a.y + a.height / 2, cyB = b.y + b.height / 2;
    const tolY = Math.min(a.height, b.height) * 0.45;
    if (Math.abs(cyA - cyB) > tolY) return cyA - cyB;
    return (a.x - b.x) || (a.y - b.y);
  });
}

function salvarCalibracao(lista) {
  try {
    fs.writeFileSync(arqCalibracao(), JSON.stringify({ area: lista[0], areas: lista, salvaEm: new Date().toISOString() }, null, 2));
  } catch (err) {
    console.warn('[mira] não salvou a calibração:', err.message);
  }
}

// Área sempre na proporção do quadro canônico: a largura manda, a altura sai dela.
function normalizarArea(r) {
  const width = Math.max(LARGURA_MIN, Math.round(r.width));
  return { x: Math.round(r.x), y: Math.round(r.y), width, height: Math.round(width * PROPORCAO) };
}

function boundsDaMira(a) {
  return { x: a.x - BORDA, y: a.y - BARRA, width: a.width + 2 * BORDA, height: a.height + BARRA + BORDA };
}

function areaDaMira(w) {
  const b = w.getBounds();
  return { x: b.x + BORDA, y: b.y + BARRA, width: b.width - 2 * BORDA, height: b.height - BARRA - BORDA };
}

// Zona compacta dos botões de ação do PokerStars (canto inferior direito, abaixo do feltro):
// envolve exatamente os 3 botões [Desisto | Pago/Passo | Aumento/Aposto] + a etiqueta da ação logo acima,
// sem enquadrar a mesa inteira.
function boundsDoFoco(a) {
  const x = Math.round(a.x + a.width * 0.485);
  const width = Math.max(240, Math.round(a.width * 0.515));
  const y = Math.round(a.y + a.height * 1.055);
  const height = Math.max(88, Math.round(a.height * 0.225));
  return { x, y, width, height };
}

function areaPadrao() {
  const wa = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1100, Math.round(wa.width * 0.62));
  const height = Math.round(width * PROPORCAO);
  return { x: wa.x + Math.round((wa.width - width) / 2), y: wa.y + Math.round((wa.height - height + BARRA) / 2), width, height };
}

const janelaViva = (w) => !!(w && !w.isDestroyed());
const miraVisivel = () => miras.some(w => janelaViva(w) && w.isVisible());
const mirasAbertas = () => miras.map((w, i) => ({ w, i })).filter(x => janelaViva(x.w) && x.w.isVisible());

let timerAlvosMira = null;
function atualizarAlvosMira() {
  if (!miraVisivel() || !captura) return;
  const alvos = mirasAbertas().map(({ w }) => areaDaMira(w));
  if (alvos.length) captura.definirAlvos(alvos, { reler: true });
}

function enviarIdentidadesMira() {
  const abertas = mirasAbertas();
  for (const { w, i } of abertas) {
    if (!w.webContents.isLoading()) {
      w.webContents.send('mira:identidade', { mesa: i, total: abertas.length });
    }
  }
}

function criarMira(i, area) {
  const w = new BrowserWindow({
    ...boundsDaMira(area),
    frame: false,
    transparent: true,
    resizable: false,      // redimensiona pelas cantoneiras, com a proporção travada
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    title: 'Overlay',
    webPreferences: {
      preload: path.join(__dirname, 'mira-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });
  // Fora da própria captura (WDA_EXCLUDEFROMCAPTURE): moldura e guias nunca entram no OCR.
  w.setContentProtection(true);
  w.setAlwaysOnTop(true, 'screen-saver');
  w.on('page-title-updated', (e) => e.preventDefault());
  w.loadFile(path.join(__dirname, 'mira.html'));
  w.webContents.on('did-finish-load', () => {
    w.webContents.send('mira:layout', { ...layout.guias(), noveMax: guias9Max() });
    enviarIdentidadesMira();
    enviarLeituraMira(i);
  });

  // Arrastando: a imagem embaixo muda o tempo todo, então a captura espera a Mira parar.
  const mexeu = () => {
    if (captura) captura.pausar(350);
    clearTimeout(timerAlvosMira);
    timerAlvosMira = setTimeout(atualizarAlvosMira, 150);
  };
  w.on('move', mexeu);
  w.on('resize', mexeu);
  w.on('closed', () => {
    miras[i] = null;
    publicarEstado();
    if (!saindo && !mainWindow && !miraVisivel()) abrirApp();
  });
  miras[i] = w;
  return w;
}

function posicionarMira(i, area, { focar = false } = {}) {
  const norm = normalizarArea(area);
  let w = miras[i];
  if (!janelaViva(w)) w = criarMira(i, norm);
  else w.setBounds(boundsDaMira(norm));
  if (!w.isVisible()) w.show();
  if (focar) w.focus();
  return w;
}

function esconderMiras() {
  clearTimeout(timerAlvosMira);
  for (const w of miras) if (janelaViva(w) && w.isVisible()) w.hide();
}

// ------------------------------------------------------------------ sinalizador visual na tela das mesas (2 telas)

let timerTopoFoco = null;

function elevarFoco(w) {
  if (!janelaViva(w) || !w.isVisible()) return;
  w.setAlwaysOnTop(true, 'screen-saver', 1);
  w.moveTop();
}

function sincronizarTimerFoco() {
  const algumVisivel = focos.some(w => janelaViva(w) && w.isVisible());
  if (algumVisivel && !timerTopoFoco) {
    // No Windows, clicar ou receber popup do PokerStars pode empurrar janelas focusable:false para trás.
    // Reafirmar screen-saver + moveTop mantém o indicador sempre visível sem roubar foco nem cliques.
    timerTopoFoco = setInterval(() => {
      for (const w of focos) elevarFoco(w);
    }, 650);
  } else if (!algumVisivel && timerTopoFoco) {
    clearInterval(timerTopoFoco);
    timerTopoFoco = null;
  }
}

function criarFoco(i, area) {
  const w = new BrowserWindow({
    ...boundsDoFoco(area),
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    title: 'Overlay',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });
  // Cliques passam direto para a mesa do PokerStars e o overlay nunca entra na captura do OCR.
  w.setIgnoreMouseEvents(true);
  w.setContentProtection(true);
  w.setAlwaysOnTop(true, 'screen-saver', 1);
  w.on('page-title-updated', (e) => e.preventDefault());
  w.loadFile(path.join(__dirname, 'foco.html'));
  w.webContents.on('did-finish-load', () => { pintarFoco(i); });
  w.on('closed', () => { focos[i] = null; sincronizarTimerFoco(); });
  focos[i] = w;
  return w;
}

function esconderFocos() {
  for (const w of focos) if (janelaViva(w) && w.isVisible()) w.hide();
  sincronizarTimerFoco();
}

function destruirFocos() {
  if (timerTopoFoco) { clearInterval(timerTopoFoco); timerTopoFoco = null; }
  for (let i = 0; i < focos.length; i++) {
    if (janelaViva(focos[i])) focos[i].destroy();
    focos[i] = null;
  }
}

let focoUmaMesaComPainel = false;

function painelOculto() {
  return !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || mainWindow.isMinimized();
}

// Com 2+ mesas o destaque na mesa está sempre ligado; com 1 mesa, liga automaticamente sempre que a tela do
// sistema estiver minimizada/oculta na bandeja (modo somente mesa) ou se a opção estiver marcada na bandeja.
function focoHabilitado() {
  if (areas.length < 1 || miraVisivel() || desativada) return false;
  return areas.length >= 2 || painelOculto() || focoUmaMesaComPainel;
}

function pintarFoco(i) {
  const w = focos[i];
  if (!janelaViva(w) || w.webContents.isLoading()) return;
  if (!focoHabilitado() || !areas[i]) {
    if (w.isVisible()) w.hide();
    sincronizarTimerFoco();
    return;
  }
  const st = estadoFoco;
  const info = st && Array.isArray(st.mesas) ? st.mesas[i] : null;
  const ativa = st ? st.ativa === i : i === 0;
  const vez = !!(info && info.vez);
  // Sem moldura quando não é a sua vez: só aparece o botão a clicar na mesa mais antiga (ativo-vez) e um selo discreto na fila.
  const modo = vez ? (ativa ? 'ativo-vez' : 'fila') : 'oculto';
  const payload = {
    mesa: i,
    total: (st && st.total) || areas.length,
    modo,
    resumo: (info && info.resumo) || '',
    veredito: modo === 'ativo-vez' && st && st.veredito ? st.veredito : null
  };
  w.webContents.executeJavaScript(`window.__atualizarFoco && window.__atualizarFoco(${JSON.stringify(payload)});`).catch(() => {});
  if (modo === 'oculto') {
    if (w.isVisible()) w.hide();
  } else {
    w.setBounds(boundsDoFoco(areas[i]));
    if (!w.isVisible()) w.showInactive();
    elevarFoco(w);
  }
  sincronizarTimerFoco();
}

function atualizarFocos() {
  if (!focoHabilitado()) {
    esconderFocos();
    return;
  }
  for (let i = 0; i < MAX_MESAS; i++) {
    if (!areas[i]) {
      if (janelaViva(focos[i]) && focos[i].isVisible()) focos[i].hide();
      continue;
    }
    if (!janelaViva(focos[i])) criarFoco(i, areas[i]);
    else focos[i].setBounds(boundsDoFoco(areas[i]));
    pintarFoco(i);
  }
}

async function abrirMira({ detectar = false } = {}) {
  esconderFocos();
  const alvo = areas.length ? areas.slice(0, MAX_MESAS) : [areaPadrao()];
  for (let i = 0; i < MAX_MESAS; i++) {
    if (i < alvo.length) posicionarMira(i, alvo[i], { focar: i === 0 });
    else if (janelaViva(miras[i]) && miras[i].isVisible()) miras[i].hide();
  }
  enviarIdentidadesMira();
  const cap = garantirCaptura();
  await cap.definirAlvos(mirasAbertas().map(({ w }) => areaDaMira(w)), { reler: true });
  publicarEstado();
  if (detectar) detectarParaMira();
}

// Fecha sem mudar nada: volta a ler as áreas que estavam fixadas (ou continua desativada se estava desativada).
function cancelarMira() {
  if (!miraVisivel()) return;
  esconderMiras();
  if (desativada) {
    pararCaptura();
  } else if (captura) {
    captura.definirAlvos(areas, { reler: true });
  }
  publicarEstado();
  atualizarFocos();
  if (!mainWindow) abrirApp();
}

// Fecha só a moldura secundária quando há várias abertas; na 1ª moldura, cancela a calibração inteira.
// Mantém os índices das molduras abertas sempre contíguos (0..n-1) para coincidir com m.mesa do leitor.
function fecharUmaMira(w) {
  const idx = miras.indexOf(w);
  const abertas = mirasAbertas();
  if (idx > 0 && abertas.length > 1) {
    const restantes = abertas.filter(x => x.w !== w).map(x => areaDaMira(x.w));
    for (let i = 0; i < MAX_MESAS; i++) {
      if (i < restantes.length) posicionarMira(i, restantes[i]);
      else if (janelaViva(miras[i]) && miras[i].isVisible()) miras[i].hide();
    }
    enviarIdentidadesMira();
    atualizarAlvosMira();
    return;
  }
  cancelarMira();
}

function centroArea(a) { return { x: a.x + a.width / 2, y: a.y + a.height / 2 }; }
function pontoDentro(p, a) { return p.x >= a.x && p.x <= a.x + a.width && p.y >= a.y && p.y <= a.y + a.height; }
function areasSobrepoem(a, b) { return pontoDentro(centroArea(a), b) || pontoDentro(centroArea(b), a); }
function areasIguais(a, b, tol = 8) {
  return !!a && !!b
    && Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol
    && Math.abs(a.width - b.width) <= tol && Math.abs(a.height - b.height) <= tol;
}

// Outras mesas na tela além das que já estão na Mira (até MAX_MESAS no total): não sobrepostas, da maior para a menor.
async function outrasMesas(cap, existentes, { soAtual = false } = {}) {
  const vagas = MAX_MESAS - existentes.length;
  if (vagas <= 0) return [];
  const r = await cap.detectar({ soAtual, timeout: 3000 }).catch(() => null);
  if (!r) return [];
  // Mesa menor que a Mira aceita fica de fora antes de normalizar: o normalizar esticaria o recorte até a largura mínima.
  const candidatas = r.todas.filter(a => a.width >= LARGURA_MIN).map(normalizarArea)
    .filter(a => areaValida(a) && !existentes.some(e => areasSobrepoem(a, e)))
    .sort((a, b) => b.width - a.width);
  const escolhidas = [];
  for (const c of candidatas) {
    if (escolhidas.length >= vagas) break;
    if (!escolhidas.some(e => areasSobrepoem(c, e))) escolhidas.push(c);
  }
  return escolhidas;
}

// Recalibração silenciosa em 1 clique (menu da bandeja ou Ctrl+Shift+M): detecta 1 a 4 mesas e
// atualiza o encaixe sem abrir as molduras da Mira. Nunca apaga calibração se nada for encontrado.
async function recalibrarSilencioso() {
  if (fixando || miraVisivel()) return false;
  desativada = false;
  fixando = true;
  let r = null;
  try {
    const cap = garantirCaptura();
    r = await cap.detectar({ timeout: 4000 }).catch(() => null);
  } finally {
    fixando = false;
  }
  if (miraVisivel() || desativada || !r) return false;
  const candidatas = r.todas.filter(a => a.width >= LARGURA_MIN).map(normalizarArea)
    .filter(areaValida)
    .sort((a, b) => b.width - a.width);
  const unicas = [];
  for (const c of candidatas) {
    if (unicas.length >= MAX_MESAS) break;
    if (!unicas.some(e => areasSobrepoem(c, e))) unicas.push(c);
  }
  const lista = ordenarAreas(unicas).slice(0, MAX_MESAS);
  if (!lista.length) return false;
  const mesmoEncaixe = lista.length === areas.length && lista.every((a, i) => areasIguais(a, areas[i]));
  const cap = garantirCaptura();
  if (mesmoEncaixe) {
    // Mesmas mesas no mesmo lugar: força releitura sem zerar o histórico das mãos em andamento.
    await cap.definirAlvos(areas, { reler: true });
    publicarEstado();
    atualizarFocos();
    return true;
  }
  areas = lista;
  salvarCalibracao(areas);
  if (DEBUG) console.log(`[mira] recalibração silenciosa: ${areas.length} mesa(s)`, JSON.stringify(areas));
  leituras = [];
  cap.zerarMao();
  await cap.definirAlvos(areas, { reler: true });
  publicarEstado();
  atualizarFocos();
  return true;
}

// Auto-descoberta não destrutiva: quando há menos de 4 mesas calibradas, verifica periodicamente só o monitor
// das mesas (sem abrir stream no 2º monitor) se uma mesa nova apareceu em espaço livre. Confirma em 2 passagens
// e nunca remove nem zera mesas que estão no meio de uma mão.
const AUTO_DESCOBRIR_MS = 45000;
let timerAutoDescobrir = null;
let timerConfirmarAuto = null;
let autoDescobrindo = false;

function pararAutoDescoberta() {
  if (timerAutoDescobrir) { clearInterval(timerAutoDescobrir); timerAutoDescobrir = null; }
  if (timerConfirmarAuto) { clearTimeout(timerConfirmarAuto); timerConfirmarAuto = null; }
}

async function verificarNovasMesas(confirmando = null) {
  if (saindo || desativada || fixando || miraVisivel() || autoDescobrindo || !captura) return;
  if (!areas.length || areas.length >= MAX_MESAS) return;
  // Nunca dispara varredura de tela cheia no Worker 0 enquanto você está no meio de uma mão ativa:
  // em 3 mesas (areas.length < 4), varrer 1920x1080 a cada 20s atrasava a leitura das mesas 1 e 3.
  const emMaoAgora = leituras.some(l => l && l.estado && (l.estado.estado === 'lendo' || l.estado.estado === 'parcial'));
  if (emMaoAgora) return;
  autoDescobrindo = true;
  const base = areas.slice();
  let novas = [];
  try {
    novas = await outrasMesas(captura, base, { soAtual: true });
  } finally {
    autoDescobrindo = false;
  }
  if (saindo || desativada || fixando || miraVisivel() || !novas.length) return;
  if (areas.length !== base.length || !areas.every((a, i) => a === base[i])) return;

  if (!confirmando) {
    clearTimeout(timerConfirmarAuto);
    timerConfirmarAuto = setTimeout(() => {
      timerConfirmarAuto = null;
      verificarNovasMesas(novas).catch(() => {});
    }, 2500);
    return;
  }

  const firmes = novas.filter(n => confirmando.some(c => areasIguais(n, c, 16)));
  if (!firmes.length) return;
  const ordenadas = ordenarAreas([...areas, ...firmes]).slice(0, MAX_MESAS);
  const indicesPreservados = areas.every((a, i) => ordenadas[i] === a);
  if (indicesPreservados) {
    areas = ordenadas;
    salvarCalibracao(areas);
    if (DEBUG) console.log(`[mira] auto-descoberta: +${firmes.length} mesa(s), total ${areas.length}`);
    await captura.definirAlvos(areas);
    publicarEstado();
    atualizarFocos();
    return;
  }
  // A mesa nova entrou acima/à esquerda das antigas (mudaria índices): só adota se nenhuma mesa estiver em mão ativa.
  const emMaoAtiva = leituras.some(l => l && l.estado && (l.estado.estado === 'lendo' || l.estado.estado === 'parcial'));
  if (emMaoAtiva) return;
  areas = ordenadas;
  salvarCalibracao(areas);
  if (DEBUG) console.log(`[mira] auto-descoberta (reordenada fora de mão): total ${areas.length}`);
  leituras = [];
  captura.zerarMao();
  await captura.definirAlvos(areas, { reler: true });
  publicarEstado();
  atualizarFocos();
}

function iniciarAutoDescoberta() {
  if (timerAutoDescobrir) return;
  timerAutoDescobrir = setInterval(() => {
    verificarNovasMesas().catch(() => {});
  }, AUTO_DESCOBRIR_MS);
}

async function fixarMira() {
  if (!miraVisivel() || fixando) return;
  desativada = false;
  const abertas = mirasAbertas().map(({ w, i }) => ({ i, area: areaDaMira(w), previa: leituraDa(i).ultima }));
  esconderMiras();
  const cap = garantirCaptura();
  let lista = abertas.map(x => x.area);
  if (lista.length === 1) {
    // Se só 1 moldura estava aberta, verifica se existem outras mesas visíveis (até 4) antes de fechar a calibração.
    fixando = true;
    let outras = [];
    try { outras = await outrasMesas(cap, lista); } finally { fixando = false; }
    if (miraVisivel()) return;
    if (outras.length) lista.push(...outras);
  }
  areas = ordenarAreas(lista).slice(0, MAX_MESAS);
  salvarCalibracao(areas);
  if (DEBUG) console.log(`[mira] fixada: ${areas.length} mesa(s)`, JSON.stringify(areas));
  leituras = [];
  cap.zerarMao();
  await cap.definirAlvos(areas, { reler: true });
  for (const item of abertas) {
    const idx = areas.indexOf(item.area);
    if (idx >= 0 && item.previa && item.previa.snap) {
      leituraDa(idx).estado = {
        estado: item.previa.dec ? (item.previa.snap.consistente === false ? 'parcial' : 'lendo') : 'fora',
        resumo: resumir(item.previa.snap)
      };
    }
  }
  publicarEstado();
  atualizarFocos();
  if (!mainWindow) abrirApp();
}

function desativarMira() {
  desativada = true;
  esconderMiras();
  esconderFocos();
  pararCaptura();
  leituras = [];
  publicarEstado();
  if (!mainWindow) abrirApp();
}

function alternarMira() {
  if (miraVisivel()) cancelarMira();
  else abrirMira();
}

async function detectarParaMira() {
  const cap = garantirCaptura();
  const r = await cap.detectar();
  const validas = r ? r.todas.filter(a => a.width >= LARGURA_MIN).map(normalizarArea).filter(areaValida) : [];
  const lista = ordenarAreas(validas.length ? validas : (r && r.rect ? [normalizarArea(r.rect)] : [])).slice(0, MAX_MESAS);
  if (DEBUG) console.log('[mira] detecção:', lista.length ? `${lista.length} mesa(s) ${JSON.stringify(lista)}` : 'mesa não encontrada');
  if (!miraVisivel()) return;
  if (lista.length) {
    for (let i = 0; i < MAX_MESAS; i++) {
      if (i < lista.length) posicionarMira(i, lista[i], { focar: i === 0 });
      else if (janelaViva(miras[i]) && miras[i].isVisible()) miras[i].hide();
    }
  }
  enviarIdentidadesMira();
  if (lista.length) {
    await cap.definirAlvos(mirasAbertas().map(({ w }) => areaDaMira(w)), { reler: true });
  }
  for (const { w } of mirasAbertas()) {
    w.webContents.send('mira:aviso', { tipo: 'detectou', ok: lista.length > 0, mesas: lista.length });
  }
}

// Calibrando, cada moldura aberta recebe a leitura ao vivo da sua própria mesa.
function enviarLeituraMira(i = 0) {
  const w = miras[i];
  if (!janelaViva(w) || w.webContents.isLoading()) return;
  const l = leituraDa(i).ultima;
  w.webContents.send('mira:leitura', l ? { snap: l.snap, dec: l.dec, lido: !!l.snap } : null);
}

const NAIPE = { E: '♠', C: '♥', P: '♣', O: '♦' };
function resumir(snap) {
  const c = (t) => (t.slice(0, -1) === 'T' ? '10' : t.slice(0, -1)) + (NAIPE[t.slice(-1)] || '');
  const partes = [snap.heroi.length ? snap.heroi.map(c).join(' ') : 'fora da mão'];
  if (snap.board.length) partes.push(snap.board.map(c).join(' '));
  if (snap.pote != null) partes.push('Pot ' + snap.pote);
  return partes.join(' · ');
}

function disparoNoApp(evento, json) {
  if (!mainWindow || mainWindow.isDestroyed() || !appCarregado) return;
  mainWindow.webContents
    .executeJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(evento)}, { detail: ${json} }));`)
    .catch(() => { });
}

// Estado de cada mesa para o app (selo MIRA e abas). O de cima é o da mesa 1, para o selo de uma mesa só.
function publicarEstado() {
  const geral = miraVisivel() ? 'calibrando' : desativada ? 'desativada' : !areas.length ? 'sem-area' : null;
  const mesas = areas.map((_, i) => ({ estado: geral || leituraDa(i).estado.estado, resumo: leituraDa(i).estado.resumo }));
  const primeira = mesas[0] || { estado: geral || 'sem-area', resumo: '' };
  disparoNoApp('mira-status', JSON.stringify({ estado: primeira.estado, resumo: primeira.resumo, mesas }));
}

// FCKGTO_DEBUG=1 no ambiente: cada quadro lido aparece no console (tempo e o que foi lido).
const DEBUG = !!process.env.FCKGTO_DEBUG;

function aoLer(m) {
  const i = m.mesa || 0;
  if (DEBUG) console.log(`[leitura${areas.length > 1 ? ' mesa ' + (i + 1) : ''}] ${m.ms} ms · ${m.snap ? resumir(m.snap) + (m.snap.consistente === false ? ' · conta do pote aberta' : '') : 'sem mesa'}`);
  const l = leituraDa(i);
  l.ultima = m;
  // Calibrando: a leitura é prévia, só as molduras da Mira veem. O app recebe depois que a área foi fixada.
  if (miraVisivel()) {
    enviarLeituraMira(i);
    return;
  }
  if (desativada || fixando) return;
  if (m.dec) {
    // Validação dupla de proteção: em 3 ou 4 mesas, HUD de torneio (ICM) é sempre nulo.
    if (areas.length > 2) m.dec.torneioHud = null;
    if (hhTracker) m.dec.ctxHH = hhTracker.contextoParaDecisao(i, m.dec);
    l.estado = { estado: m.snap.consistente === false ? 'parcial' : 'lendo', resumo: resumir(m.snap) };
    const json = JSON.stringify(m.dec);
    if (json !== l.ultimaDec) {
      l.ultimaDec = json;
      disparoNoApp('ui-telemetry-update', json);
    }
  } else if (m.snap) {
    // Mesa à vista, mas sem as suas cartas (antes da distribuição ou você largou): nada a decidir.
    // Limpa `ultimaDec` para que, se o cursor apenas cobriu as cartas por um instante, a releitura idêntica reenvie ao app!
    l.ultimaDec = null;
    l.estado = { estado: 'fora', resumo: resumir(m.snap) };
  } else {
    l.ultimaDec = null;
    l.estado = { estado: 'sem-mesa', resumo: l.estado.resumo };
  }
  publicarEstado();
}

// ------------------------------------------------------------------ janela do fckGTO

// Com dois monitores, o fckGTO abre no que NÃO tem mesa: em tela cheia por cima do replayer ele
// esconderia justamente o que o leitor precisa ver.
function telaDoApp() {
  const telas = screen.getAllDisplays();
  if (areas.length && telas.length > 1) {
    const comMesa = new Set(areas.map(a => screen.getDisplayMatching(normalizarArea(a)).id));
    const livre = telas.find(t => !comMesa.has(t.id) && t.id === screen.getPrimaryDisplay().id) || telas.find(t => !comMesa.has(t.id));
    if (livre) return livre;
  }
  return screen.getPrimaryDisplay();
}

function createWindow() {
  const tela = telaDoApp();
  mainWindow = new BrowserWindow({
    ...tela.bounds,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    fullscreen: true,
    skipTaskbar: true,
    autoHideMenuBar: true,
    title: 'SystemUI',
    backgroundColor: '#050811',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Mantém o motor GTO e os overlays de foco rodando sem throttling mesmo com a janela oculta na bandeja (Ctrl+H).
      backgroundThrottling: false
    }
  });

  mainWindow.on('page-title-updated', (e) => e.preventDefault());

  const sincronizarVisibilidade = () => {
    atualizarFocos();
    atualizarMenuTray();
  };
  mainWindow.on('hide', sincronizarVisibilidade);
  mainWindow.on('show', sincronizarVisibilidade);
  mainWindow.on('minimize', sincronizarVisibilidade);
  mainWindow.on('restore', sincronizarVisibilidade);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    // Depois da carga: apagar GBs de origens antigas disputa o IndexedDB com a leitura/gravação
    // do DB e segurava a primeira abertura (~20 s em vez de ~6 s).
    setTimeout(() => {
      limparOrigensAntigas().catch(err => console.warn('[limpeza] falhou:', err.message));
    }, 30000);
  });
  mainWindow.webContents.on('did-finish-load', () => {
    appCarregado = true;
    // O app abriu depois de a leitura começar: entrega o retrato atual de cada mesa em vez de esperar a mesa mudar.
    for (const l of leituras) if (l.ultimaDec) disparoNoApp('ui-telemetry-update', l.ultimaDec);
    publicarEstado();
  });
  mainWindow.loadURL(`http://localhost:${serverPort}/`);

  mainWindow.on('closed', () => {
    mainWindow = null;
    appCarregado = false;
    // A janela de captura é oculta e mantém o app vivo: fechar o fckGTO tem que encerrar tudo.
    if (!saindo) app.quit();
  });
}

function ocultarParaMesa() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.hide();
  atualizarFocos();
  atualizarMenuTray();
}

function abrirApp() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    atualizarFocos();
    atualizarMenuTray();
    return;
  }
  createWindow();

  mainWindow.webContents.on('console-message', (_e, _level, message) => {
    if (message === '[fckgto:mira:toggle]') alternarMira();
    else if (message === '[fckgto:janela:ocultar]') ocultarParaMesa();
    else if (typeof message === 'string' && message.startsWith('[fckgto:foco]')) {
      try {
        estadoFoco = JSON.parse(message.slice('[fckgto:foco]'.length));
        atualizarFocos();
      } catch (_) { }
    }
  });

  // Sem barra de título, atalhos pra fechar/devtools/fullscreen.
  // before-input-event em vez de globalShortcut: só dispara com a janela em foco,
  // senão Ctrl+Q em qualquer outro app fecharia o MotorPoker por baixo.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const ctrlOrCmd = input.control || input.meta;
    const key = (input.key || '').toLowerCase();
    if (ctrlOrCmd && !input.shift && key === 'q') {
      event.preventDefault();
      saindo = true;
      app.quit();
    } else if (ctrlOrCmd && !input.shift && key === 'h') {
      event.preventDefault();
      ocultarParaMesa();
    } else if (ctrlOrCmd && !input.shift && key === 'm') {
      event.preventDefault();
      alternarMira();
    } else if (ctrlOrCmd && input.shift && key === 'm') {
      event.preventDefault();
      recalibrarSilencioso().catch(err => console.warn('[mira] recalibração silenciosa:', err.message));
    } else if (key === 'f11') {
      event.preventDefault();
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    } else if (ctrlOrCmd && input.shift && key === 'i') {
      event.preventDefault();
      mainWindow.webContents.toggleDevTools();
    }
  });
}

// ------------------------------------------------------------------ bandeja do sistema (System Tray)

const TRAY_ICON_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWUlEQVR42mNgGLQgr6RGIa+kJgKKFUjVeCGvpOb/rAUrwBjEhoopEKMZrhEdQw1SwGfABVyakQy5QJbtBF0BCixCmpEMiaCJAZR5geJApEo0UpyQqJKU6Q4A7coXMAeLqE8AAAAASUVORK5CYII=';

function reenviarContextoHH() {
  if (!hhTracker || desativada || fixando || miraVisivel()) return;
  for (let i = 0; i < leituras.length; i++) {
    const l = leituras[i];
    if (!l || !l.ultima || !l.ultima.dec) continue;
    const novoCtx = hhTracker.contextoParaDecisao(i, l.ultima.dec);
    const antes = JSON.stringify(l.ultima.dec.ctxHH || null);
    const depois = JSON.stringify(novoCtx || null);
    if (antes === depois) continue;
    l.ultima.dec.ctxHH = novoCtx;
    l.ultimaDec = JSON.stringify(l.ultima.dec);
    disparoNoApp('hh-contexto', JSON.stringify({ mesa: i, ctxHH: novoCtx }));
  }
}

async function escolherPastaHH() {
  const atual = hhTracker ? hhTracker.pasta : lerPastaHH();
  const res = await dialog.showOpenDialog(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
    title: 'Selecionar pasta HH (MAOS / NOTAS / TORNEIOS)',
    defaultPath: fs.existsSync(atual) ? atual : undefined,
    properties: ['openDirectory']
  });
  if (res.canceled || !res.filePaths || !res.filePaths[0]) return;
  const pasta = res.filePaths[0];
  salvarPastaHH(pasta);
  if (hhTracker) hhTracker.definirPasta(pasta);
  atualizarMenuTray();
}

function alternarJanelaTray() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    abrirApp();
    return;
  }
  if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
    ocultarParaMesa();
  } else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    atualizarFocos();
    atualizarMenuTray();
  }
}

function atualizarMenuTray() {
  if (!tray || tray.isDestroyed()) return;
  const pastaAtual = hhTracker ? hhTracker.pasta : lerPastaHH();
  const emModoMesa = painelOculto();
  const menu = Menu.buildFromTemplate([
    { label: 'Mostrar / Ocultar', click: alternarJanelaTray },
    {
      label: 'Modo Somente Mesa (Minimizar · Ctrl+H)',
      type: 'checkbox',
      checked: emModoMesa,
      click: () => alternarJanelaTray()
    },
    {
      label: 'Destacar na Mesa c/ Painel Aberto (1 Mesa)',
      type: 'checkbox',
      checked: focoUmaMesaComPainel,
      click: (item) => {
        focoUmaMesaComPainel = !!item.checked;
        atualizarFocos();
        atualizarMenuTray();
      }
    },
    { type: 'separator' },
    { label: 'Calibrar Área (Ctrl+M)', click: () => alternarMira() },
    { label: 'Recalibrar Mesas (Ctrl+Shift+M)', click: () => recalibrarSilencioso().catch(err => console.warn('[mira] recalibração silenciosa:', err.message)) },
    { label: `Pasta HH (${pastaAtual})...`, click: () => escolherPastaHH().catch(() => {}) },
    { type: 'separator' },
    {
      label: 'Sair',
      click: () => {
        saindo = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

function criarTray() {
  if (tray && !tray.isDestroyed()) return tray;
  const icone = nativeImage.createFromDataURL(TRAY_ICON_DATA_URL);
  tray = new Tray(icone);
  tray.setToolTip('System Telemetry');
  atualizarMenuTray();
  tray.on('click', alternarJanelaTray);
  return tray;
}

// ------------------------------------------------------------------ IPC da Mira

function registrarIpcMira() {
  const alvoMira = (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    return (w && miras.includes(w) && janelaViva(w) && w.isVisible()) ? w : null;
  };

  ipcMain.on('mira:mover', (e, { dx, dy }) => {
    const w = alvoMira(e);
    if (!w) return;
    const b = w.getBounds();
    w.setBounds({ ...b, x: b.x + dx, y: b.y + dy });
  });

  const partidas = new WeakMap();
  ipcMain.on('mira:redimensionar', (e, { canto, fase, dx, dy }) => {
    const w = alvoMira(e);
    if (!w) return;
    if (fase === 'inicio') { partidas.set(w, areaDaMira(w)); if (captura) captura.pausar(60000); return; }
    if (fase === 'fim') { partidas.delete(w); if (captura) captura.pausar(300); return; }
    const partida = partidas.get(w);
    if (!partida) return;
    // Canto puxado para fora cresce; a maior das duas direções manda (arrastar na vertical também vale).
    const porX = canto.includes('e') ? dx : -dx;
    const porY = (canto.includes('s') ? dy : -dy) / PROPORCAO;
    const dw = Math.abs(porX) >= Math.abs(porY) ? porX : porY;
    const width = Math.max(LARGURA_MIN, Math.round(partida.width + dw));
    const height = Math.round(width * PROPORCAO);
    const x = canto.includes('w') ? partida.x + (partida.width - width) : partida.x;
    const y = canto.includes('n') ? partida.y + (partida.height - height) : partida.y;
    w.setBounds(boundsDaMira({ x, y, width, height }));
  });

  ipcMain.on('mira:escalar', (e, { passo }) => {
    const w = alvoMira(e);
    if (!w) return;
    const a = areaDaMira(w);
    const width = Math.max(LARGURA_MIN, a.width + passo);
    const height = Math.round(width * PROPORCAO);
    w.setBounds(boundsDaMira({
      x: Math.round(a.x - (width - a.width) / 2),
      y: Math.round(a.y - (height - a.height) / 2),
      width, height
    }));
  });

  ipcMain.on('mira:detectar', () => { detectarParaMira().catch(err => console.warn('[mira] detecção:', err.message)); });
  ipcMain.on('mira:fixar', () => { fixarMira().catch(err => console.warn('[mira] fixar:', err.message)); });
  ipcMain.on('mira:cancelar', cancelarMira);
  ipcMain.on('mira:fechar-esta', (e) => { fecharUmaMira(alvoMira(e)); });
  ipcMain.on('mira:desativar', desativarMira);
}

// ------------------------------------------------------------------ ciclo de vida

// Uma instância só: a segunda disputaria a porta fixa e cairia numa origem descartável.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const aberta = mirasAbertas()[0];
    if (aberta) { aberta.w.focus(); return; }
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    try {
      Menu.setApplicationMenu(null);
      serverPort = await subirServidor();

      garantirCaptura();
      hhTracker = new HHTracker({ pasta: lerPastaHH() });
      hhTracker.on('atualizado', () => reenviarContextoHH());
      hhTracker.iniciar();
      registrarIpcMira();
      criarTray();
      iniciarAutoDescoberta();

      // Já calibrado: abre direto no app e lê em segundo plano (até 4 mesas). Primeira vez: Mira
      // primeiro, procurando as mesas sozinha; o app abre quando as áreas são fixadas.
      areas = lerCalibracao();
      if (areas.length) {
        await captura.definirAlvos(areas);
        abrirApp();
        atualizarFocos();
        if (areas.length < MAX_MESAS) {
          const qtdInicial = areas.length;
          outrasMesas(captura, areas).then(async (outras) => {
            if (!outras.length || areas.length !== qtdInicial || miraVisivel() || desativada || fixando) return;
            areas = ordenarAreas([...areas, ...outras]).slice(0, MAX_MESAS);
            salvarCalibracao(areas);
            await captura.definirAlvos(areas);
            publicarEstado();
            atualizarFocos();
          }).catch(() => {});
        }
      } else {
        await abrirMira({ detectar: true });
      }
    } catch (err) {
      console.error('Erro ao iniciar:', err);
      app.quit();
    }
  });

  app.on('before-quit', () => { saindo = true; });
  app.on('will-quit', () => {
    pararAutoDescoberta();
    if (hhTracker) { hhTracker.parar(); hhTracker = null; }
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
    destruirFocos();
    for (let i = 0; i < miras.length; i++) {
      if (janelaViva(miras[i])) miras[i].destroy();
      miras[i] = null;
    }
    pararCaptura();
    if (servidor) servidor.kill();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}