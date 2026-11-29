// Renderiza a sessão classificada num HTML self-contained (worklist de estudo).
// Layout estilo GTO Wizard: tira de mesa (posições × ação/size) + linhas de
// aposta por rua com valores em big blinds, coloridas por tipo de ação. Puro.

const GLIFO = { s: '♠', h: '♥', d: '♦', c: '♣' };
const CLASSE_NAIPE = { s: 'sp', h: 'he', d: 'di', c: 'cl' };

// Nota do spot: só existe quando resolveu em ABSURDA (audit.mjs já gateou por banda).
function _notaFinal(n) {
  return n.audit && n.audit.nota && n.audit.nota.nota ? n.audit.nota : null;
}

function _notaBadge(nf) {
  if (!nf || !nf.nota) return '';
  const detalhe = nf.tipo === 'bb'
    ? `<span class="nb-bb">${nf.evLossBB} bb</span>`
    : `<span class="nb-cat">exato</span>`;
  const tip = nf.tipo === 'bb' ? 'EV perdido em big blinds vs seu solve exato' : 'comparado ao seu solve exato (ABSURDA)';
  return `<span class="nota n-${nf.cor}" title="${tip}">${nf.icone} ${nf.label} ${detalhe}</span>`;
}

// Sinal automático de estudar: spot on-tree que NÃO resolveu no dado exato (ABSURDA).
function _estudarBadge(n) {
  if (n.offTree || !n.audit || !n.audit.estudar) return '';
  return `<span class="estudar" title="Não está no seu dado exato (ABSURDA) — estude no GTO Wizard e re-rode">🎓 ESTUDAR</span>`;
}

function _carta(c, cls = '') {
  const r = c[0] === 'T' ? '10' : c[0];
  return `<span class="card ${CLASSE_NAIPE[c[1]]} ${cls}">${r}<i>${GLIFO[c[1]]}</i></span>`;
}
const _cartas = (arr, cls) => arr.map(c => _carta(c, cls)).join('');

// kind da ação -> classe de cor (verde=agressão, azul=call, vermelho=fold).
const kcls = k => `k-${k}`;

function resumoSessao(sess) {
  let on = 0, off = 0, bust = null;
  for (const m of sess) {
    for (const n of m.nos) n.offTree ? off++ : on++;
    if (m.busted) bust = m;
  }
  return { maos: sess.length, comDecisao: sess.filter(m => m.nos.length).length, spots: on + off, onTree: on, offTree: off, bust };
}

function _celaMesa(c) {
  const acts = c.acts.length
    ? c.acts.map(a => `<div class="act ${kcls(a.kind)}">${a.txt}</div>`).join('')
    : `<div class="act k-check">—</div>`;
  return `<div class="cela ${c.hero ? 'hero' : ''}">
    <div class="cela-top"><span class="cp">${c.pos}</span><span class="cs">${c.stackBB}</span></div>
    <div class="cela-acts">${acts}</div>
  </div>`;
}

function _betLine(bl) {
  return bl.map(a =>
    `<span class="bp ${a.hero ? 'me' : ''}"><span class="bpos">${a.pos}</span><span class="bact ${kcls(a.kind)}">${a.txt}</span></span>`
  ).join('<span class="barr">→</span>');
}

function _no(n) {
  const off = !!n.offTree;
  const badge = off ? `<span class="badge off">OFF-TREE</span>` : `<span class="badge gto">GTO Wizard</span>`;
  const tab = n.tab ? `<span class="tab">${n.tab}</span>` : '';
  const board = n.board.length ? `<span class="board">${_cartas(n.board, 'sm')}</span>` : '';
  const desc = n.boardDesc ? `<span class="bdesc">${n.boardDesc}</span>` : '';
  const notaOff = off ? `<div class="off-nota">${n.offTree.reason} → camada de exploit, não o solver</div>` : '';
  return `<div class="no ${off ? 'is-off' : 'is-gto'}">
    <label class="chk"><input type="checkbox" aria-label="Marcar como estudado"><span></span></label>
    <div class="no-body">
      <div class="no-top">
        <span class="street ${n.street.toLowerCase()}">${n.street}</span>
        ${board}${desc}
        ${badge}${tab}
        ${off ? '' : _notaBadge(_notaFinal(n))}
        ${_estudarBadge(n)}
      </div>
      <div class="cena">${n.cena}</div>
      <div class="betline">${_betLine(n.betLine)}</div>
      ${notaOff}
      ${n.audit ? _auditBadge(n.audit) : ''}
    </div>
  </div>`;
}

function _auditBadge(a) {
  return `<div class="audit t-${a.tag}">
    <div class="au-head"><span class="au-ico">${a.icone}</span><span class="au-tag">${a.tag.replace('_', ' ')}</span>
      <span class="au-motor">Motor: ${a.master}${a.band ? ` · ${a.band}/${a.forca}` : ''}</span></div>
    <div class="au-msg">${a.msg}</div>
  </div>`;
}

function _cardMao(m) {
  const busted = m.busted ? `<span class="busted">BUSTO</span>` : '';
  return `<article class="mao" data-gto="${m.nos.some(n => !n.offTree)}" data-off="${m.nos.some(n => n.offTree)}">
    <header class="mao-head">
      <div class="hand-cards">${_cartas(m.cartas)}</div>
      <div class="hand-id">
        <div class="pos">${m.heroPos} · ${m.bb}bb <span class="nivel">N${m.nivel}</span></div>
        <div class="hid">#${m.id.slice(-6)} ${busted}</div>
      </div>
    </header>
    <div class="mesa">${m.mesa.map(_celaMesa).join('')}</div>
    <div class="nos">${m.nos.map(_no).join('')}</div>
  </article>`;
}

function renderHTML(sess, meta) {
  const r = resumoSessao(sess);
  const comNos = sess.filter(m => m.nos.length);
  const bustTxt = r.bust ? `${r.bust.mao} (${r.bust.heroPos})` : '—';
  // Contagem automática: spots a estudar (on-tree fora do ABSURDA) vs pontuados.
  let aEstudar = 0, pontuados = 0;
  for (const m of sess) for (const n of m.nos) {
    if (n.offTree) continue;
    if (n.audit && n.audit.estudar) aEstudar++;
    else if (n.audit && n.audit.nota && n.audit.nota.nota) pontuados++;
  }

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Revisão de Sessão · ${meta.torneio || ''}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&display=swap" rel="stylesheet">
<style>
:root{
  --bg:#0e1014; --panel:#161a21; --panel2:#1b212b; --cel:#12151b; --line:#2a303c;
  --txt:#e9ecf2; --dim:#8b93a3; --dim2:#5c657a;
  --green:#3ecf8e; --red:#f2555a; --blue:#61a8f2; --amber:#e0a54a; --violet:#b98cf0;
  --sans:'Inter',system-ui,sans-serif; --mono:'JetBrains Mono',ui-monospace,monospace;
}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--txt);font-family:var(--sans);font-size:14px;line-height:1.45;-webkit-font-smoothing:antialiased;overflow-x:hidden}
.wrap{max-width:1160px;margin:0 auto;padding:28px 20px 80px}

header.top{border-bottom:1px solid var(--line);padding-bottom:18px}
header.top h1{font-size:19px;font-weight:700;letter-spacing:-.01em}
header.top .sub{color:var(--dim);font-size:12.5px;margin-top:3px;font-family:var(--mono);overflow-wrap:anywhere}

.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin:20px 0}
.kpi{background:var(--panel);border:1px solid var(--line);border-radius:7px;padding:12px 14px}
.kpi .v{font-family:var(--mono);font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.kpi .l{color:var(--dim);font-size:11px;text-transform:uppercase;letter-spacing:.06em;margin-top:2px}
.kpi.gto .v{color:var(--green)} .kpi.off .v{color:var(--amber)} .kpi.bust .v{color:var(--red);font-size:16px}
.kpi.estudar-kpi .v{color:var(--blue)}

.explica{background:var(--panel);border:1px solid var(--line);border-radius:7px;padding:13px 15px;color:var(--dim);font-size:12.5px;margin-bottom:18px}
.explica .rot{display:block;font-size:10px;font-weight:700;letter-spacing:.08em;color:var(--amber);text-transform:uppercase;margin-bottom:6px}
.explica b{color:var(--txt);font-weight:600}
.legenda{display:flex;gap:14px;flex-wrap:wrap;margin-top:9px;font-size:11.5px;font-family:var(--mono)}
.legenda span::before{content:'●';margin-right:5px}
.legenda .lg-r{color:var(--green)} .legenda .lg-c{color:var(--blue)} .legenda .lg-f{color:var(--red)}

.filtros{display:flex;gap:8px;margin-bottom:18px;flex-wrap:wrap}
.filtros button{background:var(--panel);border:1px solid var(--line);color:var(--dim);border-radius:6px;padding:7px 14px;font-family:var(--sans);font-size:12.5px;font-weight:600;cursor:pointer}
.filtros button:hover{color:var(--txt);border-color:var(--dim2)}
.filtros button.on{background:var(--panel2);color:var(--txt);border-color:var(--green)}

.card{display:inline-flex;align-items:center;gap:2px;background:#0a0c10;border:1px solid var(--line);border-radius:6px;padding:4px 8px;font-family:var(--mono);font-weight:700;font-size:16px;line-height:1}
.card i{font-style:normal;font-size:15px}
.card.sm{padding:2px 6px;font-size:13px}.card.sm i{font-size:12px}
.card.sp{color:#eef1f6} .card.he{color:var(--red)} .card.di{color:var(--blue)} .card.cl{color:var(--green)}

.mao{background:var(--panel);border:1px solid var(--line);border-radius:9px;margin-bottom:16px;overflow:hidden}
.mao-head{display:flex;align-items:center;gap:14px;padding:13px 16px;background:var(--panel2);border-bottom:1px solid var(--line);flex-wrap:wrap}
.hand-cards{display:flex;gap:5px}
.hand-id{margin-left:auto;text-align:right}
.hand-id .pos{font-family:var(--mono);font-weight:700;font-size:15px}
.hand-id .nivel{color:var(--dim2);font-weight:500;font-size:11px}
.hand-id .hid{color:var(--dim2);font-size:11px;font-family:var(--mono)}
.busted{color:var(--red);font-weight:700;border:1px solid var(--red);border-radius:4px;padding:0 5px;font-size:10px;letter-spacing:.05em}

/* Tira de mesa estilo grid de posições */
.mesa{display:flex;gap:7px;padding:13px 16px;overflow-x:auto;border-bottom:1px solid var(--line)}
.cela{flex:1 0 108px;min-width:108px;background:var(--cel);border:1px solid var(--line);border-radius:7px;padding:8px 9px}
.cela.hero{border-color:var(--green);box-shadow:inset 0 0 0 1px rgba(62,207,142,.4)}
.cela-top{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid var(--line);padding-bottom:5px;margin-bottom:6px}
.cela-top .cp{font-family:var(--mono);font-weight:700;font-size:12px;letter-spacing:.02em}
.cela.hero .cp{color:var(--green)}
.cela-top .cs{font-family:var(--mono);font-size:11.5px;color:var(--dim);font-variant-numeric:tabular-nums}
.cela-acts{display:flex;flex-direction:column;gap:3px}
.act{font-family:var(--mono);font-size:12px;font-weight:500;font-variant-numeric:tabular-nums}
.k-raise,.k-bet{color:var(--green)} .k-allin{color:var(--green);font-weight:700} .k-call{color:var(--blue)} .k-fold{color:var(--dim2)} .k-check{color:var(--dim)}

.nos{padding:6px 12px 12px}
.no{display:flex;align-items:flex-start;gap:11px;padding:11px 4px;border-top:1px solid var(--line)}
.no:first-child{border-top:none}
.no.is-off{background:linear-gradient(90deg,rgba(224,165,74,.055),transparent)}
.chk{position:relative;flex:0 0 auto;margin-top:1px;cursor:pointer}
.chk input{position:absolute;opacity:0;width:18px;height:18px;cursor:pointer}
.chk span{display:block;width:18px;height:18px;border:1px solid var(--dim2);border-radius:5px}
.chk input:checked+span{background:var(--green);border-color:var(--green)}
.chk input:checked+span::after{content:'✓';position:absolute;top:-1px;left:3px;color:#0a0c10;font-size:14px;font-weight:700}
.no.done{opacity:.4} .no.done .cena{text-decoration:line-through}
.no-body{flex:1 1 auto;min-width:0}
.no-top{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.street{font-family:var(--mono);font-size:10.5px;font-weight:700;letter-spacing:.05em;color:var(--dim)}
.street.preflop{color:var(--blue)} .street.flop,.street.turn,.street.river{color:var(--green)}
.board{display:inline-flex;gap:3px}
.bdesc{font-family:var(--mono);font-size:11px;color:var(--dim2)}
.badge{font-size:10px;font-weight:700;letter-spacing:.04em;border-radius:4px;padding:2px 7px}
.badge.gto{color:var(--green);background:rgba(62,207,142,.12);border:1px solid rgba(62,207,142,.3)}
.badge.off{color:var(--amber);background:rgba(224,165,74,.12);border:1px solid rgba(224,165,74,.35)}
.tab{font-family:var(--mono);font-size:11px;color:var(--dim);background:var(--panel2);border:1px solid var(--line);border-radius:4px;padding:1px 7px}
.cena{font-family:var(--mono);font-size:12.5px;color:var(--txt);margin-top:6px;overflow-wrap:anywhere}
.betline{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:7px}
.bp{display:inline-flex;align-items:center;gap:5px;background:var(--cel);border:1px solid var(--line);border-radius:5px;padding:3px 8px}
.bp.me{border-color:var(--green);background:rgba(62,207,142,.07)}
.bpos{font-family:var(--mono);font-size:10.5px;color:var(--dim2);font-weight:700}
.bp.me .bpos{color:var(--green)}
.bact{font-family:var(--mono);font-size:11.5px;font-weight:500;font-variant-numeric:tabular-nums}
.barr{color:var(--dim2);font-size:11px}
.off-nota{margin-top:7px;font-size:11.5px;color:var(--amber);opacity:.9}

.audit{margin-top:9px;border:1px solid var(--line);border-radius:6px;padding:8px 10px;background:var(--cel)}
.au-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.au-ico{font-size:13px}
.au-tag{font-family:var(--sans);font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase}
.au-motor{font-family:var(--mono);font-size:11px;color:var(--dim);margin-left:auto}
.au-msg{font-size:12px;color:var(--txt);margin-top:5px;line-height:1.4}
.audit.t-SPEW{border-color:rgba(242,85,90,.5);background:rgba(242,85,90,.07)} .t-SPEW .au-tag{color:var(--red)}
.audit.t-DESVIO{border-color:rgba(185,140,240,.5);background:rgba(185,140,240,.07)} .t-DESVIO .au-tag{color:var(--violet)}
.audit.t-JULGA{border-color:rgba(224,165,74,.4);background:rgba(224,165,74,.05)} .t-JULGA .au-tag{color:var(--amber)}
.audit.t-CONFIA{border-color:rgba(62,207,142,.4);background:rgba(62,207,142,.05)} .t-CONFIA .au-tag{color:var(--green)}
.audit.t-SEM_DADOS .au-tag,.audit.t-ERRO .au-tag{color:var(--dim)}

/* Nota da jogada */
.nota{font-family:var(--mono);font-size:11px;font-weight:700;border-radius:5px;padding:2px 8px;display:inline-flex;align-items:center;gap:5px;border:1px solid}
.nota .nb-bb,.nota .nb-cat{font-weight:500;opacity:.85}
.nota.n-green{color:var(--green);background:rgba(62,207,142,.1);border-color:rgba(62,207,142,.35)}
.nota.n-amber{color:var(--amber);background:rgba(224,165,74,.1);border-color:rgba(224,165,74,.35)}
.nota.n-orange{color:#f2924a;background:rgba(242,146,74,.1);border-color:rgba(242,146,74,.4)}
.nota.n-red{color:var(--red);background:rgba(242,85,90,.1);border-color:rgba(242,85,90,.4)}
.nota.n-dim{color:var(--dim);background:transparent;border-color:var(--line)}

/* Sinal automático de estudar (spot fora do ABSURDA) */
.estudar{font-family:var(--sans);font-size:10.5px;font-weight:700;letter-spacing:.04em;border-radius:5px;padding:2px 8px;color:var(--blue);background:rgba(97,168,242,.12);border:1px solid rgba(97,168,242,.4)}

footer{color:var(--dim2);font-size:11px;margin-top:30px;text-align:center;font-family:var(--mono)}

@media(max-width:600px){
  .wrap{padding:20px 12px 60px}
  .kpis{grid-template-columns:repeat(2,minmax(0,1fr))}
  .cela{flex:0 0 108px}
}
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <h1>Revisão de Sessão</h1>
    <div class="sub">Torneio #${meta.torneio || '?'} · ${meta.buyin || ''} · ${meta.data || ''}</div>
  </header>

  <div class="kpis">
    <div class="kpi"><div class="v">${r.maos}</div><div class="l">Mãos</div></div>
    <div class="kpi"><div class="v">${r.comDecisao}</div><div class="l">Com decisão</div></div>
    <div class="kpi estudar-kpi"><div class="v">${aEstudar}</div><div class="l">A estudar</div></div>
    <div class="kpi gto"><div class="v">${pontuados}</div><div class="l">Pontuados</div></div>
    <div class="kpi off"><div class="v">${r.offTree}</div><div class="l">Off-tree</div></div>
    <div class="kpi bust"><div class="v">${bustTxt}</div><div class="l">Mão do busto</div></div>
  </div>

  <div class="explica">
    <span class="rot">Como usar</span>
    Cada spot é pesquisado no fckGTO automaticamente. Se resolveu no seu <b>dado exato (ABSURDA)</b>, ganha uma <b>pontuação</b> (bb de EV perdido em call/fold; categórica em agressão) — <b style="color:var(--green)">🟢 Ótimo</b> a <b style="color:var(--red)">🔴 Blunder</b>. Se não resolveu no exato, vem marcado <b style="color:var(--blue)">🎓 ESTUDAR</b>: estude no GTO Wizard, lance na ABSURDA e re-rode <b>--audit</b> pra ele passar a ser pontuado. As <b style="color:var(--amber)">OFF-TREE</b> (limpados/multiway) vão pra exploit, não pro solver. RFI foi omitido (já EXATO).
    <div class="legenda"><span class="lg-r">raise / bet / all-in</span><span class="lg-c">call</span><span class="lg-f">fold</span></div>
  </div>

  <div class="filtros">
    <button class="on" data-f="all">Todos (${r.spots})</button>
    <button data-f="gto">GTO Wizard (${r.onTree})</button>
    <button data-f="off">Off-tree (${r.offTree})</button>
  </div>

  <div id="lista">${comNos.map(_cardMao).join('')}</div>

  <footer>fckGTO · session-review · gerado de maos.txt</footer>
</div>

<script>
document.querySelectorAll('.chk input').forEach(cb=>{
  cb.addEventListener('change',()=>cb.closest('.no').classList.toggle('done',cb.checked));
});
const btns=document.querySelectorAll('.filtros button');
btns.forEach(b=>b.addEventListener('click',()=>{
  btns.forEach(x=>x.classList.remove('on'));b.classList.add('on');
  const f=b.dataset.f;
  document.querySelectorAll('.no').forEach(n=>{
    const off=n.classList.contains('is-off');
    n.style.display=(f==='all'||(f==='gto'&&!off)||(f==='off'&&off))?'':'none';
  });
  document.querySelectorAll('.mao').forEach(m=>{
    const vis=[...m.querySelectorAll('.no')].some(n=>n.style.display!=='none');
    m.style.display=vis?'':'none';
  });
}));
</script>
</body>
</html>`;
}

export { renderHTML, resumoSessao };
