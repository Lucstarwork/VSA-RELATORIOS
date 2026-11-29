// =================== EXTRAÍDO DE desktop/public/index.html (v1 verbatim) ===================
            const values = ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2']; 
            const suits = ['♠', '♥', '♣', '♦'];
            const pesoCartas = {"A":14, "K":13, "Q":12, "J":11, "10":10, "9":9, "8":8, "7":7, "6":6, "5":5, "4":4, "3":3, "2":2};

            function formatInputCardString(str) {
                let s = str.toUpperCase().trim();
                s = s.replace(/T/g, '10');
                // Notação PT-BR: E=Espadas, C=Copas, P=Paus, O=Ouros
                s = s.replace(/E/g, '♠').replace(/C/g, '♥').replace(/P/g, '♣').replace(/O/g, '♦');
                // Notação EN adicional (sem conflitos): S=Spades, H=Hearts, D=Diamonds
                s = s.replace(/S/g, '♠').replace(/H/g, '♥').replace(/D/g, '♦');
                return s;
            }

            function parseCardString(str) {
                if (!str) return null;
                let formattedStr = formatInputCardString(str);
                if (formattedStr.length < 2) return null;
                
                let suitChar = formattedStr.slice(-1);
                
                // NOVA TRAVA: Garante que o último caractere é realmente um naipe antes de avançar
                if (!['♠', '♥', '♣', '♦'].includes(suitChar)) return null;
                
                let suitVal = suitChar;
                let valStr = formattedStr.slice(0, -1);
                let valInt = pesoCartas[valStr];
                
                if (!valInt) return null;
                
                return { full: formattedStr, val: valInt, suit: suitVal, valStr: valStr };
            }

            const BUCKETS_PRE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20, 22, 25, 26, 28, 30, 32, 35, 38, 40, 45, 50, 55, 60, 70, 80, 100, 130, 160, 200];
            const BUCKETS_POS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 17, 20, 25, 30, 35, 40, 50, 60, 80, 100];

            function calcularStackBucket(stackReal, isPreFlop) {
                const buckets = isPreFlop ? BUCKETS_PRE : BUCKETS_POS;
                const max = buckets[buckets.length - 1];
                const min = buckets[0];
                let s = Number(stackReal);

                if (s >= max) return max;
                if (s <= min) return min;

                let maisProximo = buckets[0];
                let menorDiff = Math.abs(s - maisProximo);

                for (let i = 1; i < buckets.length; i++) {
                    let diff = Math.abs(s - buckets[i]);
                    // <= garante que, em caso de empate (ex: 11 entre 10 e 12), o bucket maior prevaleça.
                    if (diff <= menorDiff) {
                        maisProximo = buckets[i];
                        menorDiff = diff;
                    }
                }
                return maisProximo;
            }

            const GTOEvaluator = {
                analyzeBoardTexture: function(boardRanks, boardSuits) {
                    if (boardRanks.length < 3) return "PRE-FLOP";

                    // SUIT (5 tiers): Rainbow, Two-Tone, Double-Two-Tone, Monotone, 4-Flush
                    let suitCounts = {}; boardSuits.forEach(s => suitCounts[s] = (suitCounts[s] || 0) + 1);
                    let maxSuit = Math.max(...Object.values(suitCounts));
                    let twoSuitCount = Object.values(suitCounts).filter(c => c === 2).length;
                    let suitTexture;
                    if (maxSuit >= 4)                            suitTexture = "4-Flush";
                    else if (maxSuit === 3)                      suitTexture = "Monotone";
                    else if (maxSuit === 2 && twoSuitCount >= 2) suitTexture = "Double-Two-Tone";
                    else if (maxSuit === 2)                      suitTexture = "Two-Tone";
                    else                                          suitTexture = "Rainbow";

                    // PAIR (6 tiers): Quads-Board, Trips, Double-Paired, Top/Mid/Low-Paired
                    let rankCounts = {}; boardRanks.forEach(r => rankCounts[r] = (rankCounts[r] || 0) + 1);
                    let maxRankCount = Math.max(...Object.values(rankCounts));
                    let pairsCount = Object.values(rankCounts).filter(c => c === 2).length;
                    let pairTexture = "";
                    let uniqueRanks = [...new Set(boardRanks)].sort((a,b) => b-a);

                    if (maxRankCount === 4) {
                        pairTexture = "Quads-Board";
                    } else if (maxRankCount === 3) {
                        pairTexture = "Trips";
                    } else if (pairsCount >= 2) {
                        pairTexture = "Double-Paired";
                    } else if (maxRankCount === 2) {
                        let pairedRank = parseInt(Object.keys(rankCounts).find(r => rankCounts[r] === 2));
                        let topRank = uniqueRanks[0];
                        let botRank = uniqueRanks[uniqueRanks.length - 1];
                        if (pairedRank === topRank)      pairTexture = "Top-Paired";
                        else if (pairedRank === botRank) pairTexture = "Low-Paired";
                        else                              pairTexture = "Mid-Paired";
                    }

                    // HIGH CARD (7 tiers): A/K/Q/J/10-High, Mid (8-9), Low (≤7)
                    let sortedRanks = [...boardRanks].sort((a,b) => b-a);
                    let highCardText = "Low";
                    if (sortedRanks[0] === 14) highCardText = "A-High";
                    else if (sortedRanks[0] === 13) highCardText = "K-High";
                    else if (sortedRanks[0] === 12) highCardText = "Q-High";
                    else if (sortedRanks[0] === 11) highCardText = "J-High";
                    else if (sortedRanks[0] === 10) highCardText = "10-High";
                    else if (sortedRanks[0] >= 8) highCardText = "Mid";

                    // CONNECT (5 tiers): Heavy-Conn, Connected, Dynamic, Semi-Dry, Dry
                    // Sliding window 3-em-3 sobre ranks únicos + wheel extension (A=1)
                    let extendedRanks = [...uniqueRanks];
                    if (uniqueRanks.includes(14) && boardRanks.filter(r => r >= 2 && r <= 5).length >= 2) {
                        extendedRanks.push(1);
                        extendedRanks.sort((a,b) => b-a);
                    }
                    const _connectTierRank = { "Heavy-Conn": 0, "Connected": 1, "Dynamic": 2, "Semi-Dry": 3, "Dry": 4 };
                    const _classifyWindow = (w) => {
                        let d1 = w[0] - w[1];
                        let d2 = w[1] - w[2];
                        if (d1 === 1 && d2 === 1)  return "Heavy-Conn";
                        if (d1 === 1 || d2 === 1)  return "Connected";
                        if (Math.min(d1, d2) <= 2) return "Dynamic";
                        if (Math.min(d1, d2) <= 3) return "Semi-Dry";
                        return "Dry";
                    };
                    let connectTexture = "Dry";
                    for (let i = 0; i + 3 <= extendedRanks.length; i++) {
                        let c = _classifyWindow(extendedRanks.slice(i, i + 3));
                        if (_connectTierRank[c] < _connectTierRank[connectTexture]) connectTexture = c;
                    }

                    let parts = [highCardText];
                    if (pairTexture) parts.push(pairTexture);
                    parts.push(suitTexture);
                    parts.push(connectTexture);

                    return parts.join(' ');
                },
                
                eval5: function(ranks, suits) {
                    let counts = Array(15).fill(0); ranks.forEach(r => counts[r]++);
                    let isFlush = suits.every(s => s === suits[0]); let straightHigh = 0; let rp = Array(15).fill(false); ranks.forEach(r => rp[r] = true);
                    for(let i=14; i>=6; i--) { if(rp[i] && rp[i-1] && rp[i-2] && rp[i-3] && rp[i-4]) { straightHigh = i; break; } }
                    if(straightHigh === 0 && rp[14] && rp[2] && rp[3] && rp[4] && rp[5]) straightHigh = 5;
                    if (isFlush && straightHigh > 0) return [9, straightHigh];
                    let quads = 0, trips = 0, pairs = [];
                    for (let i = 14; i >= 2; i--) { 
                        if (counts[i] === 4) {
                            quads = i; 
                        } else if (counts[i] === 3) {
                            trips = i; 
                        } else if (counts[i] === 2) {
                            pairs.push(i); 
                        }
                    }
                    if (quads > 0) return [8, quads, Math.max(...ranks.filter(r => r !== quads))];
                    if (trips > 0 && pairs.length > 0) return [7, trips, pairs[0]];
                    if (isFlush) { let sorted = [...ranks].sort((a,b)=>b-a); return [6, ...sorted]; }
                    if (straightHigh > 0) return [5, straightHigh];
                    if (trips > 0) { let k = ranks.filter(r => r !== trips).sort((a,b)=>b-a); return [4, trips, ...k.slice(0,2)]; }
                    if (pairs.length >= 2) { let k = ranks.filter(r => r !== pairs[0] && r !== pairs[1]).sort((a,b)=>b-a); return [3, pairs[0], pairs[1], ...k.slice(0,1)]; }
                    if (pairs.length === 1) { let k = ranks.filter(r => r !== pairs[0]).sort((a,b)=>b-a); return [2, pairs[0], ...k.slice(0,3)]; }
                    let sorted = [...ranks].sort((a,b)=>b-a); return [1, ...sorted];
                },

                getCombinations: function(arr, k) {
                    let i, j, combs, head, tailcombs;
                    if (k > arr.length || k <= 0) return [];
                    if (k === arr.length) return [arr];
                    if (k === 1) { combs = []; for (i = 0; i < arr.length; i++) combs.push([arr[i]]); return combs; }
                    combs = [];
                    for (i = 0; i < arr.length - k + 1; i++) {
                        head = arr.slice(i, i + 1); tailcombs = this.getCombinations(arr.slice(i + 1), k - 1);
                        for (j = 0; j < tailcombs.length; j++) combs.push(head.concat(tailcombs[j]));
                    }
                    return combs;
                },

                detectDraws: function(holeCards, boardCards, bestScore) {
                    let isFlop = boardCards.length === 3;
                    let isRiver = boardCards.length === 5;
                    
                    // Trava absoluta contra draws no River ou mãos já completas
                    if (isRiver || bestScore >= 5) return "";

                    let allCards = [...holeCards, ...boardCards];
                    let suitsCount = { '♠':0, '♥':0, '♣':0, '♦':0 };
                    let suitsHole = holeCards.map(c => c.suit);
                    allCards.forEach(c => suitsCount[c.suit]++);
                    
                    let maxSuitCount = 0; let maxSuit = '';
                    for (let s in suitsCount) {
                        if (suitsCount[s] > maxSuitCount) { maxSuitCount = suitsCount[s]; maxSuit = s; }
                    }

                    // O Flush Draw EXIGE que o Hero tenha pelo menos uma carta do naipe
                    let hasFD = (maxSuitCount >= 4 && suitsHole.includes(maxSuit));

                    // CÓDIGO CORRIGIDO: Detecção GTO Inteligente de Nut Flush Draw
                    let fdLabel = "FD";
                    if (hasFD) {
                        let heroFlushCards = holeCards.filter(c => c.suit === maxSuit).map(c => c.val);
                        let boardFlushCards = boardCards.filter(c => c.suit === maxSuit).map(c => c.val);
                        let heroMax = heroFlushCards.length > 0 ? Math.max(...heroFlushCards) : 0;
                        
                        let isNut = true;
                        // Verifica se existe alguma carta do naipe MAIOR que a do Hero e que NÃO está no board
                        for (let r = 14; r > heroMax; r--) {
                            if (!boardFlushCards.includes(r)) { 
                                isNut = false; 
                                break; 
                            }
                        }
                        
                        // 4 tiers de flush draw, do mais forte ao mais fraco:
                        // NFD = Nut Flush Draw (hero tem a carta mais alta disponível do naipe)
                        // HFD = High Flush Draw (J, Q ou K, mas não nut — existe carta maior fora do board)
                        // MFD = Mid Flush Draw (9 ou T — flush médio, implied odds moderados)
                        // LFD = Low Flush Draw (8 ou abaixo — flush dominado, implied odds negativos)
                        if (isNut) fdLabel = "NFD";
                        else if (heroMax >= 11) fdLabel = "HFD";
                        else if (heroMax >= 9)  fdLabel = "MFD";
                        else                   fdLabel = "LFD";
                    }

                    let hasBDFD = false;
                    
                    if (isFlop && !hasFD) {
                        for (let s of ['♠', '♥', '♣', '♦']) {
                            let boardCount = boardCards.filter(c => c.suit === s).length;
                            let holeCount = holeCards.filter(c => c.suit === s).length;
                            
                            // CORREÇÃO GTO: O BDFD é real desde que use pelo menos 1 carta da sua mão
                            // e a soma total de cartas daquele naipe seja exatamente 3.
                            // Isso cobre (2 na mão + 1 no board) E (1 na mão + 2 no board).
                            if (holeCount >= 1 && (boardCount + holeCount) === 3) {
                                hasBDFD = true;
                                break;
                            }
                        }
                    }

                    let ranks = [...new Set(allCards.map(c => c.val))].sort((a,b)=>b-a);
                    if (ranks.includes(14)) ranks.push(1); // Ás como carta baixa
                    
                    // Extrai as cartas da mão para checagem de uso
                    let hc = holeCards.map(c => c.val);
                    if (hc.includes(14)) hc.push(1);
                    
                    // Função auxiliar: O draw SÓ vale se usar pelo menos 1 carta do Hero
                    const usesHoleCard = (subset) => subset.some(r => hc.includes(r));

                    let hasOESD = false; let hasGS = false; let hasBDSD = false;
                    
                    // Checa OESD (4 cartas consecutivas com aberturas em ambas as pontas)
                    for (let i = 0; i < ranks.length - 3; i++) {
                        let subset = [ranks[i], ranks[i+1], ranks[i+2], ranks[i+3]];
                        if (subset[0] - subset[3] === 3) {
                            let isTopBlocked = (subset[0] + 1 > 14);
                            // 5-4-3-2 NÃO é bloqueado embaixo (Ace completa o wheel); apenas Ace-low (1) é bloqueio real
                            let isBotBlocked = (subset[3] <= 1);
                            
                            if (usesHoleCard(subset)) {
                                if (!isTopBlocked && !isBotBlocked) hasOESD = true;
                                else hasGS = true; // Ponta bloqueada = Gutshot (ex: A-K-Q-J precisa só do 10)
                            }
                        }
                    }

                    // CÓDIGO CORRIGIDO: Checa GS e converte Double Gutshot para OESD
                    if (!hasOESD) {
                        let missingRanks = new Set(); // Rastreador de Outs Únicos
                        
                        for(let i=0; i<ranks.length-3; i++){
                            for(let j=i+1; j<ranks.length-2; j++){
                                for(let k=j+1; k<ranks.length-1; k++){
                                    for(let l=k+1; l<ranks.length; l++){
                                        let subset = [ranks[i], ranks[j], ranks[k], ranks[l]];
                                        let span = subset[0] - subset[3];
                                        
                                        if (span === 4 && usesHoleCard(subset)) {
                                            hasGS = true;
                                            // Acha exatamente qual carta falta para a broca
                                            for(let r = subset[0]-1; r > subset[3]; r--) {
                                                if(!subset.includes(r)) missingRanks.add(r);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        
                        // A Mágica: Se tem 2 ou mais brocas diferentes (Double Gutshot), o poder é igual a um OESD (8 outs)
                        if (missingRanks.size >= 2) {
                            hasOESD = true;
                            hasGS = false;
                        }
                    }

                    // Checa BDSD (3 cartas com NO MÁXIMO 1 gap total) - Apenas Flop
                    if (isFlop && !hasOESD && !hasGS) {
                        for (let i = 0; i < ranks.length - 2; i++) {
                            let subset = [ranks[i], ranks[i+1], ranks[i+2]];
                            // Span máximo de 3 garante que as cartas são conectadas (ex: 9-8-7, span 2) 
                            // ou têm apenas 1 buraco (ex: T-8-7, span 3). Corta os double-gappers inúteis.
                            if (subset[0] - subset[2] <= 3) {
                                if (usesHoleCard(subset)) hasBDSD = true;
                            }
                        }
                    }

                    let drawStrings = [];

                    if (hasFD) {
                        // Flush draw é o mais forte — usa fdLabel (NFD/FD)
                        // Espaço ao redor do "+" para consistência com o check de tier em analyzePostFlop
                        if (hasOESD) drawStrings.push(fdLabel + " + OESD");
                        else if (hasGS) drawStrings.push(fdLabel + " + GS");
                        else drawStrings.push(fdLabel);
                    } else {
                        // Straight draws dominam os backdoors
                        if (hasOESD) drawStrings.push("OESD");
                        else if (hasGS) drawStrings.push("GS");

                        // BDFD não suprime BDSD — combo quando ambos existem
                        if (hasBDFD) {
                            if (hasBDSD) drawStrings.push("BDFD + BDSD");
                            else drawStrings.push("BDFD");
                        } else if (isFlop && hasBDSD && !hasOESD && !hasGS) {
                            drawStrings.push("BDSD");
                        }
                    }
                    
                    return drawStrings.length > 0 ? " (" + drawStrings.join(" + ") + ")" : "";
                },

                evaluateExactStrength: function(holeCards, boardCards) {
                    let allCards = [...holeCards, ...boardCards];
                    let allCombs = this.getCombinations(allCards, 5);
                    let bestScoreArr = [0];
                    
                    for(let i=0; i<allCombs.length; i++) {
                        let testScore = this.eval5(allCombs[i].map(c=>c.val), allCombs[i].map(c=>c.suit));
                        if (testScore[0] > bestScoreArr[0]) { bestScoreArr = testScore; }
                        else if (testScore[0] === bestScoreArr[0]) {
                            for(let x=1; x<testScore.length; x++) {
                                if(testScore[x] > bestScoreArr[x]) { bestScoreArr = testScore; break; }
                                else if(testScore[x] < bestScoreArr[x]) { break; }
                            }
                        }
                    }
                    
                    let bestScore = bestScoreArr[0];
                    let desc = "";
                    
                    let hcRanks = holeCards.map(c => c.val).sort((a,b)=>b-a);
                    let boardRanks = boardCards.map(c => c.val);
                    let uBoardRanks = [...new Set(boardRanks)].sort((a,b)=>b-a);
                    let isPocketPair = hcRanks[0] === hcRanks[1];
                    let bCounts = {}; boardRanks.forEach(r => bCounts[r] = (bCounts[r]||0)+1);

                    // --- HELPER DE KICKER UNIFICADO: A / K / Q / J / Weak ---
                    // Usado em TODAS as categorias: Trips, Board Trips, Board Quads,
                    // Board Two Pair, Board Pair. Padrão único para toda a função.
                    let getKickerTier = (k) => {
                        if (k >= 14) return "A-Kicker";
                        if (k >= 13) return "K-Kicker";
                        if (k >= 12) return "Q-Kicker";
                        if (k >= 11) return "J-Kicker";
                        return "Weak Kicker";
                    };

                    if (bestScore === 9) {
                        // Straight Flush — mesma hierarquia Nut / High / Low do Straight
                        let sfHigh = bestScoreArr[1];
                        let sfCards = [sfHigh, sfHigh-1, sfHigh-2, sfHigh-3, sfHigh-4];
                        if (sfHigh === 5) sfCards = [5, 4, 3, 2, 14]; // A-5 wheel

                        if (hcRanks.some(r => sfCards.includes(r))) {
                            if (sfHigh === 14)      desc = "Straight Flush (Royal)";
                            else if (sfHigh >= 8)   desc = "Straight Flush (High)";
                            else                    desc = "Straight Flush (Low)";
                        } else {
                            desc = "Board Straight Flush";
                        }
                    }
                    else if (bestScore === 6) {
                        // Flush — Nut / High / Mid / Low / Board
                        let suits = allCards.map(c => c.suit);
                        let suitCounts = {}; suits.forEach(s => suitCounts[s] = (suitCounts[s]||0)+1);
                        let fSuit = Object.keys(suitCounts).find(k => suitCounts[k] >= 5);
                        let hFlushCards = holeCards.filter(c => c.suit === fSuit).map(c => c.val).sort((a,b)=>b-a);

                        if (hFlushCards.length > 0 && bestScoreArr.includes(hFlushCards[0])) {
                            let bFlushCards = boardCards.filter(c => c.suit === fSuit).map(c => c.val).sort((a,b)=>b-a);
                            // Hero contribui só carta inferior em board com 4+ no naipe = Board Flush
                            let heroDominado = bFlushCards.length >= 4 && hFlushCards[0] < bFlushCards[3];
                            if (heroDominado) {
                                desc = "Board Flush";
                            } else {
                                let isNut = true;
                                for (let r = 14; r > hFlushCards[0]; r--) {
                                    if (!bFlushCards.includes(r)) { isNut = false; break; }
                                }
                                if (isNut)                    desc = "Nut Flush";
                                else if (hFlushCards[0] >= 11) desc = "High Flush";
                                else if (hFlushCards[0] >= 9)  desc = "Mid Flush";
                                else                           desc = "Low Flush";
                            }
                        } else {
                            desc = "Board Flush";
                        }
                    }
                    else if (bestScore === 8) {
                        // Quads — rótulos descrevem POSIÇÃO da quad, não "nut" (todas quase-nuts)
                        let quadRank = bestScoreArr[1];
                        if (hcRanks.includes(quadRank)) {
                            if (quadRank === uBoardRanks[0])                                      desc = "Quads (Top Rank)";
                            else if (uBoardRanks.length > 1 && quadRank === uBoardRanks[1])       desc = "Quads (Mid Rank)";
                            else                                                                   desc = "Quads (Low Rank)";
                        } else {
                            let kicker = bestScoreArr[2];
                            desc = "Board Quads (" + getKickerTier(hcRanks.includes(kicker) ? kicker : hcRanks[0]) + ")";
                        }
                    }
                    else if (bestScore === 7) {
                        // Full House — Nut / Concealed / High / Top / Mid / Low / Board
                        let tripsCard = bestScoreArr[1];
                        let pairCard = bestScoreArr[2];

                        let heroCounts = {};
                        hcRanks.forEach(r => heroCounts[r] = (heroCounts[r]||0)+1);
                        let _isNutFH = () => {
                            for (let X2 = 14; X2 >= 2; X2--) {
                                for (let Y2 = 14; Y2 >= 2; Y2--) {
                                    if (X2 === Y2) continue;
                                    if (X2 < tripsCard) continue;
                                    if (X2 === tripsCard && Y2 <= pairCard) continue;
                                    let bX = bCounts[X2] || 0;
                                    let bY = bCounts[Y2] || 0;
                                    let hX = heroCounts[X2] || 0;
                                    let hY = heroCounts[Y2] || 0;
                                    let needX = Math.max(0, 3 - bX);
                                    let needY = Math.max(0, 2 - bY);
                                    if (needX + needY > 2) continue;
                                    if ((4 - bX - hX) < needX) continue;
                                    if ((4 - bY - hY) < needY) continue;
                                    return false;
                                }
                            }
                            return true;
                        };

                        if (hcRanks.includes(tripsCard)) {
                            let nut = _isNutFH();
                            if (hcRanks.includes(pairCard)) desc = nut ? "Nut Full House" : "Concealed Full House";
                            else                             desc = nut ? "Nut Full House" : "High Full House";
                        } else if (hcRanks.includes(pairCard)) {
                            if (pairCard === uBoardRanks[0])  desc = "Top Full House";
                            else if (pairCard > tripsCard)    desc = "Mid Full House";
                            else                              desc = "Low Full House";
                        } else {
                            desc = "Board Full House";
                        }
                    }
                    else if (bestScore === 5) {
                        // Straight — Nut / 2nd Nut / High / Low / Board
                        let straightTopCard = bestScoreArr[1];
                        let heroHasStraightCard = false;

                        for (let i = 0; i < 5; i++) {
                            let rankNeeded = straightTopCard - i;
                            if (rankNeeded === 1) rankNeeded = 14;
                            if (hcRanks.includes(rankNeeded)) heroHasStraightCard = true;
                        }

                        if (heroHasStraightCard) {
                            let isNut = true;
                            for (let top = 14; top > straightTopCard; top--) {
                                let cards = top >= 6 ? [top, top-1, top-2, top-3, top-4] : null;
                                if (!cards) continue;
                                let onBoard = cards.filter(c => boardRanks.includes(c)).length;
                                if (onBoard < 3) continue;
                                let needed = cards.filter(c => !boardRanks.includes(c));
                                let allBlocked = needed.every(c => hcRanks.includes(c));
                                if (!allBlocked) { isNut = false; break; }
                            }

                            if (isNut) {
                                desc = "Nut Straight";
                            } else {
                                let betterCount = 0;
                                for (let top2 = 14; top2 > straightTopCard; top2--) {
                                    let c2 = top2 >= 6 ? [top2, top2-1, top2-2, top2-3, top2-4] : null;
                                    if (!c2) continue;
                                    let ob2 = c2.filter(c => boardRanks.includes(c)).length;
                                    if (ob2 < 3) continue;
                                    let nd2 = c2.filter(c => !boardRanks.includes(c));
                                    if (!nd2.every(c => hcRanks.includes(c))) betterCount++;
                                }
                                if (betterCount === 1)          desc = "2nd Nut Straight";
                                else if (straightTopCard >= 10) desc = "High Straight";
                                else                            desc = "Low Straight";
                            }
                        } else {
                            desc = "Board Straight";
                        }
                    }
                    else if (bestScore === 4) {
                        // Set / Trips / Board Trips — kicker unificado: A / K / Q / J / Weak
                        let tripsCard = bestScoreArr[1];
                        if (isPocketPair && boardRanks.includes(hcRanks[0])) {
                            // Set — Nut / Mid / Low (idêntico ao padrão de Quads)
                            let myRank = hcRanks[0];
                            if (myRank === uBoardRanks[0])                                desc = "Nut Set";
                            else if (uBoardRanks.length > 2 && myRank === uBoardRanks[1]) desc = "Mid Set";
                            else                                                           desc = "Low Set";
                        } else if (hcRanks.includes(tripsCard)) {
                            // Trips — kicker = outra carta do hero
                            let tripsKicker = hcRanks.find(r => r !== tripsCard);
                            desc = tripsKicker ? "Trips (" + getKickerTier(tripsKicker) + ")" : "Trips";
                        } else {
                            // Board Trips — hero joga kicker (mesmo formato de Board Quads)
                            let kicker1 = bestScoreArr[2];
                            desc = "Board Trips (" + getKickerTier(hcRanks.includes(kicker1) ? kicker1 : hcRanks[0]) + ")";
                        }
                    }
                    else if (bestScore === 3) {
                        // Two Pair — nomenclatura unificada em inglês, padrão consistente
                        let pair1 = bestScoreArr[1];
                        let pair2 = bestScoreArr[2];

                        if (isPocketPair && (hcRanks[0] === pair1 || hcRanks[0] === pair2)) {
                            // Hero PP + 2pair → board NECESSARIAMENTE tem pair; branch alternativo era dead code
                            let ppRank = hcRanks[0];
                            if (ppRank > uBoardRanks[0])                               desc = "Two Pair (OVP + Board)";
                            else if (ppRank > uBoardRanks[uBoardRanks.length - 1])     desc = "Two Pair (MPP + Board)";
                            else                                                        desc = "Two Pair (UPP + Board)";
                        } else {
                            let p1 = hcRanks[0], p2 = hcRanks[1];
                            if (boardRanks.includes(p1) && boardRanks.includes(p2) && (p1 === pair1 || p1 === pair2) && (p2 === pair1 || p2 === pair2)) {
                                // Ambas as cartas do hero pareiam o board
                                if (p1 === uBoardRanks[0] && p2 === uBoardRanks[1])                              desc = "Top Two Pair";
                                else if (p1 === uBoardRanks[0] && p2 === uBoardRanks[uBoardRanks.length - 1])    desc = "Top & Bot Two Pair";
                                else if (p1 === uBoardRanks[0])                                                   desc = "Top & Mid Two Pair";
                                else                                                                              desc = "Bot Two Pair";
                            } else if ((boardRanks.includes(p1) && (p1 === pair1 || p1 === pair2)) || (boardRanks.includes(p2) && (p2 === pair1 || p2 === pair2))) {
                                // Hero paira board com 1 carta + board tem seu próprio par. Kicker = outra carta.
                                let pairedCard = (boardRanks.includes(p1) && (p1 === pair1 || p1 === pair2)) ? p1 : p2;
                                let kicker = (pairedCard === p1) ? p2 : p1;
                                let kTier = getKickerTier(kicker);
                                let prefix;
                                if (pairedCard === uBoardRanks[0])                          prefix = "TP + Board Pair";
                                else if (pairedCard === uBoardRanks[uBoardRanks.length-1])  prefix = "BP + Board Pair";
                                else                                                         prefix = "MP + Board Pair";
                                desc = prefix + " (" + kTier + ")";
                            } else {
                                // Board Two Pair — hero joga kicker (mesmo padrão de Board Quads/Trips)
                                let kicker = bestScoreArr[3];
                                desc = "Board Two Pair (" + getKickerTier(hcRanks.includes(kicker) ? kicker : hcRanks[0]) + ")";
                            }
                        }
                    }
                    else if (bestScore === 2) {
                        // One Pair — 3 tiers de kicker em TODAS as sub-categorias (GK / MK / WK)
                        if (isPocketPair) {
                            let pp = hcRanks[0];
                            if (pp > uBoardRanks[0]) {
                                if (pp === 14)      desc = "OVP++";
                                else if (pp >= 12)  desc = "OVP+";
                                else                 desc = "OVP-";
                            }
                            else if (uBoardRanks.length > 1 && pp > uBoardRanks[1]) {
                                if (pp >= 10)      desc = "MPP-Hi";
                                else if (pp >= 7)  desc = "MPP-Mid";
                                else                desc = "MPP-Lo";
                            }
                            else desc = (pp >= uBoardRanks[0] - 3) ? "High Underpair" : "Underpair";
                        } else {
                            let pairedCard = boardRanks.includes(hcRanks[0]) ? hcRanks[0] : (boardRanks.includes(hcRanks[1]) ? hcRanks[1] : null);
                            if (pairedCard !== null) {
                                let kicker = pairedCard === hcRanks[0] ? hcRanks[1] : hcRanks[0];
                                if (pairedCard === uBoardRanks[0]) {
                                    // Top Pair — 4 tiers: TK / GK / MK / WK
                                    // Thresholds absolutos e simétricos entre pair de Ás e pair não-Ás.
                                    let nutKicker = (pairedCard === 14) ? 13 : 14;
                                    if (kicker >= nutKicker)      desc = "TPTK";
                                    else if (kicker >= 11)        desc = "TPGK";
                                    else if (kicker >= 9)         desc = "TPMK";
                                    else                          desc = "TPWK";
                                } else if (pairedCard === uBoardRanks[1]) {
                                    // Middle Pair — 3 tiers: GK / MK / WK
                                    if (kicker >= 12)      desc = "MPGK";
                                    else if (kicker >= 9)  desc = "MPMK";
                                    else                   desc = "MPWK";
                                } else {
                                    // Bottom Pair — 3 tiers: GK / MK / WK
                                    if (kicker >= 12)      desc = "BPGK";
                                    else if (kicker >= 9)  desc = "BPMK";
                                    else                   desc = "BPWK";
                                }
                            } else {
                                // Board Pair — hero joga kicker (mesmo padrão A / K / Q / J / Weak)
                                let bpKicker = hcRanks[0];
                                desc = "Board Pair (" + getKickerTier(bpKicker) + ")";
                            }
                        }
                    }
                    else {
                        // No Pair — 2 Overcards / Ace-High / K-High / Q-High / No Pair
                        let overcards = 0;
                        if (hcRanks[0] > uBoardRanks[0]) overcards++;
                        if (hcRanks[1] > uBoardRanks[0]) overcards++;

                        if (overcards === 2) {
                            if (hcRanks[0] === 14 && hcRanks[1] === 13)   desc = "2 Overcards (AK)";
                            else if (hcRanks.includes(14))                  desc = "2 Overcards (Premium)";
                            else if (hcRanks.includes(13))                  desc = "2 Overcards (K-High)";
                            else                                             desc = "2 Overcards";
                        }
                        else if (hcRanks[0] === 14 || hcRanks[1] === 14) desc = "Ace-High";
                        else if (hcRanks[0] === 13 || hcRanks[1] === 13) desc = "K-High";
                        else if (hcRanks[0] === 12 || hcRanks[1] === 12) desc = "Q-High";
                        else if (hcRanks[0] === 11 || hcRanks[1] === 11) desc = "J-High";
                        else desc = "No Pair";

                        let bSuitsB = boardCards.map(c => c.suit);
                        let bSuitCtsB = {};
                        bSuitsB.forEach(s => bSuitCtsB[s] = (bSuitCtsB[s]||0)+1);
                        let maxBSuitCt = bSuitsB.length > 0 ? Math.max(...Object.values(bSuitCtsB)) : 0;

                        // NFB/2NB defensivo: suprime quando hero tem NFD ativo;
                        // no river só vale se flush completo na board (4+ mesma suit)
                        let isRiver = boardCards.length === 5;
                        let nfbAllowed = false;
                        let domS = null;
                        if (maxBSuitCt >= 2) {
                            domS = Object.keys(bSuitCtsB).find(s => bSuitCtsB[s] === maxBSuitCt);
                            let heroDomCount = holeCards.filter(c => c.suit === domS).length;
                            let totalDom = maxBSuitCt + heroDomCount;
                            let heroHasFD = totalDom >= 4 && heroDomCount >= 1;
                            if (isRiver) {
                                nfbAllowed = maxBSuitCt >= 4;
                            } else {
                                nfbAllowed = !heroHasFD;
                            }
                        }

                        if (nfbAllowed) {
                            let bHasDomAce  = boardCards.some(c => c.suit === domS && c.val === 14);
                            let bHasDomKing = boardCards.some(c => c.suit === domS && c.val === 13);

                            if (holeCards.some(c => c.suit === domS && c.val === 14) && !bHasDomAce) {
                                if (desc === "Ace-High") desc = "A-High NFB";
                                else desc += " (NFB)";
                            } else if (holeCards.some(c => c.suit === domS && c.val === 13) && !bHasDomAce && !bHasDomKing) {
                                if (desc === "K-High") desc = "K-High 2NB";
                                else desc += " (2NB)";
                            }
                        }
                    }

                    // ANEXA DRAWS COM REGRAS ESTRITAS
                    desc += this.detectDraws(holeCards, boardCards, bestScore);
                    return desc;
                },

                calculateOuts: function(drawText, boardTexture, spr, numBoardCards) {
                    let o = 0;
                    let ucDraw = drawText.toUpperCase();

                    let isBDFD = ucDraw.includes("BDFD");
                    let isBDSD = ucDraw.includes("BDSD");

                    // Inclui novos tiers: Quads-Board (texture), 4-Flush (texture), Double-Two-Tone (substring de Two-Tone OK)
                    let isPaired = ucDraw.includes("PAIRED BOARD") || ucDraw.includes("BOARD TRIPS") || ucDraw.includes("BOARD QUADS") || boardTexture.includes("Paired") || boardTexture.includes("Trips") || boardTexture.includes("Quads-Board");
                    // 4-Flush é tratado como Monotone (também é hyper-wet)
                    let isMonotone = boardTexture.includes("Monotone") || boardTexture.includes("4-Flush");
                    let isTwoTone = boardTexture.includes("Two-Tone"); // captura Two-Tone e Double-Two-Tone
                    let isConnected = boardTexture.includes("Connected") || boardTexture.includes("Heavy-Conn") || boardTexture.includes("Dynamic");
                    let isBroadwayTex = boardTexture.includes("Broadway");

                    // Detecção granular de flush draws: NFD > HFD > MFD > LFD
                    let isNFD  = ucDraw.includes("NFD");
                    let isHFD  = ucDraw.includes("HFD");
                    let isMFD  = ucDraw.includes("MFD");
                    let isLFD  = ucDraw.includes("LFD");
                    // isFD = qualquer flush draw ativo (exclui BDFD)
                    let isFD   = (isNFD || isHFD || isMFD || isLFD) && !isBDFD;
                    let isOESD = ucDraw.includes("OESD");
                    let isGS   = ucDraw.includes("GS") && !isOESD; // GS puro (não parte de OESD label)

                    // --- 1. BASE BRUTA ---
                    if (isFD && isOESD) o += 15;
                    else if (isFD && isGS) o += 12;
                    else if (isFD) o += 9;

                    if (isOESD && !isFD) o += 8;
                    if (isGS && !isFD) o += 4;

                    // --- 2. DESCONTOS DE TEXTURA ---
                    if (isPaired) {
                        if (isFD) o -= 2;
                        if (isOESD && !isFD) o -= 2.5;
                        if (isGS && !isFD) o -= 1;
                    }
                    if (isMonotone) {
                        if (isOESD && !isFD) o -= 2.5;
                        if (isGS && !isFD) o -= 1.5;
                        // Em boards monotone, flush draws não-nut competem com flushes maiores
                        if (isHFD) o -= 0.5;  // HFD: quase nut, desconto leve
                        if (isMFD) o -= 1.5;  // MFD: flush médio, reverse implied odds reais
                        if (isLFD) o -= 2.5;  // LFD: dominado pela maioria das hands com flush draw
                    } else if (isTwoTone) {
                        if (isOESD && !isFD) o -= 1;
                        if (isMFD) o -= 0.5;  // MFD em two-tone: competição moderada
                        if (isLFD) o -= 1.5;  // LFD em two-tone: quase sempre dominado
                    } else {
                        // Rainbow: LFD ainda tem reverse implied odds em boards conectados
                        if (isLFD && isConnected) o -= 1;
                    }

                    // --- 3. OVERCARDS com Reverse Implied Odds ---
                    if (ucDraw.includes("2 OVERCARDS") || ucDraw.includes("ACE-HIGH") || ucDraw.includes("A-HIGH")) {
                        if (isPaired || isMonotone) o += 1.5;
                        else if (isBroadwayTex) o += 2.5; // Broadway: bater top pair cria 2-pair vulnerável
                        else if (isConnected) o += 3;
                        else o += 6;
                    } else if (ucDraw.includes("OVERCARD") || ucDraw.includes("K-HIGH")) {
                        if (isPaired || isMonotone) o += 0;
                        else if (isBroadwayTex || isConnected) o += 1.5;
                        else o += 3;
                    }

                    // --- 4. BACKDOORS ---
                    if (isBDFD) o += 1;
                    if (isBDSD) o += 1;

                    // --- 5. DESCONTO DE SPR (Implied Odds reais vs profundidade de stack) ---
                    // Com SPR baixo não há stack para extrair ao completar draws
                    if (o > 0 && typeof spr !== 'undefined' && spr > 0) {
                        let sprMult;
                        if (spr >= 5)      sprMult = 1.00;  // Stack fundo: implied odds totais
                        else if (spr >= 3) sprMult = 0.88;  // Médio
                        else if (spr >= 2) sprMult = 0.72;  // Curto
                        else if (spr >= 1) sprMult = 0.50;  // Muito curto
                        else               sprMult = 0.25;  // Quase all-in: draws valem quase nada
                        o = o * sprMult;
                    }

                    // --- 6. DESCONTO DE RIO (Reverse Implied Odds para mãos fracas em boards connected) ---
                    let isOvercardType = ucDraw.includes("OVERCARD") || ucDraw.includes("ACE-HIGH") || ucDraw.includes("A-HIGH") || ucDraw.includes("K-HIGH");
                    if (isConnected && isOvercardType) {
                        o = o * 0.65; // Bater top pair em board connected cria muitas vezes 2a mão (kicker problems)
                    }

                    return Math.max(0, Math.round(o * 10) / 10);
                },
                
                analyzePostFlop: function(holeCards, boardCards, spr, isAggressor) {
                    let boardRanks = boardCards.map(c => c.val);
                    let boardSuits = boardCards.map(c => c.suit);

                    const boardTexture = this.analyzeBoardTexture(boardRanks, boardSuits);

                    let forcaMao = this.evaluateExactStrength(holeCards, boardCards);

                    if (boardCards.length === 5) {
                        forcaMao = forcaMao.split(' (')[0];
                    }

                    const ucForca = forcaMao.toUpperCase();
                    let isBoardPareado = boardTexture.includes("Paired") || boardTexture.includes("Trips");

                    // --- DETECÇÃO DE BOARD ESPECIAL (Broadway / Wheel) ---
                    let uniqueRanksSorted = [...new Set(boardRanks)].sort((a, b) => b - a);
                    // Broadway: top 3 cartas únicas todas >= J (11) — ex: A-K-Q, K-Q-J, A-Q-J
                    let isBroadwayBoard = uniqueRanksSorted.length >= 3 && uniqueRanksSorted[2] >= 11;
                    // Wheel board: Ás presente + pelo menos 2 cartas <= 5 — ex: A-2-3, A-3-5
                    let isWheelBoard = boardRanks.includes(14) && boardRanks.filter(r => r <= 5).length >= 2;

                    // --- MOTOR DINÂMICO DE LARGURA DE RANGE ---
                    const posW = { 'UTG': 1, 'UTG1': 1, 'LJ': 2, 'HJ': 2, 'CO': 3, 'BTN': 4, 'SB': 5, 'BB': 5, '-': 3 };
                    let hW = posW[typeof selectedPosicao !== 'undefined' ? selectedPosicao : '-'] || 3;
                    let vW = posW[typeof postVillainPos !== 'undefined' ? postVillainPos : '-'] || 3;
                    let rangePower = hW + vW;
                    
                    // Helpers de flush draw: verifica abertura de parêntese para evitar falso-positivo
                    // em "BDFD", "Board Flush", "Nut Flush" etc.
                    // Exemplos válidos: "(NFD)", "(HFD)", "(MFD)", "(LFD)", "(NFD + OESD)", "(FD + GS)"
                    // NFD/HFD = flush draws de alta qualidade (implied odds altos)
                    // MFD/LFD = flush draws médios/fracos (implied odds moderados/negativos)
                    const ucHasNFDraw  = ucForca.includes("(NFD");
                    const ucHasHiFDraw = ucHasNFDraw || ucForca.includes("(HFD");
                    const ucHasMidFD   = ucForca.includes("(MFD");
                    const ucHasLowFD   = ucForca.includes("(LFD");
                    const ucHasFDraw   = ucHasHiFDraw || ucHasMidFD || ucHasLowFD;
                    // GS standalone: "(GS)" ou como parte de combo "(NFD + GS)"
                    const ucHasGS      = ucForca.includes("(GS") || ucForca.includes("+ GS");

                    let tier = 6;
                    // Board X checados ANTES dos catch-alls de QUADS/FULL HOUSE pra Board Quads não cair em tier 1
                    if (ucForca.startsWith("BOARD FULL HOUSE")) tier = 2;
                    else if (ucForca.startsWith("BOARD ")) tier = 5;
                    else if (ucForca.includes("STRAIGHT FLUSH") || ucForca.includes("QUADS") || ucForca.includes("NUT FULL HOUSE")) tier = 1;
                    else if (ucForca.includes("FULL HOUSE") || ucForca.includes("NUT FLUSH")) tier = 1;
                    // Tier 2: Mãos muito fortes ou draws compostos premium
                    else if(ucForca.includes("FLUSH") || ucForca.includes("NUT STRAIGHT") || ucForca.includes("2ND NUT STRAIGHT") || ucForca.includes("SET") || (ucHasFDraw && ucForca.includes("OESD"))) tier = 2;
                    // Tier 3: Sequências, Trips, 2 pares fortes
                    else if(ucForca.includes("STRAIGHT") || ucForca.includes("TRIPS") || ucForca.includes("TOP TWO PAIR") || ucForca.includes("TOP &")) tier = 3;

                    // OVP++ (AA): checado ANTES de OVP+ porque "OVP+" é substring
                    else if(ucForca.includes("OVP++")) {
                        tier = rangePower >= 8 ? 2 : 3;
                    }
                    // OVP+ (KK/QQ)
                    else if(ucForca.includes("OVP+")) {
                        tier = rangePower >= 8 ? 2 : (rangePower <= 4 ? 4 : 3);
                    }
                    // OVP- (JJ e abaixo)
                    else if(ucForca.includes("OVP-")) {
                        tier = rangePower >= 8 ? 3 : (rangePower <= 4 ? 5 : 4);
                    }
                    // TPTK e 2-pares fortes: variam por range
                    else if(ucForca.includes("TPTK") || ucForca.includes("BOT TWO PAIR") || ucForca.includes("TOP & BOT") || ucForca.includes("TOP & MID") || ucForca.includes("TP + BOARD PAIR") || ucForca.includes("TWO PAIR (OVP")) {
                        tier = rangePower >= 8 ? 2 : (rangePower <= 4 ? 4 : 3);
                    }
                    // TPGK: top pair com broadway kicker (J+) — value sólido
                    else if(ucForca.includes("TPGK")) {
                        tier = rangePower >= 7 ? 3 : 4;
                    }
                    // MPP-Hi (TT/JJ): poucos overcards
                    else if(ucForca.includes("MPP-HI")) {
                        tier = rangePower >= 7 ? 3 : 4;
                    }
                    // MPP-Mid (77-99)
                    else if(ucForca.includes("MPP-MID")) {
                        tier = rangePower >= 8 ? 3 : (rangePower <= 4 ? 5 : 4);
                    }
                    // High Underpair, MPP-Lo e 2-pares médios
                    else if(ucForca.includes("HIGH UNDERPAIR") || ucForca.includes("MPP-LO") || ucForca.includes("MP + BOARD PAIR") || ucForca.includes("TWO PAIR (MPP")) {
                        tier = rangePower >= 8 ? 4 : 5;
                    }
                    // TPMK: top pair com kicker T/9 — thin value / showdown
                    else if(ucForca.includes("TPMK")) {
                        tier = rangePower >= 9 ? 3 : (rangePower >= 5 ? 4 : 5);
                    }
                    // Pares com kicker granular
                    else if(ucForca.includes("MPGK") || ucForca.includes("MPMK")) {
                        tier = rangePower >= 9 ? 3 : (rangePower >= 7 ? 4 : 5);
                    }
                    else if(ucForca.includes("MPWK") || ucForca.includes("BPWK") || ucForca.includes("BPGK") || ucForca.includes("BPMK") || ucForca.includes("BP + BOARD PAIR") || ucForca.includes("TWO PAIR (UPP")) tier = 5;
                    // Draws de alta qualidade: NFD ou HFD (puros ou com GS) + OESD standalone
                    // Verificado antes de NFB para capturar "A-HIGH NFB (NFD)", "A-HIGH NFB (HFD + GS)" etc.
                    else if(ucHasHiFDraw || ucForca.includes("OESD")) {
                        tier = rangePower >= 9 ? 3 : (rangePower >= 7 ? 4 : 5);
                    }
                    // Pure blocker sem draw
                    else if(ucForca.includes("A-HIGH NFB") || ucForca.includes("K-HIGH 2NB")) tier = 4;
                    // TPWK: top pair com kicker fraco (8-) — bluffcatcher / thin showdown
                    else if(ucForca.includes("TPWK")) {
                        tier = rangePower >= 8 ? 4 : 5;
                    }
                    // Underpair pura: bluffcatcher, sempre tier 5
                    else if(ucForca.includes("UNDERPAIR")) tier = 5;
                    // Demais pares (Middle Pair restante / Board Pair etc.)
                    else if(ucForca.includes("PAIR") && !ucForca.includes("NO PAIR") && !ucForca.includes("BOARD PAIR")) {
                        tier = rangePower >= 9 ? 3 : (rangePower >= 7 ? 4 : 5);
                    }
                    // Board Pair (hero jogando par do board, sem pareamento próprio)
                    else if(ucForca.includes("BOARD PAIR (A") || ucForca.includes("BOARD PAIR (K")) {
                        tier = rangePower >= 9 ? 4 : 5;
                    }
                    else if(ucForca.includes("BOARD PAIR")) tier = 5;
                    // MFD / LFD (flush draws médios e fracos) — implied odds mais limitados
                    else if(ucHasMidFD) {
                        tier = rangePower >= 9 ? 4 : 5;
                    }
                    else if(ucHasLowFD) {
                        tier = 5; // LFD quase sempre domina por flush maior — cuidado com reverse implied odds
                    }
                    // GS standalone — draw de 4 outs, fraco mas não catastrófico
                    else if(ucHasGS) {
                        tier = rangePower >= 9 ? 4 : 5;
                    }
                    // BDFD/BDSD — backdoors com equity mínima (2 runners)
                    else if(ucForca.includes("(BDFD") || ucForca.includes("(BDSD") || ucForca.includes("+ BDFD") || ucForca.includes("+ BDSD")) {
                        tier = 5;
                    }
                    
                    let rating = "CATASTROFICO";
                    // Top-Paired: agressor tem mais liberdade (carta alta dobrou, range do vilão é mais estreito)
                    // Low-Paired/Trips: carta alta "viva" no range do vilão → pot control
                    let blocksBoost = boardTexture.includes("Low-Paired") || boardTexture.includes("Trips") || boardTexture.includes("Monotone");
                    if(spr <= 1.5 && tier <= 5 && !blocksBoost) tier = Math.max(1, tier - 1);
                    
                    switch(tier) {
                        case 1: case 2: rating = "EXCELENTE"; break;
                        case 3: rating = "BOM"; break;
                        case 4: rating = "RAZOAVEL"; break;
                        case 5: rating = "DIFICIL"; break;
                        default: rating = "CATASTROFICO"; break;
                    }
                    
                    // --- EQUIDADE DINÂMICA CALIBRADA POR POSIÇÃO ---
                    let baseEquity = 0;
                    
                    if (ucForca.startsWith("BOARD ")) {
                        // CÓDIGO CORRIGIDO: Tratamento GTO de Chop Pots (Empates Matemáticos)
                        if (ucForca.includes("STRAIGHT FLUSH") || ucForca.includes("QUAD")) {
                            // Boards supremos (ex: 8-8-8-8-A). A chance de split pot é gigantesca (~50% de equity).
                            baseEquity = 48; 
                        } else if (ucForca.includes("STRAIGHT")) {
                            // Board com Straight puro (ex: A-K-Q-J-10). Alto índice de chop pot.
                            baseEquity = 45;
                        } else if (ucForca.includes("FULL HOUSE")) {
                            // Board com Full House (ex: A-A-A-K-K). Split se o vilão não tiver a quarta carta ou kicker maior.
                            baseEquity = 40;
                        } else if (ucForca.includes("FLUSH")) {
                            // Board Flush. Perigoso (alguém pode ter um naipe maior na mão), mas ainda gera muito split.
                            baseEquity = 35;
                        } else {
                            // Board Trips ou 2 Pares. Aqui sim, jogar a mesa sem kicker forte é praticamente lixo.
                            baseEquity = 15;
                            
                            // NOVO: Salva a mão se você tiver um Kicker Premium
                            if (ucForca.includes("A-KICKER") || ucForca.includes("K-KICKER") || ucForca.includes("Q-KICKER")) {
                                baseEquity += 10; // Kicker forte dá sobrevida como Bluff-Catcher
                            }
                            
                            if (rangePower >= 9) baseEquity += 15; // Ganha força em ranges super largos (Ex: SB vs BB)
                        }
                    }
                    else if (ucForca.includes("STRAIGHT FLUSH") || ucForca.includes("QUADS") || ucForca.includes("NUT FULL HOUSE")) {
                        baseEquity = 95;
                    }
                    else if (ucForca.includes("FULL HOUSE")) {
                        if (ucForca.includes("TOP FULL")) {
                            baseEquity = 88; // Quase invencível, mas ainda perde para Quads ou Nut Full
                        } else if (ucForca.includes("HIGH FULL")) {
                            baseEquity = 85; 
                        } else if (ucForca.includes("MID FULL")) {
                            baseEquity = 70; // Perigoso: perde para o topo do range do vilão (Ax, Overpairs)
                        } else if (ucForca.includes("LOW FULL")) {
                            baseEquity = 55; // Underfull: Altamente vulnerável, muitas vezes é apenas um bluff-catcher
                        } else {
                            baseEquity = 80; // Board Full House
                        }
                    }
                    
                    // --- NOVO: CÁLCULO DINÂMICO DE FLUSHES ---
                    else if (ucForca.includes("FLUSH")) {
                        if (ucForca.includes("NUT FLUSH")) {
                            baseEquity = 92;
                        } else if (ucForca.includes("HIGH FLUSH")) {
                            baseEquity = 85;
                        } else if (ucForca.includes("MID FLUSH")) {
                            baseEquity = 75;
                        } else if (ucForca.includes("LOW FLUSH")) {
                            baseEquity = 60;
                        } else {
                            baseEquity = 80;
                        }
                    }
                    
                    // --- CÁLCULO DINÂMICO DE SEQUÊNCIAS ---
                    else if (ucForca.includes("STRAIGHT")) {
                        let isMonotone = boardTexture.includes("Monotone");
                        
                        if (ucForca.includes("NUT STRAIGHT")) {
                            // Se o board tem chance de Flush ou Full House, o Nut Straight perde força drástica
                            baseEquity = (isBoardPareado || isMonotone) ? 68 : 85;
                        } else if (ucForca.startsWith("BOARD")) {
                            baseEquity = 50;
                        } else { // Straight (não nut)
                            baseEquity = (isBoardPareado || isMonotone) ? 50 : 68;
                        }
                    }
                    // --- CÁLCULO DINÂMICO DE TRINCAS (SETS E TRIPS) ---
                    else if (ucForca.includes("SET") || ucForca.includes("TRIPS")) {
                        let isMonotone = boardTexture.includes("Monotone");
                        
                        if (ucForca.includes("SET")) {
                            // Sets retêm equidade absurda pelos 10 outs para Full House
                            baseEquity = isMonotone ? 75 : 85; 
                        } else {
                            // Trips (Trinca com carta do board) sofre mais problemas de kicker
                            baseEquity = isMonotone ? 70 : 78; 
                        }
                    }
                    
                    // --- CÁLCULO DINÂMICO DE TOP TWO ---
                    else if (ucForca.includes("TOP TWO")) {
                        let isMonotone = boardTexture.includes("Monotone");
                        let isConnected = boardTexture.includes("Connected");
                        
                        // Top Two perde muita força em boards perigosos porque tem poucos redraws (4 outs)
                        let isHeavy = boardTexture.includes("Heavy-Conn") || boardTexture.includes("Dynamic");
                        let isConn  = boardTexture.includes("Connected");
                        baseEquity = (isMonotone || isHeavy) ? 60 : (isConn ? 66 : 72);
                        
                        // Ajuste de Range Power (Em ranges muito tights como UTG v UTG, Top Two tromba muito em Sets)
                        if (rangePower <= 4) baseEquity -= 5; 
                        else if (rangePower >= 9) baseEquity += 5; // Em BvB, vira monstro
                    }
                    
                    // OVP++ (AA): premium absoluto, sem overcards possíveis
                    // CHECADO ANTES de OVP+ porque "OVP+" é substring de "OVP++"
                    else if (ucForca.includes("OVP++")) {
                        let isHeavyConn = boardTexture.includes("Heavy-Conn") || boardTexture.includes("Dynamic");
                        let isMonotone  = boardTexture.includes("Monotone");
                        let isTopPaired = boardTexture.includes("Top-Paired");
                        baseEquity = (isHeavyConn || isMonotone) ? 68 : (isTopPaired ? 80 : 76);
                        if (rangePower >= 9) baseEquity += 10;
                        else if (rangePower >= 7) baseEquity += 5;
                        else if (rangePower <= 4) baseEquity -= 8;
                    }
                    // OVP+ (KK/QQ): premium overpair, 1-2 overcards possíveis
                    else if (ucForca.includes("OVP+")) {
                        let isHeavyConn = boardTexture.includes("Heavy-Conn") || boardTexture.includes("Dynamic");
                        let isMonotone  = boardTexture.includes("Monotone");
                        let isTopPaired = boardTexture.includes("Top-Paired");
                        baseEquity = (isHeavyConn || isMonotone) ? 60 : (isTopPaired ? 75 : 70);
                        if (rangePower >= 9) baseEquity += 10;
                        else if (rangePower >= 7) baseEquity += 5;
                        else if (rangePower <= 4) baseEquity -= 10;
                    }
                    // OVP- (JJ e abaixo): vulneravel a overcards E draws em boards connected
                    else if (ucForca.includes("OVP-")) {
                        let isHeavyConn = boardTexture.includes("Heavy-Conn") || boardTexture.includes("Dynamic");
                        let isMonotone  = boardTexture.includes("Monotone");
                        // Heavy-Conn/Dynamic: JJ morre de overcards E draws simultaneamente
                        baseEquity = (isHeavyConn || isMonotone) ? 40 : 52;
                        if (rangePower >= 9) baseEquity += 10;
                        else if (rangePower >= 7) baseEquity += 5;
                        else if (rangePower <= 4) baseEquity -= 12;
                    }
                    else if (ucForca.includes("TPTK") || ucForca.includes("TWO PAIR") || ucForca.includes("BOT TWO PAIR") || ucForca.includes("TOP &") || ucForca.includes("TP + BOARD PAIR")) {
                        let isHeavyConn = boardTexture.includes("Heavy-Conn") || boardTexture.includes("Dynamic");
                        let isMonotone  = boardTexture.includes("Monotone");
                        // TPTK em board dinâmico: redraws do vilão destroem a mão
                        baseEquity = (isHeavyConn || isMonotone) ? 50 : 60;
                        if (rangePower >= 9) baseEquity += 15;
                        else if (rangePower >= 7) baseEquity += 5;
                        else if (rangePower <= 4) baseEquity -= 15;
                    }
                    // TPGK: top pair com broadway kicker (J+) — value sólido, levemente abaixo de TPTK
                    else if (ucForca.includes("TPGK")) {
                        let isHeavyConn = boardTexture.includes("Heavy-Conn") || boardTexture.includes("Dynamic");
                        let isMonotone  = boardTexture.includes("Monotone");
                        baseEquity = (isHeavyConn || isMonotone) ? 45 : 55;
                        if (rangePower >= 9) baseEquity += 15;
                        else if (rangePower >= 7) baseEquity += 8;
                        else if (rangePower <= 4) baseEquity -= 12;
                    }
                    // TPMK: top pair com kicker T/9 — thin showdown
                    else if (ucForca.includes("TPMK")) {
                        let isHeavyConn = boardTexture.includes("Heavy-Conn") || boardTexture.includes("Dynamic");
                        let isMonotone  = boardTexture.includes("Monotone");
                        baseEquity = (isHeavyConn || isMonotone) ? 38 : 48;
                        if (rangePower >= 9) baseEquity += 18;
                        else if (rangePower >= 7) baseEquity += 10;
                        else if (rangePower <= 4) baseEquity -= 10;
                    }
                    // TPWK: top pair com kicker fraco (8-) — bluffcatcher
                    else if (ucForca.includes("TPWK")) {
                        let isHeavyConn = boardTexture.includes("Heavy-Conn") || boardTexture.includes("Dynamic");
                        let isMonotone  = boardTexture.includes("Monotone");
                        baseEquity = (isHeavyConn || isMonotone) ? 32 : 42;
                        if (rangePower >= 9) baseEquity += 20;
                        else if (rangePower >= 7) baseEquity += 10;
                        else if (rangePower <= 4) baseEquity -= 8;
                    }
                    // MPP-Hi (TT+ middle pocket pair): poucos overcards possíveis
                    else if (ucForca.includes("MPP-HI")) {
                        baseEquity = 50;
                        if (rangePower >= 9) baseEquity += 12;
                        else if (rangePower >= 7) baseEquity += 6;
                        else if (rangePower <= 4) baseEquity -= 10;
                    }
                    // MPP-Mid (77-99)
                    else if (ucForca.includes("MPP-MID")) {
                        baseEquity = 42;
                        if (rangePower >= 9) baseEquity += 15;
                        else if (rangePower >= 7) baseEquity += 8;
                        else if (rangePower <= 4) baseEquity -= 10;
                    }
                    // MPP-Lo (22-66)
                    else if (ucForca.includes("MPP-LO")) {
                        baseEquity = 35;
                        if (rangePower >= 9) baseEquity += 18;
                        else if (rangePower >= 7) baseEquity += 10;
                        else if (rangePower <= 4) baseEquity -= 8;
                    }
                    // Underpair pura (distante do top): bluffcatcher
                    else if (ucForca.includes("UNDERPAIR") && !ucForca.includes("HIGH UNDERPAIR")) {
                        baseEquity = 22;
                        if (rangePower >= 9) baseEquity += 15;
                        else if (rangePower >= 7) baseEquity += 8;
                        else if (rangePower <= 4) baseEquity -= 5;
                    }
                    // MPGK / MPMK: par do meio com kicker bom ou médio
                    else if (ucForca.includes("MPGK") || ucForca.includes("MPMK")) {
                        baseEquity = ucForca.includes("MPMK") ? 32 : 38;
                        if (rangePower >= 9) baseEquity += 20;
                        else if (rangePower >= 7) baseEquity += 10;
                        else if (rangePower <= 4) baseEquity -= 8;
                    }
                    // BPGK / BPMK / BPWK: bottom pair — frequentemente blefe no river GTO
                    else if (ucForca.includes("BPGK")) {
                        baseEquity = 25;
                        if (rangePower >= 9) baseEquity += 18;
                        else if (rangePower >= 7) baseEquity += 10;
                        else if (rangePower <= 4) baseEquity -= 8;
                    }
                    else if (ucForca.includes("BPMK")) {
                        baseEquity = 20;
                        if (rangePower >= 9) baseEquity += 15;
                        else if (rangePower >= 7) baseEquity += 8;
                        else if (rangePower <= 4) baseEquity -= 5;
                    }
                    else if (ucForca.includes("BPWK")) {
                        baseEquity = 15;
                        if (rangePower >= 9) baseEquity += 12;
                        else if (rangePower >= 7) baseEquity += 6;
                        else if (rangePower <= 4) baseEquity -= 5;
                    }
                    else if (ucForca.includes("PAIR") && !ucForca.includes("NO PAIR")) {
                        baseEquity = 25;
                        if (rangePower >= 9) baseEquity += 30;
                        else if (rangePower >= 7) baseEquity += 15;
                        else if (rangePower <= 4) baseEquity -= 10;
                    }
                    // Blocker puro (sem draw): valor vem da frequência de bluff GTO
                    else if (ucForca.includes("A-HIGH NFB")) {
                        baseEquity = 14;
                        if (rangePower >= 9) baseEquity += 10;
                        else if (rangePower >= 7) baseEquity += 5;
                        else if (rangePower <= 4) baseEquity -= 5;
                    }
                    else if (ucForca.includes("K-HIGH 2NB")) {
                        baseEquity = 12;
                        if (rangePower >= 9) baseEquity += 8;
                        else if (rangePower <= 4) baseEquity -= 4;
                    }
                    else if (ucForca.includes("2 OVERCARDS") || ucForca.includes("ACE-HIGH")) {
                        baseEquity = 10;
                        if (rangePower >= 9) baseEquity += 15;
                        else if (rangePower >= 7) baseEquity += 5;
                        else if (rangePower <= 4) baseEquity -= 5;
                    }
                    else {
                        baseEquity = 5;
                    }

                    let isFlop = boardCards.length === 3;
                    let isTurn = boardCards.length === 4;
                    let isRiver = boardCards.length === 5;

                    // --- AJUSTE DE EQUITY POR BOARD ESPECIAL ---
                    // Broadway: muitos combos de 2-pair no range do vilão → pares simples valem menos
                    if (isBroadwayBoard) {
                        if (tier >= 3 && tier <= 4) baseEquity -= 8;  // TPTK, pares médios, overpairs médias
                        else if (tier === 5) baseEquity -= 5;          // Pares fracos
                    }
                    // Wheel: straight draws A-5, A-4, A-3 são muito comuns → mãos médias mais vulneráveis
                    if (isWheelBoard) {
                        if (tier >= 3 && tier <= 5) baseEquity -= 6;
                    }

                    // --- AJUSTE DE EQUITY POR RUA ---
                    // No turn, mãos feitas são levemente mais fortes (vilão tem 1 carta a menos)
                    if (isTurn && tier <= 4 && !ucForca.includes("FD") && !ucForca.includes("OESD") && !ucForca.includes("GS")) {
                        baseEquity += 4;
                    }
                    // No river, mãos feitas têm equity pura (sem draws)
                    if (isRiver && tier <= 3) {
                        baseEquity += 5;
                    }

                    // Passa SPR e número de cartas do board para calculateOuts para desconto de implied odds
                    let outs = this.calculateOuts(ucForca, boardTexture, spr, boardCards.length);

                    let drawEquity = 0;
                    if (isFlop) drawEquity = outs <= 8 ? (outs * 4) : (outs * 4) - (outs - 8);
                    else if (isTurn) drawEquity = (outs * 2);

                    let equity = baseEquity + drawEquity;
                    if (equity > 95) equity = 95;
                    if (equity < 0) equity = 0;
                    if (isRiver) outs = 0;

                    // --- GATILHO DE COMPROMETIMENTO (COMMIT) ---
                    if (spr > 0 && spr <= 1.5 && tier <= 3) {
                        forcaMao += " (COMMIT)";
                    }

                    return { strength: forcaMao, rating: rating, tier: tier, equity: equity, outs: outs, texture: boardTexture, isBroadway: isBroadwayBoard, isWheel: isWheelBoard };
                }
            };

export { pesoCartas, formatInputCardString, parseCardString, calcularStackBucket, BUCKETS_PRE, BUCKETS_POS, GTOEvaluator };

export function formatarMaoExata(c1, c2) {
    const p1 = parseCardString(c1);
    const p2 = parseCardString(c2);
    if (!p1 || !p2) return null;
    const np = (n) => n === "♠" ? "e" : n === "♥" ? "c" : n === "♣" ? "p" : n === "♦" ? "o" : "";
    const s1 = p1.valStr + np(p1.suit);
    const s2 = p2.valStr + np(p2.suit);
    if (p1.val > p2.val) return s1 + s2;
    if (p2.val > p1.val) return s2 + s1;
    return s1 + s2;
}

export function formatarMaoPre(c1, c2) {
    const p1 = parseCardString(c1);
    const p2 = parseCardString(c2);
    if (!p1 || !p2) return null;
    const maior = p1.val >= p2.val ? p1.valStr : p2.valStr;
    const menor = p1.val >= p2.val ? p2.valStr : p1.valStr;
    if (maior === menor) return maior + menor;
    if (p1.suit === p2.suit) return maior + menor + "s";
    return maior + menor + "o";
}