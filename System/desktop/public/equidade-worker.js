// desktop/public/equidade-worker.js
// Worker da equity: a conta do Radar de Range pós-flop (RadarPos.calcularPos) e a equity multiway do pré-flop
// (RadarPos.calcularPre), fora da thread que desenha a tela. O index.html fala com ele pelo EquidadeMotor.
//
// Só a consulta mais nova importa: cada mensagem nova vira a "última", e a conta anterior para no próximo
// bloco do showdownLoop (ele cede a vez entre blocos, e é aí que o onmessage da nova chega). Resposta de
// consulta velha não sai.
//
// Mensagens: { tipo: 'CALIBRACAO', tab, modelo } (a tabela ESTRATEGIA_POS e o modelo do range aprendido no banco, a
//            cada carga do DB; a tabela-base de range-base.js entra junto sozinha);
//            { tipo: 'POS' | 'PRE', id, entrada } -> { id, res }.

importScripts('mao-board.js', 'range-base.js', 'range-modelo.js', 'range-postflop.js', 'showdown.js', 'radar-pos.js');

let ultimo = 0;

// Aquece o JIT (rótulo de mão, showdown, leitura do radar) com uma mão pequena assim que o worker sobe: a primeira
// conta num worker frio levava ~300 ms; quente, o flop fica em ~60-130 ms. O resultado é descartado.
(async () => {
    const c = (val, suit) => ({ val, suit });
    const board = [c(13, '♦'), c(7, '♣'), c(2, '♥')];
    const combos = [[c(12, '♥'), c(12, '♦')], [c(7, '♥'), c(7, '♦')], [c(13, '♣'), c(11, '♣')], [c(9, '♠'), c(8, '♠')], [c(14, '♣'), c(5, '♣')]]
        .map(cards => ({ cards, w: 1 }));
    try {
        await RadarPos.calcularPos({
            hole: [c(14, '♠'), c(13, '♠')], board, ruas: [board],
            viloes: [{ combos, obs: [{ obs: [] }], pos: 'BB', papel: 'CALLER', fonte: '', ip: false, agente: true, largura: 0 }],
            heroi: null, ctx: { rua: 'FLOP', heroRole: 'AGRESSOR', vilaoApostou: false, mw: false }
        }, () => ultimo !== 0);
    } catch (e) { /* aquecimento é opcional */ }
})();

self.onmessage = async (e) => {
    const m = e.data;
    if (m.tipo === 'CALIBRACAO') {
        RangePostflop.carregarCalibracao(m.tab);
        RangePostflop.carregarModelo(m.modelo);
        return;
    }
    ultimo = m.id;
    const cancel = () => m.id !== ultimo;
    let res;
    try {
        res = m.tipo === 'POS' ? await RadarPos.calcularPos(m.entrada, cancel)
            : m.tipo === 'PRE' ? await RadarPos.calcularPre(m.entrada, cancel)
            : { erro: 'tipo desconhecido: ' + m.tipo };
    } catch (err) {
        res = { erro: String((err && err.stack) || err) };
    }
    if (!cancel()) self.postMessage({ id: m.id, res });
};
