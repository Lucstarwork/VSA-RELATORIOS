// desktop/public/apex-cockpit.js
// Camada visual tática SystemUI:
//  1) Motor de 5 Temas com Sorteio Diário Travado (1 tema por dia civil local, sem repetição em dias seguidos e sem troca manual);
//  2) Presets rápidos de Stack (12/20/30/50/100 BB) e Sizing de Aposta contextual (Pré e Pós-Flop);
//  3) Marcador visual de Pot Odds direto no trilho de SUA MÃO + Faixa Tática (Pot · Odds · SPR · Geo);
//  4) Matriz 169 Interativa ao vivo (Range do Herói no Spot + Range do Vilão, com clique para testar qualquer mão);
//  5) Atalhos rápidos de teclado (F1–F4 troca rua, Alt+N Nova Mão, Alt+M Matriz 169, Esc fecha modal).
// Isolado e defensivo: nunca altera a matemática do motor nem intercepta pontes IPC da Mira.

(function (global) {
  'use strict';

  const DAILY_THEME_KEY = 'SYS_DAILY_THEME_LOCK_v1';
  const DAILY_THEMES = ['cyan', 'gold', 'matrix', 'violet', 'crimson'];
  const RANKS_13 = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'];
  let modoMatriz169 = 'heroi'; // 'heroi' | 'vilao'

  // Lê variáveis top-level `let` do index.html com fallback seguro para `window`
  function lerEstadoUI() {
    const rua = (typeof currentStreet !== 'undefined' && currentStreet)
      ? currentStreet
      : (global.currentStreet || 'PREFLOP');
    const pos = (typeof selectedPosicao !== 'undefined' && selectedPosicao)
      ? selectedPosicao
      : (global.selectedPosicao || '-');
    const acao = (typeof selectedAcao !== 'undefined' && selectedAcao)
      ? selectedAcao
      : (global.selectedAcao || 'Unopened');
    const vil = (typeof selectedInimigo !== 'undefined' && selectedInimigo)
      ? selectedInimigo
      : (global.selectedInimigo || '-');
    const qtd = (typeof selectedQuantidade !== 'undefined' && selectedQuantidade != null)
      ? String(selectedQuantidade)
      : String(global.selectedQuantidade || '0');
    return { rua, pos, acao, vil, qtd };
  }

  // ---------------------------------------------------------------------------
  // 1. Motor de 5 Temas — Sorteio Diário Travado (1 por dia, imutável no período)
  // ---------------------------------------------------------------------------
  function dataLocalHoje() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function hashDataDeterministico(dataStr) {
    let h = 2166136261;
    for (let i = 0; i < dataStr.length; i++) {
      h ^= dataStr.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h >>> 0);
  }

  function resolverTemaDoDia() {
    const hoje = dataLocalHoje();
    let anterior = null;
    try {
      if (global.localStorage) {
        const bruto = global.localStorage.getItem(DAILY_THEME_KEY);
        if (bruto) {
          const salvo = JSON.parse(bruto);
          if (salvo && salvo.date === hoje && DAILY_THEMES.includes(salvo.theme)) {
            return salvo.theme;
          }
          if (salvo && DAILY_THEMES.includes(salvo.theme)) {
            anterior = salvo.theme;
          }
        }
      }
    } catch (_) {}

    // Novo dia civil (ou 1ª abertura): sorteia entre os 5 conjuntos sem repetir o de ontem
    const candidatos = anterior
      ? DAILY_THEMES.filter(t => t !== anterior)
      : DAILY_THEMES.slice();
    const idx = Math.floor(Math.random() * candidatos.length);
    const sorteado = candidatos[idx] || DAILY_THEMES[hashDataDeterministico(hoje) % DAILY_THEMES.length];

    try {
      if (global.localStorage) {
        global.localStorage.setItem(DAILY_THEME_KEY, JSON.stringify({ date: hoje, theme: sorteado }));
      }
    } catch (_) {}
    return sorteado;
  }

  const temaTravadoHoje = resolverTemaDoDia();
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute('data-theme', temaTravadoHoje);
  }

  // ---------------------------------------------------------------------------
  // 2. Presets Rápidos de Stack e Bet Vilão
  // ---------------------------------------------------------------------------
  function aplicarStackPreset(bb) {
    const el = document.getElementById('stack');
    if (!el) return;
    el.value = String(bb);
    if (typeof global.handleStackInput === 'function') global.handleStackInput();
    else if (typeof global.dispararMotor === 'function') global.dispararMotor();
  }

  function renderizarPresetsBet() {
    const box = document.getElementById('apexBetPresets');
    const betEl = document.getElementById('betInimigo');
    if (!box || !betEl) return;
    const { rua } = lerEstadoUI();
    const desab = !!betEl.disabled;
    box.classList.toggle('is-disabled', desab);

    const itens = rua === 'PREFLOP'
      ? [
          { lbl: '2x',   fn: () => definirBetPre(2.0) },
          { lbl: '2.5x', fn: () => definirBetPre(2.5) },
          { lbl: '3x',   fn: () => definirBetPre(3.0) },
          { lbl: '7.5',  fn: () => definirBetPre(7.5) },
          { lbl: 'ALL',  fn: () => { if (typeof global.vilaoAllin === 'function') global.vilaoAllin(); } }
        ]
      : [
          { lbl: '33%',  fn: () => definirBetPctPos(0.33) },
          { lbl: '50%',  fn: () => definirBetPctPos(0.50) },
          { lbl: '75%',  fn: () => definirBetPctPos(0.75) },
          { lbl: '100%', fn: () => definirBetPctPos(1.00) },
          { lbl: 'ALL',  fn: () => { if (typeof global.vilaoAllin === 'function') global.vilaoAllin(); } }
        ];

    const chave = rua + '|' + (desab ? '0' : '1');
    if (box.dataset.sig === chave) return;
    box.dataset.sig = chave;
    box.innerHTML = '';
    itens.forEach((it) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'apex-preset-chip';
      b.disabled = desab;
      b.textContent = it.lbl;
      b.onclick = (ev) => {
        ev.preventDefault();
        if (betEl.disabled) return;
        it.fn();
      };
      box.appendChild(b);
    });
  }

  function definirBetPre(val) {
    const betEl = document.getElementById('betInimigo');
    if (!betEl || betEl.disabled) return;
    betEl.value = String(val);
    betEl.dataset.padrao = '';
    if (typeof global.dispararMotor === 'function') global.dispararMotor();
  }

  function definirBetPctPos(pct) {
    const betEl = document.getElementById('betInimigo');
    const potEl = document.getElementById('pot');
    if (!betEl || betEl.disabled) return;
    const pot = parseFloat(String((potEl && potEl.value) || '0').replace(',', '.')) || 0;
    const heroBet = parseFloat(String((document.getElementById('heroBet') || {}).value || '0').replace(',', '.')) || 0;
    const base = pot > 0 ? pot + heroBet * 2 : 6;
    const calc = Math.max(0.5, Math.round((heroBet + base * pct) * 10) / 10);
    betEl.value = calc.toFixed(1).replace(/\.0$/, '');
    betEl.dataset.padrao = '';
    if (typeof global.dispararMotor === 'function') global.dispararMotor();
  }

  // ---------------------------------------------------------------------------
  // 3. Aura Semântica do Veredito + Faixa Tática (Pot · Odds · SPR · Geo) + Tick de Pot Odds
  //    Cálculo 100% puro (zero escrita em inputs/#visor*)
  // ---------------------------------------------------------------------------
  function lerFisicaPura() {
    const { rua } = lerEstadoUI();
    const numEl = (id) => {
      const el = document.getElementById(id);
      return el ? (parseFloat(String(el.value || '0').replace(',', '.')) || 0) : 0;
    };
    const stackEfetivo = Math.max(0, numEl('stack'));
    const betVilao = numEl('betInimigo');
    const heroBet = numEl('heroBet');
    let potInicial = numEl('pot');
    let potTotal = potInicial;
    let paraPagar = 0;

    if (typeof global.PotEngine !== 'undefined') {
      if (rua === 'PREFLOP' && typeof _snapPre === 'function') {
        const pre = global.PotEngine.potePreFlop(_snapPre());
        potInicial = pre.pot;
        potTotal = pre.pot;
        paraPagar = pre.paraPagar;
      } else if (rua !== 'PREFLOP') {
        const pos = global.PotEngine.potePosFlop({
          potInicial, heroBet, villainBet: betVilao, stackEfetivo
        });
        potTotal = pos.pot;
        paraPagar = pos.paraPagar;
      }
    }

    const spr = rua === 'PREFLOP'
      ? (potTotal > 0 ? stackEfetivo / potTotal : stackEfetivo)
      : (potInicial > 0 ? stackEfetivo / potInicial : stackEfetivo);
    const potOdds = paraPagar > 0 && (potTotal + paraPagar) > 0
      ? (paraPagar / (potTotal + paraPagar)) * 100
      : 0;

    let geoTxt = '—';
    if (rua !== 'PREFLOP') {
      const nRuas = rua === 'FLOP' ? 3 : (rua === 'TURN' ? 2 : 1);
      if (spr <= 0) geoTxt = 'ALL-IN';
      else {
        const gf = (Math.pow(1 + 2 * spr, 1 / nRuas) - 1) / 2;
        geoTxt = Math.round(gf * 100) + '%';
      }
    } else if (paraPagar > 0) {
      geoTxt = paraPagar.toFixed(1) + ' BB';
    }

    return { potTotal, paraPagar, potOdds, spr, geoTxt };
  }

  function setTextIfChanged(el, txt) {
    if (el && el.textContent !== txt) el.textContent = txt;
  }

  function sincronizarTelemetriaTatica() {
    try {
      // Reforça trava de integridade: mantém sempre o tema sorteado para o dia atual
      if (typeof document !== 'undefined' && document.documentElement) {
        if (document.documentElement.getAttribute('data-theme') !== temaTravadoHoje) {
          document.documentElement.setAttribute('data-theme', temaTravadoHoje);
        }
      }

      renderizarPresetsBet();

      const resEl = document.getElementById('resActionText');
      const boxEl = document.getElementById('actionDisplayBox');
      if (resEl && boxEl) {
        const txt = String(resEl.textContent || '').toUpperCase();
        let tom = 'neutro';
        if (/FOLD|DESIST/.test(txt)) tom = 'fold';
        else if (/ALL[-\s]?IN|SHOVE|JAM/.test(txt)) tom = 'allin';
        else if (/RAISE|BET|3BET|4BET|5BET|ISO|SQUEEZE/.test(txt)) tom = 'raise';
        else if (/CALL|PAGO|LIMP/.test(txt)) tom = 'call';
        else if (/CHECK|PASSO/.test(txt)) tom = 'check';
        if (boxEl.dataset.tom !== tom) boxEl.dataset.tom = tom;
      }

      const fisica = lerFisicaPura();
      const potEl = document.getElementById('apexHudPot');
      const oddsEl = document.getElementById('apexHudOdds');
      const sprEl = document.getElementById('apexHudSpr');
      const geoEl = document.getElementById('apexHudGeo');
      const tickEl = document.getElementById('apexPotOddsTick');

      setTextIfChanged(potEl, (Number(fisica.potTotal) || 0).toFixed(1) + ' BB');
      const po = Number(fisica.potOdds) || 0;
      if (oddsEl) {
        setTextIfChanged(oddsEl, po > 0.05 ? po.toFixed(1) + '%' : 'CHECK');
        oddsEl.style.color = po >= 38 ? '#FDA4AF' : (po > 0.05 ? '#FDE047' : 'var(--ink-2)');
      }
      const spr = Number(fisica.spr);
      if (sprEl) {
        if (isFinite(spr) && spr >= 0 && spr < 99) {
          const tagSpr = spr <= 1.5 ? 'COMMIT' : (spr <= 3.8 ? 'MÉDIO' : 'DEEP');
          setTextIfChanged(sprEl, spr.toFixed(1) + ' · ' + tagSpr);
          sprEl.style.color = spr <= 1.5 ? '#FDA4AF' : (spr <= 3.8 ? '#FDE047' : '#67E8F9');
        } else {
          setTextIfChanged(sprEl, '—');
          sprEl.style.color = 'var(--ink-2)';
        }
      }
      setTextIfChanged(geoEl, fisica.geoTxt);
      if (tickEl) {
        if (po >= 3 && po <= 96) {
          tickEl.hidden = false;
          tickEl.style.left = po.toFixed(1) + '%';
          tickEl.title = 'Pot Odds necessárias: ' + po.toFixed(1) + '% (acima do traço = EV+ bruto)';
        } else {
          tickEl.hidden = true;
        }
      }
    } catch (_) {}
  }

  // ---------------------------------------------------------------------------
  // 4. Matriz 169 Interativa ao Vivo (Visualizer + Seletor de Mão em 1 clique)
  // ---------------------------------------------------------------------------
  function nomeCelula169(i, j) {
    if (i === j) return RANKS_13[i] + RANKS_13[j];
    if (i < j) return RANKS_13[i] + RANKS_13[j] + 's';
    return RANKS_13[j] + RANKS_13[i] + 'o';
  }

  function combosDaCelula(i, j) {
    return i === j ? 6 : (i < j ? 4 : 12);
  }

  function exemploCartasDaMao169(mao169) {
    const r1 = mao169[0] === 'T' ? '10' : mao169[0];
    const r2 = mao169[1] === 'T' ? '10' : mao169[1];
    if (mao169.length === 2) return [r1 + '♠', r2 + '♥'];
    if (mao169[2] === 's') return [r1 + '♠', r2 + '♠'];
    return [r1 + '♠', r2 + '♦'];
  }

  function selecionarMaoDaMatriz(mao169) {
    try {
      const [h1, h2] = exemploCartasDaMao169(mao169);
      const c1 = document.getElementById('carta1');
      const c2 = document.getElementById('carta2');
      if (!c1 || !c2) return;
      c1.value = h1;
      c2.value = h2;
      if (typeof global.colorirInputUniversal === 'function') {
        global.colorirInputUniversal(c1);
        global.colorirInputUniversal(c2);
      }
      if (typeof global.atualizarTravaCartas === 'function') global.atualizarTravaCartas();
      if (typeof global.dispararMotor === 'function') global.dispararMotor();
      setTimeout(() => {
        const m = document.getElementById('apexRangeModal');
        if (m && !m.hidden) renderizarMatriz169();
      }, 60);
    } catch (_) {}
  }

  function definirModoMatriz169(modo) {
    modoMatriz169 = modo === 'vilao' ? 'vilao' : 'heroi';
    renderizarMatriz169();
  }

  function renderizarMatriz169() {
    const gridEl = document.getElementById('apexMatrixGrid');
    const subEl = document.getElementById('apexMatrixSub');
    const kpiEl = document.getElementById('apexMatrixKpi');
    const btnH = document.getElementById('btnMatrixModoHeroi');
    const btnV = document.getElementById('btnMatrixModoVilao');
    if (!gridEl || typeof global.PreflopEngine === 'undefined') return;

    if (btnH) btnH.classList.toggle('active', modoMatriz169 === 'heroi');
    if (btnV) btnV.classList.toggle('active', modoMatriz169 === 'vilao');

    const est = lerEstadoUI();
    const pos = est.pos !== '-' ? est.pos : 'BTN';
    const acao = est.acao || 'Unopened';
    const vil = est.vil !== '-' ? est.vil : (pos === 'BTN' ? 'BB' : 'BTN');
    const stk = parseFloat(String((document.getElementById('stack') || {}).value || '30').replace(',', '.')) || 30;
    const betV = parseFloat(String((document.getElementById('betInimigo') || {}).value || '0').replace(',', '.')) || 0;
    const heroBetV = parseFloat(String((document.getElementById('heroBet') || {}).value || '0').replace(',', '.')) || 0;
    const qtd = Math.max(1, parseInt(est.qtd, 10) || 1);

    let betCat = '';
    try {
      if (typeof calcularBetRaiseCategory === 'function' && acao !== 'Unopened') {
        const ctxCat = typeof _ctxCategoriaPre === 'function' ? _ctxCategoriaPre() : undefined;
        betCat = calcularBetRaiseCategory(betV || 2.2, acao, vil, stk, ctxCat);
      }
    } catch (_) {}

    const c1 = (document.getElementById('carta1') || {}).value || '';
    const c2 = (document.getElementById('carta2') || {}).value || '';
    let maoAtual = '';
    const parseFn = typeof parseCardString === 'function' ? parseCardString : global.parseCardString;
    if (c1.length >= 2 && c2.length >= 2 && typeof parseFn === 'function') {
      const p1 = parseFn(c1), p2 = parseFn(c2);
      if (p1 && p2) maoAtual = global.PreflopEngine.classeDe(p1, p2);
    }

    const Pe = global.PreflopEngine;
    const interno = Pe._interno || {};
    let sp = null;
    try {
      sp = interno.montarSpot ? interno.montarSpot({
        acao,
        heroPos: pos,
        vilaoPos: acao === 'Unopened' ? '-' : vil,
        qtd: acao === 'Unopened' ? 0 : qtd,
        stack: stk,
        betVilao: acao === 'Unopened' ? 0 : (betV || 2.2),
        heroBet: heroBetV,
        betCat
      }) : null;
    } catch (_) {}

    let combosAtivos = 0;
    let html = '';

    let vRangeObj = (sp && sp.viloes && sp.viloes[0] && sp.viloes[0].w) ? sp.viloes[0] : null;
    if (modoMatriz169 === 'vilao' && !vRangeObj && acao === 'Unopened' && interno.rangeFlat) {
      const defPos = pos === 'BB' ? 'SB' : 'BB';
      const rf = interno.rangeFlat(defPos, pos, stk);
      if (rf && rf.w) vRangeObj = { pos: defPos, papel: 'DEFESA vs ' + pos, w: rf.w };
    }

    if (modoMatriz169 === 'vilao' && vRangeObj && vRangeObj.w) {
      const wArr = vRangeObj.w;
      if (subEl) subEl.textContent = `Range do Vilão (${vRangeObj.pos || vil} · ${vRangeObj.papel || acao}) @ ${Math.round(stk)} BB`;
      for (let i = 0; i < 13; i++) {
        for (let j = 0; j < 13; j++) {
          const mao = nomeCelula169(i, j);
          const idx = interno.IDX ? interno.IDX.get(mao) : -1;
          const peso = (idx >= 0 && wArr[idx] != null) ? Math.max(0, Math.min(1, wArr[idx])) : 0;
          combosAtivos += peso * combosDaCelula(i, j);
          const ehHero = mao === maoAtual;
          const alpha = peso > 0.01 ? (0.14 + 0.72 * peso).toFixed(2) : '0';
          const bg = peso > 0.01 ? `rgba(244, 63, 94, ${alpha})` : 'var(--bg-input)';
          const corTxt = peso >= 0.45 ? '#FFF' : (peso > 0.05 ? '#FECDD3' : 'var(--ink-3)');
          html += `<button type="button" class="apex-mcell${ehHero ? ' is-hero' : ''}" style="background:${bg};color:${corTxt};" onclick="ApexCockpit.pickHand('${mao}')" title="${mao}: ${(peso * 100).toFixed(0)}% no range de ${vRangeObj.pos || vil} (clique para testar esta mão)">${mao}</button>`;
        }
      }
    } else {
      // Índices de preflop-engine.js: A_RAISE=0, A_ALLIN=1, A_LIMP=2, A_CALL=3, A_FOLD=4
      const contArr = new Float32Array(169);
      const aggArr = new Float32Array(169);
      let fonteHero = 'modelo';
      try {
        let modCont = null, modAgg = null;
        if (sp && sp.acao === 'Unopened' && interno.rangeRFI) {
          modAgg = interno.rangeRFI(pos, stk, [0, 1]).w;
          const rC = interno.rangeRFI(pos, stk, [0, 1, 2]);
          modCont = rC.w;
          fonteHero = rC.fonte || 'RFI';
        } else if (sp && interno.poteSpot && interno.continuaModelo) {
          const pote = interno.poteSpot(sp);
          const req = pote.paraPagar > 0 ? pote.paraPagar / (pote.pot + pote.paraPagar) : 0;
          const eqs = (sp.viloes[0] && interno.eqTodas) ? interno.eqTodas(sp.viloes[0].w) : null;
          modCont = sp.modelo === 'TUDO'
            ? new Float32Array(169).fill(1)
            : interno.continuaModelo(sp.modelo, eqs, req, sp.hero, sp.S, sp.chegada, sp.tipoNo, sp.larguraFixa);
          const larg = interno.largura ? interno.largura(modCont) : 0.2;
          modAgg = (interno.topo && interno.apr)
            ? interno.topo(eqs || interno.apr().Q, Math.max(0.025, larg * 0.28), modCont)
            : new Float32Array(169);
        }

        if (sp && sp.noHero) {
          const r = sp.noHero;
          let estudadas = 0;
          for (let k = 0; k < 169; k++) if (r.tem[k]) estudadas++;
          const completo = estudadas >= 155;
          fonteHero = completo ? 'solver DB' : `solver DB + modelo (${estudadas}/169)`;
          for (let k = 0; k < 169; k++) {
            const ch = sp.chegada ? sp.chegada[k] : 1;
            if (r.tem[k]) {
              contArr[k] = ch * Math.max(0, Math.min(1, 1 - r.f[k * 5 + 4]));
              aggArr[k] = ch * Math.max(0, Math.min(1, r.f[k * 5 + 0] + r.f[k * 5 + 1]));
            } else if (!completo && modCont) {
              contArr[k] = modCont[k] || 0;
              aggArr[k] = modAgg ? (modAgg[k] || 0) : 0;
            }
          }
        } else if (modCont) {
          for (let k = 0; k < 169; k++) {
            contArr[k] = modCont[k] || 0;
            aggArr[k] = modAgg ? (modAgg[k] || 0) : 0;
          }
        }
      } catch (_) {}

      if (subEl) subEl.textContent = `Estratégia do Herói (${pos} · ${acao.replace(/_/g, ' ')} · ${Math.round(stk)} BB · ${fonteHero})`;
      for (let i = 0; i < 13; i++) {
        for (let j = 0; j < 13; j++) {
          const mao = nomeCelula169(i, j);
          const idx = interno.IDX ? interno.IDX.get(mao) : -1;
          const cVal = idx >= 0 ? contArr[idx] : 0;
          const aVal = idx >= 0 ? aggArr[idx] : 0;
          combosAtivos += cVal * combosDaCelula(i, j);

          let regiao = 'FORA';
          let cls = 'r-fora';
          if (aVal >= 0.45 && cVal >= 0.50) { regiao = 'AGRESSÃO / VALOR'; cls = 'r-valor'; }
          else if (cVal >= 0.50) { regiao = 'CALL / DEFESA'; cls = 'r-continua'; }
          else if (cVal >= 0.14) { regiao = 'MIX / BORDA'; cls = 'r-marginal'; }
          const ehHero = mao === maoAtual;
          const det = cVal > 0.01 ? `Jogável ${(cVal * 100).toFixed(0)}% (Raise ${(aVal * 100).toFixed(0)}%)` : 'Fold 100%';
          html += `<button type="button" class="apex-mcell ${cls}${ehHero ? ' is-hero' : ''}" onclick="ApexCockpit.pickHand('${mao}')" title="${mao} · ${regiao} — ${det} (clique para carregar)">${mao}</button>`;
        }
      }
    }

    gridEl.innerHTML = html;
    if (kpiEl) {
      const pctTotal = (combosAtivos / 1326) * 100;
      kpiEl.innerHTML = `<span><b>${Math.round(combosAtivos)}</b> combos</span><span>·</span><span><b>${pctTotal.toFixed(1)}%</b> do baralho</span>${maoAtual ? `<span>·</span><span style="color:var(--accent)">Mão atual: <b>${maoAtual}</b></span>` : ''}`;
    }
  }

  function toggleRangeModal() {
    const m = document.getElementById('apexRangeModal');
    if (!m) return;
    if (m.hidden) {
      m.hidden = false;
      renderizarMatriz169();
    } else {
      m.hidden = true;
    }
  }

  function fecharRangeModal() {
    const m = document.getElementById('apexRangeModal');
    if (m) m.hidden = true;
  }

  // ---------------------------------------------------------------------------
  // 5. Inicialização & Atalhos de Teclado
  // ---------------------------------------------------------------------------
  let _rafSync = 0;
  function agendarSincronizacao() {
    if (_rafSync) return;
    const oculto = typeof document !== 'undefined' && document.hidden;
    const agendar = (!oculto && typeof global.requestAnimationFrame === 'function')
      ? global.requestAnimationFrame
      : (fn) => setTimeout(fn, 16);
    _rafSync = agendar(() => {
      _rafSync = 0;
      sincronizarTelemetriaTatica();
    });
  }

  function minimizarParaMesa() {
    console.debug('[fckgto:janela:ocultar]');
  }

  function iniciar() {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('data-theme', temaTravadoHoje);
    }
    sincronizarTelemetriaTatica();

    const alvosObs = ['resActionText', 'equityBarValue', 'topStatusBadge'];
    const obs = new MutationObserver(agendarSincronizacao);
    alvosObs.forEach((id) => {
      const el = document.getElementById(id);
      if (el) obs.observe(el, { childList: true, characterData: true, subtree: true });
    });

    document.addEventListener('input', agendarSincronizacao, { passive: true });
    document.addEventListener('click', agendarSincronizacao, { passive: true });

    const betEl = document.getElementById('betInimigo');
    if (betEl) {
      new MutationObserver(() => renderizarPresetsBet()).observe(betEl, { attributes: true, attributeFilter: ['disabled'] });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        fecharRangeModal();
        return;
      }
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      const digitando = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (!digitando && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === 'F1') { e.preventDefault(); if (typeof global.setStreet === 'function') global.setStreet('PREFLOP'); }
        else if (e.key === 'F2') { e.preventDefault(); if (typeof global.setStreet === 'function') global.setStreet('FLOP'); }
        else if (e.key === 'F3') { e.preventDefault(); if (typeof global.setStreet === 'function') global.setStreet('TURN'); }
        else if (e.key === 'F4') { e.preventDefault(); if (typeof global.setStreet === 'function') global.setStreet('RIVER'); }
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const k = String(e.key || '').toLowerCase();
        if (k === 'n') { e.preventDefault(); if (typeof global.novaMao === 'function') global.novaMao(); }
        else if (k === 'm') { e.preventDefault(); toggleRangeModal(); }
      }
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else setTimeout(iniciar, 0);
  }

  // Sem função pública de trocar tema: o tema do dia fica travado durante todo o período diário
  global.ApexCockpit = Object.freeze({
    temaDoDia: () => temaTravadoHoje,
    conjuntosDisponiveis: () => DAILY_THEMES.slice(),
    minimizarParaMesa,
    stackPreset: aplicarStackPreset,
    toggleRangeModal,
    fecharRangeModal,
    modoMatriz: definirModoMatriz169,
    pickHand: selecionarMaoDaMatriz,
    sincronizar: sincronizarTelemetriaTatica
  });
})(typeof window !== 'undefined' ? window : globalThis);
