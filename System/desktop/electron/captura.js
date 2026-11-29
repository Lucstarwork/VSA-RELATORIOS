// Captura da mesa, lado do processo principal. Monta as peças e sai do caminho:
//   - olho.html: janela oculta com o stream contínuo da tela (recorta e manda só quadro novo);
//   - leitor/processo.js: utilityProcess(es) com OCR, leitura da mesa e estado da mão.
// Com 1 a 4 mesas sobe 1 worker dedicado por mesa (M1->W0, M2->W1, M3->W2, M4->W3),
// garantindo isolamento 1:1 sem fila cruzada mesmo com ação simultânea nas 4 telas.
// Os processos conversam por MessagePorts diretos: quadro nenhum passa pelo main. O main só recebe
// a decisão pronta (alguns KB) e repassa para as janelas.

const { BrowserWindow, MessageChannelMain, desktopCapturer, ipcMain, screen, utilityProcess } = require('electron');
const path = require('path');
const { EventEmitter } = require('events');

const MAX_WORKERS = 4;

function arredondar(r) {
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
}

class Captura extends EventEmitter {
    constructor({ tessdata }) {
        super();
        this.tessdata = tessdata;
        this.workers = new Map();  // wId -> { proc, reinicios }
        this.olho = null;
        this.olhoPronto = false;
        this.rects = [];           // áreas lidas (DIP da tela), uma por mesa, na ordem das mesas
        this.alvos = null;         // o que o olho recebeu: [{ mesa, worker, fonteId, tela, rect }]
        this.seqAlvos = 0;
        this.parando = false;
        this.seq = 0;
        this.pedidos = new Map();
        this._fontes = null;
        this._ouvintes = [];
        this.ligado = new Promise((ok) => { this._ligou = ok; });
    }

    _ouvir(emissor, evento, fn) {
        emissor.on(evento, fn);
        this._ouvintes.push([emissor, evento, fn]);
    }

    iniciar() {
        this.garantirWorker(0);

        this.olho = new BrowserWindow({
            show: false,
            width: 320,
            height: 200,
            skipTaskbar: true,
            focusable: false,
            title: 'System Capture',
            webPreferences: {
                // Página interna, só arquivo local: precisa do ipcRenderer cru para receber os MessagePorts.
                nodeIntegration: true,
                contextIsolation: false,
                // Oculta e mesmo assim tem que rodar no ritmo normal (senão o timer cai para 1 Hz).
                backgroundThrottling: false
            }
        });
        this.olho.loadFile(path.join(__dirname, 'olho.html'));
        this.olho.webContents.once('did-finish-load', () => {
            this.olhoPronto = true;
            for (const wId of this.workers.keys()) this.ligarWorker(wId);
            if (this.alvos) this.olho.webContents.send('alvos', this.alvos.map(a => ({ ...a, reler: true })));
            this._ligou();
        });

        this._ouvir(ipcMain, 'captura:erro', (_e, msg) => this.emit('aviso', 'captura: ' + msg));
        this._ouvir(ipcMain, 'captura:quadro', () => this.emit('quadro'));
        this._ouvir(ipcMain, 'captura:detectar-falhou', (_e, r) => this.responderPedido({ pedido: r.pedido, tela: r.tela, rect: null }));

        // Monitor plugado/tirado ou resolução trocada: os ids das telas mudam.
        const trocouTela = () => { this._fontes = null; if (this.rects.length) this.definirAlvos(this.rects, { reler: true }); };
        this._ouvir(screen, 'display-added', trocouTela);
        this._ouvir(screen, 'display-removed', trocouTela);
        this._ouvir(screen, 'display-metrics-changed', trocouTela);
    }

    garantirWorker(wId) {
        if (this.parando || wId < 0 || wId >= MAX_WORKERS) return null;
        let w = this.workers.get(wId);
        if (w && w.proc) return w;
        const reinicios = w ? w.reinicios : 0;
        const proc = utilityProcess.fork(path.join(__dirname, 'leitor', 'processo.js'), [], {
            env: { ...process.env, FCKGTO_TESSDATA: this.tessdata },
            serviceName: 'Telemetry Worker ' + (wId + 1)
        });
        w = { proc, reinicios };
        this.workers.set(wId, w);
        proc.on('message', (m) => this.doLeitor(wId, m));
        proc.on('exit', (code) => {
            if (this.parando) return;
            w.proc = null;
            this.emit('aviso', `leitor #${wId + 1} encerrou (código ${code})`);
            // Caiu no meio do uso: sobe de novo e religa a porta. Teto de 3 para não entrar em laço.
            if (w.reinicios++ < 3) {
                setTimeout(() => {
                    if (this.parando) return;
                    this.garantirWorker(wId);
                    if (this.olhoPronto && this.olho && !this.olho.isDestroyed()) {
                        this.ligarWorker(wId);
                        if (this.alvos) this.olho.webContents.send('alvos', this.alvos.map(a => ({ ...a, reler: a.worker === wId })));
                    }
                }, 1000);
            }
        });
        if (this.olhoPronto && this.olho && !this.olho.isDestroyed()) this.ligarWorker(wId);
        return w;
    }

    ligarWorker(wId) {
        const w = this.workers.get(wId);
        if (!w || !w.proc || !this.olho || this.olho.isDestroyed()) return;
        const { port1, port2 } = new MessageChannelMain();
        w.proc.postMessage({ tipo: 'porta' }, [port1]);
        this.olho.webContents.postMessage('porta', { worker: wId }, [port2]);
    }

    doLeitor(wId, m) {
        if (!m) return;
        if (m.tipo === 'leitura') this.emit('leitura', m);
        else if (m.tipo === 'mesa') this.responderPedido(m);
        else if (m.tipo === 'pronto') {
            const w = this.workers.get(wId);
            if (w) w.reinicios = 0;
            if (wId === 0) this.emit('pronto');
        } else if (m.tipo === 'erro') this.emit('aviso', `leitor #${wId + 1}: ` + m.msg);
    }

    async fontes() {
        if (!this._fontes) {
            // Sem miniatura: só a lista de telas com os ids do stream (barato; a miniatura é o caro).
            this._fontes = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
        }
        return this._fontes;
    }

    // No Windows (Electron 33 / WGC), desktopCapturer.getSources devolve display_id: "" nas fontes de tela,
    // na mesma ordem de screen.getAllDisplays() (screen:0:0 = telas[0], screen:1:0 = telas[1]).
    _fonteDaTela(tela, todasTelas, fontes) {
        const porId = fontes.find(f => f.display_id && String(f.display_id) === String(tela.id));
        if (porId) return porId;
        const idx = todasTelas.findIndex(d => d.id === tela.id);
        return (idx >= 0 ? fontes[idx] : null) || fontes[0] || null;
    }

    // rect em coordenadas de tela (DIP), do jeito que o Electron dá os bounds das janelas. Uma mesa só (a da Mira).
    definirRetangulo(rect, opts) {
        return this.definirAlvos(rect ? [rect] : [], opts);
    }

    // Uma área por mesa, na ordem das mesas (mesa 0 = a primeira). Lista vazia para a leitura.
    // Com 2+ mesas, sobe o 2º worker em paralelo (M1/M3 no worker 0, M2/M4 no worker 1).
    async definirAlvos(rects, { reler = false } = {}) {
        this.rects = (rects || []).filter(Boolean).map(r => ({ ...r }));
        const seq = ++this.seqAlvos;
        await this.ligado;
        if (this.parando || !this.olho || this.olho.isDestroyed()) return;
        const nWorkers = Math.max(1, Math.min(MAX_WORKERS, this.rects.length));
        for (let wId = 0; wId < nWorkers; wId++) this.garantirWorker(wId);
        const todasTelas = screen.getAllDisplays();
        const fontes = this.rects.length ? await this.fontes() : [];
        // Outra lista chegou enquanto esta esperava as fontes: ela é a que vale.
        if (seq !== this.seqAlvos || this.parando || !this.olho || this.olho.isDestroyed()) return;
        const alvos = [];
        this.rects.forEach((rect, mesa) => {
            const tela = screen.getDisplayMatching(arredondar(rect));
            const fonte = this._fonteDaTela(tela, todasTelas, fontes);
            if (fonte) alvos.push({ mesa, worker: nWorkers > 1 ? (mesa % nWorkers) : 0, fonteId: fonte.id, tela: tela.bounds, rect: { ...rect } });
        });
        this.alvos = alvos;
        this.olho.webContents.send('alvos', alvos.map(a => ({ ...a, reler })));
    }

    pausar(ms) {
        if (this.olho && !this.olho.isDestroyed()) this.olho.webContents.send('pausar', ms);
    }

    reler() {
        if (this.olho && !this.olho.isDestroyed()) this.olho.webContents.send('reler');
    }

    zerarMao() {
        for (const w of this.workers.values()) if (w.proc) w.proc.postMessage({ tipo: 'zerar' });
    }

    // Acha a mesa em todas as telas (ou só na do alvo atual). Devolve { rect, todas } (todas da esquerda para a
    // direita) ou null. Com 2+ mesas na tela, a escolhida (rect):
    //  - se alternarDe já está encaixado numa delas, é a próxima mesa (clicar "Detectar mesa" de novo troca de mesa);
    //  - se pertoDe foi dado, é a mesa mais próxima de onde a Mira está;
    //  - senão, a maior.
    async detectar({ soAtual = false, pertoDe = null, alternarDe = null, timeout = 8000 } = {}) {
        await this.ligado;
        const fontes = await this.fontes();
        if (this.parando || !this.olho || this.olho.isDestroyed()) return null;
        const todasTelas = screen.getAllDisplays();
        let telas = todasTelas
            .map(d => ({ d, f: this._fonteDaTela(d, todasTelas, fontes) }))
            .filter(t => t.f);
        if (soAtual && this.rects.length) {
            const atual = screen.getDisplayMatching(arredondar(this.rects[0]));
            telas = telas.filter(t => t.d.id === atual.id);
        }
        if (!telas.length) return null;

        const pedido = ++this.seq;
        return new Promise((resolver) => {
            const respostas = [];
            const fim = () => {
                const todas = [];
                for (const r of respostas) {
                    const lista = Array.isArray(r.rects) ? r.rects : (r.rect ? [r.rect] : []);
                    if (!lista.length) continue;
                    const t = telas.find(x => String(x.d.id) === String(r.tela));
                    if (!t) continue;
                    // Quadro do stream vem em pixel físico; os bounds da tela, em DIP.
                    const kx = r.largura / t.d.bounds.width, ky = r.altura / t.d.bounds.height;
                    for (const rc of lista) {
                        todas.push({
                            x: t.d.bounds.x + rc.x / kx,
                            y: t.d.bounds.y + rc.y / ky,
                            width: rc.width / kx,
                            height: rc.height / ky
                        });
                    }
                }
                if (!todas.length) { resolver(null); return; }
                todas.sort((a, b) => (a.x - b.x) || (a.y - b.y));
                const escolher = () => {
                    const dist = (a, b) => Math.hypot((a.x + a.width / 2) - (b.x + b.width / 2), (a.y + a.height / 2) - (b.y + b.height / 2));
                    if (alternarDe && todas.length > 1) {
                        const idx = todas.findIndex(m => dist(m, alternarDe) <= 30 && Math.abs(m.width - alternarDe.width) <= 30);
                        if (idx >= 0) return todas[(idx + 1) % todas.length];
                    }
                    if (pertoDe) return todas.slice().sort((a, b) => dist(a, pertoDe) - dist(b, pertoDe))[0];
                    return todas.slice().sort((a, b) => b.width - a.width)[0];
                };
                resolver({ rect: escolher(), todas });
            };
            const timer = setTimeout(() => { if (this.pedidos.delete(pedido)) fim(); }, timeout);
            this.pedidos.set(pedido, { n: telas.length, respostas, fim: () => { clearTimeout(timer); fim(); } });
            this.olho.webContents.send('detectar', {
                pedido,
                telas: telas.map(t => ({ fonteId: t.f.id, displayId: t.d.id }))
            });
        });
    }

    responderPedido(r) {
        const p = this.pedidos.get(r.pedido);
        if (!p) return;
        p.respostas.push(r);
        if (p.respostas.length >= p.n) {
            this.pedidos.delete(r.pedido);
            p.fim();
        }
    }

    parar() {
        this.parando = true;
        for (const [emissor, evento, fn] of (this._ouvintes || [])) emissor.removeListener(evento, fn);
        this._ouvintes = [];
        for (const p of this.pedidos.values()) p.fim();
        this.pedidos.clear();
        for (const w of this.workers.values()) if (w.proc) w.proc.kill();
        this.workers.clear();
        if (this.olho && !this.olho.isDestroyed()) { this.olho.destroy(); this.olho = null; }
    }
}

module.exports = { Captura };
