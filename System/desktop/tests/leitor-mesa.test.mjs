// Leitor da mesa (electron/leitor/leitor-mesa.js) contra os 23 prints reais do replayer do PokerStars em
// tests/fixtures/captura/ (mesa 8-max, tela inteira 1920x1032: o leitor acha a mesa e recorta sozinho).
// Sete mãos: F1-F8, F9-F13 (+ "Sem título"), F14-F15, F16, F17-F18, F19-F22 (+ F24, o mesmo momento do F20
// num print do Lucas de outra sessão) e F23 (77 no SB com dois limps e o open do CO).
// Roda: node --test tests/leitor-mesa.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
const { detectarMesas } = require('../electron/leitor/detectar-mesa.js');
const { LeitorMesa, quadroDeImagem, lerNumeroDoTexto, W, H } = require('../electron/leitor/leitor-mesa.js');

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, 'fixtures', 'captura');
const TESS = path.join(__dirname, '..');

const TODOS = [0, 1, 2, 3, 4, 5, 6, 7];

// O que está desenhado em cada print. Cadeiras 8-max: 0 você, 1 baixo-esq, 2 esq, 3 cima-esq, 4 topo,
// 5 cima-dir, 6 dir, 7 baixo-dir. naMao null = showdown (cartas abertas no lugar dos versos, sem decisão).
const FRAMES = [
    { f: 'exemple1.png', heroi: ['8C', 'AP'], board: [], dealer: 4, pote: 3.2, centro: 0.7, stack: 49.9, vazias: [3], naMao: [0, 1, 2, 4, 5, 6, 7], apostas: { 5: 0.5, 6: 1, 7: 1 } },
    { f: 'exemple2.png', heroi: [], board: [], dealer: 4, pote: 4.7, centro: 0.7, stack: 49.9, vazias: [3], naMao: [5, 6, 7], apostas: { 5: 2, 6: 1, 7: 1 } },
    { f: 'exemple3.png', heroi: [], board: ['JC', '5E', 'KC'], dealer: 4, pote: 6.7, centro: 6.7, stack: 49.9, vazias: [3], naMao: [5, 6, 7], apostas: {} },
    { f: 'exemple4.png', heroi: [], board: ['JC', '5E', 'KC'], dealer: 4, pote: 13.4, centro: 6.7, stack: 49.9, vazias: [3], naMao: [5, 7], apostas: { 5: 3.35, 7: 3.35 } },
    { f: 'exemple5.png', heroi: [], board: ['JC', '5E', 'KC', '9O'], dealer: 4, pote: 13.4, centro: 13.4, stack: 49.9, vazias: [3], naMao: [5, 7], apostas: {} },
    { f: 'exemple6.png', heroi: [], board: ['JC', '5E', 'KC', '9O'], dealer: 4, pote: 19.4, centro: 13.4, stack: 49.9, vazias: [3], naMao: [5, 7], apostas: { 5: 6 } },
    { f: 'exemple7.png', heroi: [], board: ['JC', '5E', 'KC', '9O', '3C'], dealer: 4, pote: 25.4, centro: 25.4, stack: 49.9, vazias: [3], naMao: [5, 7], apostas: {} },
    { f: 'exemple8.png', heroi: [], board: ['JC', '5E', 'KC', '9O', '3C'], dealer: 4, pote: 25.4, centro: 25.4, stack: 49.9, vazias: [3], naMao: null, apostas: {} },
    { f: 'exemple9.png', heroi: ['JE', '8P'], board: [], dealer: 5, pote: 2.2, centro: 0.7, stack: 39.8, vazias: [3], naMao: [0, 1, 2, 4, 5, 6, 7], apostas: { 6: 0.5, 7: 1 } },
    { f: 'Sem título.png', heroi: [], board: ['KC', 'TC', '3E'], dealer: 5, pote: 6.7, centro: 6.7, stack: 39.8, vazias: [3], naMao: [2, 6, 7], apostas: {} },
    { f: 'exemple10.png', heroi: [], board: ['KC', 'TC', '3E', '9O'], dealer: 5, pote: 15.7, centro: 15.7, stack: 39.8, vazias: [3], naMao: [2, 6, 7], apostas: {} },
    { f: 'exemple11.png', heroi: [], board: ['KC', 'TC', '3E', '9O'], dealer: 5, pote: 28.3, centro: 15.7, stack: 39.8, vazias: [3], naMao: [2, 6], apostas: { 2: 6.28, 6: 6.28 } },
    { f: 'exemple12.png', heroi: [], board: ['KC', 'TC', '3E', '9O', 'JO'], dealer: 5, pote: 43.1, centro: 28.3, stack: 39.8, vazias: [3], naMao: [2, 6], apostas: { 6: 14.8 }, allin: [6] },
    { f: 'exemple13.png', heroi: [], board: ['KC', 'TC', '3E', '9O', 'JO'], dealer: 5, pote: 57.9, centro: 57.9, stack: 39.8, vazias: [3], naMao: null, apostas: {} },
    { f: 'exemple14.png', heroi: ['9P', 'QE'], board: [], dealer: 7, pote: 4.1, centro: 0.6, stack: 39.2, vazias: [3, 6], naMao: [0, 1, 2, 4, 5, 7], apostas: { 0: 0.5, 1: 1, 2: 2 } },
    { f: 'exemple15.png', heroi: ['9P', 'QE'], board: [], dealer: 7, pote: 10.1, centro: 0.6, stack: 39.2, vazias: [3, 6], naMao: [0, 1, 2, 4, 5, 7], apostas: { 0: 0.5, 1: 1, 2: 2, 4: 2, 5: 2, 7: 2 } },
    { f: 'exemple16.png', heroi: ['8P', '3P'], board: [], dealer: 0, pote: 2.3, centro: 0.8, stack: 39.1, vazias: [], naMao: TODOS, apostas: { 1: 0.5, 2: 1 } },
    { f: 'exemple17.png', heroi: ['JC', '6P'], board: [], dealer: 1, pote: 2.3, centro: 0.8, stack: 39, vazias: [], naMao: TODOS, apostas: { 2: 0.5, 3: 1 } },
    { f: 'exemple18.png', heroi: ['JC', '6P'], board: [], dealer: 1, pote: 6.6, centro: 0.8, stack: 39, vazias: [], naMao: [0, 1, 2, 3, 6], apostas: { 2: 0.5, 3: 1, 6: 4.3 } },
    { f: 'exemple19.png', heroi: ['7P', '3E'], board: [], dealer: 2, pote: 2.3, centro: 0.8, stack: 38.9, vazias: [], naMao: TODOS, apostas: { 3: 0.5, 4: 1 } },
    { f: 'exemple20.png', heroi: ['7P', '3E'], board: [], dealer: 2, pote: 10.9, centro: 0.8, stack: 38.9, vazias: [], naMao: [0, 1, 2, 3, 4, 6, 7], apostas: { 3: 0.5, 4: 1, 6: 4.3, 7: 4.3 } },
    { f: 'exemple21.png', heroi: [], board: ['QC', '3P', 'KO'], dealer: 2, pote: 16.4, centro: 10.9, stack: 38.9, vazias: [], naMao: [6, 7], apostas: { 6: 5.45 } },
    { f: 'exemple24.png', heroi: ['7P', '3E'], board: [], dealer: 2, pote: 10.9, centro: 0.8, stack: 38.9, vazias: [], naMao: [0, 1, 2, 3, 4, 6, 7], apostas: { 3: 0.5, 4: 1, 6: 4.3, 7: 4.3 } },
    { f: 'exemple22.png', heroi: [], board: ['QC', '3P', 'KO', '8O', 'TP'], dealer: 2, pote: 59.4, centro: 59.4, stack: 38.9, vazias: [], naMao: null, apostas: {} },
    // Torneio 4046790355, mesa com 5 lugares ocupados e o Kissmyace601 (cadeira 5) sentado sem cartas (out of hand).
    { f: 'mulheres5.png', heroi: ['AO', '2O'], board: [], dealer: 4, pote: 1.5, centro: null, stack: 75, vazias: [3, 6, 7], naMao: [0, 1, 2, 4], apostas: { 0: 0.5, 1: 1 } },
    { f: 'mulheres7.png', heroi: ['AO', '2O'], board: [], dealer: 4, pote: 2.5, centro: null, stack: 75, vazias: [3, 6, 7], naMao: [0, 1, 2, 4], apostas: { 0: 0.5, 1: 1, 2: 1 } },
    { f: 'mulheres9.png', heroi: ['AO', '2O'], board: [], dealer: 4, pote: 6, centro: null, stack: 74.5, vazias: [3, 6, 7], naMao: [0, 1, 2], apostas: { 0: 1, 1: 4, 2: 1 } },
    { f: 'mulheres11.png', heroi: ['AO', '2O'], board: ['2C', '4C', '3O'], dealer: 4, pote: 12, centro: 12, stack: 71.5, vazias: [3, 6, 7], naMao: [0, 1, 2], apostas: {} },
    { f: 'exemple23.png', heroi: ['7E', '7C'], board: [], dealer: 7, pote: 8.2, centro: 0.7, stack: 30.4, vazias: [1], naMao: [0, 2, 3, 4, 6], apostas: { 0: 0.5, 2: 1, 3: 1, 4: 1, 6: 4 } },
    // Mãos 1 tela (stacks coloridos, placa ativa amarela/branca, "Ausente" e barra de tempo ativa).
    { f: 'MAO_A_1.png', heroi: ['8P', '2E'], board: [], dealer: 0, turno: 4, pote: 2.2, centro: 0.7, stack: 58.5, vazias: [2], naMao: [0, 1, 3, 4, 5, 6, 7], apostas: { 1: 0.5, 3: 1 } },
    { f: 'MAO_B_1.png', heroi: ['AO', 'KP'], board: [], dealer: 3, turno: 6, pote: 2.3, centro: 0.8, stack: 43.7, vazias: [], naMao: TODOS, apostas: { 4: 0.5, 5: 1 } },
    { f: 'MAO_B_3.png', heroi: ['AO', 'KP'], board: ['6E', 'TE', '8P'], dealer: 3, turno: 5, pote: 13.3, centro: 13.3, stack: 40.7, vazias: [], naMao: [0, 2, 5, 6], apostas: {} },
    { f: 'MAO_B_5.png', heroi: ['AO', 'KP'], board: ['6E', 'TE', '8P', 'JO', 'QC'], dealer: 3, turno: 0, pote: 56, centro: 19.3, stack: 37.7, vazias: [], naMao: [0, 6], apostas: { 6: 36.7 }, allin: [6] },
    { f: 'MAO_C_1.png', heroi: ['QO', '9C'], board: [], dealer: 4, turno: 0, pote: 2.2, centro: 0.7, stack: 93.5, vazias: [6], naMao: [0, 1, 2, 3, 4, 5, 7], apostas: { 5: 0.5, 7: 1 }, stacks: { 4: 149.9 } },
    { f: 'MAO_D_1.png', heroi: ['KE', '8E'], board: [], dealer: 5, turno: 0, pote: 6.2, centro: 0.7, stack: 92.4, vazias: [6], naMao: [0, 1, 4], apostas: { 0: 1, 1: 2, 4: 2, 7: 0.5 }, stacks: { 4: 144.3 } },
    { f: 'MAO_D_3.png', heroi: ['KE', '8E'], board: ['6E', '4E', '5P'], dealer: 5, turno: 0, pote: 7.2, centro: 7.2, stack: 91.4, vazias: [6], naMao: [0, 1, 4], apostas: {}, stacks: { 4: 144.3 } },
    { f: 'MAO_E_1.png', heroi: ['8C', '7E'], board: [], dealer: 7, turno: 2, pote: 2.2, centro: 0.7, stack: 41.4, vazias: [6], naMao: [0, 1, 2, 3, 4, 5, 7], apostas: { 0: 0.5, 1: 1 } },
    { f: 'MAO_F_1.png', heroi: ['3E', '3C'], board: [], dealer: 0, turno: 3, pote: 2.2, centro: 0.7, stack: 41.3, vazias: [6], naMao: [0, 1, 2, 3, 4, 5, 7], apostas: { 1: 0.5, 2: 1 } },
    { f: 'MAO_G_1.png', heroi: ['8E', '8P'], board: [], dealer: 1, turno: null, pote: 3.2, centro: 0.7, stack: 41.2, vazias: [6], naMao: [0, 1, 2, 3, 4, 5, 7], apostas: { 2: 0.5, 3: 1, 4: 1 } },
    { f: 'MAO_H_1.png', heroi: ['8P', '4P'], board: [], dealer: 2, turno: 0, pote: 2.1, centro: 0.6, stack: 58.8, vazias: [1], naMao: [0, 2, 3, 4], apostas: { 3: 0.5, 4: 1 } },
    { f: 'MAO_I_1.png', heroi: ['KO', '3P'], board: [], dealer: 4, turno: 0, pote: 2.2, centro: 0.7, stack: 58.6, vazias: [1], naMao: [0, 2, 3, 4, 5, 6], apostas: { 5: 0.5, 6: 1 } },
    { f: 'MAO_J_1.png', heroi: ['KP', '9E'], board: [], dealer: 5, turno: 0, pote: 2.2, centro: 0.7, stack: 58.5, vazias: [1], naMao: [0, 2, 3, 4, 5, 6, 7], apostas: { 6: 0.5, 7: 1 }, stacks: { 4: 119.9 } },
    { f: 'MAO_K_1.png', heroi: ['KC', '2O'], board: [], dealer: 6, turno: 0, pote: 6.2, centro: 0.7, stack: 57.4, vazias: [1], naMao: [0, 2, 4, 5, 6], apostas: { 0: 1, 2: 1, 4: 1, 5: 1, 6: 1, 7: 0.5 } },
    { f: 'MAO_K_3.png', heroi: ['KC', '2O'], board: ['JP', 'QO', '4O', '3O'], dealer: 6, turno: 0, pote: 6.2, centro: 6.2, stack: 57.4, vazias: [1], naMao: [0, 2, 4, 5, 6], apostas: {} },
    { f: 'MAO_K_5.png', heroi: ['KC', '2O'], board: ['JP', 'QO', '4O', '3O'], dealer: 6, turno: 0, pote: 19.3, centro: 6.2, stack: 57.4, vazias: [1], naMao: [0, 2, 5], apostas: { 2: 3.1, 5: 10 } },
    { f: 'MAO_L_1.png', heroi: ['AO', 'KP'], board: [], dealer: 0, turno: 4, pote: 2.2, centro: 0.7, stack: 46.5, vazias: [], naMao: [0, 2, 3, 4, 5, 6, 7], apostas: { 2: 0.5, 3: 1 } },
    { f: 'MAO_M_1.png', heroi: ['4O', '2O'], board: [], dealer: 2, turno: 5, pote: 2.3, centro: 0.8, stack: 50.2, vazias: [], naMao: TODOS, apostas: { 3: 0.5, 4: 1 } },
    // Mãos 2 telas lado a lado (escala ~50%, mesa padrão à esquerda e Mystery Bounty à direita).
    { f: 'MAO_N_1.png', mesa: 0, heroi: ['KO', '8P'], board: [], dealer: 2, turno: 5, heroiPasso: false, pote: 2.38, centro: 0.88, stack: 9.75, vazias: [1], naMao: [0, 2, 3, 4, 5, 6, 7], apostas: { 3: 0.5, 4: 1 } },
    { f: 'MAO_N_1.png', mesa: 1, heroi: ['9C', '6P'], board: [], dealer: 3, turno: 0, heroiPasso: false, pote: 15.4, centro: 1.26, stack: 10.3, vazias: [], naMao: TODOS, apostas: { 4: 0.5, 5: 1, 6: 3, 7: 9.69 }, allin: [7], stacks: { 4: 77.3 } },
    { f: 'MAO_O_1.png', mesa: 0, heroi: ['JC', '6O'], board: ['6E', '9C', 'TC'], dealer: 6, turno: 3, heroiPasso: true, pote: 3.5, centro: 3.5, stack: 8.13, vazias: [], naMao: [0, 3], apostas: {}, stacks: { 3: 37.6 } },
    { f: 'MAO_O_1.png', mesa: 1, heroi: [], board: [], dealer: 0, turno: 2, heroiPasso: false, pote: 8.76, centro: 1.26, stack: 10.6, vazias: [], naMao: [2, 4, 7], apostas: { 1: 0.5, 2: 1, 4: 3, 7: 3 }, stacks: { 2: 71.9, 4: 34.2, 7: 55.2 } },
    // Mãos 1 e 2 telas com stacks esmaecidos, arredondamento de pote >= 10 BB, barra no fim do relógio e out of hand.
    { f: 'MAO_P_1.png', mesa: 1, heroi: ['AP', 'TP'], board: [], dealer: 5, turno: 0, pote: 13.6, centro: 1.05, stack: 7.79, vazias: [], naMao: [0, 1], apostas: { 0: 1, 1: 11.1, 7: 0.5 }, allin: [1] },
    { f: 'MAO_R_1.png', mesa: 0, heroi: ['KE', '8P'], board: [], dealer: 5, turno: 0, pote: 4.38, centro: 0.88, stack: 29.6, vazias: [6], naMao: [0, 3], apostas: { 0: 1, 3: 2, 7: 0.5 }, stacks: { 3: 61 } },
    { f: 'MAO_R_1.png', mesa: 1, heroi: [], board: ['8O', 'AC', 'KE', '3O', '2E'], dealer: 6, turno: 7, pote: 20.3, centro: 20.3, stack: 39.9, vazias: [], naMao: [4, 6, 7], apostas: {} },
    { f: 'MAO_S_1.png', mesa: 0, heroi: ['JC', '4C'], board: [], dealer: 5, turno: 0, pote: 2.22, centro: 0.72, stack: 36.3, vazias: [1], naMao: [0, 2, 3, 5, 6, 7], apostas: { 6: 0.5, 7: 1 } },
    { f: 'MAO_S_1.png', mesa: 1, heroi: [], board: ['JP', '2C', '4E'], dealer: 7, turno: 3, pote: 79.2, centro: 11.6, stack: 32.3, vazias: [6], naMao: [2, 3, 4], apostas: { 2: 32.4, 3: 2.78, 4: 32.4 }, allin: [4] },
    { f: 'MAO_T_1.png', mesa: 0, heroi: ['QO', '7E'], board: [], dealer: 6, turno: 1, pote: 2.5, centro: 1, stack: 26.9, vazias: [], naMao: TODOS, apostas: { 0: 1, 7: 0.5 } },
    { f: 'MAO_T_1.png', mesa: 1, heroi: ['7O', '6P'], board: [], dealer: 1, turno: 0, pote: 4.55, centro: 1.05, stack: 17.1, vazias: [], naMao: [0, 1, 2, 3, 6], apostas: { 2: 0.5, 3: 1, 6: 2 } },
    { f: 'MAO_U_1.png', mesa: 0, heroi: ['9O', '5P'], board: [], dealer: 0, turno: 0, pote: 19.4, centro: 1.07, stack: 16.1, vazias: [], naMao: [0, 1, 2, 4], apostas: { 1: 0.5, 2: 1, 4: 16.8 }, allin: [4] },
    { f: 'MAO_V_1.png', mesa: 0, heroi: ['9C', '5E'], board: [], dealer: 0, turno: 0, pote: 6, centro: 1, stack: 10.1, vazias: [], naMao: [0, 1, 2, 4], apostas: { 1: 0.5, 2: 1, 4: 3.5 }, allin: [4] },
    { f: 'MAO_W_1.png', mesa: 0, heroi: ['8E', '5C'], board: [], dealer: 1, turno: 0, pote: 29.6, centro: 0.96, stack: 38.4, vazias: [], naMao: [0, 1, 2, 3, 4, 7], apostas: { 2: 0.5, 3: 1, 4: 9.37, 7: 17.7 }, allin: [4], stacks: { 7: 17.6 } },
    { f: 'MAO_X_1.png', mesa: 0, heroi: ['TC', '9P'], board: [], dealer: 6, turno: 0, pote: 25.9, centro: 0.96, stack: 49.2, vazias: [], naMao: [0, 5], apostas: { 0: 1, 5: 23.5, 7: 0.5 }, allin: [5] },
    // Temas especiais: Bounty Builder / Knockout Poker (aro azul + selo US$) e Power Path (aro cinza-azulado + fundo bordô).
    { f: 'MAO_Z_1.png', mesa: 0, heroi: [], board: ['TE', '6C', 'JC', '4P'], dealer: 0, turno: 1, pote: 8.55, centro: 8.55, stack: 16.8, vazias: [], naMao: [1, 2], apostas: {} },
    { f: 'MAO_AA_1.png', mesa: 0, heroi: ['4E', '3P'], board: [], dealer: 1, turno: 5, pote: 2.65, centro: 1.15, stack: 16.7, vazias: [], naMao: [0, 1, 2, 3, 5, 6, 7], apostas: { 2: 0.5, 3: 1 } },
    { f: 'MAO_AA_1.png', mesa: 1, heroi: [], board: ['4P', 'QC', 'TO', '8O'], dealer: 7, turno: 3, pote: 8.3, centro: 7.3, stack: 98.2, vazias: [], naMao: [1, 3, 5], apostas: { 1: 1 } },
    { f: 'MAO_AB_1.png', mesa: 0, heroi: ['5O', '4O'], board: [], dealer: 2, turno: 5, pote: 2.62, centro: 1.12, stack: 13.7, vazias: [], naMao: TODOS, apostas: { 3: 0.5, 4: 1 } },
    { f: 'MAO_AB_1.png', mesa: 1, heroi: ['KP', '3C'], board: [], dealer: 0, turno: 7, pote: 61.1, centro: 0.8, stack: 65.4, vazias: [], naMao: [0, 1, 2, 3, 4, 5, 7], apostas: { 1: 0.5, 2: 1, 3: 1, 4: 1, 5: 56.8 }, allin: [5] },
    { f: 'MAO_AC_1.png', mesa: 0, heroi: ['TE', '2C'], board: [], dealer: 1, turno: null, pote: 25, centro: 0.8, stack: 65.3, vazias: [], naMao: TODOS, apostas: { 2: 0.5, 3: 1, 4: 22.7 }, allin: [4] },
    // Power Path 50% (cantos escuros bordô), 2 mesas simultâneas na vez, side pots (2 potes sob o board) e SB open/limp no BB.
    { f: 'MAO_AD_1.png', mesa: 0, heroi: [], board: ['KE', '3C', '5E', '3E', '6P'], dealer: 0, turno: 5, pote: 17.5, centro: 15.5, stack: 46.3, vazias: [1, 6], naMao: [3, 4, 5], apostas: { 4: 2 } },
    { f: 'MAO_AD_1.png', mesa: 1, heroi: ['AP', 'QE'], board: ['5P', '2P', 'AC'], dealer: 6, turno: 0, pote: 23.3, centro: 23.3, stack: 55, vazias: [], naMao: [0, 4], apostas: {} },
    { f: 'MAO_AE_1.png', mesa: 0, heroi: ['7E', '6O'], board: [], dealer: 1, turno: 0, pote: 3.6, centro: null, stack: 60.1, vazias: [4, 5], naMao: [0, 1, 2, 3, 6], apostas: { 2: 0.5, 3: 1, 6: 2.1 } },
    { f: 'MAO_AE_1.png', mesa: 1, heroi: ['TO', '7P'], board: [], dealer: 1, turno: null, pote: 2.2, centro: 0.7, stack: 74.6, vazias: [], naMao: [0, 1, 2, 3], apostas: { 2: 0.5, 3: 1 } },
    { f: 'MAO_AF2.png', mesa: 0, heroi: ['JP', 'TE'], board: ['5P', '4O', '5C', 'JC', 'JE'], dealer: 7, turno: 0, pote: 3, centro: 3, stack: 26.5, vazias: [4, 6], naMao: [0, 1, 5], apostas: {} },
    { f: 'MAO_AF2.png', mesa: 1, heroi: [], board: [], dealer: 5, turno: 6, pote: 2.3, centro: 0.8, stack: 47, vazias: [], naMao: [6, 7], apostas: { 6: 0.5, 7: 1 } },
    { f: 'MAO_AG2.png', mesa: 0, heroi: ['QP', 'TE'], board: ['5P', 'AC', 'JC'], dealer: 2, turno: 0, pote: 7.38, centro: 7.38, stack: 22.7, vazias: [], naMao: [0, 3, 4, 6], apostas: {}, allin: [6] },
    { f: 'MAO_AH_2.png', mesa: 0, heroi: ['8P', '4O'], board: [], dealer: 6, turno: 0, pote: 5.4, centro: 0.7, stack: 14.2, vazias: [4], naMao: [0, 7], apostas: { 0: 1, 7: 3.7 } },
    { f: 'MAO_AI_2.png', mesa: 0, heroi: ['KC', '2E'], board: [], dealer: 6, turno: 0, pote: 2.7, centro: 0.7, stack: 12.1, vazias: [2], naMao: [0, 7], apostas: { 0: 1, 7: 1 } }
];

async function extrairMesa(arq, mesa) {
    const buf = fs.readFileSync(arq);
    if (mesa == null) return quadroDeImagem(buf);
    const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const mesas = detectarMesas(data, info.width, info.height, 'rgb').sort((a, b) => a.rect.x - b.rect.x);
    const d = mesas[mesa];
    assert.ok(d, `não detectou a mesa ${mesa} em ${path.basename(arq)}`);
    const left = Math.max(0, Math.round(d.rect.x)), top = Math.max(0, Math.round(d.rect.y));
    const width = Math.min(info.width - left, Math.round(d.rect.width)), height = Math.min(info.height - top, Math.round(d.rect.height));
    return sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } })
        .extract({ left, top, width, height })
        .resize({ width: W, height: H, fit: 'fill' })
        .raw()
        .toBuffer();
}

const TEM_CAPTURAS = FRAMES.some(e => fs.existsSync(path.join(DIR, e.f)));
let leitor;
before(async () => {
    if (!TEM_CAPTURAS) return;
    leitor = new LeitorMesa({ cacheDir: TESS });
    await leitor.iniciar();
});
after(async () => { if (leitor) await leitor.encerrar(); });

for (const e of FRAMES) {
    const temArq = fs.existsSync(path.join(DIR, e.f));
    const rot = e.mesa != null ? `${e.f} (mesa ${e.mesa + 1})` : e.f;
    test(`lê ${rot}`, { skip: !temArq }, async () => {
        const s = await leitor.ler(await extrairMesa(path.join(DIR, e.f), e.mesa));
        assert.ok(s, 'leitura nula');
        assert.deepEqual(s.heroi, e.heroi, 'cartas do herói');
        assert.deepEqual(s.board, e.board, 'board');
        assert.equal(s.rua, ['PREFLOP', null, null, 'FLOP', 'TURN', 'RIVER'][e.board.length]);
        assert.equal(s.pote, e.pote, 'pote total');
        assert.equal(s.poteCentro, e.centro, 'pote recolhido');
        assert.equal(s.heroiStack, e.stack, 'stack do herói');
        assert.equal(s.dealer, e.dealer, 'botão do dealer');
        if (e.turno !== undefined) assert.equal(s.turno, e.turno, 'barra de tempo (turno)');
        if (e.heroiPasso !== undefined) assert.equal(s.heroiPasso, e.heroiPasso, 'Passo na placa do herói');
        assert.deepEqual(s.assentos.filter(a => !a.ocupado).map(a => a.id), e.vazias, 'cadeiras vazias');
        if (e.naMao) assert.deepEqual(s.assentos.filter(a => a.naMao).map(a => a.id), e.naMao, 'quem segue na mão');
        const apostas = Object.fromEntries(s.assentos.filter(a => a.aposta > 0).map(a => [a.id, a.aposta]));
        assert.deepEqual(apostas, Object.fromEntries(Object.entries(e.apostas).map(([k, v]) => [Number(k), v])), 'aposta por cadeira');
        for (const id of e.allin || []) assert.equal(s.assentos[id].stack, 0, `cadeira ${id} all-in`);
        for (const [id, st] of Object.entries(e.stacks || {})) assert.equal(s.assentos[Number(id)].stack, st, `stack da cadeira ${id}`);
        assert.equal(s.consistente, true, 'pote = recolhido + apostas');
    });
}

const ARQ_CACHE = ['MAO_K_5.png', 'exemple11.png'].find(f => fs.existsSync(path.join(DIR, f)));
test('quadro repetido não chama o OCR de novo (cache por conteúdo)', { skip: !ARQ_CACHE }, async () => {
    const rgb = await quadroDeImagem(fs.readFileSync(path.join(DIR, ARQ_CACHE)));
    await leitor.ler(rgb);
    const antes = leitor.ocrChamadas;
    const s = await leitor.ler(rgb);
    assert.equal(leitor.ocrChamadas, antes);
    assert.equal(s.consistente, true);
});

test('rótulo de aposta exige o "BB" (ruído de ficha não vira aposta)', () => {
    assert.equal(lerNumeroDoTexto('0,5 BB', true), 0.5);
    assert.equal(lerNumeroDoTexto('0,788', true), 0.7);
    assert.equal(lerNumeroDoTexto('07BB', true), 0.7);
    assert.equal(lerNumeroDoTexto('0788', true), 0.7);
    assert.equal(lerNumeroDoTexto('075 BB', true), 0.75);
    assert.equal(lerNumeroDoTexto('2 BB', true), 2);
    assert.equal(lerNumeroDoTexto('12,75 BB', true), 12.75);
    assert.equal(lerNumeroDoTexto('3', true), null);
    assert.equal(lerNumeroDoTexto('500', true), null);
    assert.equal(lerNumeroDoTexto('2 55', false), 2.55);
});

test('pote central 0,7 BB sob fichas (MAO_AH_2 / MAO_AI_2) mantém consistência mesmo com pequeno deslocamento da Mira', {
    skip: !fs.existsSync(path.join(DIR, 'MAO_AH_2.png')) || !fs.existsSync(path.join(DIR, 'MAO_AI_2.png'))
}, async () => {
    for (const [arq, espBet7, espPote] of [['MAO_AH_2.png', 3.7, 5.4], ['MAO_AI_2.png', 1, 2.7]]) {
        const { data, info } = await sharp(path.join(DIR, arq)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        const r = detectarMesas(data, info.width, info.height, 'rgb')[0].rect;
        for (const [dx, dy, dw] of [[0, -6, 0], [0, -4, 0], [0, 0, -20], [16, 0, 0]]) {
            const left = Math.max(0, Math.round(r.x + dx));
            const top = Math.max(0, Math.round(r.y + dy));
            const width = Math.min(info.width - left, Math.round(r.width + dw));
            const height = Math.min(info.height - top, Math.round(width * H / W));
            const rgb = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } })
                .extract({ left, top, width, height }).resize({ width: W, height: H, fit: 'fill' }).raw().toBuffer();
            const s = await leitor.ler(rgb);
            assert.ok(s, `${arq} (${dx},${dy},${dw}): mesaVisivel nula`);
            assert.equal(s.consistente, true, `${arq} (${dx},${dy},${dw}): consistente`);
            assert.equal(s.pote, espPote, `${arq} (${dx},${dy},${dw}): pote`);
            assert.equal(s.poteCentro, 0.7, `${arq} (${dx},${dy},${dw}): poteCentro`);
            assert.equal(s.assentos[7].aposta, espBet7, `${arq} (${dx},${dy},${dw}): aposta SB`);
        }
    }
});

const ARQ_AUSENTE = ['MAO_J_1.png', 'MAO10.png'].find(f => fs.existsSync(path.join(DIR, f)));
test('jogador "Ausente" no BB (MAO_J_1.png) não vira all-in (stack !== 0)', { skip: !ARQ_AUSENTE }, async () => {
    const s = await leitor.ler(await quadroDeImagem(fs.readFileSync(path.join(DIR, ARQ_AUSENTE))));
    assert.notEqual(s.assentos[7].stack, 0);
});
