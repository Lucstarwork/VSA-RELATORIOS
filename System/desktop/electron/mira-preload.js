// Ponte da Mira: a página não tem Node, só estas chamadas para o processo principal.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mira', {
    mover: (dx, dy) => ipcRenderer.send('mira:mover', { dx, dy }),
    // fase: 'inicio' guarda o retângulo de partida no main; 'mover' manda o deslocamento desde o início.
    redimensionar: (canto, fase, dx = 0, dy = 0) => ipcRenderer.send('mira:redimensionar', { canto, fase, dx, dy }),
    escalar: (passo) => ipcRenderer.send('mira:escalar', { passo }),
    detectar: () => ipcRenderer.send('mira:detectar'),
    fixar: () => ipcRenderer.send('mira:fixar'),
    cancelar: () => ipcRenderer.send('mira:cancelar'),
    fecharEsta: () => ipcRenderer.send('mira:fechar-esta'),
    desativar: () => ipcRenderer.send('mira:desativar'),
    aoLayout: (cb) => ipcRenderer.on('mira:layout', (_e, d) => cb(d)),
    aoLeitura: (cb) => ipcRenderer.on('mira:leitura', (_e, d) => cb(d)),
    aoAviso: (cb) => ipcRenderer.on('mira:aviso', (_e, d) => cb(d)),
    aoIdentidade: (cb) => ipcRenderer.on('mira:identidade', (_e, d) => cb(d))
});
