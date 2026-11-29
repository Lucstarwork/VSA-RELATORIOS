// Detecção de mudança da janela de captura (olho.html): decide quando a mesa mudou de verdade e quando a
// imagem assentou, comparando miniaturas RGBA da área da mesa.
//
// Até a 2.38.0 era a diferença MÉDIA de uma miniatura 64x35, com limiar 1,2. Uma ação isolada (open, call,
// aposta no flop: fichas + rótulo "N BB" + a palavra na placa) ocupa menos de 1% da mesa e dava 0,4 a 0,6 de
// média: o quadro nunca era mandado ao leitor, e a ação só aparecia no app quando algo grande mudava depois
// (carta nova, várias ações juntas), ou não aparecia. Medido no Chromium com os prints de 16/11/2026.
//
// Agora conta CÉLULAS alteradas numa miniatura 160x82 (cada célula ~9x9 px da mesa): uma ação isolada mexe
// 30 a 53 células acima do limiar; dois prints da mesma cena, 0.
//
// Puro (só arrays): roda na janela de captura e nos testes.

const SIG_W = 160;
const SIG_H = 82;
const LIMIAR_CELULA = 32;   // maior diferença de canal que faz a célula contar como alterada
const MIN_CELULAS = 6;      // células alteradas a partir das quais o quadro é outro
const AGITO_MAX = 10;
const AGITO_VOLATIL = 8;    // célula que muda em quase toda amostra é animação contínua: fica de fora

class VigiaMudanca {
    constructor() {
        this.zerar();
    }

    zerar() {
        this.anterior = null;   // última amostra
        this.enviada = null;    // última amostra mandada ao leitor
        this.agito = new Uint8Array(SIG_W * SIG_H);
    }

    // Células alteradas entre duas miniaturas RGBA, fora as voláteis.
    contar(a, b) {
        if (!a || !b || a.length !== b.length) return Infinity;
        let n = 0;
        for (let i = 0, c = 0; i < a.length; i += 4, c++) {
            if (this.agito[c] >= AGITO_VOLATIL) continue;
            const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
            if (d > LIMIAR_CELULA) n++;
        }
        return n;
    }

    // Registra uma amostra nova. Devolve true se a imagem está mexendo (mudou desde a amostra anterior).
    // Uma célula que muda sobe 2 no agito e a que fica parada desce 1: animação contínua (um anel de tempo,
    // um brilho) passa de AGITO_VOLATIL em poucas amostras e para de segurar a leitura; a ficha que chega e
    // fica parada nunca passa.
    amostra(sig) {
        const ant = this.anterior;
        this.anterior = sig;
        if (!ant || ant.length !== sig.length) return true;
        let mexeu = 0;
        for (let i = 0, c = 0; i < sig.length; i += 4, c++) {
            const d = Math.max(Math.abs(sig[i] - ant[i]), Math.abs(sig[i + 1] - ant[i + 1]), Math.abs(sig[i + 2] - ant[i + 2]));
            if (d > LIMIAR_CELULA) {
                this.agito[c] = Math.min(AGITO_MAX, this.agito[c] + 2);
                if (this.agito[c] < AGITO_VOLATIL) mexeu++;
            } else if (this.agito[c]) {
                this.agito[c]--;
            }
        }
        return mexeu >= MIN_CELULAS;
    }

    // A amostra é outra mesa em relação à última mandada? minimo = 1 serve para a releitura de segurança.
    novaDesdeEnvio(sig, minimo = MIN_CELULAS) {
        return !this.enviada || this.contar(sig, this.enviada) >= minimo;
    }

    // Mudança sutil em mesas reduzidas (~50%, 3–4 mesas): a barra de tempo de 2 px sob a placa do herói ou a palavra
    // "Passo" tem delta 12..30 por célula na miniatura 160x82 (abaixo de LIMIAR_CELULA = 32). Usado só na releitura.
    mudouSutil(sig) {
        const b = this.enviada;
        if (!b || !sig || sig.length !== b.length) return true;
        let sutil = 0;
        let heroiTurno = 0;
        const yHeroiIni = SIG_H - 7;
        for (let i = 0, c = 0; i < sig.length; i += 4, c++) {
            if (this.agito[c] >= AGITO_VOLATIL) continue;
            const d = Math.max(Math.abs(sig[i] - b[i]), Math.abs(sig[i + 1] - b[i + 1]), Math.abs(sig[i + 2] - b[i + 2]));
            if (d > 14) sutil++;
            const y = (c / SIG_W) | 0;
            const x = c - y * SIG_W;
            if (y >= yHeroiIni && x >= 60 && x <= 100 && d > 10) heroiTurno++;
        }
        return sutil >= 3 || heroiTurno >= 2;
    }

    marcarEnviada(sig) {
        this.enviada = sig;
    }
}

module.exports = { VigiaMudanca, SIG_W, SIG_H, LIMIAR_CELULA, MIN_CELULAS };
