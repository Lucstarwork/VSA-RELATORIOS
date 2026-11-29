// Testes dedicados de regressão para 3–4 mesas simultâneas (~50% de escala em grade 2x2):
// 1. Recuperação de vírgula no rótulo "Pote: N BB" (Pot 343 -> 3.43, Pot 497 -> 49.7, Pot 27 -> 2.7, Pot 803 -> 8.03) e "BB" borrado ("88", "68").
// 2. Trava anti-explosão contra falso VS ALL-IN quando "Pote: N BB" perde a vírgula com ficha sem rótulo ou pote nulo.
// 3. Detecção de mesa Mystery Bounty estreita a ~50% sobre papel de parede claro (azul/outono) sem cair em mesaVisivel = false.
// 4. VigiaMudanca.mudouSutil capturando barra de tempo verde de 2px na vez do herói após checks seguidos.
// 5. EstadoMao + AbasMesa liberando SUA VEZ via `vezConfirmada` após 2 leituras assentadas seguidas com turno === 0.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { LeitorMesa, lerNumeroDoTexto, quadroDeImagem, W, H } = require('../electron/leitor/leitor-mesa.js');
const { detectarMesas } = require('../electron/leitor/detectar-mesa.js');
const { VigiaMudanca, SIG_W, SIG_H } = require('../electron/leitor/mudanca.js');
const { EstadoMao } = require('../electron/leitor/estado-mao.js');

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const CAPTURA = path.join(__dirname, 'fixtures', 'captura');

const abasCodigo = fs.readFileSync(path.join(__dirname, '..', 'public', 'abas-mesa.js'), 'utf8');
const ctxAbas = vm.createContext({});
vm.runInContext(abasCodigo, ctxAbas);
const { AbasMesa } = ctxAbas;

let leitorCompartilhado = null;
after(async () => {
    if (leitorCompartilhado) await leitorCompartilhado.encerrar();
});

function criarLeitorMock({ pote, poteCentro, heroiStack = 40, assentosApostas = {}, stacks = {}, fichaFrente = [] }) {
    const l = new LeitorMesa();
    l.mesaVisivel = () => true;
    l.detectar9Max = () => false;
    l.lerCarta = async (_rgb, slot) => (slot.cor[0] < 660 ? '5E' : '5O');
    l.lerBoard = async () => ['4C', '6E', 'AC'];
    l.detectarDealer = () => 0;
    l.detectarTurno = () => 0;
    l.detectarHeroiPasso = () => false;
    l.ocupado = (_rgb, a) => a.id in stacks || a.id in assentosApostas || a.id === 0;
    l.naMao = (_rgb, a) => a.id in stacks || a.id in assentosApostas || a.id === 0;
    l.temFichaNaFrente = (_rgb, a) => fichaFrente.includes(a.id);
    l.temFichaNoCentro = () => poteCentro != null && poteCentro > 0;
    l.lerTexto = async () => '';
    l.lerApostas = async () => {
        const m = new Map();
        for (const [id, v] of Object.entries(assentosApostas)) {
            if (v > 0) m.set(Number(id), { valor: v });
        }
        m.poteLateral = 0;
        return m;
    };
    l.lerNumero = async (_rgb, rect, exigeBB) => {
        if (!exigeBB) return pote; // L.POTE_TOTAL
        if (rect.y === 418) return poteCentro; // L.POTE_CENTRO
        if (rect.y === 648) return heroiStack; // Hero stack
        // Encontra o assento pelo y/x da caixa de stack
        const L = require('../electron/leitor/layout-opengto.js');
        const seat = L.ASSENTOS.find(a => a.id !== 0 && a.stack.x === rect.x && a.stack.y === rect.y);
        return seat && seat.id in stacks ? stacks[seat.id] : 30;
    };
    return l;
}

test('lerNumeroDoTexto aceita BB borrado em 3–4 mesas ("88", "68", "86", colado ou separado)', () => {
    assert.equal(lerNumeroDoTexto('Pote: 3,43 88', false), 3.43);
    assert.equal(lerNumeroDoTexto('27 88', true), 27);
    assert.equal(lerNumeroDoTexto('49,7 68', true), 49.7);
    assert.equal(lerNumeroDoTexto('80388', true), 803);
    // Números curtos de 3 dígitos terminados em 88 sem espaço continuam inteiros normais (ex.: stack 188 sem BB exigido)
    assert.equal(lerNumeroDoTexto('188 BB', true), 188);
});

test('LeitorMesa recupera vírgula perdida no próprio POTE_TOTAL (Pot 343 -> 3.43, 497 -> 49.7, 27 -> 2.7, 803 -> 8.03)', async () => {
    const dummyRgb = Buffer.alloc(W * H * 3, 30);

    // Caso 1: "Pote: 3,43 BB" lido como 343 com centro 3,43 BB
    const l1 = criarLeitorMock({ pote: 343, poteCentro: 3.43, stacks: { 2: 22 } });
    const s1 = await l1.ler(dummyRgb);
    assert.equal(s1.pote, 3.43);
    assert.equal(s1.consistente, true);

    // Caso 2: "Pote: 49,7 BB" lido como 497 com centro 49,7 BB
    const l2 = criarLeitorMock({ pote: 497, poteCentro: 49.7, stacks: { 6: 77 } });
    const s2 = await l2.ler(dummyRgb);
    assert.equal(s2.pote, 49.7);
    assert.equal(s2.consistente, true);

    // Caso 3: "Pote: 2,7 BB" lido como 27 no pré-flop (centro 1,2 + SB 0,5 + BB 1,0 = 2,7)
    const l3 = criarLeitorMock({ pote: 27, poteCentro: 1.2, assentosApostas: { 1: 0.5, 2: 1.0 }, stacks: { 1: 31.1, 2: 62.7 } });
    const s3 = await l3.ler(dummyRgb);
    assert.equal(s3.pote, 2.7);
    assert.equal(s3.consistente, true);

    // Caso 4: Dupla perda de vírgula simultânea em 50% ("Pote: 4,77 BB" -> 477 e open "2,2 BB" -> 22, âncora blinds+ante = 2.57)
    const l4 = criarLeitorMock({
        pote: 477, poteCentro: 1.07,
        assentosApostas: { 1: 0.5, 2: 1.0, 4: 22 },
        stacks: { 1: 17.5, 2: 25.7, 4: 61.2 }
    });
    const s4 = await l4.ler(dummyRgb);
    assert.equal(s4.pote, 4.77);
    assert.equal(s4.assentos[4].aposta, 2.2);
    assert.equal(s4.consistente, true);
});

test('LeitorMesa bloqueia explosão de VS ALL-IN falso quando POTE_TOTAL perde vírgula e rótulo da ficha falha (ou pote nulo)', async () => {
    const dummyRgb = Buffer.alloc(W * H * 3, 30);

    // Cenário real da Screenshot 2: Herói tem 108,5 BB; UTG1 (stack 61,2 BB > 0, NÃO all-in) abriu 2,2 BB mas o rótulo
    // da ficha falhou (aposta=0, fichaFrente=[4]) e "Pote: 4,77 BB" leu 477. Sem trava, falta=474.43 forjaria VS ALL-IN!
    const lExplosao = criarLeitorMock({
        pote: 477, poteCentro: 1.07, heroiStack: 108.5,
        assentosApostas: { 1: 0.5, 2: 1.0, 4: 0 },
        stacks: { 1: 17.5, 2: 25.7, 4: 61.2 },
        fichaFrente: [4]
    });
    const sExp = await lExplosao.ler(dummyRgb);
    assert.equal(sExp.assentos[4].aposta, 0, 'jamais pode fabricar aposta 474 BB em jogador com stack > 0');
    assert.equal(sExp.consistente, false);

    // Cenário B: L.POTE_TOTAL falhou (null) e open "2,3 BB" perdeu a vírgula -> 230 BB em jogador com stack 61,2 BB > 0
    const lPoteNull = criarLeitorMock({
        pote: null, poteCentro: 1.07, heroiStack: 108.5,
        assentosApostas: { 1: 0.5, 2: 1.0, 4: 230 },
        stacks: { 1: 17.5, 2: 25.7, 4: 61.2 }
    });
    const sNull = await lPoteNull.ler(dummyRgb);
    assert.equal(sNull.consistente, false, 'aposta gigante sem âncora de pote em jogador não-allin deve exigir releitura');
});

test('VigiaMudanca.mudouSutil detecta aparição de barra de tempo verde de 2px em mesa a 50% (delta celular < 32)', () => {
    const vigia = new VigiaMudanca();
    const base = new Uint8ClampedArray(SIG_W * SIG_H * 4);
    for (let i = 0; i < base.length; i += 4) { base[i] = 28; base[i + 1] = 28; base[i + 2] = 28; base[i + 3] = 255; }

    assert.equal(vigia.amostra(base), true);
    assert.equal(vigia.amostra(base), false);
    assert.equal(vigia.novaDesdeEnvio(base), true);
    vigia.marcarEnviada(base);

    // Simula barra de tempo verde de 2px na base da placa do herói: na miniatura 160x82 cada célula sobe d=18 (< LIMIAR_CELULA=32)
    const comBarra = new Uint8ClampedArray(base);
    for (let y = SIG_H - 4; y <= SIG_H - 3; y++) {
        for (let x = 72; x <= 88; x++) {
            const k = (y * SIG_W + x) * 4;
            comBarra[k] = 34;
            comBarra[k + 1] = 46; // delta = +18 (< 32, antes ignorado por novaDesdeEnvio!)
            comBarra[k + 2] = 30;
        }
    }
    assert.equal(vigia.novaDesdeEnvio(comBarra, 1), false, 'mudança sutil fica abaixo do limiar grosso 32');
    assert.equal(vigia.mudouSutil(comBarra), true, 'mudouSutil captura a barra de tempo de 2px na releitura');
});

test('EstadoMao + AbasMesa destravam SUA VEZ via vezConfirmada após 2 leituras assentadas com turno === 0 mesmo se consistente === false', () => {
    const em = new EstadoMao();
    const abas = AbasMesa.criar();

    const snapInconsistente = {
        heroi: ['5E', '5O'],
        board: ['4C', '6E', 'AC'],
        rua: 'FLOP',
        pote: 82, // p.ex. cursor sobre o pote impedindo fechamento exato
        poteCentro: 8.03,
        heroiStack: 106.3,
        dealer: 0,
        turno: 0, // barra verde de tempo ativa sob o herói!
        heroiPasso: false,
        consistente: false,
        assentos: [
            { id: 0, ocupado: true, naMao: true, aposta: 0, stack: 106.3 },
            { id: 1, ocupado: true, naMao: false, aposta: 0, stack: 17.5 },
            { id: 2, ocupado: true, naMao: true, aposta: 0, stack: 25.7 },
            { id: 3, ocupado: true, naMao: false, aposta: 0, stack: 61.2 },
            { id: 4, ocupado: true, naMao: false, aposta: 0, stack: 21.8 },
            { id: 5, ocupado: true, naMao: false, aposta: 0, stack: 34.1 },
            { id: 6, ocupado: true, naMao: false, aposta: 0, stack: 19.6 },
            { id: 7, ocupado: true, naMao: true, aposta: 0, stack: 24.1 }
        ]
    };

    // 1ª leitura inconsistente: aguarda confirmação de releitura
    const d1 = em.atualizar(snapInconsistente);
    assert.equal(d1.vez, true);
    assert.equal(d1.vezConfirmada, false);
    AbasMesa.chegou(abas, 0, d1, 1000);
    assert.equal(abas.mesas[0].pede, false, '1º frame inconsistente aguarda releitura de 950ms');

    // 2ª leitura assentada seguida ainda com barra verde do herói (turno === 0): destrava SUA VEZ!
    const d2 = em.atualizar(snapInconsistente);
    assert.equal(d2.vez, true);
    assert.equal(d2.vezConfirmada, true);
    AbasMesa.chegou(abas, 0, d2, 2000);
    assert.equal(abas.mesas[0].pede, true, '2º frame confirmado com turno===0 destrava SUA VEZ e overlay na mesa');
});

const TEM_MAO_N = fs.existsSync(path.join(CAPTURA, 'MAO_N_1.png'));
test('Mystery Bounty estreita (~50% grade 2x2) sobre papel de parede claro: detecta e lê sem cair em mesaVisivel = false', { skip: !TEM_MAO_N }, async () => {
    leitorCompartilhado = new LeitorMesa({ cacheDir: path.join(__dirname, '..') });
    await leitorCompartilhado.iniciar();

    // Extrai a janela Mystery Bounty real de MAO_N_1, corta 6px de margem lateral preta vazia (como o cliente ao vivo faz
    // em janelas estreitas de 3–4 mesas) e posiciona sobre um papel de parede azul-claro brilhante (lago/céu).
    const esc = 0.765; // ~726px de largura (~52,6% do canônico 1380)
    const mbEstreita = await sharp(path.join(CAPTURA, 'MAO_N_1.png'))
        .extract({ left: 966, top: 0, width: 942, height: 560 })
        .resize(Math.round(942 * esc), Math.round(560 * esc))
        .png()
        .toBuffer();

    const tela = await sharp({ create: { width: 1920, height: 1080, channels: 3, background: { r: 52, g: 105, b: 168 } } })
        .composite([{ input: mbEstreita, left: 226, top: 540 }])
        .removeAlpha()
        .png()
        .toBuffer();

    const { data, info } = await sharp(tela).raw().toBuffer({ resolveWithObject: true });
    const dets = detectarMesas(data, info.width, info.height, 'rgb');
    assert.equal(dets.length, 1, 'deve detectar a mesa Mystery Bounty em escala 2x2 sobre papel de parede claro');

    const r = dets[0].rect;
    const recorte = await sharp(tela).extract({
        left: Math.round(r.x), top: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height)
    }).png().toBuffer();

    const snap = await leitorCompartilhado.ler(await quadroDeImagem(recorte));
    assert.ok(snap, 'mesaVisivel não pode rejeitar mesa estreita por vazamento de papel de parede nos cantos');
    assert.deepEqual(snap.heroi, ['9C', '6P']);
    assert.equal(snap.consistente, true);
});

test('EstadoMao.mesclarStackSeguro impede envenenamento 10x por perda de vírgula no stack (24,1 <-> 241 BB)', () => {
    const em = new EstadoMao();
    const baseAssentos = (hStack, vStack) => [
        { id: 0, ocupado: true, naMao: true, aposta: 0, stack: hStack },
        { id: 1, ocupado: true, naMao: true, aposta: 0.5, stack: 30 },
        { id: 2, ocupado: true, naMao: true, aposta: 1.0, stack: 30 },
        { id: 3, ocupado: true, naMao: true, aposta: 2.2, stack: vStack }
    ];

    // Cenário 1: Frame 1 perdeu a vírgula do stack do herói (241 em vez de 24,1); Frame 2 lê 24,1 real -> autocorrige!
    const d1 = em.atualizar({
        heroi: ['AE', 'KO'], board: [], rua: 'PREFLOP', pote: 3.7, poteCentro: 0,
        heroiStack: 241, dealer: 0, turno: 0, consistente: true,
        assentos: baseAssentos(241, 40)
    });
    assert.equal(d1.stackInicio, 241);

    const d2 = em.atualizar({
        heroi: ['AE', 'KO'], board: [], rua: 'PREFLOP', pote: 3.7, poteCentro: 0,
        heroiStack: 24.1, dealer: 0, turno: 0, consistente: true,
        assentos: baseAssentos(24.1, 40)
    });
    assert.equal(d2.stackInicio, 24.1, 'deve curar o pico 10x inicial de 241 para 24,1 BB');
    assert.equal(d2.stackEfetivo, 24.1);

    // Cenário 2: Já tendo 24,1 BB, um frame seguinte perde a vírgula (241 BB) -> bloqueia o pico impossível no meio da mão!
    const d3 = em.atualizar({
        heroi: ['AE', 'KO'], board: [], rua: 'PREFLOP', pote: 3.7, poteCentro: 0,
        heroiStack: 241, dealer: 0, turno: 0, consistente: true,
        assentos: baseAssentos(241, 40)
    });
    assert.equal(d3.stackInicio, 24.1, 'jamais pode subir de 24,1 para 241 BB no meio da mesma mão');
});

test('EstadoMao purga nível intermediário fantasma ilegal no NLHE (evita transformar Squeeze+4Bet em vs_5Bet com AKo)', () => {
    const em = new EstadoMao();
    // 9-max PKO: BTN=7, SB=8 (0.5), Hero BB=0, UTG=1 abre 2.5, UTG1=2 paga 2.5 (mas num frame ruidoso leu 7.8 fantasma),
    // depois Hero BB dá squeeze para 12 BB (12 - 7.8 = 4.2 < 5.3, ilegal se 7.8 fosse real!) e UTG1 volta 40.1 BB!
    const mk9 = (ap0, ap1, ap2, naMao1 = true) => [
        { id: 0, ocupado: true, naMao: true, aposta: ap0, stack: 74.6 - ap0 },
        { id: 1, ocupado: true, naMao: naMao1, aposta: ap1, stack: 89.3 },
        { id: 2, ocupado: true, naMao: true, aposta: ap2, stack: 74.9 - ap2 },
        { id: 3, ocupado: true, naMao: false, aposta: 0, stack: 74.8 },
        { id: 4, ocupado: true, naMao: false, aposta: 0, stack: 78.9 },
        { id: 5, ocupado: true, naMao: false, aposta: 0, stack: 110.2 },
        { id: 6, ocupado: true, naMao: false, aposta: 0, stack: 138.8 },
        { id: 7, ocupado: true, naMao: false, aposta: 0, stack: 183.9 },
        { id: 8, ocupado: true, naMao: false, aposta: 0.5, stack: 58.3 }
    ];

    // Frame ruidoso registrando 7.8 fantasma em UTG1
    em.atualizar({
        heroi: ['AE', 'KP'], board: [], rua: 'PREFLOP', pote: 12.93, poteCentro: 1.13,
        heroiStack: 73.6, dealer: 7, turno: 0, consistente: true,
        assentos: mk9(1.0, 2.5, 7.8, true)
    });

    // Frame real assentado: Hero BB apostou 12 BB, UTG largou deixando 2.5 BB, UTG1 voltou 40.1 BB!
    const dec = em.atualizar({
        heroi: ['AE', 'KP'], board: [], rua: 'PREFLOP', pote: 56.23, poteCentro: 1.13,
        heroiStack: 62.6, dealer: 7, turno: 0, consistente: true,
        assentos: mk9(12, 2.5, 40.1, false)
    });
    assert.ok(dec && dec.pre, 'deve produzir decisão pré-flop');
    assert.equal(dec.pre.acao, 'vs_4Bet', 'nível intermediário fantasma ilegal deve ser purgado -> vs_4Bet real!');
    assert.equal(dec.pre.bet, 40.1);
    assert.equal(dec.pre.heroBet, 12);

    // E mesmo se uma mão for 9-max e um frame ruidoso vier com 8 assentos, EstadoMao trava em 9 assentos naquela mão:
    const flip8 = em.atualizar({
        heroi: ['AE', 'KP'], board: [], rua: 'PREFLOP', pote: 56.23, poteCentro: 1.13,
        heroiStack: 62.6, dealer: 6, turno: 0, consistente: true,
        assentos: mk9(12, 2.5, 40.1, false).slice(0, 8)
    });
    assert.equal(flip8, null, 'jamais aceita troca 9-max -> 8-max no meio da mesma mão');
});

test('PreflopEngine + FloorNet suportam vs_5Bet real com range válido e NUNCA dão spew-jam cego de AKo sem range', () => {
    const PreflopEngine = require('../public/preflop-engine.js');
    const FloorNet = require('../public/floor-net.js');

    const an = PreflopEngine.analisar({
        acao: 'vs_5Bet',
        heroPos: 'BB',
        vilaoPos: 'UTG',
        qtd: '1',
        stack: 74,
        betVilao: 40.1,
        heroBet: 15,
        betCat: 'Médio',
        cartas: [{ val: 14, suit: '♠' }, { val: 13, suit: '♣' }],
        callers: []
    });
    assert.ok(an && an.spot && an.spot.viloes.length === 1, 'montarSpot deve construir range 5BET válido (nunca null!)');
    assert.equal(an.spot.viloes[0].papel, '5BET');
    assert.ok(an.equity && Number.isFinite(an.equity.valor), 'deve calcular equidade real contra o range de 5-bet');

    // E no FloorNet: se por qualquer motivo `regiao` vier nula num 4-bet/5-bet, AKo NUNCA vira RAISE 100% cego!
    const netAKo = FloorNet.computeNet({
        isPreflop: true,
        acao: 'vs_5Bet',
        hand: 'AKo',
        tier: 1,
        regiao: null,
        facingBet: true,
        stackBB: 74,
        betVilao: 40.1,
        heroPos: 'BB'
    });
    assert.equal(netAKo[0].type, 'Fold', 'AKo sem range explícito contra 5-bet jamais pode virar jam automático de VALOR');

    const netAA = FloorNet.computeNet({
        isPreflop: true,
        acao: 'vs_5Bet',
        hand: 'AA',
        tier: 1,
        regiao: null,
        facingBet: true,
        stackBB: 74,
        betVilao: 40.1,
        heroPos: 'BB'
    });
    assert.equal(netAA[0].type, 'Raise', 'AA continua sendo VALOR legítimo contra 5-bet');
});

test('Isolamento 1:1 de até 4 workers em captura.js, reset de ultimaDec em main.js e blindagem de guardar() em leitura-mesa.js', () => {
    const capSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'captura.js'), 'utf8');
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
    const lmSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'leitura-mesa.js'), 'utf8');

    assert.match(capSrc, /const MAX_WORKERS = 4;/, 'captura.js deve permitir até 4 workers dedicados (1 por mesa)');
    assert.match(capSrc, /Math\.min\(MAX_WORKERS,\s*this\.rects\.length\)/, 'escala 1 worker por mesa de 1 a 4 mesas');
    assert.match(mainSrc, /l\.ultimaDec = null;\s*l\.estado = \{ estado: 'fora'/, 'main.js deve limpar ultimaDec ao entrar em fora');
    assert.match(lmSrc, /const jaTemRuaValida = !!\(h\.ruas\[d\.rua\] && h\.ruas\[d\.rua\]\.consistente !== false\)/, 'guardar() não deve sobrescrever rua válida com frame inconsistente');
});

const TEM_TORTURA = ['MAO_F_1.png', 'MAO_D_3.png', 'MAO_AD_1.png', 'MAO_N_1.png'].every(f => fs.existsSync(path.join(CAPTURA, f)));
test('Tortura 1, 2, 3 e 4 mesas (~50% sobre wallpaper claro): 3♠ vs 5♠, Q♠ vs 4♠, K♠/8♠/6♠/4♠ e temas mistos sem erro', { skip: !TEM_TORTURA }, async () => {
    if (!leitorCompartilhado) {
        leitorCompartilhado = new LeitorMesa({ cacheDir: path.join(__dirname, '..') });
        await leitorCompartilhado.iniciar();
    }

    // 1) Prepara 4 janelas reais em escala ~50% (grade 2x2) cobrindo todos os glifos críticos de Espadas (3E, 4E, 6E, 8E, KE, QE)
    //    e temas mistos (Padrão + Power Path + Mystery Bounty) sobre fundo azul-claro de área de trabalho:
    const mFull = await sharp(path.join(CAPTURA, 'MAO_F_1.png')).metadata();
    const q1 = await sharp(path.join(CAPTURA, 'MAO_F_1.png')) // 3♠ 3♥
        .removeAlpha().resize(Math.round(mFull.width * 0.5), Math.round(mFull.height * 0.5)).png().toBuffer();
    const q2 = await sharp(path.join(CAPTURA, 'MAO_D_3.png')) // K♠ 8♠ em board 6♠ 4♠ 5♣
        .removeAlpha().resize(Math.round(mFull.width * 0.5), Math.round(mFull.height * 0.5)).png().toBuffer();
    const q3 = await sharp(path.join(CAPTURA, 'MAO_AD_1.png')) // mesa direita = Power Path A♣ Q♠ em 5♣ 2♣ A♥
        .extract({ left: 960, top: 0, width: 959, height: 560 })
        .resize(Math.round(959 * 0.765), Math.round(560 * 0.765)).removeAlpha().png().toBuffer();
    const q4 = await sharp(path.join(CAPTURA, 'MAO_N_1.png')) // mesa direita = Mystery Bounty 9♥ 6♣
        .extract({ left: 960, top: 0, width: 959, height: 560 })
        .resize(Math.round(959 * 0.765), Math.round(560 * 0.765)).removeAlpha().png().toBuffer();

    const montarTela = async (itens) => sharp({
        create: { width: 1920, height: 1080, channels: 3, background: { r: 44, g: 92, b: 150 } }
    }).composite(itens).removeAlpha().png().toBuffer();

    // Cenário 3 mesas simultâneas (M1: 3♠3♥, M2: K♠8♠ em 6♠4♠5♣, M3: A♣Q♠ Power Path)
    const tela3 = await montarTela([
        { input: q1, left: 0, top: 0 },
        { input: q2, left: 960, top: 0 },
        { input: q3, left: 110, top: 540 }
    ]);
    const px3 = await sharp(tela3).raw().toBuffer({ resolveWithObject: true });
    const dets3 = detectarMesas(px3.data, px3.info.width, px3.info.height, 'rgb').sort((a, b) => {
        const dy = (a.rect.y + a.rect.height / 2) - (b.rect.y + b.rect.height / 2);
        return Math.abs(dy) > 150 ? dy : a.rect.x - b.rect.x;
    });
    assert.equal(dets3.length, 3, 'deve detectar as 3 mesas em escala ~50% sobre wallpaper claro');

    // Cenário 4 mesas simultâneas em grade 2x2 (inclui Mystery Bounty na 4ª vaga)
    const tela4 = await montarTela([
        { input: q1, left: 0, top: 0 },
        { input: q2, left: 960, top: 0 },
        { input: q3, left: 110, top: 540 },
        { input: q4, left: 1070, top: 540 }
    ]);
    const px4 = await sharp(tela4).raw().toBuffer({ resolveWithObject: true });
    const dets4 = detectarMesas(px4.data, px4.info.width, px4.info.height, 'rgb').sort((a, b) => {
        const dy = (a.rect.y + a.rect.height / 2) - (b.rect.y + b.rect.height / 2);
        return Math.abs(dy) > 150 ? dy : a.rect.x - b.rect.x;
    });
    assert.equal(dets4.length, 4, 'deve detectar todas as 4 mesas mistas na grade 2x2 sobre wallpaper claro');

    const lerSlot = async (tela, r) => {
        const rec = await sharp(tela).extract({
            left: Math.round(r.x), top: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height)
        }).png().toBuffer();
        return leitorCompartilhado.ler(await quadroDeImagem(rec));
    };

    const s1 = await lerSlot(tela4, dets4[0].rect);
    assert.deepEqual(s1.heroi, ['3E', '3C'], '3♠ 3♥ em 50% nunca pode virar 5♠ 3♥ nem 5♠ 5♥');
    assert.equal(s1.consistente, true);

    const s2 = await lerSlot(tela4, dets4[1].rect);
    assert.deepEqual(s2.heroi, ['KE', '8E'], 'K♠ 8♠ em 50% deve ler exato');
    assert.deepEqual(s2.board, ['6E', '4E', '5P'], 'board 6♠ 4♠ 5♣ em 50% nunca confunde 4♠ com Q♠ nem 5♣ com 3♣');
    assert.equal(s2.consistente, true);

    const s3 = await lerSlot(tela4, dets4[2].rect);
    assert.deepEqual(s3.heroi, ['AP', 'QE'], 'A♣ Q♠ em 50% nunca pode virar A♣ 4♠');
    assert.deepEqual(s3.board, ['5P', '2P', 'AC']);
    assert.equal(s3.consistente, true);

    const s4 = await lerSlot(tela4, dets4[3].rect);
    assert.deepEqual(s4.heroi, ['9C', '6P'], 'Mystery Bounty 9♥ 6♣ na 4ª vaga em 50% lê com 100% de precisão');
    assert.equal(s4.consistente, true);
});
