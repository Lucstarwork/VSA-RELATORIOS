// desktop/public/abas-mesa.js
// Duas mesas na Mira (dois estudos lado a lado no replayer): qual delas o painel mostra. Puro, sem DOM: roda no app
// (leitura-mesa.js) e nos testes.
//
// Fila (pedido do Lucas, 20/11/2026): o painel fica na mesa em que a ação chegou em você PRIMEIRO, e só depois que
// você age nela vai sozinho para a outra. Antes mandava a última que chegou, e ela roubava o painel no meio da decisão.
//  - decisão nova na outra mesa enquanto a do painel ainda espera você: entra na fila e espera;
//  - você agiu na mesa do painel (pagou, aumentou, largou, a mão acabou): ela cede para a que espera há mais tempo;
//  - painel numa mesa que não espera nada: a decisão nova da outra traz ela na hora;
//  - "não é mais a sua vez" sem você ter posto ficha (cursor em cima das cartas, rótulo que o OCR perdeu) só vale
//    depois de 0,8 s seguidos; antes disso a mesa segue no mesmo lugar da fila;
//  - clique numa aba fixa a escolha até você agir nela; numa mesa que não espera nada, só uma decisão nova da outra
//    mesa tira você, e nunca no primeiro 1,5 s;
//  - mesa sem leitura há mais de 10 s some das abas (replayer fechado ou coberto). Com uma mesa só não há abas.
//
// "Decisão sua" é o `vez` do leitor (electron/leitor/estado-mao.js: ninguém com fichas ainda por falar antes de você).
// Mão encerrada no all-in não pede nada.

(function (global) {
  'use strict';

  const TRAVA_MS = 1500;
  const SUMIR_MS = 10000;
  const DUVIDA_MS = 800;
  const FIXADA_OCIOSA_MS = 8000;
  const VIVA = { lendo: true, parcial: true, fora: true };

  function criar() {
    return { ativa: 0, fixada: false, fixadaNo: null, fixadaEm: 0, travaAte: 0, mesas: [] };
  }

  // pede: a última leitura que valia pediu decisão sua. pedidoEm/desde: qual decisão e desde quando ela espera você (o
  // lugar na fila). foraDesde/duvidaDesde: desde quando há sinal, ainda não firme, de que ela foi embora.
  function mesa(est, i) {
    while (est.mesas.length <= i) {
      est.mesas.push({ dec: null, pede: false, pedidoEm: null, desde: 0, foraDesde: null, duvidaDesde: null, vistaEm: -Infinity });
    }
    return est.mesas[i];
  }

  const pede = (dec) => !!(dec && dec.vez && !dec.encerrada);

  // A decisão é a mesma enquanto você não age nela: mesma mão, rua, nó e o que você já pôs na rua. Pote, callers e o
  // valor relido da aposta ficam de fora: o OCR relendo um rótulo não tira a mesa do lugar dela na fila.
  function pontoDe(dec) {
    const no = dec.pre || dec.acao || {};
    return [dec.mao, (dec.board || []).join(' '), dec.rua, no.acao, no.heroBet || 0].join('|');
  }

  const visivel = (m, agora) => !!m && agora - m.vistaEm <= SUMIR_MS;
  const firme = (desde, agora) => desde != null && agora - desde >= DUVIDA_MS;

  // A mesa espera você: pediu decisão e ainda não há sinal firme de que você agiu.
  const espera = (m, agora) => !!m && m.pede && !firme(m.foraDesde, agora) && !firme(m.duvidaDesde, agora);

  function visiveis(est, agora) {
    return est.mesas.map((m, i) => (visivel(m, agora) ? i : -1)).filter(i => i >= 0);
  }

  // A mesa visível que espera você há mais tempo (null = nenhuma).
  function primeiraDaFila(est, agora) {
    let k = null;
    for (const i of visiveis(est, agora)) {
      const m = est.mesas[i];
      if (espera(m, agora) && (k == null || m.desde < est.mesas[k].desde)) k = i;
    }
    return k;
  }

  // Painel na primeira da fila, salvo a escolha sua que ainda vale. Devolve a mesa que o painel mostra.
  function acomodar(est, agora) {
    const a = est.mesas[est.ativa];
    if (!visivel(a, agora)) {
      const outras = visiveis(est, agora).filter(i => i !== est.ativa);
      if (outras.length) {
        est.ativa = primeiraDaFila(est, agora) ?? outras[0];
        est.fixada = false;
      }
      return est.ativa;
    }
    if (est.fixada) {
      // A aba clicada fica até você agir na decisão que ela tinha (ou passou a ter) para você.
      if (espera(a, agora)) {
        if (est.fixadaNo == null) est.fixadaNo = a.pedidoEm;
        else if (est.fixadaNo !== a.pedidoEm) est.fixada = false;
      } else if (est.fixadaNo != null) {
        est.fixada = false;
      } else if (agora >= est.travaAte) {
        // Aba clicada ociosa (fixadaNo == null): se uma decisão nova chegou em outra mesa durante
        // os 1,5 s de trava (m.desde > est.fixadaEm), ou se outra mesa já esperava e a ociosa ficou
        // parada além do limite de segurança (FIXADA_OCIOSA_MS), solta a fixação para evitar starvation.
        const fixadaEm = est.fixadaEm || 0;
        const precisaCeder = visiveis(est, agora).some((i) => {
          if (i === est.ativa) return false;
          const m = est.mesas[i];
          if (!espera(m, agora)) return false;
          return m.desde > fixadaEm || (agora - fixadaEm >= FIXADA_OCIOSA_MS);
        });
        if (precisaCeder) est.fixada = false;
      }
    }
    if (est.fixada || agora < est.travaAte) return est.ativa;
    const k = primeiraDaFila(est, agora);
    if (k != null) est.ativa = k;
    return est.ativa;
  }

  // Chegou a decisão da mesa i (leitura nova). Devolve a mesa que o painel mostra agora.
  function chegou(est, i, dec, agora) {
    const m = mesa(est, i);
    m.dec = dec;
    m.vistaEm = agora;
    m.foraDesde = null; // leitura com as suas cartas
    let nova = false;
    // Conta do pote aberta (rótulo coberto, OCR): um quadro isolado no mesmo nó não mexe na fila.
    // Porém, se a MÃO TROCOU, encerrou ou você já agiu, limpa o pedido antigo imediatamente — senão
    // uma mesa em AGUARDANDO (vez=false) com pote inconsistente travava na frente de outra em SUA VEZ!
    const maoMudou = !!(m.pedidoEm && dec.mao && !m.pedidoEm.startsWith(dec.mao + '|'));
    if (dec.consistente !== false || dec.vezConfirmada) {
      if (pede(dec)) {
        const p = pontoDe(dec);
        nova = p !== m.pedidoEm;
        if (nova) {
          m.pedidoEm = p;
          m.desde = agora;
        }
        m.pede = true;
        m.duvidaDesde = null;
      } else if (m.pede && !dec.encerrada && !dec.jaAgiu && pontoDe(dec) === m.pedidoEm) {
        // O mesmo nó dizendo que não é mais a sua vez, sem ficha sua nova (nem Passo/barra de tempo adiante): dúvida até ficar firme.
        if (m.duvidaDesde == null) m.duvidaDesde = agora;
      } else {
        m.pede = false;
        m.pedidoEm = null;
        m.duvidaDesde = null;
      }
    } else if (m.pede) {
      if (maoMudou || dec.encerrada || dec.jaAgiu) {
        m.pede = false;
        m.pedidoEm = null;
        m.duvidaDesde = null;
      } else if (!pede(dec)) {
        // Mesma mão dizendo que não é mais sua vez com pote aberto: segura por DUVIDA_MS (0,8s),
        // e se continuar sem ser sua vez libera a fila para a mesa que está em SUA VEZ.
        if (m.duvidaDesde == null) m.duvidaDesde = agora;
      } else {
        m.duvidaDesde = null;
      }
    }
    // Decisão nova lá fora e a aba que você escolheu não espera nada: a escolha cede (passado o 1,5 s do clique).
    if (nova && i !== est.ativa && est.fixada && !espera(est.mesas[est.ativa], agora) && agora >= est.travaAte) est.fixada = false;
    return acomodar(est, agora);
  }

  // Estado da leitura de cada mesa (mira-status do main): [{ estado }]. Devolve a mesa que o painel mostra agora.
  function status(est, lista, agora) {
    est.mesas.length = Math.min(est.mesas.length, lista.length);
    lista.forEach((s, i) => {
      const m = mesa(est, i);
      if (!s) return;
      if (VIVA[s.estado]) m.vistaEm = agora;
      // Sem as suas cartas na mesa: você largou, a mão acabou ou o cursor está em cima delas. Só vale firme.
      if (s.estado === 'fora') {
        if (m.foraDesde == null) m.foraDesde = agora;
      } else if (s.estado === 'lendo' || s.estado === 'parcial') {
        m.foraDesde = null;
      }
    });
    if (est.ativa >= est.mesas.length) est.ativa = 0;
    return acomodar(est, agora);
  }

  // Clique numa aba.
  function escolher(est, i, agora) {
    const m = mesa(est, i);
    est.ativa = i;
    est.fixada = true;
    est.fixadaNo = espera(m, agora) ? m.pedidoEm : null;
    est.fixadaEm = agora;
    est.travaAte = agora + TRAVA_MS;
    return i;
  }

  // Sem leitura nova: a dúvida que ficou firme e o fim da trava do clique também andam a fila.
  const reavaliar = acomodar;
  const esperando = (est, i, agora) => espera(est.mesas[i], agora);

  global.AbasMesa = { criar, chegou, status, escolher, reavaliar, esperando, visiveis, TRAVA_MS, SUMIR_MS, DUVIDA_MS, FIXADA_OCIOSA_MS };
})(typeof window !== 'undefined' ? window : globalThis);

// Ponte CommonJS pros testes em node.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).AbasMesa;
}
