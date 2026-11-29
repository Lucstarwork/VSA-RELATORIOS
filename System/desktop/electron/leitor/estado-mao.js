// Estado da mão: transforma a sequência de retratos do leitor (leitor-mesa.js) no que o fckGTO
// precisa saber para montar o spot — posições, nó do pré-flop, tipo de pote e papel no pós-flop,
// quem segue na mão e a Ação Até Mim com o tamanho da aposta.
//
// Puro (sem Electron, sem DOM): roda no processo do leitor e nos testes.
//
// Convenções do app que isto espelha:
//  - pré-flop: Unopened, vs_Raise, vs_3Bet, vs_4Bet, vs_5Bet, vs_Limp, Squeeze_Opp,
//    vs_Raise_and_3Bet/4Bet/5Bet, vs_All-in; Bet Vilão = o total do raise em BB.
//  - pós-flop, Ação Até Mim (sufixo do botão): No_Action, Check, Bet (aposta), 3bet (raise sobre
//    a sua aposta), 4bet (re-raise), Allin. Ver PotEngine.classificarRua e index.html:3599.
//  - tipo de pote do flop pelos raises do pré (0 LIMP, 1 SRP, 2 3BET, 3 4BET, 4+ 5BET) e, no turn/
//    river, pelas agressões da rua de trás (0 CHECK); papel de quem deu a última agressão.
//  - stack efetivo: o menor entre o seu e o do maior vilão que ainda joga a mão (quem já agiu e segue nela e quem
//    ainda vai falar), na régua da chave (sem ante e sem o seu blind) e, no pós-flop, o que sobra atrás no começo da rua.

const L = require('./layout-opengto');

const EPS = 0.011;
const N_ASSENTOS = L.ASSENTOS.length;
const ORDEM_RUAS = ['PREFLOP', 'FLOP', 'TURN', 'RIVER'];
// Nome pela distância ANTES do botão (1 = CO ... 5 = UTG). Mesa 8-max com cadeira vazia perde primeiro as
// posições mais adiantadas (convenção da planilha, 24/09/2026): 7 na mesa começa no UTG1, 6 no LJ, 5 no HJ.
const ANTES_DO_BTN = ['CO', 'HJ', 'LJ', 'UTG1', 'UTG'];

const igual = (a, b) => Math.abs(a - b) < EPS;
const r2 = (v) => Math.round(v * 100) / 100;

// ====================================================================================================
// [BARREIRA — NÃO MODIFICAR: CÁLCULO DE POSIÇÕES, BLINDS E JOGADORES FORA DA MÃO]
// As funções calcularPosicoes, dealerPelosBlinds, foraEntreBotaoESB e fixarPosicoes implementam a
// convenção exata da planilha (8-max perde primeiro UTG, depois UTG1 -> 7 na mesa começa em UTG1),
// botão morto, dedução pelos blinds (0,5 e 1 BB) e exclusão de quem sentou sem cartas entre o BTN e o SB
// ("out of hand"). Testado contra todas as mãos reais (F1..F24, mulheres e MAO1..MAO14). Não altere.
// ====================================================================================================

// Posições pelas cadeiras ocupadas em ordem horária a partir do botão.
// Botão morto (cadeira do botão vazia, quem saiu do torneio): quem fala por último é a cadeira ocupada
// antes dele, e o SB é a primeira ocupada depois dele. Tratar essa cadeira de antes como o BTN dá as duas coisas.
function calcularPosicoes(dealer, ocupados, totalAssentos = N_ASSENTOS) {
    if (dealer == null || dealer < 0 || dealer >= totalAssentos || !ocupados.length) return null;
    for (let k = 0; k < totalAssentos && !ocupados.includes(dealer); k++) dealer = (dealer - 1 + totalAssentos) % totalAssentos;
    const ordem = [];
    for (let k = 0; k < totalAssentos; k++) {
        const s = (dealer + k) % totalAssentos;
        if (ocupados.includes(s)) ordem.push(s);
    }
    const n = ordem.length;
    if (n < 2) return null;
    const pos = {};
    if (n === 2) {
        // Heads-up: o botão posta o SB e fala primeiro no pré.
        pos[ordem[0]] = 'SB';
        pos[ordem[1]] = 'BB';
    } else {
        ordem.forEach((s, k) => {
            pos[s] = k === 0 ? 'BTN' : k === 1 ? 'SB' : k === 2 ? 'BB' : (ANTES_DO_BTN[n - k - 1] || 'UTG');
        });
    }
    return {
        pos,
        ordemPre: [...ordem.slice(3), ...ordem.slice(0, 3)],   // UTG..BTN, SB, BB
        ordemPos: [...ordem.slice(1), ordem[0]]                // SB, BB, ..., BTN
    };
}

// Botão apagado ou escondido: o dealer é a cadeira ocupada antes do SB, e o SB é quem tem 0.5 com o BB (1)
// logo depois dele. Só fecha no começo do pré, com os blinds à vista.
function dealerPelosBlinds(s, ocupados) {
    if (s.rua !== 'PREFLOP') return -1;
    const total = s.assentos ? s.assentos.length : N_ASSENTOS;
    const aposta = (id) => (s.assentos.find(a => a.id === id) || {}).aposta || 0;
    const seguinte = (id, passo) => {
        for (let k = 1; k < total; k++) {
            const c = (id + passo * k + total * 2) % total;
            if (ocupados.includes(c)) return c;
        }
        return -1;
    };
    for (const sb of ocupados) {
        if (!igual(aposta(sb), 0.5)) continue;
        const bb = seguinte(sb, 1);
        if (bb >= 0 && igual(aposta(bb), 1)) return seguinte(sb, -1);
    }
    return -1;
}

// Cadeiras ocupadas, sem cartas, entre o botão lido e quem postou o SB (0,5 seguido do 1 do BB).
function foraEntreBotaoESB(s) {
    const total = s.assentos.length;
    const porId = new Map(s.assentos.map(a => [a.id, a]));
    const ocupados = s.assentos.filter(a => a.ocupado).map(a => a.id);
    if (!(s.dealer >= 0) || !ocupados.includes(s.dealer)) return [];
    const sb = ocupados.find(id => igual(porId.get(id).aposta, 0.5));
    if (sb == null || sb === s.dealer) return [];
    const fora = [];
    for (let k = 1; k < total; k++) {
        const c = (s.dealer + k) % total;
        if (c === sb) return fora;
        const a = porId.get(c);
        if (a && a.ocupado && !a.naMao && !(a.aposta > 0)) fora.push(c);
    }
    return [];
}

function blindDe(pos) {
    return pos === 'BB' ? 1 : pos === 'SB' ? 0.5 : 0;
}

function mesclarStackSeguro(prev, novo) {
    if (prev == null || !(prev > 0)) return novo;
    // Física do poker em MTT: ninguém ganha fichas no meio da mão. Se um frame perdeu a vírgula (ex.: 24,1 -> 241),
    // ignora o salto 10x/100x para nunca envenenar o stack da mão inteira.
    if (novo > prev * 2.5 && novo - prev >= 15) return prev;
    // Se o 1º frame tinha perdido a vírgula (ex.: prev=241 ou 343) e o frame seguinte leu o decimal real (24,1 ou 3,43),
    // corrige imediatamente para o valor real em vez de travar no máximo corrompido!
    if (prev >= 20 && (
        Math.abs(prev / 10 - novo) <= Math.max(1.5, novo * 0.08) ||
        Math.abs(prev / 100 - novo) <= Math.max(0.5, novo * 0.08)
    )) {
        return novo;
    }
    return Math.max(prev, novo);
}

class EstadoMao {
    constructor() {
        this.zerar();
    }

    zerar() {
        this.mao = null;
        this.nBoard = 0;
        this.nAssentosMao = null;
        this.mesa = null;          // posições da mão
        this.mesaPorBlinds = false; // as posições saíram dos blinds (certas) e não só do botão
        this.ruas = {};            // por rua: níveis de aposta vistos (valor -> cadeira que pôs primeiro)
        this.stackInicio = null;
        this.viloesNoFlop = null;  // quantos vilões viram o flop (o pote multiway segue multiway)
        this.foraDaMao = new Set(); // sentados sem cartas entre o botão e o SB: não jogam a mão
        this.vistosNaMao = new Set(); // cadeiras já vistas com cartas ou fichas nesta mão (nunca viram "fora da mão")
        this.efetivoRua = null;    // stack efetivo da última decisão sua na rua (marcarEfetivo)
        this.incTurnoSeguidos = 0; // quadros assentados seguidos com s.turno === 0 e consistente === false
        this.incTurnoRua = null;
    }

    // Posições da mão. No pré-flop os blinds à vista (0,5 e 1 BB em cadeiras seguidas) mandam: o botão do
    // dealer anima de uma cadeira para a outra no começo da mão, e um quadro pego no meio do caminho fixava
    // a posição errada para a mão inteira. Sem blinds legíveis, vale o botão do quadro mais recente do pré.
    // No pós-flop as posições do pré ficam; o botão só entra se a mão começou já no flop.
    fixarPosicoes(s) {
        const total = s.assentos.length;
        // Quem senta sem receber cartas (chegou de outra mesa e espera o botão passar, ou entrou no meio da mão:
        // "out of hand") não tem posição na mão atual.
        //  1) Cadeira sem cartas nem aposta entre o botão e o SB (foraEntreBotaoESB).
        //  2) Cadeira que estava vazia quando a mão começou e alguém sentou no meio dela sem cartas.
        //  3) Cadeira sem cartas nem aposta DEPOIS de quem está com a vez (s.turno) na primeira volta do pré-flop
        //     (ninguém pode foldar antes de a ação chegar até ele).
        let foraMudou = false;
        for (const a of s.assentos) {
            if (a.naMao || a.aposta > 0) {
                this.vistosNaMao.add(a.id);
                if (this.foraDaMao.delete(a.id)) foraMudou = true;
            }
        }
        const cartasNaMesa = s.assentos.some(a => a.id !== 0 && a.naMao);
        if (s.rua === 'PREFLOP' && s.assentado !== false && cartasNaMesa) {
            for (const id of foraEntreBotaoESB(s)) {
                if (!this.vistosNaMao.has(id) && !this.foraDaMao.has(id)) { this.foraDaMao.add(id); foraMudou = true; }
            }
            if (s.consistente !== false) {
                for (const a of s.assentos) {
                    if (!a.ocupado && !this.vistosNaMao.has(a.id) && !this.foraDaMao.has(a.id)) { this.foraDaMao.add(a.id); foraMudou = true; }
                }
            }
        }
        const resolver = () => {
            const ocup = s.assentos.filter(a => a.ocupado && !this.foraDaMao.has(a.id)).map(a => a.id);
            if (s.rua === 'PREFLOP') {
                const porBlinds = calcularPosicoes(dealerPelosBlinds(s, ocup), ocup, total);
                if (porBlinds) return { mesa: porBlinds, porBlinds: true };
            }
            return { mesa: calcularPosicoes(s.dealer, ocup, total), porBlinds: false };
        };
        let res = resolver();
        // Lei 3: na primeira volta do pré-flop (sem raise, ou com o último raise antes de s.turno), ninguém depois
        // de s.turno na ordem pré-flop pôde agir ainda; quem já está sem cartas nem aposta ali está fora da mão.
        // Proteções: nunca exclui cadeira já vista com cartas na mão (fast-fold em quadro intermediário), nem o botão
        // do dealer, nem em quadro inconsistente (conta do pote aberta).
        if (s.rua === 'PREFLOP' && s.assentado !== false && s.consistente !== false && cartasNaMesa && s.turno != null && res.mesa) {
            const ordem = res.mesa.ordemPre;
            const iTurno = ordem.indexOf(s.turno);
            if (iTurno >= 0) {
                const preReg = this.ruas.PREFLOP;
                const maiorAposta = Math.max(0, ...s.assentos.map(a => a.aposta || 0));
                let primeiraVolta = !(maiorAposta > 1 + EPS) && (!preReg || !preReg.niveis.length);
                if (!primeiraVolta && maiorAposta > 1 + EPS) {
                    const topoId = preReg && preReg.niveis.length
                        ? preReg.niveis[preReg.niveis.length - 1].cadeira
                        : (s.assentos.find(a => igual(a.aposta, maiorAposta)) || {}).id;
                    const iTopo = topoId != null ? ordem.indexOf(topoId) : -1;
                    primeiraVolta = iTopo >= 0 && iTurno > iTopo;
                }
                if (primeiraVolta) {
                    let achou = false;
                    for (let k = iTurno + 1; k < ordem.length; k++) {
                        const a = s.assentos.find(x => x.id === ordem[k]);
                        if (a && a.ocupado && !a.naMao && !(a.aposta > 0) && a.id !== s.dealer
                            && !this.vistosNaMao.has(a.id) && !this.foraDaMao.has(a.id)) {
                            this.foraDaMao.add(a.id);
                            foraMudou = true;
                            achou = true;
                        }
                    }
                    if (achou) res = resolver();
                }
            }
        }
        if (s.rua === 'PREFLOP') {
            if (res.porBlinds) {
                this.mesa = res.mesa;
                this.mesaPorBlinds = true;
                return;
            }
            if (this.mesaPorBlinds && !foraMudou) return;
        } else if (this.mesa) {
            return;
        }
        this.mesa = res.mesa || this.mesa;
    }

    // Uma rua guarda todo nível de aposta que já apareceu nela: o raise de 3 -> 9 -> 25 some da mesa
    // conforme é coberto, e só a sequência vista diz se o 25 é raise ou re-raise.
    registrarNiveis(rua, s) {
        const reg = this.ruas[rua] || (this.ruas[rua] = { niveis: [], fechou: false, allin: new Map(), fichas: new Map() });
        // Quadro com a conta do pote aberta ou no meio de uma animação não cria nem apaga níveis de aposta:
        // um OCR ruidoso (ex.: 11,1 lido como 1,1 antes de assentar) senão viraria raise + 3-bet fantasma.
        // Exceção de segurança: se um vilão ativo já tem a placa "All In" (stack === 0) com aposta real > 1 BB
        // coerente com o pote total, registra esse all-in para nunca devolver "Unopened" enfrentando shove!
        if (s.assentado === false) return reg;
        if (s.consistente === false && !s._vezConfirmada) {
            if (rua === 'PREFLOP') {
                for (const a of s.assentos) {
                    if (a.id !== 0 && a.naMao && a.stack === 0 && a.aposta > 1 + EPS
                        && (s.pote == null || s.pote >= a.aposta - EPS)) {
                        reg.allin.set(a.id, a.aposta);
                        if (!reg.niveis.some(n => n.cadeira === a.id && igual(n.valor, a.aposta))) {
                            reg.niveis.push({ valor: r2(a.aposta), cadeira: a.id });
                            reg.niveis.sort((x, y) => x.valor - bValor(y));
                        }
                    }
                }
            }
            return reg;
        }
        const piso = rua === 'PREFLOP' ? 1 + EPS : EPS; // no pré, até 1 BB é blind/limp, não raise
        // Andando para a frente, a maior aposta da rua na mesa nunca diminui (as fichas só saem quando a rua
        // fecha), e cada cadeira que deu raise mantém suas fichas na mesa até a rua fechar. Se diminuiu ou a
        // cadeira não tem mais aquele valor na frente, o replayer voltou ou o nível era leitura fantasma.
        const maior = Math.max(0, ...s.assentos.map(a => a.aposta || 0));
        if (maior > EPS) {
            reg.niveis = reg.niveis.filter(n => {
                if (n.valor > maior + EPS) return false;
                const a = s.assentos.find(x => x.id === n.cadeira);
                return !!(a && a.aposta >= n.valor - EPS);
            });
            // All-in que o replayer desfez: a cadeira tem na frente menos do que tinha quando ficou sem fichas.
            for (const [id, valor] of reg.allin) {
                const a = s.assentos.find(x => x.id === id);
                if (!a || a.aposta < valor - EPS) reg.allin.delete(id);
            }
        }
        // Quem ficou sem fichas fica marcado na rua com o que pôs: a placa "All In" nem sempre é lida no quadro
        // seguinte (OCR, cursor em cima), e o shove não pode voltar a ser raise comum por isso.
        for (const a of s.assentos) if (a.id !== 0 && a.stack === 0 && a.aposta > EPS) reg.allin.set(a.id, a.aposta);
        const ordem = this.mesa ? (rua === 'PREFLOP' ? this.mesa.ordemPre : this.mesa.ordemPos) : s.assentos.map(a => a.id);
        // Valor novo abaixo do raise de cima, que segue na mesa, de quem foi all-in: é call por menos (o BTN com 1,9
        // pagando o open de 2,5), não raise. Contado como nível, o 3-bet seguinte do BB virava 4-bet.
        const topo = reg.niveis.length ? reg.niveis[reg.niveis.length - 1].valor : 0;
        const topoNaMesa = topo > 0 && s.assentos.some(b => igual(b.aposta, topo));
        const novos = [];
        for (const a of s.assentos) {
            if (!(a.aposta > piso)) continue;
            if (reg.niveis.some(n => igual(n.valor, a.aposta)) || novos.some(n => igual(n.valor, a.aposta))) continue;
            if (topoNaMesa && a.aposta < topo - EPS && reg.allin.has(a.id)) continue;
            // Mais de uma cadeira no mesmo valor novo: quem deu o raise é a primeira a falar; as outras pagaram.
            // Exceção no pré-flop (ex.: limps + iso/shove do BB + call do limper no mesmo quadro): quem limpou (1 BB fora
            // do BB) depois da 1ª cadeira prova que o raise veio depois desse limp (ex.: BB por cima do SB completando).
            const mesmos = s.assentos.filter(b => igual(b.aposta, a.aposta)).map(b => b.id)
                .sort((x, y) => ordem.indexOf(x) - ordem.indexOf(y));
            let raiser = mesmos[0];
            if (rua === 'PREFLOP' && mesmos.length > 1 && this.mesa) {
                const primIdx = ordem.indexOf(mesmos[0]);
                const ultIdx = ordem.indexOf(mesmos[mesmos.length - 1]);
                const limpsEntre = s.assentos
                    .filter(c => igual(c.aposta, 1) && this.mesa.pos[c.id] !== 'BB' && c.stack !== 0 && !reg.allin.has(c.id))
                    .map(c => ordem.indexOf(c.id))
                    .filter(k => k > primIdx && k < ultIdx);
                if (limpsEntre.length) {
                    const corte = Math.max(...limpsEntre);
                    const depois = mesmos.find(id => ordem.indexOf(id) > corte);
                    if (depois != null) raiser = depois;
                }
            }
            novos.push({ valor: r2(a.aposta), cadeira: raiser });
        }
        reg.niveis.push(...novos);
        reg.niveis.sort((x, y) => x.valor - bValor(y));
        // A mesma cadeira nunca dá dois raises seguidos sem ninguém aumentar no meio: colapsa para o valor maior.
        // Além disso, no pré-flop elimina oscilações sub-raise ilegais (< +0,85 BB sem ser all-in, ex.: call de 2,5 lido
        // num frame ruidoso como 2,8 antes de a cadeira voltar em 4-bet, o que inflava vs_4Bet para vs_5Bet!).
        const naMesaAgora = (v) => s.assentos.some(a => igual(a.aposta, v));
        const limpos = [];
        for (const n of reg.niveis) {
            if (limpos.length && limpos[limpos.length - 1].cadeira === n.cadeira) {
                limpos[limpos.length - 1] = n;
            } else if (rua === 'PREFLOP' && limpos.length && !reg.allin.has(n.cadeira) && (n.valor - limpos[limpos.length - 1].valor) < 0.85) {
                continue;
            } else {
                // Regra NLHE: se o nível anterior já saiu da mesa (cadeira aumentou depois) e o nível atual (presente na mesa
                // e não all-in) teria dado um aumento menor que o incremento anterior, aquele nível intermediário era fantasma!
                if (rua === 'PREFLOP' && limpos.length >= 2 && !reg.allin.has(n.cadeira) && naMesaAgora(n.valor)) {
                    const ant = limpos[limpos.length - 1];
                    const ant2 = limpos[limpos.length - 2];
                    const incAnt = ant.valor - ant2.valor;
                    const incAtual = n.valor - ant.valor;
                    if (!naMesaAgora(ant.valor) && !reg.allin.has(ant.cadeira) && incAtual < incAnt - 0.18) {
                        limpos.pop();
                    }
                }
                limpos.push(n);
            }
        }
        reg.niveis = limpos;
        return reg;
    }

    // Fichas de cada cadeira com cartas na rua: o stack mais o que está na frente dela, blind incluído. Isso não muda
    // até a rua fechar, então fica o maior valor lido: no quadro das fichas indo para o pote a aposta some antes de o
    // stack mudar. Quadro no meio de animação ou com a conta do pote aberta não entra (ficha voando sem rótulo).
    registrarFichas(reg, s) {
        if (s.assentado === false || s.consistente === false) return;
        for (const a of s.assentos) {
            const stack = a.id === 0 ? s.heroiStack : a.stack;
            if (!a.naMao || stack == null) continue;
            const t = r2(stack + (a.aposta || 0));
            reg.fichas.set(a.id, mesclarStackSeguro(reg.fichas.get(a.id), t));
        }
    }

    // Stack efetivo (pedido do Lucas, 20/11/2026): o que você ainda pode perder na mão, o menor entre o seu e o do maior
    // vilão que segue nela. Quem largou sai da conta; quem ainda vai falar entra (ele pode pagar ou voltar por cima).
    //  - inicio: na régua da chave, o stack do começo da mão sem ante e sem o seu blind. Pelas fichas do começo da mão
    //    de cada um menos o seu blind: o BB com 70 contra o open do UTG que tinha 10 joga 9, a mesma chave do BB que
    //    tivesse só 10 (o blind que ele já pôs é parte dos 10 que o UTG cobre).
    //  - atras: o que sobra atrás no começo desta rua, o campo STACK do pós-flop (no pré o campo é o inicio).
    // Vilão sem stack lido conta como quem cobre você: fica o seu, como era antes, em vez de um efetivo inventado.
    efetivo(rua, viloes, heroiPos) {
        const cobre = (fichas) => {
            let maior = 0;
            for (const id of viloes) {
                const t = fichas ? fichas.get(id) : null;
                if (t == null) return Infinity;
                maior = Math.max(maior, t);
            }
            return viloes.length ? maior : Infinity;
        };
        const pre = this.ruas.PREFLOP;
        const inicio = this.stackInicio == null ? null
            : r2(Math.max(0, Math.min(this.stackInicio, cobre(pre && pre.fichas) - blindDe(heroiPos))));
        const daRua = this.ruas[rua].fichas;
        const atras = rua === 'PREFLOP' || !daRua.has(0) ? null : r2(Math.min(daRua.get(0), cobre(daRua)));
        return { inicio, atras };
    }

    // O efetivo só anda com decisão sua na mesa (o nó do pré ou a ação até você): até a sua vez quem larga sai da conta;
    // depois que você age, quem larga não mexe mais no spot que o painel mostra.
    marcarEfetivo(dec, viloes) {
        const e = this.efetivoRua;
        if (dec.pre || dec.acao || !e || e.rua !== dec.rua || e.inicio == null || (dec.rua !== 'PREFLOP' && e.atras == null)) {
            this.efetivoRua = Object.assign({ rua: dec.rua }, this.efetivo(dec.rua, viloes, dec.heroiPos));
        }
        dec.stackEfetivo = this.efetivoRua.inicio;
        dec.atrasEfetivo = this.efetivoRua.atras;
    }

    atualizar(s) {
        if (!s || !s.heroi || s.heroi.length < 2 || !s.rua) return null;

        const chaveMao = s.heroi.join(' ');

        // Proteção contra cartas trocadas ou sobreposição momentânea (ex: cursor do rato por cima): só vale
        // com um board já visto que continua igual. Vindo do pré (board vazio), cartas novas são mão nova.
        if (this.mao && chaveMao !== this.mao && s.board.length && this.board.length
            && s.board.slice(0, this.board.length).join(' ') === this.board.join(' ')) {
            return null;
        }
        const rua = s.rua;
        const iRua = ORDEM_RUAS.indexOf(rua);

        // Mão nova (cartas trocaram): recomeça do zero. Mesma mão com o board menor = o replayer voltou de
        // rua: as ruas de trás continuam valendo (o tipo de pote e o papel saem delas); só as que vêm depois
        // da rua atual somem.
        if (chaveMao !== this.mao) {
            this.zerar();
            this.mao = chaveMao;
        } else {
            // Impede que uma mesa 9-max oscile para 8-max (ou vice-versa) no meio da mesma mão se um frame escurecer.
            if (this.nAssentosMao != null && s.assentos.length !== this.nAssentosMao) return null;
            if (s.board.length < this.nBoard) {
                for (let i = iRua + 1; i < ORDEM_RUAS.length; i++) delete this.ruas[ORDEM_RUAS[i]];
                if (rua === 'PREFLOP') this.viloesNoFlop = null;
            }
        }
        if (this.nAssentosMao == null && s.consistente !== false) this.nAssentosMao = s.assentos.length;
        this.nBoard = s.board.length;
        this.board = s.board.slice();

        if (s.consistente === false && s.turno === 0 && s.assentado !== false) {
            this.incTurnoSeguidos = (this.incTurnoRua === rua ? this.incTurnoSeguidos : 0) + 1;
            this.incTurnoRua = rua;
        } else if (s.consistente !== false || s.turno !== 0) {
            this.incTurnoSeguidos = 0;
            this.incTurnoRua = rua;
        }
        const vezConfirmada = s.consistente === false && s.turno === 0 && this.incTurnoSeguidos >= 2;
        s._vezConfirmada = vezConfirmada;

        this.fixarPosicoes(s);
        const mesa = this.mesa;
        const posDe = (id) => (mesa ? mesa.pos[id] : null) || null;
        const heroiPos = posDe(0);

        for (let i = 0; i < iRua; i++) if (this.ruas[ORDEM_RUAS[i]]) this.ruas[ORDEM_RUAS[i]].fechou = true;
        const reg = this.registrarNiveis(rua, s);
        this.registrarFichas(reg, s);

        const heroi = s.assentos.find(a => a.id === 0);
        const heroiAposta = heroi ? heroi.aposta : 0;
        const oponentes = s.assentos.filter(a => a.id !== 0 && a.naMao);
        const naMesa = s.assentos.reduce((t, a) => t + (a.aposta || 0), 0);

        const dec = {
            mao: chaveMao,
            heroi: s.heroi,
            board: s.board,
            rua,
            heroiPos,
            nAssentos: s.assentos.length,
            posicoes: mesa ? mesa.pos : null,
            pote: s.pote,
            poteCentro: s.poteCentro,
            // Pote do começo da rua, o que o campo POT do app espera (a física dele soma as apostas vivas por cima): o do
            // centro da mesa; sem ele, o total menos as apostas na mesa. O "Pote: N BB" da mesa já inclui as apostas.
            // Conta do pote aberta (rótulo não lido): nenhum, salvo se a barra de tempo do herói persistiu >= 2 leituras
            // com poteCentro válido (ex.: cursor sobre "Pote: N BB").
            poteRua: (s.consistente === false && !vezConfirmada) ? null : s.poteCentro != null ? s.poteCentro : (s.consistente !== false && s.pote != null) ? r2(s.pote - naMesa) : null,
            heroiStack: s.heroiStack,
            stackInicio: null,        // o seu, do começo da mão (sem ante e blind)
            stackEfetivo: null,       // o que vai para a chave: o efetivo na régua do stackInicio
            atrasEfetivo: null,       // pós-flop: o efetivo atrás no começo da rua (o campo STACK)
            consistente: s.consistente,
            vezConfirmada,
            turnoHeroi: s.turno === 0,
            pre: null,
            contexto: null,
            viloes: null,
            acao: null,
            aguardando: false,
            vez: false               // a ação está em você agora (ninguém com fichas ainda por falar antes)
        };
        const allin = (id) => this.allinNaMao(id, iRua);

        if (rua === 'PREFLOP') {
            // Fica o maior lido no pré: o stack do começo da mão não muda, e o erro de leitura só puxa para baixo (as
            // fichas indo para o pote no fim da rua somem antes de o stack mudar, e esse 28 de quem tinha 30 era a chave
            // do pós-flop inteiro). Quadro no meio de animação ou com a conta do pote aberta não entra.
            if (s.heroiStack != null && heroiPos && s.assentado !== false && s.consistente !== false) {
                const blind = Math.min(blindDe(heroiPos), heroiAposta);
                this.stackInicio = mesclarStackSeguro(this.stackInicio, r2(s.heroiStack + heroiAposta - blind));
            }
            // Você all-in: a placa diz All In (0) ou, sem número, tudo o que você tinha no começo da mão já está na mesa.
            if (heroiPos && heroiAposta > EPS && (s.heroiStack === 0 || (s.heroiStack == null && this.stackInicio != null
                && heroiAposta >= this.stackInicio + blindDe(heroiPos) - EPS))) reg.allin.set(0, heroiAposta);
            dec.stackInicio = this.stackInicio;
            if (mesa && allin(0)) {
                // Sem fichas você não decide mais nada na mão, nem contra o re-shove de quem cobre.
                dec.encerrada = true;
                dec.aguardando = true;
            } else if (mesa) {
                dec.pre = this.decidirPre(s, reg, heroiAposta, oponentes, posDe);
                dec.aguardando = dec.pre == null;
                dec.vez = this.vezPre(s, reg, dec.pre, iRua);
                if (dec.pre && !dec.vez && s.heroiPasso && heroiPos === 'BB' && dec.pre.acao === 'vs_Limp') dec.jaAgiu = true;
                // All-in que cobre o seu stack: o PokerStars oculta o botão Aumento e move o Pago para o slot direito.
                if (dec.pre && dec.pre.allin && s.heroiStack != null && dec.pre.bet >= s.heroiStack + heroiAposta - EPS) dec.semRaise = true;
            }
            if (mesa) this.marcarEfetivo(dec, oponentes.map(a => a.id));
            return dec;
        }

        dec.stackInicio = this.stackInicio;
        if (!mesa) return dec;
        if (s.heroiStack === 0 && heroiAposta > EPS) reg.allin.set(0, heroiAposta);

        dec.contexto = this.contextoDaRua(rua, s, heroiAposta);
        const memoryPFR = this.memoriaPre(s, heroiAposta);
        if (memoryPFR) dec.memoryPFR = memoryPFR;
        const ordemPos = mesa.ordemPos;
        const viloes = oponentes.map(a => a.id).sort((x, y) => ordemPos.indexOf(x) - ordemPos.indexOf(y));
        // Pote que chegou multiway no flop segue multiway até o fim, mesmo com um vilão só (regra do Lucas,
        // 12/10/2026: o UTG larga no flop, o turn é só contra o CO, e a chave continua MW).
        if (rua === 'FLOP' && this.viloesNoFlop == null) this.viloesNoFlop = viloes.length;
        if (viloes.length) {
            const agressor = dec.contexto && dec.contexto.agressor != null && dec.contexto.agressor !== 0 && viloes.includes(dec.contexto.agressor)
                ? posDe(dec.contexto.agressor) : null;
            dec.viloes = {
                multiway: viloes.length > 1 || (this.viloesNoFlop || 0) > 1,
                vilao: posDe(viloes[0]),
                lista: viloes.map(posDe),
                agressor
            };
        }
        // Mão encerrada: você all-in, ou todo vilão que segue na mão all-in e nada seu por pagar. Ninguém decide mais
        // nada até o fim; um Check aqui seria spot inventado (e, lendo duas mesas, roubaria o foco a cada carta).
        const maiorVilao = Math.max(0, ...oponentes.map(a => a.aposta || 0));
        if (allin(0) || s.heroiStack === 0 || (viloes.length && viloes.every(allin) && maiorVilao <= heroiAposta + EPS)) {
            dec.encerrada = true;
            dec.aguardando = true;
        } else {
            dec.acao = this.decidirPos(s, reg, heroiAposta, oponentes, viloes, dec.contexto, posDe, allin);
            dec.aguardando = dec.acao == null;
            dec.vez = this.vezPos(s, reg, dec.acao, heroiAposta, oponentes, iRua);
            if (dec.acao && dec.acao.bet > 0 && s.heroiStack != null && dec.acao.bet >= s.heroiStack + heroiAposta - EPS) dec.semRaise = true;
            if (dec.acao && !dec.vez && maiorVilao <= heroiAposta + EPS && (s.heroiPasso
                || (s.turno != null && s.turno !== 0 && ordemPos.indexOf(s.turno) > ordemPos.indexOf(0)))) {
                dec.jaAgiu = true;
            }
        }
        this.marcarEfetivo(dec, viloes);
        return dec;
    }

    // Cadeira all-in nesta mão, da primeira rua até a atual.
    allinNaMao(id, iRua) {
        for (let i = 0; i <= iRua; i++) {
            const r = this.ruas[ORDEM_RUAS[i]];
            if (r && r.allin && r.allin.has(id)) return true;
        }
        return false;
    }

    // Alguém com cartas e fichas ainda fala antes de você: de depois de `de` (null = começo da ordem) até você, quem
    // não igualou `nivel`. Quem largou não tem cartas; quem limpou ou pagou já igualou; all-in não fala mais.
    alguemFalaAntes(s, ordem, de, nivel, iRua) {
        const n = ordem.length;
        if (!ordem.includes(0)) return false;
        let k = de == null || !ordem.includes(de) ? 0 : (ordem.indexOf(de) + 1) % n;
        for (let passos = 0; passos < n; passos++, k = (k + 1) % n) {
            const id = ordem[k];
            if (id === 0) return false;
            const a = s.assentos.find(x => x.id === id);
            if (a && a.naMao && !this.allinNaMao(id, iRua) && a.aposta < nivel - EPS) return true;
        }
        return false;
    }

    // Sua vez no pré: o nó está montado e ninguém fala antes de você desde o último raise (ou o começo da rodada).
    vezPre(s, reg, pre, iRua) {
        if (!pre) return false;
        if (s.turno != null && s.turno !== 0) return false;
        // Todo mundo largou até o BB: a mão acabou ali, não há decisão.
        if (pre.acao === 'Unopened' && this.mesa.pos[0] === 'BB') return false;
        if (s.heroiPasso && pre.acao === 'vs_Limp' && this.mesa.pos[0] === 'BB') return false;
        const topo = reg.niveis.length ? reg.niveis[reg.niveis.length - 1] : null;
        return !this.alguemFalaAntes(s, this.mesa.ordemPre, topo ? topo.cadeira : null, topo ? topo.valor : 1, iRua);
    }

    // Sua vez no pós: enfrentando aposta, ninguém entre quem apostou e você ainda por pagar. Sem aposta na rua vale a
    // mesma suposição do Check: quem fala antes de você passou (salvo se a barra de tempo estiver noutro jogador ou você já deu Passo).
    vezPos(s, reg, acao, heroiAposta, oponentes, iRua) {
        if (!acao) return false;
        if (s.turno != null && s.turno !== 0) return false;
        const maior = oponentes.reduce((m, a) => (a.aposta > m.aposta ? a : m), { aposta: 0, id: null });
        if (maior.aposta <= heroiAposta + EPS) return !s.heroiPasso;
        const iNivel = reg.niveis.findIndex(n => igual(n.valor, maior.aposta));
        const apostador = iNivel >= 0 ? reg.niveis[iNivel].cadeira : maior.id;
        return !this.alguemFalaAntes(s, this.mesa.ordemPos, apostador, maior.aposta, iRua);
    }

    // Nó do pré-flop. Espelha o _no_pre do Analises/analise/spots.py, que classifica as mãos do histórico
    // com as regras do Lucas: quem limpou e segue na mão conta como caller no squeeze e no all-in (limp do
    // LJ + open do CO = squeeze; limp do UTG + all-in do SB = vs_All-in), Num_Players_In_Pot = todo mundo
    // no pote menos você.
    decidirPre(s, reg, heroiAposta, oponentes, posDe) {
        const niveis = reg.niveis;
        const topo = niveis.length ? niveis[niveis.length - 1] : null;
        const ordemPre = this.mesa.ordemPre;
        const naOrdem = (ids) => ids.slice().sort((x, y) => ordemPre.indexOf(x) - ordemPre.indexOf(y));
        const heroiPos = posDe(0);
        // Limper: segue na mão com exatamente 1 BB e não é o BB (o SB que completou conta).
        const limpers = naOrdem(oponentes.filter(a => igual(a.aposta, 1) && posDe(a.id) !== 'BB').map(a => a.id));

        if (!topo) {
            if (!limpers.length) return { acao: 'Unopened', vilao: null, qtd: 0, callers: [], bet: 0, heroBet: 0 };
            return { acao: 'vs_Limp', vilao: posDe(limpers[0]), qtd: limpers.length, callers: limpers.slice(1).map(posDe), bet: 0, heroBet: 0 };
        }

        // Você está no topo (deu o último raise ou já pagou): a vez não é sua.
        if (heroiAposta >= topo.valor - EPS) return null;

        const agressor = topo.cadeira;
        // Nível all-in: quem o deu ficou sem fichas com esse valor na frente (marcado na rua: a placa pode piscar).
        const nivelAllin = (n) => reg.allin.has(n.cadeira) && igual(reg.allin.get(n.cadeira), n.valor);
        const heroiTotal = s.heroiStack != null ? s.heroiStack + heroiAposta : null;
        // O raise que você enfrenta é all-in se quem deu ficou sem fichas, mesmo tendo menos que você (10bb contra os
        // seus 20: a base tem esse nó como All-in Total, regra de 08/10/2026), ou se ele cobre o seu stack inteiro.
        const topoAllin = nivelAllin(topo) || (heroiTotal != null && topo.valor >= heroiTotal - EPS);
        // Contra all-in a aposta só vale até onde você cobre: o que passa disso volta para ele.
        const bet = topoAllin && heroiTotal != null ? r2(Math.min(topo.valor, heroiTotal)) : topo.valor;
        const iHeroi = niveis.findIndex(n => n.cadeira === 0);
        const callersDoTopo = naOrdem(oponentes.filter(a => a.id !== agressor && igual(a.aposta, topo.valor)).map(a => a.id));
        const pronto = (acao, outros, heroBet = 0) => {
            const r = { acao, vilao: posDe(agressor), qtd: 1 + outros.length, callers: outros.map(posDe).filter(Boolean), bet, heroBet };
            if (topoAllin) r.allin = true;
            return r;
        };

        if (iHeroi >= 0) {
            // O raise é contra o seu: 3-bet no seu open, 4-bet no seu 3-bet. Callers = quem pagou por cima de você e, no
            // 3-bet, o flat do seu open que ainda fala (entre você e o 3-bettor): o 3-bet foi squeeze e a planilha lança
            // esse nó com ele no pote (UTG1 abre, BTN paga, BB squeeza = 2 no pote, Villains BTN; 20/11/2026).
            const acima = oponentes.filter(a => a.id !== agressor && a.aposta > heroiAposta + EPS).map(a => a.id);
            const entre = (id) => ordemPre.indexOf(id) > ordemPre.indexOf(0) && ordemPre.indexOf(id) < ordemPre.indexOf(agressor);
            const flats = iHeroi === 0 ? oponentes.filter(a => a.id !== agressor && igual(a.aposta, heroiAposta) && entre(a.id)).map(a => a.id) : [];
            return pronto(['vs_3Bet', 'vs_4Bet'][iHeroi] || 'vs_5Bet', naOrdem([...acima, ...flats]), r2(heroiAposta));
        }

        // Você já pôs dinheiro sem dar raise: limpou (o SB que completou) ou pagou um raise.
        if (heroiAposta > blindDe(heroiPos) + EPS) {
            // SB completa e o BB aumenta ou vai all-in: raise comum é vs_Raise; shove é vs_All-in. Quem limpou antes
            // e segue na mão (ainda com 1 BB ou já tendo pago o raise/shove) entra no pote como caller (ex.: MAO_AJ:
            // HJ limpa, SB completa, BB vai all-in e HJ paga => vs_All-in contra BB com HJ caller, 2 vilões).
            // Limp fora do SB que leva aumento não tem aba no banco (spots.py devolve None).
            if (heroiPos === 'SB' && igual(heroiAposta, 1)) {
                const outros = naOrdem(oponentes.filter(a => a.id !== agressor && a.aposta >= 1 - EPS).map(a => a.id));
                if (niveis.length === 1 && posDe(agressor) === 'BB') return pronto(topoAllin ? 'vs_All-in' : 'vs_Raise', outros);
                if (niveis.length >= 2 && nivelAllin(niveis[0])) return pronto('vs_All-in', outros);
            }
            // Pagou o open e o 3-bet veio de trás (squeeze em cima do seu call, pedido do Lucas, 20/11/2026): vs 3-bet com
            // `abridor` = de quem era o open (vai nos Villains da planilha). No pote, quem pagou o squeeze e quem pagou o
            // open depois de você e ainda fala (o flat entre você e o 3-bettor); quem fala antes de você segura a vez.
            if (niveis.length === 2 && igual(heroiAposta, niveis[0].valor) && ordemPre.indexOf(agressor) > ordemPre.indexOf(0)) {
                const entre = (id) => ordemPre.indexOf(id) > ordemPre.indexOf(0) && ordemPre.indexOf(id) < ordemPre.indexOf(agressor);
                const flats = oponentes.filter(a => a.id !== agressor && igual(a.aposta, heroiAposta) && entre(a.id)).map(a => a.id);
                const r = pronto('vs_3Bet', naOrdem([...callersDoTopo, ...flats]), r2(heroiAposta));
                r.abridor = posDe(niveis[0].cadeira);
                return r;
            }
            return null;
        }

        // Frio: ninguém deu raise antes de você ainda ter agido.
        if (niveis.length === 1) {
            const outros = naOrdem([...limpers, ...callersDoTopo]);
            return pronto(topoAllin ? 'vs_All-in' : outros.length ? 'Squeeze_Opp' : 'vs_Raise', outros);
        }

        // Dois ou mais raises frios. Aumento por cima de um all-in que ABRIU o pote segue all-in direto, contra
        // quem aumentou por último (spots.py, regra de 02/10/2026).
        const noPote = naOrdem(oponentes.filter(a => a.id !== agressor && (a.aposta > 1 + EPS || limpers.includes(a.id))).map(a => a.id));
        if (nivelAllin(niveis[0])) return pronto('vs_All-in', noPote);
        const r = pronto(['vs_Raise_and_3Bet', 'vs_Raise_and_4Bet'][niveis.length - 2] || 'vs_Raise_and_5Bet', noPote);
        r.qtd = Math.max(2, r.qtd);
        return r;
    }

    investidoNoPre(s, heroiAposta) {
        if (this.stackInicio == null || !s || s.heroiStack == null) return 0;
        return Math.max(0, r2(this.stackInicio - (s.heroiStack + (heroiAposta || 0))));
    }

    memoriaPre(s, heroiAposta) {
        const pre = this.ruas.PREFLOP;
        if (!pre) return null;
        const n = pre.niveis.length;
        if (n >= 2) return 'RR';
        if (n === 1) return 'SRP';
        const inv = this.investidoNoPre(s, heroiAposta);
        return inv >= 5.5 ? 'RR' : inv > 1.5 ? 'SRP' : 'LIMP';
    }

    // Tipo de pote e papel da rua atual pelo que fechou na rua de trás (precisa ter visto essa rua).
    contextoDaRua(rua, s, heroiAposta) {
        const iRua = ORDEM_RUAS.indexOf(rua);
        const anterior = ORDEM_RUAS[iRua - 1];
        const reg = this.ruas[anterior];
        if (!reg) {
            if (anterior !== 'PREFLOP' && ORDEM_RUAS.slice(0, iRua).some(r => this.ruas[r])) {
                return { potType: 'CHECK', papel: 'NEUTRO', agressor: null };
            }
            return null;
        }
        const n = reg.niveis.length;
        const ultimo = n ? reg.niveis[n - 1].cadeira : null;
        if (anterior === 'PREFLOP') {
            if (n === 0) {
                const inv = this.investidoNoPre(s, heroiAposta);
                if (inv > 1.5) {
                    return { potType: inv >= 5.5 ? '3BET' : 'SRP', papel: 'DEFENSOR', agressor: null };
                }
            }
            return {
                potType: n === 0 ? 'LIMP' : (['SRP', '3BET', '4BET'][n - 1] || '5BET'),
                papel: n === 0 ? 'NEUTRO' : (ultimo === 0 ? 'AGRESSOR' : 'DEFENSOR'),
                agressor: ultimo
            };
        }
        return {
            potType: n === 0 ? 'CHECK' : (['SRP', '3BET', '4BET'][n - 1] || '5BET'),
            papel: n === 0 ? 'NEUTRO' : (ultimo === 0 ? 'AGRESSOR' : 'DEFENSOR'),
            agressor: ultimo
        };
    }

    decidirPos(s, reg, heroiAposta, oponentes, viloes, contexto, posDe, allin) {
        if (!viloes.length) return null;
        const maior = oponentes.reduce((m, a) => (a.aposta > m.aposta ? a : m), { aposta: 0, id: null });
        const multiway = viloes.length > 1 || (this.viloesNoFlop || 0) > 1;

        if (maior.aposta > heroiAposta + EPS) {
            const iNivel = reg.niveis.findIndex(n => igual(n.valor, maior.aposta));
            const apostador = iNivel >= 0 ? reg.niveis[iNivel].cadeira : maior.id;
            const vaiAllin = allin(apostador);
            let acao = iNivel <= 0 ? 'Bet' : iNivel === 1 ? '3bet' : '4bet';
            // Allin é o shove que abre a rua, ou o que vem por cima de outro vilão sem ficha sua na rua (multiway).
            // Por cima de ficha sua segue 3bet/4bet, e o all-in vai na categoria (spots.py, regra de 06/10/2026).
            if (vaiAllin && (iNivel <= 0 || heroiAposta <= EPS)) acao = 'Allin';
            const outroCaller = multiway && contexto && contexto.papel === 'DEFENSOR'
                && contexto.agressor != null && apostador !== contexto.agressor;
            const r = {
                acao,
                // Contra all-in a aposta só vale até onde você cobre (8 de quem tinha 8 contra os seus 30 é 8).
                bet: r2(vaiAllin && s.heroiStack != null ? Math.min(maior.aposta, s.heroiStack + heroiAposta) : maior.aposta),
                heroBet: heroiAposta > EPS ? r2(heroiAposta) : 0,
                apostador: posDe(apostador),
                outroCaller
            };
            if (vaiAllin) r.allin = true;
            return r;
        }

        if (maior.aposta <= EPS && heroiAposta <= EPS) {
            // Ninguém apostou. Sem ninguém falando antes de você: Nenhuma. Com alguém antes, passaram para você:
            // Check. Exceções em multiway OOP (alguém ainda fala depois de você, ou agressor atrás):
            //  1) Você DEFENSOR e o agressor NÃO está entre os que falaram antes: quem passou foi outro defensor → Nenhuma.
            //  2) Pote NEUTRO (limp/check, sem agressor) ou sem contexto, com vilão ativo falando depois de você:
            //     quem passou antes foi outro neutro e a ação ainda não fechou → Nenhuma (não PFCC_Check/FCC_Check).
            // Só vira Check se o agressor falou antes (PFR_Check), você é o agressor (PFC_Check) ou você fecha a ação (IP).
            // Quem está all-in não fala mais: não conta como quem passou antes ou depois de você.
            const ordem = this.mesa.ordemPos;
            const antes = viloes.filter(id => ordem.indexOf(id) < ordem.indexOf(0) && !allin(id));
            const depois = viloes.filter(id => ordem.indexOf(id) > ordem.indexOf(0) && !allin(id));
            const papel = contexto ? contexto.papel : null;
            const defensorAntesDoAgressor = multiway && papel === 'DEFENSOR' && !antes.includes(contexto.agressor);
            const neutroComAtras = multiway && (!papel || papel === 'NEUTRO') && depois.length > 0;
            const acao = antes.length && !defensorAntesDoAgressor && !neutroComAtras ? 'Check' : 'No_Action';
            return { acao, bet: 0, heroBet: 0, apostador: null, outroCaller: false };
        }

        return null;
    }
}

function bValor(y) { return y.valor; }

module.exports = { EstadoMao, calcularPosicoes, ORDEM_RUAS };
