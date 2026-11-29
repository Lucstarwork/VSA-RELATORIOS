// Ponte ESM para a fonte única de verdade em desktop/public/guardiao-preflop.js.
// Mantida para compatibilidade com guardiao-stack-tier.test.mjs sem duplicar código.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const G = require('../public/guardiao-preflop.js');

export const _stackTierGuardiao = G._stackTierGuardiao;
export const _classificarAcaoPreflop = G._classificarAcaoPreflop;
export const TETO_SHOVE_PROFUNDO_BB = G.TETO_SHOVE_PROFUNDO_BB;
export const _ehRaisePreflop = G._ehRaisePreflop;
export const aplicarGuardiaoStackProfundo = G.aplicarGuardiaoStackProfundo;
export const aplicarGuardiaoStackTier = G.aplicarGuardiaoStackTier;
export const aplicarGuardioesPreflop = G.aplicarGuardioesPreflop;
