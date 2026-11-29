// Auditoria de Fase 2 — engine self-tests + consistência semântica nas chaves.
// Roda: node desktop/tests/audit-phase2.mjs (server tem que estar up)

import { GTOEvaluator, parseCardString } from './engine.mjs';

function cards(...strs) {
    return strs.map(s => parseCardString(s));
}

function header(t) { console.log('\n' + '═'.repeat(78) + '\n  ' + t + '\n' + '═'.repeat(78)); }
function sub(t)    { console.log('\n┌─ ' + t); }
function close()   { console.log('└─\n'); }
function row(k,v)  { console.log('│  ' + k.padEnd(40) + ' ' + v); }

let passou = 0, falhou = 0;
const falhas = [];

function expect(nome, valor, esperado, predicado) {
    const ok = predicado ? predicado(valor) : valor === esperado;
    if (ok) { passou++; console.log('│  ✓ ' + nome); }
    else    { falhou++; falhas.push({ nome, valor, esperado }); console.log('│  ✗ ' + nome + ' → esperava "' + esperado + '", veio "' + valor + '"'); }
}

// ============================================================
// 1. STRENGTH EVALUATOR — casos clássicos
// ============================================================
function testStrength() {
    sub('Engine: força da mão (evaluateExactStrength)');

    // Royal flush
    let h = cards('AE','KE');
    let b = cards('QE','JE','10E');
    expect('Royal flush no flop',
        GTOEvaluator.evaluateExactStrength(h, b),
        'Straight Flush (Royal)',
        v => v.startsWith('Straight Flush'));

    // Wheel straight (A-2-3-4-5)
    h = cards('AE','2C');
    b = cards('3P','4O','5C');
    expect('Wheel straight A-2-3-4-5 (rainbow)',
        GTOEvaluator.evaluateExactStrength(h, b),
        'Straight',
        v => v.includes('Straight') && !v.includes('Straight Flush'));

    // Quads no board (8888x) — Lucas tem A — deve ser Board Quads (A-Kicker)
    h = cards('AE','2C');
    b = cards('8E','8C','8P','8O','3E');
    expect('Quads no board + A kicker',
        GTOEvaluator.evaluateExactStrength(h, b),
        'Board Quads (A-Kicker)',
        v => v.includes('Board Quads') && v.includes('A-Kicker'));

    // Quads próprias (hero tem par + 2 do board)
    h = cards('8E','8C');
    b = cards('8P','8O','3E');
    expect('Quads próprias (par + board pair)',
        GTOEvaluator.evaluateExactStrength(h, b),
        'Quads (Nut)',
        v => v === 'Quads (Nut)' || v.startsWith('Quads'));

    // Nut full house
    h = cards('AE','AC');
    b = cards('AP','KE','KC');
    expect('Nut Full House (AAA over KK)',
        GTOEvaluator.evaluateExactStrength(h, b),
        'Nut Full House',
        v => v.includes('Full House'));

    // Nut flush
    h = cards('AE','KE');
    b = cards('5E','7E','10E');
    expect('Nut Flush',
        GTOEvaluator.evaluateExactStrength(h, b),
        'Nut Flush',
        v => v === 'Nut Flush');

    // Set
    h = cards('AE','AC');
    b = cards('AP','7C','3E');
    expect('Nut Set (AA on A-7-3)',
        GTOEvaluator.evaluateExactStrength(h, b),
        'Nut Set',
        v => v === 'Nut Set');

    // OVP++ — AA é premium absoluto (sem overcard possível): tier próprio, separado de KK/QQ (OVP+).
    h = cards('AE','AC');
    b = cards('2E','7C','9P');
    expect('OVP++ (AA on 2-7-9)',
        GTOEvaluator.evaluateExactStrength(h, b),
        'OVP++',
        v => v === 'OVP++');

    // OVP-
    h = cards('JE','JC');
    b = cards('2E','7C','9P');
    expect('OVP- (JJ on 2-7-9)',
        GTOEvaluator.evaluateExactStrength(h, b),
        'OVP-',
        v => v === 'OVP-');

    // TPTK
    h = cards('AE','KC');
    b = cards('AP','7C','3E');
    expect('TPTK (AK on A-7-3)',
        GTOEvaluator.evaluateExactStrength(h, b),
        'TPTK',
        v => v === 'TPTK');

    // A-high com nut flush draw ATIVO (4 espadas): por design vira NFD (draw), não NFB.
    // NFB é tag defensiva que só fira quando o hero NÃO está drawando (ver evaluateExactStrength §NFB).
    h = cards('AE','3E');
    b = cards('KE','7E','2C');
    expect('A-High com NFD ativo (não vira NFB defensivo)',
        GTOEvaluator.evaluateExactStrength(h, b),
        'Ace-High (NFD)',
        v => v.includes('NFD') && !v.includes('NFB'));

    close();
}

// ============================================================
// 2. TEXTURE ANALYZER
// ============================================================
function testTextura() {
    sub('Engine: textura do board (analyzeBoardTexture)');

    let r = GTOEvaluator.analyzeBoardTexture([14,13,12], ['♠','♥','♣']);
    expect('A-K-Q rainbow', r, 'A-High Rainbow Heavy-Conn', v => v.startsWith('A-High') && v.includes('Rainbow') && v.includes('Heavy-Conn'));

    r = GTOEvaluator.analyzeBoardTexture([13,7,2], ['♠','♥','♣']);
    expect('K-7-2 rainbow dry', r, '', v => v.includes('K-High') && v.includes('Rainbow') && v.includes('Dry'));

    r = GTOEvaluator.analyzeBoardTexture([10,10,5], ['♠','♥','♣']);
    expect('10-10-5 paired', r, '', v => v.includes('Top-Paired'));

    r = GTOEvaluator.analyzeBoardTexture([13,5,5], ['♠','♥','♣']);
    expect('K-5-5 low-paired', r, '', v => v.includes('Low-Paired'));

    r = GTOEvaluator.analyzeBoardTexture([5,4,3], ['♠','♠','♠']);
    expect('5-4-3 monotone', r, '', v => v.includes('Monotone') && v.includes('Heavy-Conn'));

    r = GTOEvaluator.analyzeBoardTexture([14,9,4], ['♠','♥','♣']);
    expect('A-9-4 não-conectado', r, '', v => v.includes('Dry'));

    close();
}

// ============================================================
// 3. DRAW DETECTOR
// ============================================================
function testDraws() {
    sub('Engine: detecção de draws (detectDraws)');

    // NFD: hero tem A do naipe dominante, 3+ no board+mão do mesmo naipe
    let h = cards('AE','3E');
    let b = cards('KE','7E','2C');
    let s = GTOEvaluator.evaluateExactStrength(h, b);
    expect('NFD em A♠3♠ no K♠7♠2♣', s, '', v => v.includes('NFD'));

    // OESD: 8 outs, 4 consecutivas
    h = cards('7E','8C');
    b = cards('9P','10O','2C');
    s = GTOEvaluator.evaluateExactStrength(h, b);
    expect('OESD 7-8-9-10', s, '', v => v.includes('OESD'));

    // GS: 4 consecutivas com 1 buraco
    h = cards('5E','7C');
    b = cards('9P','8O','2C');
    s = GTOEvaluator.evaluateExactStrength(h, b);
    expect('OESD ou GS em 5-7-8-9', s, '', v => v.includes('OESD') || v.includes('GS'));

    // BDFD no flop: 1 carta da mão + 2 do board (total 3 do mesmo naipe)
    h = cards('AE','KC');
    b = cards('5E','7E','9P');
    s = GTOEvaluator.evaluateExactStrength(h, b);
    expect('BDFD em A♠K♥ no 5♠7♠9♣', s, '', v => v.includes('BDFD'));

    // No draws no river (não deveria reportar)
    h = cards('AE','KE');
    b = cards('2C','7P','9O','10C','3E');
    s = GTOEvaluator.evaluateExactStrength(h, b);
    expect('River sem draws (sem parêntese)', s, '', v => !v.includes('(NFD)') && !v.includes('(OESD)'));

    close();
}

// ============================================================
// 4. ANALYZE POSTFLOP — sanity dos campos
// ============================================================
function testAnalyzePostFlop() {
    sub('Engine: analyzePostFlop (equity/tier/rating)');

    function check(nome, hero, board, spr, esperaTier, esperaEquityMin, esperaEquityMax) {
        const res = GTOEvaluator.analyzePostFlop(hero, board, spr, true);
        const okTier = res.tier === esperaTier;
        const okEq = res.equity >= esperaEquityMin && res.equity <= esperaEquityMax;
        const okRange = res.equity >= 0 && res.equity <= 95;
        const okOuts = res.outs >= 0 && res.outs <= 20;
        if (okRange && okOuts && okTier && okEq) {
            console.log('│  ✓ ' + nome + ' (tier=' + res.tier + ', equity=' + res.equity + '%, outs=' + res.outs + ')');
            passou++;
        } else {
            const why = [];
            if (!okRange) why.push('equity ' + res.equity + ' fora [0,95]');
            if (!okOuts) why.push('outs ' + res.outs + ' fora [0,20]');
            if (!okTier) why.push('tier ' + res.tier + ' ≠ ' + esperaTier);
            if (!okEq) why.push('equity ' + res.equity + ' fora [' + esperaEquityMin + ',' + esperaEquityMax + ']');
            console.log('│  ✗ ' + nome + ' — ' + why.join(', '));
            falhou++;
            falhas.push({ nome, valor: JSON.stringify(res) });
        }
    }

    // Mãos premium
    check('Nut flush — tier 1, equity alta',
        cards('AE','KE'), cards('5E','7E','10E'), 5, 1, 90, 95);
    check('Quads — tier 1, equity quase max',
        cards('8E','8C'), cards('8P','8O','3E'), 5, 1, 88, 95);
    check('OVP+ em board dry — tier 2 ou 3',
        cards('AE','AC'), cards('2E','7C','9P'), 5, 3, 50, 80);

    // Mãos médias — TPTK tem tier range-dependente. Sem posição definida no ambiente de teste,
    // rangePower é neutro (6) e TPTK assenta em tier 3 (tier 2 só vs ranges wide, rangePower>=8).
    check('TPTK em board dry — equity decente',
        cards('AE','KC'), cards('AP','7C','3E'), 5, 3, 50, 75);

    // Lixo
    check('Air completo (32o) sem draws',
        cards('3O','2C'), cards('KP','JE','9C'), 5, 6, 0, 30);

    close();
}

// ============================================================
// 5. SEMANTIC CHECK no DB
// ============================================================
async function carregarDB() {
    const r = await fetch('http://localhost:3000/api/db?modo=ALL');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    return j.db;
}

function testDB(db) {
    sub('DB: inconsistências semânticas nas chaves PERFEITA pós-flop');

    const perfeitaPosKeys = Object.keys(db.PERFEITA || {}).filter(k => /^(FLOP|TURN|RIVER)_/.test(k));

    let flushEmRainbow = 0;
    let setEmTrinca = 0;
    let strengthCorrompida = 0;
    const exemplosRainbow = [];

    for (const k of perfeitaPosKeys) {
        // Procura "Flush" mas board é Rainbow (e não é "Board Flush" que viria via mesa monotone)
        const rainbow = /Rainbow/.test(k);
        const monotone = /Monotone/.test(k);
        const twoTone = /Two-Tone/.test(k);

        // "Flush" no nome de strength + Rainbow board = impossível
        // (Flush precisa de 5 do mesmo naipe; rainbow só tem ≤1 por naipe)
        if (rainbow && /_(?:Nut|High|Mid|Low) Flush_/.test(k)) {
            flushEmRainbow++;
            if (exemplosRainbow.length < 3) exemplosRainbow.push(k);
        }
    }

    row('PERFEITA pós-flop',                perfeitaPosKeys.length);
    row('Strength "Flush" em board Rainbow', flushEmRainbow);

    if (flushEmRainbow > 0) {
        console.log('│  ⚠  Exemplos:');
        exemplosRainbow.forEach(e => console.log('│     ' + e));
    } else {
        console.log('│  ✓ Nenhuma inconsistência rainbow×flush');
    }

    close();
}

// ============================================================
// 6. SAMPLING — pega 20 spots aleatórios e roda engine pra ver se calcula sem crash
// ============================================================
function testSampling(db) {
    sub('Sampling: 20 chaves PERFEITA pós-flop processadas sem crash');

    const perfeitaPosKeys = Object.keys(db.PERFEITA || {}).filter(k => /^(FLOP|TURN|RIVER)_/.test(k));
    let crashes = 0;
    let outliers = 0;

    // Constrói boards plausíveis pra cada textura — só roda o evaluator em mãos sintéticas pra validar não-crash
    const sampleHands = [
        cards('AE','KE'),  // Premium suited
        cards('7E','8C'),  // Speculative
        cards('AE','AC'),  // PP top
        cards('2O','3O')   // Junk
    ];
    const sampleBoards = [
        cards('KP','7C','2E'),    // Dry
        cards('QE','JE','10E'),   // Monotone broadway
        cards('5O','5C','9P'),    // Paired
        cards('AE','KE','QE'),    // Royal-ish
        cards('5O','4C','3P')     // Wheel-ish
    ];

    for (const h of sampleHands) {
        for (const b of sampleBoards) {
            try {
                const r = GTOEvaluator.analyzePostFlop(h, b, 3, true);
                if (r.equity < 0 || r.equity > 95 || r.tier < 1 || r.tier > 6 || r.outs < 0 || r.outs > 25) {
                    outliers++;
                    console.log('│  ⚠ outlier:', JSON.stringify(r));
                }
            } catch (e) {
                crashes++;
                console.log('│  ✗ crash:', e.message);
            }
        }
    }

    row('Combinações testadas', sampleHands.length * sampleBoards.length);
    row('Crashes',              crashes);
    row('Outliers (range)',     outliers);
    if (crashes === 0 && outliers === 0) console.log('│  ✓ Engine estável em todos os samples');

    close();
}

(async () => {
    console.log('Carregando DB do server...');
    let db;
    try { db = await carregarDB(); } catch (e) { console.error('Falha ao conectar:', e.message); process.exit(1); }

    header('AUDITORIA DE FASE 2 · Engine + Consistência');
    testStrength();
    testTextura();
    testDraws();
    testAnalyzePostFlop();
    testDB(db);
    testSampling(db);

    header('RESUMO');
    console.log('  ✓ Passou: ' + passou);
    console.log('  ✗ Falhou: ' + falhou);
    if (falhas.length > 0) {
        console.log('\n  Detalhes das falhas:');
        falhas.forEach(f => console.log('    - ' + f.nome + ' → ' + (f.valor || '?')));
    }
    console.log('');
    process.exit(falhou > 0 ? 1 : 0);
})();
