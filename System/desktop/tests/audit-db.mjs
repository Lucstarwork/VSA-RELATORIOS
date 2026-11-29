// Auditoria de integridade do DB — Fase 1.
// Não toca na engine; só varre as chaves+ações lançadas e procura padrões anômalos.
// Roda: node desktop/tests/audit-db.mjs

import { readFile } from 'fs/promises';
import { auditarSomaPorMao, auditarDuplicacaoAcaoPorMao } from '../server/audit-rules.mjs';

const STRICT_MODE = process.argv.includes('--strict');

const BUCKETS_PRE = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,19,20,22,25,26,28,30,32,35,38,40,45,50,55,60,70,80,100,130,160,200];
const POSICOES_VALIDAS = new Set(['UTG','UTG1','LJ','HJ','CO','BTN','SB','BB']);
// Tokens como aparecem na coluna Action_Type da planilha (não os ids internos do frontend).
// O squeeze grava "vs_Squeeze" (o id interno "Squeeze_Opp" nunca chega ao DB).
const ACOES_PRE_VALIDAS = new Set(['Unopened','vs_Raise','vs_3Bet','vs_4Bet','vs_Limp','vs_Squeeze','vs_Raise_and_3Bet','vs_Raise_and_4Bet','vs_Raise_and_5Bet','vs_All-in','vs_SB_Limp','vs_SB_Raise','vs_5Bet']);
// Vários tokens contêm "_" (vs_Squeeze, vs_Raise_and_3Bet). Casar do mais longo pro mais curto
// evita que "vs_Raise" engula um "vs_Raise_and_3Bet".
const ACOES_PRE_ORDENADAS = [...ACOES_PRE_VALIDAS].sort((a, b) => b.length - a.length);
const TIPOS_ACAO_VALIDOS = new Set(['FOLD','CHECK','CALL','LIMP','BET','RAISE','3BET','4BET','5BET','ALL-IN','ALLIN','SHOVE','MIN-RAISE']);

const RANKS_VALIDOS = new Set(['A','K','Q','J','10','9','8','7','6','5','4','3','2']);

function isHandValida(h) {
    // Pré-flop: AA, AKs, AKo etc.
    if (h.length === 2) return RANKS_VALIDOS.has(h[0]) && RANKS_VALIDOS.has(h[1]) && h[0] === h[1];
    if (h.length === 3) return RANKS_VALIDOS.has(h[0]) && RANKS_VALIDOS.has(h[1]) && (h[2] === 's' || h[2] === 'o');
    // 10 envolve 2 chars: A10s, 10Ts é improvável; trata casos com '10' embutido
    return /^(10|[AKQJ2-9])(10|[AKQJ2-9])(s|o)?$/.test(h);
}

async function carregar() {
    const r = await fetch('http://localhost:3000/api/db?modo=ALL');
    if (!r.ok) throw new Error('HTTP ' + r.status + ' — server tá rodando? (cd desktop && npm start)');
    const j = await r.json();
    if (j.error) throw new Error(j.error);
    return j.db;
}

function header(t) { console.log('\n' + '═'.repeat(78) + '\n  ' + t + '\n' + '═'.repeat(78)); }
function sub(t)    { console.log('\n┌─ ' + t); }
function row(k,v)  { console.log('│  ' + k.padEnd(36) + ' ' + v); }
function alert(t)  { console.log('│  ⚠  ' + t); }
function ok(t)     { console.log('│  ✓ ' + t); }
function close()   { console.log('└─'); }

function auditarMetadados(db) {
    sub('Metadados do DB');
    const m = db._META || {};
    row('Schema',  m.schema ?? '?');
    row('Linhas',  m.linhas ?? '?');
    row('Avisos',  (m.warnings || []).length);
    if ((m.warnings || []).length > 0) {
        m.warnings.slice(0, 5).forEach(w => alert(`${w.aba} L${w.linha} ${w.tipo}: ${w.mensagem}`));
        if (m.warnings.length > 5) alert(`... +${m.warnings.length - 5} avisos não mostrados`);
    } else {
        ok('Planilha sem warnings — clean');
    }
    close();
}

function auditarVolume(db) {
    sub('Volume por nível da hierarquia');
    const niveis = ['ABSURDA','PERFEITA','VILAO_STACK','STACK','VILAO','AUXILIAR','GENERICA','CLUSTER','PISO','FAMILIA','PRE_STACK'];
    for (const n of niveis) {
        const dict = db[n] || {};
        const keys = Object.keys(dict);
        const acoes = keys.reduce((s, k) => s + dict[k].length, 0);
        row(n, `${keys.length.toString().padStart(6)} chaves · ${acoes.toString().padStart(6)} ações totais`);
    }
    close();
}

function auditarChavesPreFlop(db) {
    sub('Auditoria de chaves PRÉ-FLOP em ABSURDA');
    const dict = db.ABSURDA || {};
    const preKeys = Object.keys(dict).filter(k => k.startsWith('PREFLOP_'));
    row('Total chaves PRÉ', preKeys.length);

    let bucketsForaGrid = 0;
    let posicoesInvalidas = 0;
    let acoesInvalidas = 0;
    let maosInvalidas = 0;
    const bucketsUsados = new Set();
    const posUsadas = new Map();
    const acoesUsadas = new Map();
    const exemplosFora = [];

    for (const key of preKeys) {
        const partes = key.replace(/^PREFLOP_/, '').split('_');
        // formato esperado: stack_pos_mao_acao_vilao_qtd [+ betCat]
        if (partes.length < 6) {
            if (exemplosFora.length < 3) exemplosFora.push('formato curto: ' + key);
            continue;
        }
        const [stack, pos, mao] = partes;
        // A ação pode ter "_" embutido (vs_Squeeze, vs_Raise_and_3Bet), então não dá pra pegar
        // por posição fixa — casa o prefixo do resto da chave contra os tokens conhecidos.
        const resto = partes.slice(3).join('_');
        const acao = ACOES_PRE_ORDENADAS.find(a => resto === a || resto.startsWith(a + '_')) || null;
        const stackNum = parseInt(stack, 10);
        if (!BUCKETS_PRE.includes(stackNum)) {
            bucketsForaGrid++;
            if (exemplosFora.length < 5) exemplosFora.push('bucket fora do grid: ' + key);
        } else {
            bucketsUsados.add(stackNum);
        }
        if (!POSICOES_VALIDAS.has(pos)) posicoesInvalidas++;
        else posUsadas.set(pos, (posUsadas.get(pos) || 0) + 1);

        if (!acao) acoesInvalidas++;
        else acoesUsadas.set(acao, (acoesUsadas.get(acao) || 0) + 1);

        if (!isHandValida(mao)) maosInvalidas++;
    }

    row('Buckets cobertos',     [...bucketsUsados].sort((a,b)=>a-b).join(', '));
    row('Buckets fora do grid', bucketsForaGrid);
    row('Posições inválidas',   posicoesInvalidas);
    row('Ações inválidas',      acoesInvalidas);
    row('Mãos inválidas',       maosInvalidas);

    // Distribuição por posição
    const posOrd = [...posUsadas.entries()].sort((a,b) => b[1] - a[1]);
    if (posOrd.length) {
        row('Top posições estudadas', posOrd.slice(0, 4).map(([p,c]) => `${p}:${c}`).join(' · '));
    }

    if (bucketsForaGrid > 0) {
        alert('Encontrou ' + bucketsForaGrid + ' chave(s) com stack fora dos buckets v8 — exemplos:');
        exemplosFora.forEach(e => alert('   ' + e));
    } else {
        ok('Todos os buckets pré-flop estão dentro do grid v8');
    }
    close();
}

function auditarChavesPosFlop(db) {
    sub('Auditoria de chaves PÓS-FLOP em PERFEITA');
    const dict = db.PERFEITA || {};
    const posKeys = Object.keys(dict).filter(k => /^(FLOP|TURN|RIVER)_/.test(k));
    row('Total chaves PÓS', posKeys.length);

    const porRua = { FLOP: 0, TURN: 0, RIVER: 0 };
    let bucketsForaGrid = 0;
    const bucketsUsados = new Set();
    const exemplosFora = [];

    for (const key of posKeys) {
        const rua = key.match(/^(FLOP|TURN|RIVER)/)[0];
        porRua[rua]++;
        // chave pós tem formato complexo — procuro o stack bucket no penúltimo segmento antes de betCategory
        // formato pós: RUA_macroState_role_pos_texture_strength?_action_villainPos_STACK_betCat
        // pega o último número (stack bucket) — heurística
        const m = key.match(/_(\d+)_[^_]+$/);
        if (m) {
            const stackNum = parseInt(m[1], 10);
            // O pós-flop usa a grade do pré-flop (multiway sempre; heads-up desde 25/10/2026). O estudo heads-up de antes
            // está na grade velha do pós, que é parte dela.
            if (!BUCKETS_PRE.includes(stackNum)) {
                bucketsForaGrid++;
                if (exemplosFora.length < 5) exemplosFora.push('bucket fora: ' + key);
            } else {
                bucketsUsados.add(stackNum);
            }
        }
    }

    row('FLOP / TURN / RIVER', `${porRua.FLOP} · ${porRua.TURN} · ${porRua.RIVER}`);
    row('Buckets cobertos',    [...bucketsUsados].sort((a,b)=>a-b).join(', ') || '(nenhum extraído)');
    row('Buckets fora grid v8', bucketsForaGrid);

    if (bucketsForaGrid > 0) {
        alert('Encontrou stacks pós-flop fora do grid:');
        exemplosFora.forEach(e => alert('   ' + e));
    }
    close();
}

function auditarAcoes(db) {
    sub('Auditoria de tipos de ação e frequências');
    const tipoCount = new Map();
    let freqNegativa = 0;
    let freqAcima100 = 0;
    let freqNaN = 0;
    let sizingNull = 0;
    let acaoSemTipo = 0;
    const tiposEstranhos = new Set();

    for (const nivel of ['ABSURDA','PERFEITA','VILAO_STACK','STACK','VILAO','AUXILIAR','GENERICA','CLUSTER','PISO','FAMILIA','PRE_STACK']) {
        const dict = db[nivel] || {};
        for (const k of Object.keys(dict)) {
            for (const a of dict[k]) {
                if (!a.type) { acaoSemTipo++; continue; }
                const t = a.type.toUpperCase();
                const baseType = [...TIPOS_ACAO_VALIDOS].find(v => t.includes(v));
                if (!baseType) tiposEstranhos.add(a.type);
                tipoCount.set(t, (tipoCount.get(t) || 0) + 1);
                if (a.freq === undefined || a.freq === null || isNaN(a.freq)) freqNaN++;
                else if (a.freq < 0) freqNegativa++;
                else if (a.freq > 100) freqAcima100++;
                if (!a.sizing || a.sizing === '-') sizingNull++;
            }
        }
    }
    row('Ações sem .type',     acaoSemTipo);
    row('Freq NaN',            freqNaN);
    row('Freq negativa',       freqNegativa);
    row('Freq > 100',          freqAcima100);
    row('Sizing "-"/vazio',    sizingNull);
    row('Tipos únicos',        tipoCount.size);

    const topTipos = [...tipoCount.entries()].sort((a,b) => b[1] - a[1]).slice(0, 8);
    row('Top 8 tipos', topTipos.map(([t,c]) => `${t}:${c}`).join(' · '));

    if (tiposEstranhos.size > 0) {
        alert('Tipos não reconhecidos no padrão (verificar typo):');
        [...tiposEstranhos].slice(0, 8).forEach(t => alert('   "' + t + '"'));
    } else {
        ok('Todos os tipos casam com famílias conhecidas');
    }
    close();
}

function auditarSpotsSuspeitos(db) {
    sub('Spots suspeitos (anomalias estatísticas)');
    let foldUnico = 0;
    let checkUnico = 0;
    let raiseUnico100 = 0;
    let freqSomaForaFaixa = 0;
    const dict = db.PERFEITA || {};
    const exemplos = [];

    for (const k of Object.keys(dict)) {
        const acoes = dict[k];
        const tot = acoes.reduce((s, a) => s + a.freq, 0);
        if (tot > 0) {
            // Normaliza pra %
            const norm = acoes.map(a => ({ t: a.type.toUpperCase(), pct: (a.freq / tot) * 100 }));
            // 100% fold é estatística suspeita (existe pra mãos terríveis, mas excessivo é flag)
            if (norm.length === 1 && norm[0].t.includes('FOLD') && norm[0].pct > 99.5) foldUnico++;
            if (norm.length === 1 && norm[0].t.includes('CHECK') && norm[0].pct > 99.5) checkUnico++;
            if (norm.length === 1 && (norm[0].t.includes('RAISE') || norm[0].t.includes('BET')) && norm[0].pct > 99.5) raiseUnico100++;

            // Soma deveria sempre normalizar pra ~100 — qq desvio enorme é bug.
            // Pega o soma absoluta antes da normalização.
            if (tot > 0 && tot < 0.001) freqSomaForaFaixa++;
            if (exemplos.length < 3 && norm.length === 1 && norm[0].t.includes('FOLD')) exemplos.push(k);
        }
    }
    row('Spots 100% FOLD',  foldUnico);
    row('Spots 100% CHECK', checkUnico);
    row('Spots 100% RAISE/BET', raiseUnico100);
    row('Spots soma freq ≈ 0', freqSomaForaFaixa);
    if (exemplos.length) {
        row('Ex. spots 100% FOLD',  '');
        exemplos.forEach(e => alert('   ' + e.replace(/^PREFLOP_/, '')));
    }
    close();
}

function auditarTexturasPos(db) {
    sub('Texturas pós-flop encontradas');
    const dict = db.PERFEITA || {};
    const posKeys = Object.keys(dict).filter(k => /^(FLOP|TURN|RIVER)_/.test(k));
    const texturas = new Map();
    // Tenta extrair textura — formato: RUA_macroState_role_pos_TEXTURA_..._action_villain_stack_betCat
    // Heurística: textura tem palavras como "High", "Paired", "Tone", "Connected", "Heavy", "Dry"
    const texturePatterns = /(A-High|K-High|Q-High|J-High|10-High|Mid|Low)\s+[^_]+?\s+(Rainbow|Two-Tone|Monotone)\s+(Dry|Connected|Heavy-Conn|Dynamic)/;
    for (const k of posKeys) {
        const m = k.match(texturePatterns);
        if (m) texturas.set(m[0], (texturas.get(m[0]) || 0) + 1);
    }
    row('Texturas distintas', texturas.size);
    const top = [...texturas.entries()].sort((a,b) => b[1] - a[1]).slice(0, 5);
    top.forEach(([t,c]) => row('   ' + t, 'x' + c));
    close();
}

function auditarCoberturaCrossNivel(db) {
    sub('Cobertura cross-nível (POSFLOP)');
    // PERFEITA só existe pra POSFLOP (PREFLOP não tem board pra refinar).
    // Pra chaves ABSURDA pós-flop, deveria haver PERFEITA correspondente (mesmo prefixo).
    const perfeitaKeys = new Set(Object.keys(db.PERFEITA || {}));
    const absurdaKeys = Object.keys(db.ABSURDA || {}).filter(k => /^(FLOP|TURN|RIVER)_/.test(k));

    // ABSURDA presente mas PERFEITA ausente seria estranho (você estudou exato sem categoria geral)
    let absSemPerfeita = 0;
    for (const k of absurdaKeys) {
        // PERFEITA é uma chave mais curta — não dá pra computar diretamente.
        // Mas dá pra verificar se o substring inicial (rua+macro+role+pos+textura+strength) bate.
        // Heurística simplificada: olhar se o prefixo principal aparece em alguma PERFEITA.
        // RUA_macroState_role_pos_textura_strength. Turn/river: a EXATO tem a textura da rua de trás logo
        // antes da textura (6º segmento), que a PERFEITA não tem — pula ela.
        const p = k.split('_');
        const prefix = (/^(TURN|RIVER)_/.test(k) ? [...p.slice(0, 5), p[6]] : p.slice(0, 6)).join('_');
        const matches = [...perfeitaKeys].filter(p => p.startsWith(prefix));
        if (matches.length === 0) absSemPerfeita++;
    }
    row('ABSURDA pós-flop sem PERFEITA correspondente', absSemPerfeita);
    if (absSemPerfeita > 0) {
        alert('Provável estudo de nível 1 (mão+board exatos) sem ter casado nível 2 (força+textura) — investigar');
    } else {
        ok('Toda ABSURDA pós-flop tem PERFEITA correspondente');
    }
    close();
}

// Opções de tamanho (processarAcoesGTO/opcoesDeTamanho): tamanhos mais próximos que _TOL_OPCAO viram uma
// opção só. A tolerância vale enquanto nenhuma decisão estudada oferecer dois tamanhos mais próximos que ela.
// Estudar uma árvore assim sem ajustar a constante fundiria duas opções reais do solver.
async function auditarToleranciaTamanho(db) {
    sub('Opções de tamanho — tolerância do motor vs. a base');
    const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
    const m = html.match(/const _TOL_OPCAO = \{ BET: ([\d.]+), RAISE: ([\d.]+) \}/);
    if (!m) { alert('_TOL_OPCAO não encontrado no index.html'); close(); return; }
    const tol = { BET: parseFloat(m[1]), RAISE: parseFloat(m[2]) };
    const mPiso = html.match(/const _PISO_OPCAO = ([\d.]+);/);
    if (!mPiso) { alert('_PISO_OPCAO não encontrado no index.html'); close(); return; }
    const piso = parseFloat(mPiso[1]);
    const fam = t => { t = String(t).toUpperCase(); return t.includes('ALL-IN') ? '' : t.includes('RAISE') ? 'RAISE' : t.includes('BET') ? 'BET' : ''; };
    const nat = (sz, f) => { const s = String(sz || '').trim(); if (!s || s === '-') return null; const x = s.toLowerCase().includes('x');
        if (f === 'RAISE' && !x) return null; if (f === 'BET' && x) return null;
        let v = parseFloat(s.replace(/x/i, '').replace('%', '').replace(',', '.')); if (!(v > 0)) return null;
        if (f === 'BET' && (s.includes('%') || v > 5)) v /= 100; return v; };
    const menor = { BET: Infinity, RAISE: Infinity }, par = {};
    for (const lista of Object.values(db.ABSURDA || {})) {
        // Por decisão (dec), como o opcoesDeTamanho conta: a célula EXATO junta lançamentos de Villains diferentes
        // (schema 26), e o iso de 4x num lançamento e de 5x no outro não são duas opções da mesma decisão. Linha sem
        // dec = a célula é uma decisão só. Tamanho abaixo do piso (2% da decisão) nunca vira opção: o 2x e o 2,54x de
        // 0,5% cada num raise do flop são ruído do solver, não uma distinção que a tolerância precise separar.
        const decisoes = new Map();
        for (const a of lista) {
            const d = a.dec != null ? a.dec : 'celula';
            if (!decisoes.has(d)) decisoes.set(d, { tot: 0, BET: new Map(), RAISE: new Map() });
            const x = decisoes.get(d);
            x.tot += a.freq;
            const f = fam(a.type); if (!f) continue;
            const v = nat(a.sizing, f); if (v != null) x[f].set(v, (x[f].get(v) || 0) + a.freq);
        }
        for (const x of decisoes.values()) for (const f of ['BET', 'RAISE']) {
            const vs = [...x[f]].filter(([, fr]) => x.tot > 0 && fr / x.tot >= piso).map(([v]) => v).sort((a, b) => a - b);
            for (let i = 1; i < vs.length; i++) if (vs[i] / vs[i - 1] < menor[f]) { menor[f] = vs[i] / vs[i - 1]; par[f] = vs[i - 1] + ' × ' + vs[i]; }
        }
    }
    for (const f of ['BET', 'RAISE']) {
        if (menor[f] === Infinity) { row(f, 'nenhuma decisão com 2 tamanhos'); continue; }
        row(f + ' menor distinção na mesma decisão', menor[f].toFixed(3) + ' (' + par[f] + ')  · tolerância ' + tol[f]);
        if (menor[f] < tol[f]) alert(f + ': a base tem opções mais próximas que a tolerância — revisar _TOL_OPCAO no index.html');
        else ok(f + ': tolerância abaixo da menor distinção do solver');
    }
    close();
}

function imprimirSoma(resultado) {
    sub('Soma de frequências por mão (ABSURDA + PERFEITA)');
    row('Chaves verificadas', resultado.checked.toString());
    row('✓ Soma OK (=100%)', (resultado.checked - resultado.errors.length).toString());
    row('⚠ Soma ≠ 100%',     resultado.errors.length.toString());
    // Freq é proporção (0–1); na exibição multiplicamos por 100 pra mostrar %.
    const pct = v => (v * 100).toFixed(2);
    if (resultado.errors.length > 0) {
        console.log('│');
        for (const e of resultado.errors.slice(0, 20)) {
            const sinal = e.diff >= 0 ? '+' : '';
            alert(`${e.nivel.padEnd(8)} ${e.chave}  soma=${pct(e.soma)}%  (${sinal}${pct(e.diff)}%)`);
            for (const ac of e.acoes) {
                console.log(`│       ${(ac.aba || '?').padEnd(10)} L${ac.linha || '?'}  ${ac.type.padEnd(6)} ${pct(ac.freq)}%`);
            }
        }
        if (resultado.errors.length > 20) alert(`... +${resultado.errors.length - 20} chaves não mostradas`);
    }
    close();
}

function imprimirDuplicacao(resultado) {
    sub('Duplicação de ação na mesma mão (ABSURDA + PERFEITA)');
    row('Chaves verificadas', resultado.checked.toString());
    row('✓ Sem duplicação',   (resultado.checked - resultado.errors.length).toString());
    row('⚠ Com duplicação',   resultado.errors.length.toString());
    if (resultado.errors.length > 0) {
        console.log('│');
        for (const e of resultado.errors.slice(0, 20)) {
            alert(`${e.nivel.padEnd(8)} ${e.chave}  type=${e.type}${e.sizing ? ' sizing=' + e.sizing : ''}  ocorrências:`);
            for (const oc of e.ocorrencias) {
                console.log(`│       ${(oc.aba || '?').padEnd(10)} L${oc.linha || '?'}  freq=${(oc.freq * 100).toFixed(2)}%`);
            }
        }
        if (resultado.errors.length > 20) alert(`... +${resultado.errors.length - 20} chaves não mostradas`);
    }
    close();
}

function imprimirResumoErros(somaResult, dupResult) {
    console.log('\n' + '═'.repeat(78));
    console.log('  RESUMO DE ERROS (regras novas: soma + duplicação)');
    console.log('═'.repeat(78));
    const total = somaResult.errors.length + dupResult.errors.length;
    console.log('  Soma errada'.padEnd(42) + somaResult.errors.length.toString().padStart(6) + ' chaves');
    console.log('  Duplicação'.padEnd(42) + dupResult.errors.length.toString().padStart(6) + ' chaves');
    console.log('  Total'.padEnd(42) + total.toString().padStart(6) + ' problemas');
    return total;
}

(async () => {
    console.log('Conectando em http://localhost:3000/api/db ...');
    const db = await carregar();
    console.log('Carregado.');

    header('AUDITORIA DE INTEGRIDADE DO DB · v8');
    auditarMetadados(db);
    auditarVolume(db);
    auditarChavesPreFlop(db);
    auditarChavesPosFlop(db);
    auditarAcoes(db);
    auditarSpotsSuspeitos(db);
    auditarTexturasPos(db);
    auditarCoberturaCrossNivel(db);
    await auditarToleranciaTamanho(db);

    const somaResult = auditarSomaPorMao(db);
    const dupResult  = auditarDuplicacaoAcaoPorMao(db);
    imprimirSoma(somaResult);
    imprimirDuplicacao(dupResult);
    const totalErros = imprimirResumoErros(somaResult, dupResult);

    console.log('\n');

    if (STRICT_MODE && totalErros > 0) {
        console.error(`STRICT: ${totalErros} problema(s) nas regras novas → exit 1`);
        process.exit(1);
    }
})().catch(err => {
    console.error('\nERRO:', err.message);
    process.exit(1);
});
