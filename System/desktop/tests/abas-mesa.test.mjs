// Abas das mesas (public/abas-mesa.js): com dois estudos lado a lado, qual mesa o painel mostra.
// Roda: node --test tests/abas-mesa.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const AbasMesa = require('../public/abas-mesa.js');

// Decisão da mesa como o leitor manda (electron/leitor/estado-mao.js): só o que a aba olha.
function dec({ mao = 'AE KE', board = [], rua = 'PREFLOP', pre = { acao: 'Unopened' }, acao = null, vez = true, encerrada, pote = 1.5, consistente } = {}) {
    const d = { mao, heroi: mao.split(' '), board, rua, pre, acao, vez, pote };
    if (encerrada) d.encerrada = true;
    if (consistente !== undefined) d.consistente = consistente;
    return d;
}
const lendo = (n) => Array.from({ length: n }, () => ({ estado: 'lendo', resumo: '' }));
const FLOP = ['2O', '7P', 'KC'];
// Você agiu no pré (pagou ou aumentou): o leitor não tem mais nó seu até alguém voltar por cima.
const agiu = (mao = 'AE KE') => dec({ mao, pre: null, vez: false });

// Mesa 1 com a ação em você desde 10 e mesa 2 desde 20.
function duasEsperando() {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(2), 0);
    AbasMesa.chegou(est, 0, dec(), 10);
    AbasMesa.chegou(est, 1, dec({ mao: '7C 7P' }), 20);
    return est;
}

test('uma mesa só: o que chega da mesa 1 vai para o painel e não há abas', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(1), 0);
    assert.equal(AbasMesa.chegou(est, 0, dec(), 10), 0);
    assert.deepEqual(AbasMesa.visiveis(est, 10), [0]);
});

test('fila: a ação chega na mesa 2 enquanto a mesa 1 ainda espera você => o painel fica na mesa 1; você age nela e ele vai sozinho para a 2', () => {
    const est = duasEsperando();
    assert.equal(est.ativa, 0);
    assert.equal(AbasMesa.esperando(est, 1, 20), true);
    assert.equal(AbasMesa.chegou(est, 1, dec({ mao: '7C 7P', pote: 2.5 }), 3000), 0);
    assert.equal(AbasMesa.chegou(est, 0, agiu(), 4000), 1);
});

test('fila: a decisão nova na mesa em que você acabou de agir entra atrás da que já esperava', () => {
    const est = duasEsperando();
    assert.equal(AbasMesa.chegou(est, 0, agiu(), 30), 1);
    // A mesa 1 volta para você no flop: a mesa 2 espera desde antes e segue no painel até você agir nela.
    assert.equal(AbasMesa.chegou(est, 0, dec({ board: FLOP, rua: 'FLOP', pre: null, acao: { acao: 'Check', heroBet: 0 } }), 40), 1);
    assert.equal(AbasMesa.chegou(est, 1, agiu('7C 7P'), 50), 0);
});

test('fila: você agiu e outra decisão já chegou na mesma mesa sem quadro no meio => a que esperava há mais tempo passa na frente', () => {
    const est = duasEsperando();
    // Você abriu 2,5 na mesa 1 e o 3-bet veio antes de o leitor ver o seu open sozinho.
    assert.equal(AbasMesa.chegou(est, 0, dec({ pre: { acao: 'vs_3Bet', vilao: 'CO', bet: 7, heroBet: 2.5 } }), 30), 1);
});

test('com o painel numa mesa que não espera nada, a decisão nova da outra traz ela na hora', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(2), 0);
    AbasMesa.chegou(est, 0, dec({ vez: false }), 10);
    assert.equal(AbasMesa.chegou(est, 1, dec({ mao: '7C 7P' }), 20), 1);
    assert.deepEqual(AbasMesa.visiveis(est, 20), [0, 1]);
});

test('a outra mesa mexendo sem ser a sua vez não tira o painel de onde está', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(2), 0);
    AbasMesa.chegou(est, 0, dec(), 10);
    assert.equal(AbasMesa.chegou(est, 1, dec({ mao: '7C 7P', vez: false }), 20), 0);
});

test('a vez que chega no mesmo nó (quem falava antes largou) conta como decisão nova', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(2), 0);
    AbasMesa.chegou(est, 0, dec({ vez: false }), 10);
    const pre = { acao: 'vs_Raise', vilao: 'UTG', bet: 2.2, heroBet: 0 };
    assert.equal(AbasMesa.chegou(est, 1, dec({ mao: '7C 7P', pre, vez: false }), 20), 0);
    assert.equal(AbasMesa.chegou(est, 1, dec({ mao: '7C 7P', pre, vez: true }), 30), 1);
});

test('o OCR relendo a aposta com outro valor no mesmo nó não tira a mesa do lugar dela na fila', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(2), 0);
    AbasMesa.chegou(est, 0, dec({ pre: { acao: 'vs_Raise', vilao: 'UTG', bet: 2.2, heroBet: 0 } }), 10);
    AbasMesa.chegou(est, 1, dec({ mao: '7C 7P' }), 20);
    assert.equal(AbasMesa.chegou(est, 0, dec({ pre: { acao: 'vs_Raise', vilao: 'UTG', bet: 22, heroBet: 0 } }), 30), 0);
    assert.equal(est.mesas[0].desde, 10);
});

test('leitura com a conta do pote aberta (rótulo coberto) não mexe na fila', () => {
    const est = duasEsperando();
    assert.equal(AbasMesa.chegou(est, 0, dec({ pre: null, vez: false, consistente: false }), 30), 0);
    assert.equal(AbasMesa.esperando(est, 0, 30), true);
});

test('cursor em cima das suas cartas (leitura "fora" por um instante) não tira a mesa da frente da fila', () => {
    const est = duasEsperando();
    assert.equal(AbasMesa.status(est, [{ estado: 'fora', resumo: '' }, { estado: 'lendo', resumo: '' }], 100), 0);
    assert.equal(AbasMesa.status(est, lendo(2), 400), 0);
    assert.equal(AbasMesa.reavaliar(est, 2000), 0);
    assert.equal(AbasMesa.esperando(est, 0, 2000), true);
});

test('você largou na mesa do painel (leitura "fora" firme, 0,8 s): o painel vai para a outra que espera', () => {
    const est = duasEsperando();
    const fora = [{ estado: 'fora', resumo: '' }, { estado: 'lendo', resumo: '' }];
    assert.equal(AbasMesa.status(est, fora, 100), 0);
    assert.equal(AbasMesa.reavaliar(est, 100 + AbasMesa.DUVIDA_MS), 1);
    assert.equal(AbasMesa.esperando(est, 0, 100 + AbasMesa.DUVIDA_MS), false);
});

test('"não é mais a sua vez" no mesmo nó sem ficha sua: só vale firme, e voltando antes a mesa segue na frente', () => {
    const est = duasEsperando();
    assert.equal(AbasMesa.chegou(est, 0, dec({ vez: false }), 100), 0);
    assert.equal(AbasMesa.chegou(est, 0, dec(), 300), 0);
    assert.equal(est.mesas[0].desde, 10);
    // Desta vez não volta: depois de 0,8 s o painel segue a fila.
    AbasMesa.chegou(est, 0, dec({ vez: false }), 1000);
    assert.equal(AbasMesa.reavaliar(est, 1000 + AbasMesa.DUVIDA_MS), 1);
});

test('você deu "Passo" no pós-flop (jaAgiu: true no mesmo nó Check): troca na hora para a outra mesa sem esperar 0,8 s', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(2), 0);
    const checkFlop = { board: FLOP, rua: 'FLOP', pre: null, acao: { acao: 'Check', heroBet: 0 } };
    AbasMesa.chegou(est, 0, dec({ ...checkFlop, vez: true }), 10);
    AbasMesa.chegou(est, 1, dec({ mao: '7C 7P', vez: true }), 20);
    assert.equal(est.ativa, 0);
    const passo = { ...dec({ ...checkFlop, vez: false }), jaAgiu: true };
    assert.equal(AbasMesa.chegou(est, 0, passo, 30), 1);
    assert.equal(AbasMesa.esperando(est, 0, 30), false);
});

test('mão encerrada no all-in não pede nada e não rouba o painel', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(2), 0);
    AbasMesa.chegou(est, 0, dec({ vez: false }), 10);
    assert.equal(AbasMesa.chegou(est, 1, dec({ mao: '7C 7P', rua: 'FLOP', board: FLOP, pre: null, vez: true, encerrada: true }), 20), 0);
});

test('clique na mesa mais nova que espera: o painel fica nela até você agir, e a mais velha relida não puxa de volta', () => {
    const est = duasEsperando();
    assert.equal(AbasMesa.escolher(est, 1, 100), 1);
    assert.equal(AbasMesa.chegou(est, 0, dec({ pote: 2.5 }), 5000), 1);
    // Você agiu na mesa 2: o painel volta para a fila, e a mesa 1 ainda espera.
    assert.equal(AbasMesa.chegou(est, 1, agiu('7C 7P'), 5100), 0);
});

test('clique numa mesa que não espera nada: só uma decisão nova da outra tira você, e nunca no primeiro 1,5 s', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(2), 0);
    AbasMesa.chegou(est, 0, dec(), 10);
    AbasMesa.chegou(est, 1, dec({ mao: '7C 7P', vez: false }), 20);
    AbasMesa.escolher(est, 1, 1000);
    // A mesa 1 espera desde antes do clique: o painel fica onde você pôs.
    assert.equal(AbasMesa.reavaliar(est, 3000), 1);
    assert.equal(AbasMesa.chegou(est, 0, dec({ board: FLOP, rua: 'FLOP', pre: null, acao: { acao: 'Check', heroBet: 0 } }), 3100), 0);
    AbasMesa.escolher(est, 1, 4000);
    assert.equal(AbasMesa.chegou(est, 0, dec({ board: [...FLOP, 'QE'], rua: 'TURN', pre: null, acao: { acao: 'Bet', heroBet: 0 } }), 4500), 1);
});

test('mesa sem leitura há mais de 10 s some das abas, e o painel volta para a que está viva', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(2), 0);
    assert.equal(AbasMesa.chegou(est, 1, dec({ mao: '7C 7P' }), 10), 1);
    assert.equal(AbasMesa.chegou(est, 0, dec(), 20), 1);
    const semMesa = [{ estado: 'lendo', resumo: '' }, { estado: 'sem-mesa', resumo: '' }];
    assert.equal(AbasMesa.status(est, semMesa, 5000), 1);
    assert.deepEqual(AbasMesa.visiveis(est, 5000), [0, 1]);
    assert.equal(AbasMesa.status(est, semMesa, 10100), 0);
    assert.deepEqual(AbasMesa.visiveis(est, 10100), [0]);
});

test('a Mira passou a ler uma mesa só: a segunda some na hora e o painel fica na que sobrou', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(2), 0);
    AbasMesa.chegou(est, 1, dec({ mao: '7C 7P' }), 10);
    assert.equal(AbasMesa.chegou(est, 0, dec(), 20), 1);
    assert.equal(AbasMesa.status(est, lendo(1), 30), 0);
    assert.deepEqual(AbasMesa.visiveis(est, 30), [0]);
});

test('4 mesas em fila FIFO: M1 -> M2 -> M3 -> M4, e nova decisão em M1 entra atrás de M4', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(4), 0);
    assert.equal(AbasMesa.chegou(est, 0, dec({ mao: 'AE 3C' }), 10), 0);
    assert.equal(AbasMesa.chegou(est, 1, dec({ mao: '6O 3E' }), 20), 0);
    assert.equal(AbasMesa.chegou(est, 2, dec({ mao: 'KC QC' }), 30), 0);
    assert.equal(AbasMesa.chegou(est, 3, dec({ mao: '9P 9O' }), 40), 0);
    assert.deepEqual(AbasMesa.visiveis(est, 40), [0, 1, 2, 3]);

    // Agiu em M1 -> vai para M2
    assert.equal(AbasMesa.chegou(est, 0, agiu('AE 3C'), 50), 1);
    // Nova ação em M1 chega no flop -> entra no fim da fila (atrás de M2, M3, M4)
    assert.equal(AbasMesa.chegou(est, 0, dec({ mao: 'AE 3C', board: FLOP, rua: 'FLOP', pre: null, acao: { acao: 'Check', heroBet: 0 } }), 60), 1);
    // Agiu em M2 -> vai para M3
    assert.equal(AbasMesa.chegou(est, 1, agiu('6O 3E'), 70), 2);
    // Agiu em M3 -> vai para M4
    assert.equal(AbasMesa.chegou(est, 2, agiu('KC QC'), 80), 3);
    // Agiu em M4 -> volta para M1 (que entrou atrás de M4)
    assert.equal(AbasMesa.chegou(est, 3, agiu('9P 9O'), 90), 0);
});

test('4 mesas: se M3 e M4 ficarem sem-mesa > 10 s, somem das abas e o painel volta para a mesa viva', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(4), 0);
    AbasMesa.chegou(est, 2, dec({ mao: 'KC QC' }), 10);
    AbasMesa.chegou(est, 0, dec({ mao: 'AE 3C' }), 20);
    assert.equal(est.ativa, 2);
    const parcial = [
        { estado: 'lendo', resumo: '' },
        { estado: 'lendo', resumo: '' },
        { estado: 'sem-mesa', resumo: '' },
        { estado: 'sem-mesa', resumo: '' }
    ];
    assert.equal(AbasMesa.status(est, parcial, 100), 2);
    assert.equal(AbasMesa.status(est, parcial, 10200), 0);
    assert.deepEqual(AbasMesa.visiveis(est, 10200), [0, 1]);
});

test('mesa que trocou de mão em AGUARDANDO com consistente:false solta o painel na hora para a outra SUA VEZ', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(2), 0);
    // Mesa 2 estava na vez numa mão anterior; Mesa 1 entra na fila em SUA VEZ (AKo)
    assert.equal(AbasMesa.chegou(est, 1, dec({ mao: '9C 9E' }), 10), 1);
    assert.equal(AbasMesa.chegou(est, 0, dec({ mao: 'AP KP' }), 20), 1);
    // Mesa 2 recebe nova mão (54o) com vez:false e consistente:false (ex.: 9-max a 50%): não pode travar na frente de M1!
    const ativa = AbasMesa.chegou(est, 1, dec({ mao: '5C 4E', vez: false, consistente: false }), 30);
    assert.equal(ativa, 0);
    assert.equal(est.mesas[1].pede, false);
});

test('mesma mão em AGUARDANDO firme (> 0,8 s) com consistente:false libera o painel para a mesa SUA VEZ', () => {
    const est = AbasMesa.criar();
    AbasMesa.status(est, lendo(2), 0);
    assert.equal(AbasMesa.chegou(est, 1, dec({ mao: '6C 5O' }), 10), 1);
    assert.equal(AbasMesa.chegou(est, 0, dec({ mao: 'KE 7C' }), 20), 1);
    // Primeiro frame inconsistente com vez:false: ainda segura para não piscar
    assert.equal(AbasMesa.chegou(est, 1, dec({ mao: '6C 5O', vez: false, consistente: false }), 100), 1);
    // Após > 800ms firme sem ser a vez: solta para M1 (SUA VEZ)
    assert.equal(AbasMesa.chegou(est, 1, dec({ mao: '6C 5O', vez: false, consistente: false }), 1000), 0);
    assert.equal(AbasMesa.esperando(est, 1, 1000), false);
});
