// Hash de versão do DB (o app compara com o DB guardado no disco e só baixa de novo se mudar).
// Tem que mudar com a versão do app: código novo do transform com a planilha igual monta outro DB.
// Roda: node tests/versao-db.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { versaoDoDB } = require('../server/index.js');

let falhas = 0;
const eq = (msg, a, b) => { if (a !== b) { falhas++; console.error(`FALHOU: ${msg}\n  esperado: ${b}\n  obtido:   ${a}`); } };
const dados = { vs_Limp: [['My_Position', 'Format'], ['HJ', 'CHIP / EV']] };

console.log('TESTE: mesma planilha e mesma versão do app = mesmo hash (nada a baixar)');
eq('estável', versaoDoDB(dados, '2.22.2'), versaoDoDB(dados, '2.22.2'));
console.log('TESTE: versão nova do app com a planilha igual = hash novo (baixa o DB montado pelo código novo)');
eq('muda com a versão', versaoDoDB(dados, '2.22.1') !== versaoDoDB(dados, '2.22.2'), true);
console.log('TESTE: planilha mudou = hash novo');
eq('muda com o dado', versaoDoDB(dados, '2.22.2') !== versaoDoDB({ vs_Limp: [['My_Position', 'Format'], ['HJ', '']] }, '2.22.2'), true);
eq('formato curto (16 hex)', /^[0-9a-f]{16}$/.test(versaoDoDB(dados)), true);

console.log('\n' + (falhas === 0 ? 'TODOS PASSARAM' : `${falhas} FALHA(S)`));
process.exit(falhas === 0 ? 0 : 1);
