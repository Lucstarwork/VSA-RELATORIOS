// ====================================================================================================
// [BARREIRA — NÃO MODIFICAR ESTE ARQUIVO SEM REMEDIR TODOS OS 47 PRINTS DE TESTE]
// Perfil de layout da mesa 8-max do PokerStars (replayer), no quadro canônico 1380x710.
// Todas as coordenadas abaixo (ASSENTOS, HEROI_CARTAS, BOARD, POTE_TOTAL, POTE_CENTRO, FELTRO_PONTOS e
// zonas de exclusão) foram medidas pixel a pixel e validadas contra os 47 prints reais em
// tests/fixtures/captura/ (incluindo mesas reduzidas a 50% lado a lado). Não altere coordenadas,
// tamanhos de caixa nem pontos de amostragem.
// ====================================================================================================

const LARGURA = 1380;
const ALTURA = 710;

// Assentos em ordem HORÁRIA a partir do herói: 0 herói (embaixo, no centro), 1 baixo-esq, 2 esq, 3 cima-esq,
// 4 topo, 5 cima-dir, 6 dir, 7 baixo-dir. Campos:
//   placa      caixa do nome + stack (exclusão de OCR e guia da Mira)
//   stack      caixa só da linha do stack (OCR; tem que pegar a vírgula inteira)
//   cartas     centro dos dois versos de carta do vilão (null no herói, que lê as cartas abertas)
//   cartasZona caixa dos versos e das cartas abertas no showdown (exclusão de OCR e do dealer)
//   aposta     { x, y, lado }: borda fixa das fichas da cadeira e o lado em que o rótulo "N BB" cresce.
//              Nas cadeiras da esquerda (e no herói) as fichas ficam à esquerda do rótulo; nas da direita é o
//              espelho. O rótulo anda conforme o número de pilhas de fichas.
//   dealer     centro do botão quando esta cadeira é o dealer. O das cadeiras 3 e 6 nunca apareceu nos
//              prints: é o espelho das cadeiras 5 e 2.
const ASSENTOS = [
    { id: 0, nome: 'herói', placa: { x: 551, y: 610, w: 278, h: 82 }, stack: { x: 640, y: 648, w: 190, h: 40 }, cartas: null, aposta: { x: 597, y: 509, lado: 'dir' }, dealer: [561, 546] },
    { id: 1, nome: 'baixo-esq', placa: { x: 157, y: 521, w: 278, h: 84 }, stack: { x: 160, y: 565, w: 190, h: 33 }, cartas: [[251, 500], [338, 500]], cartasZona: { x: 200, y: 445, w: 190, h: 77 }, aposta: { x: 392, y: 466, lado: 'dir' }, dealer: [435, 512] },
    { id: 2, nome: 'esq', placa: { x: 36, y: 305, w: 278, h: 84 }, stack: { x: 40, y: 350, w: 190, h: 33 }, cartas: [[130, 285], [218, 285]], cartasZona: { x: 80, y: 230, w: 190, h: 77 }, aposta: { x: 314, y: 402, lado: 'dir' }, dealer: [305, 287] },
    { id: 3, nome: 'cima-esq', placa: { x: 157, y: 114, w: 278, h: 85 }, stack: { x: 160, y: 160, w: 190, h: 33 }, cartas: [[250, 96], [338, 96]], cartasZona: { x: 200, y: 42, w: 190, h: 76 }, aposta: { x: 418, y: 225, lado: 'dir' }, dealer: [343, 250], rotuloEmbaixo: true },
    { id: 4, nome: 'topo', placa: { x: 553, y: 48, w: 278, h: 84 }, stack: { x: 560, y: 96, w: 180, h: 32 }, cartas: [[647, 30], [734, 30]], cartasZona: { x: 595, y: 0, w: 200, h: 52 }, aposta: { x: 722, y: 163, lado: 'dir' }, dealer: [751, 194], rotuloEmbaixo: true },
    { id: 5, nome: 'cima-dir', placa: { x: 949, y: 114, w: 278, h: 85 }, stack: { x: 1040, y: 160, w: 190, h: 33 }, cartas: [[1043, 94], [1131, 94]], cartasZona: { x: 995, y: 40, w: 190, h: 76 }, aposta: { x: 1020, y: 220, lado: 'esq' }, dealer: [1038, 250], rotuloEmbaixo: true },
    { id: 6, nome: 'dir', placa: { x: 1068, y: 305, w: 278, h: 84 }, stack: { x: 1160, y: 350, w: 185, h: 33 }, cartas: [[1163, 285], [1251, 285]], cartasZona: { x: 1115, y: 230, w: 190, h: 77 }, aposta: { x: 1069, y: 402, lado: 'esq' }, dealer: [1076, 287] },
    { id: 7, nome: 'baixo-dir', placa: { x: 949, y: 521, w: 278, h: 84 }, stack: { x: 1040, y: 565, w: 190, h: 33 }, cartas: [[1043, 500], [1131, 500]], cartasZona: { x: 995, y: 445, w: 190, h: 77 }, aposta: { x: 960, y: 466, lado: 'esq' }, dealer: [940, 504] }
];

// Cartas do herói
const HEROI_CARTAS = [
    { simbolo: { x: 607, y: 540, w: 44, h: 40 }, cor: [623, 593], fundo: [664, 572] },
    { simbolo: { x: 695, y: 540, w: 44, h: 40 }, cor: [711, 593], fundo: [752, 572] }
];

// Board (Flop, Turn, River centralizados na mesa)
const BOARD = [461, 554, 648, 741, 835].map(bx => ({
    simbolo: { x: bx + 8, y: 312, w: 72, h: 68 },
    cor: [bx + 21, 292],
    fundo: [bx + 62, 287],
    presenca: [bx + 62, 287]
}));

// "Pote: 13,4 BB" mede 127 px (x 627..753): a caixa precisa de folga dos dois lados.
const POTE_TOTAL = { x: 600, y: 232, w: 180, h: 32 };
const POTE_CENTRO = { x: 635, y: 418, w: 115, h: 35 };
const HEROI_STACK = ASSENTOS[0].stack;

const FELTRO = { x: 220, y: 145, w: 940, h: 420 };
const ZONA_CARTAS_HEROI = { x: 600, y: 532, w: 185, h: 78 };
const ZONA_BOARD = { x: 456, y: 262, w: 472, h: 128 };
const PLACAS = ASSENTOS.map(a => a.placa);
const ZONAS_CARTAS = ASSENTOS.filter(a => a.cartasZona).map(a => a.cartasZona);
const EXCLUSOES_ROTULO = [
    ZONA_CARTAS_HEROI,
    ZONA_BOARD,
    { x: 600, y: 232, w: 180, h: 35 },
    { x: 635, y: 418, w: 115, h: 35 },
    ...PLACAS,
    ...ZONAS_CARTAS
];

const FELTRO_PONTOS = [25, 65, 115, 155, 205, 245, 295, 335].map(g => {
    const a = g * Math.PI / 180;
    return [Math.round(690.5 + 0.58 * 458.5 * Math.cos(a)), Math.round(368.15 + 0.58 * 210.55 * Math.sin(a))];
});

const BUSCA_DEALER = { x: 180, y: 140, w: 1020, h: 440 };
const EXCLUSOES_DEALER = [ZONA_CARTAS_HEROI, ZONA_BOARD, ...PLACAS, ...ZONAS_CARTAS];

function guias() {
    const r = (q) => ({ x: q.x, y: q.y, w: q.w, h: q.h });
    return {
        largura: LARGURA,
        altura: ALTURA,
        itens: [
            { tipo: 'cartas', rotulo: 'Mão', x: 604, y: 537, w: 174, h: 71 },
            { tipo: 'board', rotulo: 'Board', x: 461, y: 265, w: 460, h: 121 },
            { tipo: 'pote', rotulo: 'Pot', x: 625, y: 237, w: 145, h: 26 },
            ...ASSENTOS.map(a => ({ tipo: 'assento', assento: a.id, rotulo: a.id === 0 ? 'Você' : '', rotuloEmbaixo: a.id === 0 || !!a.rotuloEmbaixo, ...r(a.placa) }))
        ]
    };
}

module.exports = {
    nome: 'PokerStars 8-max',
    LARGURA, ALTURA,
    ASSENTOS, HEROI_CARTAS, BOARD,
    POTE_TOTAL, POTE_CENTRO, HEROI_STACK,
    FELTRO, FELTRO_PONTOS, ZONA_CARTAS_HEROI, ZONA_BOARD, EXCLUSOES_ROTULO,
    BUSCA_DEALER, EXCLUSOES_DEALER,
    guias
};
