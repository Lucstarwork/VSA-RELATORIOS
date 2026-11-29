// Processo do leitor (utilityProcess). Tudo que custa CPU mora aqui: redimensionar o quadro, varrer
// pixels, OCR e a detecção do feltro. O processo principal do Electron não toca em pixel — é ele que
// entrega mouse, teclado e o arraste das janelas, e não pode engasgar.
//
// Os quadros chegam por um MessagePort direto da janela de captura (olho.html), sem passar pelo main.
// Porta do olho -> aqui:
//   { tipo: 'quadro',   mesa, largura, altura, rgba }                 responde { tipo: 'feito', mesa } na porta
//   { tipo: 'detectar', pedido, tela, largura, altura, rgba }          responde ao main { tipo: 'mesa' }
// Main -> aqui (parentPort):
//   { tipo: 'porta' } + ports[0]    liga a porta do olho
//   { tipo: 'zerar' }               recalibrou: começa a mão do zero (em todas as mesas)
// Aqui -> main: { tipo: 'pronto' } | { tipo: 'leitura', mesa, snap, dec, ms } | { tipo: 'mesa', ... } | { tipo: 'erro', msg }
//
// Duas mesas (dois estudos lado a lado): o leitor e o cache de OCR são um só; o estado da mão é um por mesa, porque
// ele depende da sequência dos quadros daquela mesa.

const { LeitorMesa, quadroDePixels } = require('./leitor-mesa');
const { EstadoMao } = require('./estado-mao');
const { detectarMesas } = require('./detectar-mesa');
const { ValidadorHudTorneio, MAX_MESAS_HUD } = require('./hud-torneio');

const leitor = new LeitorMesa({ cacheDir: process.env.FCKGTO_TESSDATA || undefined });
const estados = new Map();
const huds = new Map();
const main = process.parentPort;
let olho = null;

function estadoDa(mesa) {
    if (!estados.has(mesa)) estados.set(mesa, new EstadoMao());
    return estados.get(mesa);
}

function hudDa(mesa) {
    if (!huds.has(mesa)) huds.set(mesa, new ValidadorHudTorneio());
    return huds.get(mesa);
}

function comoBuffer(v) {
    if (Buffer.isBuffer(v)) return v;
    if (v instanceof ArrayBuffer) return Buffer.from(v);
    return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
}

async function tratar(m) {
    if (!m || !m.tipo) return;
    if (m.tipo === 'quadro') {
        const t0 = Date.now();
        const mesa = m.mesa || 0;
        try {
            const rgb = await quadroDePixels(comoBuffer(m.rgba), m.largura, m.altura, 'rgba');
            const snap = await leitor.ler(rgb);
            if (snap) snap.assentado = m.assentado !== false;
            const dec = snap ? estadoDa(mesa).atualizar(snap) : null;
            const nMesas = m.nMesas || 1;
            const valHud = hudDa(mesa);
            if (nMesas > MAX_MESAS_HUD) {
                // Regra rígida: em 3 ou 4 mesas, HUD de torneio (ICM) é desligado e zerado.
                valHud.zerar();
            } else if (m.hud && m.hud.rgba) {
                try {
                    const lido = await leitor.lerHudTorneio(comoBuffer(m.hud.rgba), m.hud.largura, m.hud.altura);
                    valHud.atualizar(lido);
                } catch (_) { }
            }
            if (dec) {
                dec.mesa = mesa;
                dec.nMesas = nMesas;
                dec.torneioHud = nMesas <= MAX_MESAS_HUD ? valHud.snapshot() : null;
                // Stacks de cada assento ocupado com posição mapeada (para cobertura PKO e ICM exato na FT).
                if (snap && snap.assentos) {
                    dec.stacksAssentos = snap.assentos
                        .filter(a => a.ocupado)
                        .map(a => ({
                            assento: a.id,
                            pos: dec.posicoes ? (dec.posicoes[a.id] || null) : null,
                            stack: a.stack != null ? Math.round((a.stack + (a.aposta || 0)) * 100) / 100 : null,
                            aposta: a.aposta || 0,
                            naMao: !!a.naMao,
                            heroi: a.id === 0
                        }));
                }
            }
            main.postMessage({ tipo: 'leitura', mesa, snap, dec, ms: Date.now() - t0 });
        } finally {
            // O olho só manda o próximo quadro depois deste: nunca empilha trabalho velho aqui.
            if (olho) olho.postMessage({ tipo: 'feito', mesa });
        }
    } else if (m.tipo === 'detectar') {
        const rects = detectarMesas(comoBuffer(m.rgba), m.largura, m.altura, 'rgba').map(x => x.rect);
        main.postMessage({ tipo: 'mesa', pedido: m.pedido, tela: m.tela, largura: m.largura, altura: m.altura, rect: rects[0] || null, rects });
    } else if (m.tipo === 'zerar') {
        for (const e of estados.values()) e.zerar();
        for (const h of huds.values()) h.zerar();
    }
}

// Uma mensagem por vez, na ordem: o estado da mão depende da sequência dos quadros.
let fila = Promise.resolve();
function enfileirar(m) {
    fila = fila.then(() => tratar(m)).catch((err) => {
        main.postMessage({ tipo: 'erro', msg: String((err && err.message) || err) });
    });
}

// Mantém o event loop do utilityProcess vivo no Electron 33: process.parentPort e MessagePort não seguram
// handle ativo no libuv depois que a Promise do leitor.iniciar() resolve, o que fazia o processo sair com código 0.
setInterval(() => {}, 1 << 30);

main.on('message', (ev) => {
    const m = ev.data;
    if (m && m.tipo === 'porta' && ev.ports && ev.ports[0]) {
        if (olho) olho.close();
        olho = ev.ports[0];
        olho.on('message', (e) => enfileirar(e.data));
        olho.start();
        return;
    }
    enfileirar(m);
});

leitor.iniciar()
    .then(() => main.postMessage({ tipo: 'pronto' }))
    .catch((err) => main.postMessage({ tipo: 'erro', msg: 'OCR não iniciou: ' + String((err && err.message) || err) }));
