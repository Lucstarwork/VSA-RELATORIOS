// Leitura da mesa (Mira): aplica no app o que o leitor viu na mesa do simulador.
//
// Chega pelo evento 'ui-telemetry-update' com a decisão pronta do processo do leitor
// (electron/leitor/estado-mao.js): cartas, rua, posição, nó do pré-flop, tipo de pote, papel,
// vilões e a Ação Até Mim com o tamanho da aposta.
//
// Regras:
//  - Usa os mesmos caminhos do clique (botões dos grupos, cadeira da mesa, funções de seleção), para o
//    app manter as regras dele (vilão plausível, padrões de aposta, linhagem da chave, pote).
//  - Só mexe num campo quando a LEITURA dele muda. Ajuste manual seu fica até a mesa mudar.
//  - Leitura com a conta do pote aberta (rótulo de aposta não lido) não decide ação: melhor o spot
//    ficar como está do que montar um spot errado com certeza.
//  - All-in lido: a Bet Vilão é o all-in real dele (até onde você cobre), não o seu stack, e a categoria
//    é All-in mesmo quando ele tinha menos que você (_marcarAllinLido, no index.html).
//  - Stack: o efetivo, o seu ou o do maior vilão que segue na mão quando ele tem menos (estado-mao.js), na
//    chave e no campo STACK, do pré ao river.
//  - Mão encerrada no all-in (ninguém mais decide nada): o painel fica na última decisão sua.
//  - Múltiplas mesas (até 4 mesas simultâneas): uma aba por mesa, e abas-mesa.js decide qual o painel mostra.
//    Trocar de aba remonta a mão daquela mesa rua a rua, como se o painel a tivesse acompanhado; ajuste
//    manual feito numa aba não viaja com ela.
//
// Depende das funções e do estado globais do index.html (carregado depois dele).
(function () {
    'use strict';

    const NAIPE = { E: '♠', C: '♥', P: '♣', O: '♦' };
    const CLASSE_NAIPE = { E: 'naipe-e', C: 'naipe-c', P: 'naipe-p', O: 'naipe-o' };
    const RUAS = ['PREFLOP', 'FLOP', 'TURN', 'RIVER'];
    let mao = '';
    let nBoard = 0;
    let feito = {};
    const abas = AbasMesa.criar();
    let status = null;       // último mira-status do main (selo MIRA e abas)
    // Por mesa, a mão atual: a última decisão de cada rua e a última leitura. É o que remonta o painel na troca de
    // aba (o tipo de pote clicado no flop crava a memória do pré que a chave do turn e do river usa).
    const historico = [];
    // Por mesa: contexto inteligente (perfis/bounties de C:\HH, HUD do torneio em 1–2 mesas e stacks da mesa).
    const ctxMesas = [];

    window.obterContextoInteligente = function () {
        const ativa = abas.ativa || 0;
        return ctxMesas[ativa] || null;
    };

    function carta(tk) {
        if (!tk || tk.length < 2) return '';
        const sym = tk.slice(0, -1).toUpperCase();
        const naipe = NAIPE[tk.slice(-1).toUpperCase()];
        if (!naipe) return '';
        return (sym === 'T' ? '10' : sym) + naipe;
    }

    const fmt = (v) => String(Math.round(v * 100) / 100);

    // true se o valor lido para o campo mudou desde a última aplicação (e marca como aplicado).
    function mudou(campo, valor) {
        const k = JSON.stringify(valor);
        if (feito[campo] === k) return false;
        feito[campo] = k;
        return true;
    }

    function botao(grupo, id) {
        return document.querySelector('#' + grupo + ' [data-id="' + String(id).replace(/"/g, '') + '"]');
    }

    function clicar(grupo, id, direito) {
        const b = botao(grupo, id);
        if (!b || b.disabled) return false;
        if (direito) b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        else if (b.getAttribute('aria-disabled') !== 'true') b.click();
        else return false;
        return true;
    }

    function escrever(id, valor) {
        const el = document.getElementById(id);
        if (!el) return null;
        el.value = valor;
        el.dataset.padrao = ''; // valor lido da mesa vale como digitado: o padrão do nó não sobrescreve
        return el;
    }

    // ------------------------------------------------------------ partes

    function aplicarCartas(d) {
        const h1 = carta(d.heroi[0]);
        const h2 = carta(d.heroi[1]);
        if (!h1 || !h2) return { ok: false, mudou: false };
        const chave = h1 + '|' + h2;
        const board = (d.board || []).map(carta).filter(Boolean);
        let mudouAlgo = false;
        // Mão nova, ou voltou de rua no replayer: começa limpo e reaplica tudo do retrato.
        if (chave !== mao || board.length < nBoard) {
            novaMao();
            feito = {};
            mudouAlgo = true;
        }
        mao = chave;
        nBoard = board.length;

        const c1 = document.getElementById('carta1');
        const c2 = document.getElementById('carta2');
        if (c1 && c1.value !== h1) { c1.value = h1; colorirInputUniversal(c1); mudouAlgo = true; }
        if (c2 && c2.value !== h2) { c2.value = h2; colorirInputUniversal(c2); mudouAlgo = true; }
        ['flop1', 'flop2', 'flop3', 'turn1', 'river1'].forEach((id, i) => {
            const el = document.getElementById(id);
            const v = board[i] || '';
            if (el && el.value !== v) { el.value = v; colorirInputUniversal(el); mudouAlgo = true; }
        });
        return { ok: true, mudou: mudouAlgo };
    }

    function aplicarPosicao(d) {
        const pos = d.heroiPos;
        if (!pos || !mudou('posicao', pos) || selectedPosicao === pos) return false;
        const cadeira = document.querySelector('#btnGroupPosicao .seat[data-pos="' + pos + '"]');
        if (cadeira) cadeira.click();
        return true;
    }

    function aplicarPre(d) {
        let mudouAlgo = false;
        // Stack efetivo do começo da mão (o seu, ou o do maior vilão que segue na mão quando ele tem menos): é o da chave.
        if (d.stackEfetivo != null && mudou('stackEfetivo', d.stackEfetivo)) {
            const el = document.getElementById('stack');
            if (el) {
                el.value = fmt(d.stackEfetivo);
                _stackDaMao = d.stackEfetivo;
                _renderStack();
                _aplicarPadraoPre();
                mudouAlgo = true;
            }
        }

        const p = d.pre;
        if (!p || (d.consistente === false && !d.vezConfirmada) || !mudou('pre', p)) return mudouAlgo;
        mudouAlgo = true;
        if (selectedAcao !== p.acao) aplicarAcaoSelecionada(p.acao);
        if (p.acao === 'Unopened') return mudouAlgo;

        selectedQuantidade = String(Math.max(1, p.qtd || 1));
        preCallers = (p.callers || []).slice();
        preAbridor = p.abridor || null; // vs 3-bet em cima do seu call: de quem era o open que você pagou
        if (p.vilao) {
            selectedInimigo = p.vilao;
            _vilaoEscolhidoEm = selectedPosicao + '|' + p.acao;
        }
        renderizarBotoesVilao();
        _aplicarPadraoPre();

        // O vs All-in trava a Bet Vilão no seu stack: o shove lido entra no lugar (10 de quem tinha 10, não os seus 20).
        const bet = document.getElementById('betInimigo');
        if (p.bet > 0 && bet && (!bet.disabled || p.acao === 'vs_All-in' || p.allin)) escrever('betInimigo', fmt(p.bet));
        if (p.heroBet > 0) escrever('heroBet', fmt(p.heroBet));
        _marcarAllinLido('PREFLOP', p.acao, p.allin ? p.bet : 0);
        return mudouAlgo;
    }

    function aplicarPos(d) {
        let mudouAlgo = false;
        // Stack efetivo do começo da mão (o da chave) entre você e quem segue na mão: também quando a mão chega já no
        // pós-flop, na troca de aba.
        if (d.stackEfetivo != null && mudou('stackEfetivo', d.stackEfetivo)) {
            _stackDaMao = d.stackEfetivo;
            _renderStack();
            mudouAlgo = true;
        }
        // Pote do começo da rua, lido da mesa = digitado: trava a re-derivação do livro-caixa. É o do centro, não o
        // "Pote" total da mesa: a física soma as apostas vivas por cima, e com o total elas entravam duas vezes (a
        // aposta de 5 num pote de 10 virava 33%, Bet_Small, em vez de 50%, e as pot odds saíam boas demais).
        // Pote e stack pós-flop só entram de quadro consistente (ou confirmado): impede que um "Pote: 343" sem vírgula
        // trave #pot em 343 BB (SPR ~0.05 = pot-committed falso!) antes da releitura!
        const confiavelPos = d.consistente !== false || d.vezConfirmada;
        if (confiavelPos && d.poteRua != null && mudou('pote|' + d.rua, d.poteRua)) {
            const el = document.getElementById('pot');
            if (el) { el.value = fmt(d.poteRua); _confirmarPotManual(); mudouAlgo = true; }
        }
        // No pós-flop o campo STACK é o efetivo atrás no começo da rua: o seu, ou o do maior vilão que segue na mão
        // quando ele tem menos. Do começo da rua, não o de agora: a física do app põe a Minha Bet por cima dele.
        if (confiavelPos && d.atrasEfetivo != null && mudou('atras|' + d.rua, d.atrasEfetivo)) {
            const el = document.getElementById('stack');
            if (el) {
                el.value = fmt(d.atrasEfetivo);
                _stackEstado = { estimado: false, motivo: '' };
                _renderStack();
                mudouAlgo = true;
            }
        }

        if (d.memoryPFR && mudou('memoryPFR', d.memoryPFR) && typeof memoryPFR !== 'undefined') {
            memoryPFR = d.memoryPFR;
            mudouAlgo = true;
        }

        const c = d.contexto;
        if (c && mudou('contexto|' + d.rua, c)) {
            clicar('btnGroupPotType', c.potType);
            clicar('btnGroupHeroRole', c.papel);
            mudouAlgo = true;
        }

        const v = d.viloes;
        if (v && mudou('viloes|' + d.rua, v)) {
            if (!v.multiway) {
                if (postMultiway) selecionarVilao('__MW__');
                if (v.vilao && postVillainPos !== v.vilao) selecionarVilao(v.vilao);
            } else {
                if (!postMultiway) selecionarVilao('__MW__');
                postViloes = _ordemMesa(v.lista.filter(Boolean));
                if (typeof postPermitidos !== 'undefined' && postPermitidos) {
                    postPermitidos = _ordemMesa([...postPermitidos, ...postViloes]);
                }
                postAgressor = (postHeroRole === 'DEFENSOR' && v.agressor && postViloes.includes(v.agressor)) ? v.agressor : null;
                _aposMudarViloes();
            }
            mudouAlgo = true;
        }

        const a = d.acao;
        if (a && (d.consistente !== false || d.vezConfirmada) && mudou('acao|' + d.rua, a)) {
            window.postApostador = a.apostador || null;
            clicar('btnGroupFlopAction', a.acao, a.outroCaller);
            const bet = document.getElementById('betInimigo');
            // Shove do vilão: a Bet Vilão é o all-in dele (até onde você cobre), não o seu stack que o Vilão Allin põe.
            if (a.bet > 0 && bet && (a.allin || (a.acao !== 'Allin' && !bet.disabled))) escrever('betInimigo', fmt(a.bet));
            if (a.heroBet > 0) escrever('heroBet', fmt(a.heroBet));
            else if (a.acao === '3bet' || a.acao === '4bet') escrever('heroBet', '');
            _marcarAllinLido(d.rua, postFlopAction, a.allin ? a.bet : 0);
            (window.calcularFisicaPoker || calcularFisicaPoker)();
            mudouAlgo = true;
        }
        return mudouAlgo;
    }

    let aguardandoVeredito = false;
    let fase1Chegou = false;
    let timerVeredito = null;
    function liberarVereditoFoco() {
        aguardandoVeredito = false;
        fase1Chegou = false;
        clearTimeout(timerVeredito);
        const agora = Date.now();
        const vis = AbasMesa.visiveis(abas, agora);
        const lista = status && Array.isArray(status.mesas) ? status.mesas : [];
        publicarFoco(vis, lista, agora);
    }
    function marcarAguardandoVeredito() {
        aguardandoVeredito = true;
        fase1Chegou = false;
        clearTimeout(timerVeredito);
        timerVeredito = setTimeout(() => {
            if (!aguardandoVeredito) return;
            liberarVereditoFoco();
            pintarAbas();
        }, 450);
    }

    function aplicar(d, { silencioso = false, forcarMotor = false } = {}) {
        if (!d || !Array.isArray(d.heroi) || d.heroi.length < 2) return;
        // All-in que fechou a mão: ninguém decide mais nada, o painel fica na sua última decisão.
        if (d.encerrada) return;
        const c = aplicarCartas(d);
        if (!c.ok) return;
        let mudouAlgo = c.mudou;
        // Posição antes da rua: a troca de rua deriva o pós-flop do pré, que depende da cadeira.
        if (aplicarPosicao(d)) mudouAlgo = true;
        if (d.rua && currentStreet !== d.rua) { window.postApostador = null; setStreet(d.rua); mudouAlgo = true; }
        if (d.rua === 'PREFLOP') { if (aplicarPre(d)) mudouAlgo = true; }
        else { if (aplicarPos(d)) mudouAlgo = true; }
        if (!silencioso && (mudouAlgo || forcarMotor)) {
            marcarAguardandoVeredito();
            atualizarTravaCartas();
            dispararMotor();
        }
    }

    function aplicarSeguro(d, opts) {
        try {
            aplicar(d, opts);
        } catch (err) {
            console.warn('[leitura-mesa] não aplicou a leitura:', err);
        }
    }

    // ------------------------------------------------------------ várias mesas (até 4)

    const QUAD_CURTO = ['↖ M1', '↗ M2', '↙ M3', '↘ M4'];
    const QUAD_FAIXA = ['↖ MESA 1', '↗ MESA 2', '↙ MESA 3', '↘ MESA 4'];
    const QUAD_TITULO = ['Mesa 1 (Sup. Esq.)', 'Mesa 2 (Sup. Dir.)', 'Mesa 3 (Inf. Esq.)', 'Mesa 4 (Inf. Dir.)'];

    function rotuloAba(i, total) {
        if (total > 2 || i > 1) return QUAD_CURTO[i] || ('M' + (i + 1));
        return i === 0 ? '◀ Mesa 1' : 'Mesa 2 ▶';
    }
    function rotuloFaixa(i, total) {
        if (total > 2 || i > 1) return QUAD_FAIXA[i] || ('MESA ' + (i + 1));
        return i === 0 ? '◀ MESA 1 · ESQ' : 'MESA 2 · DIR ▶';
    }
    function rotuloFila(i, total) {
        if (total > 2 || i > 1) return QUAD_CURTO[i] || ('M' + (i + 1));
        return i === 0 ? '◀ M1 FILA' : 'M2 FILA ▶';
    }
    function tituloMesa(i, total) {
        if (total > 2 || i > 1) return QUAD_TITULO[i] || ('Mesa ' + (i + 1));
        return i === 0 ? 'Mesa 1 (Esquerda)' : 'Mesa 2 (Direita)';
    }

    function guardar(i, d) {
        let h = historico[i];
        if (!h || h.mao !== d.mao) h = historico[i] = { mao: d.mao, ruas: {}, ultima: null };
        // Replayer voltou de rua: as decisões das ruas da frente ainda não aconteceram.
        for (const r of RUAS.slice(RUAS.indexOf(d.rua) + 1)) delete h.ruas[r];
        const confiavel = d.consistente !== false || d.vezConfirmada;
        const jaTemRuaValida = !!(h.ruas[d.rua] && h.ruas[d.rua].consistente !== false);
        // Nunca sobrescreve a decisão limpa de uma rua em segundo plano com um quadro inconsistente (ficha voando/cursor):
        // senão, ao trocar de aba para essa mesa, `remontar` perderia a aposta do vilão e mostraria Check!
        if ((d.pre || d.acao || (d.contexto && !h.ruas[d.rua])) && !d.encerrada && (confiavel || !jaTemRuaValida)) {
            h.ruas[d.rua] = d;
        }
        if (!h.ultima || h.ultima.rua !== d.rua || confiavel || h.ultima.consistente === false) {
            h.ultima = d;
        }
        const prev = ctxMesas[i] || {};
        ctxMesas[i] = {
            mesa: i,
            nMesas: d.nMesas || prev.nMesas || 1,
            ctxHH: d.ctxHH !== undefined ? d.ctxHH : (prev.ctxHH || null),
            torneioHud: (d.nMesas && d.nMesas > 2) ? null : (d.torneioHud !== undefined ? d.torneioHud : (prev.torneioHud || null)),
            stacksAssentos: d.stacksAssentos || prev.stacksAssentos || null,
            heroiPos: d.heroiPos || prev.heroiPos || null,
            heroiStack: d.heroiStack != null ? d.heroiStack : prev.heroiStack,
            stackInicio: d.stackInicio != null ? d.stackInicio : prev.stackInicio
        };
    }

    // Painel na mesa i: a mão dela do zero, rua por rua, pelo mesmo caminho da leitura ao vivo.
    // As ruas anteriores rodam em modo silencioso para não disparar 3-4 renders piscando no painel antes da rua atual.
    function remontar(i) {
        const h = historico[i];
        mao = '';
        nBoard = 0;
        feito = {};
        marcarAguardandoVeredito();
        if (!h) return;
        const passos = [];
        for (const r of RUAS) if (h.ruas[r] && h.ruas[r] !== h.ultima) passos.push(h.ruas[r]);
        if (h.ultima && !h.ultima.encerrada) passos.push(h.ultima);
        passos.forEach((p, idx) => {
            const ultimo = idx === passos.length - 1;
            aplicarSeguro(p, ultimo ? { forcarMotor: true } : { silencioso: true });
        });
    }

    function mostrarMesa(i, sozinho) {
        remontar(i);
        pintarSelo();
        pintarAbas();
        if (sozinho) piscarAba(i);
    }

    // A aba da mesa que veio sozinha para o painel acende um instante: foi a ação que chegou em você.
    function piscarAba(i) {
        const el = document.querySelector('#abasMesa [data-mesa="' + i + '"]');
        if (!el) return;
        el.classList.remove('chegou');
        void el.offsetWidth;
        el.classList.add('chegou');
    }

    function lerVereditoFoco(dec) {
        if (aguardandoVeredito || !dec) return null;
        const el = document.getElementById('resActionText');
        const resultBox = document.getElementById('resultState');
        if (!el || (resultBox && resultBox.classList.contains('hidden'))) return null;
        const partes = Array.from(el.childNodes)
            .map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim())
            .filter(Boolean);
        // Evita redundância "ALL-IN · 100% · 13.3BB (ALL-IN)" quando a ação principal já é ALL-IN.
        if (partes.length >= 3 && /ALL[-\s]?IN/i.test(partes[0])) {
            partes[2] = partes[2].replace(/\s*\(ALL[-\s]?IN\)\s*/i, '').trim();
        }
        const limpas = partes.filter(Boolean);
        const bruto = limpas.join(' · ');
        if (!bruto || /^N\/A$/i.test(bruto) || /^AGUARDANDO/i.test(bruto)) return null;

        const tipoRec = (typeof _recExibida !== 'undefined' && _recExibida && _recExibida.tipo)
            ? String(_recExibida.tipo).toUpperCase() : '';
        const up = (tipoRec || limpas[0] || bruto).toUpperCase();

        let slot = null;
        let cor = 'raise';
        if (/FOLD|DESIST/.test(up)) {
            slot = 0;
            cor = 'fold';
        } else if (/CHECK|PASSO/.test(up)) {
            slot = 1;
            cor = 'call';
        } else if (/CALL|PAGO|LIMP/.test(up)) {
            // All-in que cobre o seu stack: o PokerStars oculta o Aumento e move o Pago para o slot direito (2).
            slot = dec.semRaise ? 2 : 1;
            cor = 'call';
        } else if (/ALL[-\s]?IN|SHOVE|JAM/.test(up)) {
            slot = 2;
            cor = 'allin';
        } else if (/RAISE|BET|3BET|4BET|5BET|ISO|SQUEEZE|AUMENT|APOST/.test(up)) {
            slot = 2;
            cor = 'raise';
        }

        return { texto: bruto, partes: limpas, slot, cor };
    }

    let ultimoFocoJson = '';
    function publicarFoco(vis, lista, agora) {
        if (vis.length < 1) {
            const payload = JSON.stringify({ ativa: 0, total: 0, mesas: [], veredito: null });
            if (payload !== ultimoFocoJson) {
                ultimoFocoJson = payload;
                console.debug('[fckgto:foco]' + payload);
            }
            return;
        }
        const total = Math.max(vis.length, lista.length);
        const maior = Math.max(lista.length, vis.reduce((acc, k) => Math.max(acc, k + 1), 0));
        const mesas = Array.from({ length: maior }, (_, i) => {
            const m = abas.mesas[i];
            const d = m && m.dec;
            const estado = (lista[i] || {}).estado;
            const suaVez = AbasMesa.esperando(abas, i, agora);
            const naMao = !!d && (estado === 'lendo' || estado === 'parcial' || (estado === 'sem-mesa' && suaVez));
            const maoTxt = naMao ? d.heroi.map(carta).join(' ') : '';
            const posTxt = naMao ? (d.heroiPos || '') : '';
            return {
                vez: suaVez,
                resumo: [maoTxt, posTxt].filter(Boolean).join(' · ')
            };
        });
        const ativaDec = abas.mesas[abas.ativa] && abas.mesas[abas.ativa].dec;
        const veredito = mesas[abas.ativa] && mesas[abas.ativa].vez ? lerVereditoFoco(ativaDec) : null;
        const payload = JSON.stringify({ ativa: abas.ativa, total, mesas, veredito });
        if (payload !== ultimoFocoJson) {
            ultimoFocoJson = payload;
            console.debug('[fckgto:foco]' + payload);
        }
    }

    function pintarFaixaAtiva(vis, lista, agora) {
        const faixa = document.getElementById('mesaAtivaFaixa');
        if (!faixa) return;
        if (vis.length < 2) {
            faixa.hidden = true;
            return;
        }
        faixa.hidden = false;
        const total = Math.max(vis.length, lista.length);
        const i = abas.ativa;
        const m = abas.mesas[i];
        const d = m && m.dec;
        const estado = (lista[i] || {}).estado;
        const suaVez = AbasMesa.esperando(abas, i, agora);
        const naMao = !!d && (estado === 'lendo' || estado === 'parcial' || (estado === 'sem-mesa' && suaVez));
        const naFila = vis
            .filter((k) => k !== i && AbasMesa.esperando(abas, k, agora))
            .sort((a, b) => ((abas.mesas[a] && abas.mesas[a].desde) || 0) - ((abas.mesas[b] && abas.mesas[b].desde) || 0));

        faixa.dataset.mesa = String(i);
        faixa.dataset.vez = suaVez ? '1' : '0';
        const lado = document.getElementById('mesaAtivaLado');
        const maoEl = document.getElementById('mesaAtivaMao');
        const posEl = document.getElementById('mesaAtivaPos');
        const seloEl = document.getElementById('mesaAtivaSelo');
        const filasBox = document.getElementById('mesaAtivaFilas');
        if (lado) lado.textContent = rotuloFaixa(i, total);
        if (maoEl) {
            maoEl.textContent = '';
            if (naMao) {
                d.heroi.forEach((tk, k) => {
                    if (k) maoEl.appendChild(document.createTextNode(' '));
                    const s = document.createElement('span');
                    s.className = CLASSE_NAIPE[tk.slice(-1).toUpperCase()] || '';
                    s.textContent = carta(tk);
                    maoEl.appendChild(s);
                });
            }
        }
        if (posEl) posEl.textContent = naMao ? (d.heroiPos || '') : (estado === 'fora' ? 'FORA' : '');
        if (seloEl) seloEl.textContent = suaVez ? 'SUA VEZ' : 'AGUARDANDO';
        if (filasBox) {
            const sigFila = (total > 2 ? '4|' : '2|') + naFila.join(',');
            filasBox.hidden = naFila.length === 0;
            if (filasBox.dataset.sig !== sigFila) {
                filasBox.dataset.sig = sigFila;
                filasBox.textContent = '';
                naFila.forEach((k) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'mesa-ativa-fila';
                    btn.dataset.outra = String(k);
                    btn.textContent = rotuloFila(k, total);
                    btn.title = 'Ir para ' + tituloMesa(k, total) + ' (na fila)';
                    btn.onclick = () => {
                        AbasMesa.escolher(abas, k, Date.now());
                        mostrarMesa(k, false);
                        reavaliarDepois();
                    };
                    filasBox.appendChild(btn);
                });
            }
        }
    }

    function pintarAbas() {
        const caixa = document.getElementById('abasMesa');
        if (!caixa) return;
        const agora = Date.now();
        const vis = AbasMesa.visiveis(abas, agora);
        const lista = status && Array.isArray(status.mesas) ? status.mesas : [];
        pintarFaixaAtiva(vis, lista, agora);
        publicarFoco(vis, lista, agora);
        if (vis.length < 2) {
            caixa.hidden = true;
            caixa.dataset.qtd = String(vis.length);
            caixa.textContent = '';
            return;
        }
        const total = Math.max(vis.length, lista.length);
        caixa.hidden = false;
        caixa.dataset.qtd = String(vis.length);
        for (const el of [...caixa.children]) if (!vis.includes(Number(el.dataset.mesa))) el.remove();
        vis.forEach((i) => {
            let el = caixa.querySelector('[data-mesa="' + i + '"]');
            if (!el) {
                el = document.createElement('button');
                el.type = 'button';
                el.className = 'aba-mesa';
                el.dataset.mesa = String(i);
                el.addEventListener('click', () => {
                    // Na aba que já está no painel, o clique refaz o spot da leitura (desfaz ajuste manual).
                    AbasMesa.escolher(abas, i, Date.now());
                    mostrarMesa(i, false);
                    reavaliarDepois();
                });
                el.addEventListener('animationend', () => el.classList.remove('chegou'));
                caixa.appendChild(el);
            }
            const m = abas.mesas[i];
            const d = m && m.dec;
            const estado = (lista[i] || {}).estado;
            const suaVez = AbasMesa.esperando(abas, i, agora);
            const naMao = !!d && (estado === 'lendo' || estado === 'parcial' || (estado === 'sem-mesa' && suaVez));
            // O selo chega a cada quadro lido: a aba só é redesenhada quando o que ela mostra mudou.
            const assinatura = [naMao ? d.heroi.join(' ') + '|' + (d.heroiPos || '') : estado, suaVez, i === abas.ativa, total > 2 ? 4 : 2].join('|');
            if (el.dataset.assinatura === assinatura) return;
            el.dataset.assinatura = assinatura;
            el.textContent = '';
            const nome = document.createElement('span');
            nome.className = 'aba-nome';
            nome.textContent = rotuloAba(i, total);
            const cartas = document.createElement('span');
            cartas.className = 'aba-mao';
            if (naMao) {
                d.heroi.forEach((tk, k) => {
                    if (k) cartas.appendChild(document.createTextNode(' '));
                    const s = document.createElement('span');
                    s.className = CLASSE_NAIPE[tk.slice(-1).toUpperCase()] || '';
                    s.textContent = carta(tk);
                    cartas.appendChild(s);
                });
            }
            const pos = document.createElement('span');
            pos.className = 'aba-pos';
            pos.textContent = naMao ? (d.heroiPos || '') : estado === 'fora' ? 'fora' : 'sem mesa';
            const vez = document.createElement('span');
            vez.className = 'aba-vez';
            vez.textContent = total > 2 ? 'Vez' : 'Sua vez';
            el.append(nome, cartas, pos, vez);
            el.dataset.vez = suaVez ? '1' : '0';
            el.setAttribute('aria-pressed', String(i === abas.ativa));
            el.title = [tituloMesa(i, total), cartas.textContent, pos.textContent, suaVez ? 'a ação está em você' : '']
                .filter(Boolean).join(' · ');
        });
    }

    // Sem leitura nova a fila também anda: a dúvida (cartas cobertas, "não é a sua vez" no mesmo nó) vira certeza com
    // o tempo, e a trava de 1,5 s do clique acaba.
    let relogio = null;
    function reavaliarDepois() {
        clearTimeout(relogio);
        const ms = Math.max(AbasMesa.DUVIDA_MS, abas.travaAte - Date.now()) + 50;
        relogio = setTimeout(() => {
            try {
                const antes = abas.ativa;
                const mostrar = AbasMesa.reavaliar(abas, Date.now());
                if (mostrar !== antes) mostrarMesa(mostrar, true);
                pintarAbas();
            } catch (err) {
                console.warn('[leitura-mesa] abas:', err);
            }
        }, ms);
    }

    window.addEventListener('hh-contexto', (ev) => {
        try {
            const det = ev && ev.detail;
            if (!det) return;
            const i = det.mesa || 0;
            const prev = ctxMesas[i] || { mesa: i };
            ctxMesas[i] = Object.assign({}, prev, { ctxHH: det.ctxHH || null });
            if (historico[i] && historico[i].ultima) historico[i].ultima.ctxHH = det.ctxHH || null;
            if (i === (abas.ativa || 0) && typeof window.__atualizarContextoInteligente === 'function') {
                window.__atualizarContextoInteligente();
            }
        } catch (err) {
            console.warn('[leitura-mesa] hh-contexto:', err);
        }
    });

    window.addEventListener('ui-telemetry-update', (ev) => {
        try {
            const d = ev && ev.detail;
            if (!d || !Array.isArray(d.heroi) || d.heroi.length < 2) return;
            const i = d.mesa || 0;
            guardar(i, d);
            const antes = abas.ativa;
            const mostrar = AbasMesa.chegou(abas, i, d, Date.now());
            if (mostrar !== antes) mostrarMesa(mostrar, true);
            else if (i === mostrar) aplicarSeguro(d);
            pintarAbas();
            reavaliarDepois();
        } catch (err) {
            console.warn('[leitura-mesa] não aplicou a leitura:', err);
        }
    });

    // ------------------------------------------------------------ selo MIRA no cabeçalho

    const TEXTO_ESTADO = {
        lendo: 'Lendo a mesa',
        fora: 'Mesa lida · você fora da mão',
        parcial: 'Leitura parcial: a conta do pote não fecha, confira o encaixe',
        'sem-mesa': 'Sem mesa na área: deixe a mesa à vista (Ctrl+M recalibra)',
        calibrando: 'Calibrando a área da mesa',
        'sem-area': 'Área da mesa não fixada: abra a Mira (Ctrl+M)',
        desativada: 'Mira desativada: a tela não está sendo lida'
    };

    // O selo mostra a mesa que está no painel.
    function pintarSelo() {
        const selo = document.getElementById('miraBadge');
        if (!status || !selo) return;
        const lista = Array.isArray(status.mesas) ? status.mesas : [];
        const s = lista[abas.ativa] || status;
        const duas = AbasMesa.visiveis(abas, Date.now()).length > 1;
        selo.dataset.estado = s.estado;
        const base = TEXTO_ESTADO[s.estado] || 'Mira';
        selo.title = (duas ? 'Mesa ' + (abas.ativa + 1) + ': ' : '')
            + (s.resumo && (s.estado === 'lendo' || s.estado === 'parcial' || s.estado === 'fora') ? base + ' · ' + s.resumo : base)
            + (s.estado === 'desativada' ? '\nClique ou Ctrl+M para reativar' : '\nClique ou Ctrl+M para calibrar');
    }

    window.addEventListener('mira-status', (ev) => {
        const s = ev && ev.detail;
        if (!s) return;
        status = s;
        try {
            const lista = Array.isArray(s.mesas) && s.mesas.length ? s.mesas : [{ estado: s.estado, resumo: s.resumo }];
            const antes = abas.ativa;
            const mostrar = AbasMesa.status(abas, lista, Date.now());
            if (mostrar !== antes) mostrarMesa(mostrar, true);
            pintarAbas();
            reavaliarDepois();
        } catch (err) {
            console.warn('[leitura-mesa] abas:', err);
        }
        pintarSelo();
    });

    // Assim que o motor GTO termina de desenhar o veredito (#resActionText), libera e atualiza o botão destacado no overlay.
    // Quando a Fase 2 (equidade real pós-flop ou Monte Carlo multiway pré-flop) está em andamento, segura a publicação até
    // a Fase 2 concluir (com fallback máximo de 320 ms) para não acender borda CALL/BET da Fase 1 que vira FOLD 50 ms depois.
    const aoAtualizarVeredito = () => {
        fase1Chegou = true;
        if (window.__fase2Pendente) {
            aguardandoVeredito = true;
            clearTimeout(timerVeredito);
            timerVeredito = setTimeout(() => {
                if (!aguardandoVeredito) return;
                liberarVereditoFoco();
            }, 320);
            return;
        }
        liberarVereditoFoco();
    };
    window.__aoConcluirFase2 = () => {
        // Sempre republica o foco ao fim da Fase 2 (mesmo se o timeout de 320ms já tiver disparado antes em CPU cheia),
        // garantindo que o overlay na mesa reflita o veredito final pós-equidade/clamp!
        if (!fase1Chegou && !aguardandoVeredito) {
            const agora = Date.now();
            const vis = AbasMesa.visiveis(abas, agora);
            const lista = status && Array.isArray(status.mesas) ? status.mesas : [];
            publicarFoco(vis, lista, agora);
            return;
        }
        liberarVereditoFoco();
    };
    const resEl = document.getElementById('resActionText');
    if (resEl && typeof MutationObserver !== 'undefined') {
        new MutationObserver(aoAtualizarVeredito).observe(resEl, { childList: true, characterData: true, subtree: true });
    }
    const resBox = document.getElementById('resultState');
    if (resBox && typeof MutationObserver !== 'undefined') {
        new MutationObserver(aoAtualizarVeredito).observe(resBox, { attributes: true, attributeFilter: ['class'] });
    }
})();
