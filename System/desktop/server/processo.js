// Entrada do servidor dentro do app: o Electron sobe este arquivo num utilityProcess e espera
// a porta pela parentPort. O env (.env, credenciais) já vem preparado pelo electron/main.js.

const { startServer } = require('./index');

const PORTA_APP = parseInt(process.env.PORTA_APP, 10);

(async () => {
  let r;
  try {
    r = await startServer({ port: PORTA_APP });
  } catch (err) {
    if (err.code !== 'EADDRINUSE') throw err;
    // Outro programa na porta fixa: sobe numa livre. O app funciona, mas cache em disco e
    // Cobertura GTO desta sessão ficam numa origem que não volta na próxima abertura.
    console.warn(`[servidor] porta ${PORTA_APP} ocupada, subindo numa livre`);
    r = await startServer({ port: 0 });
  }
  process.parentPort.postMessage({ porta: r.port });
})().catch(err => {
  process.parentPort.postMessage({ erro: err.message });
  process.exit(1);
});
