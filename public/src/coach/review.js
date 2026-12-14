// Post-game review data: move list for the analyzer and the summary with one concrete tip.

import { createPairSequence, normalizeSeed } from '../core/rng.js';
import { GRADE_ORDER } from './text.js';

/** Moves of a finished (or running) game in the shape the analyzer wants. */
export function movesFromGame(game) {
  return game.moveLog.map((e) => ({
    board: e.boardBefore,
    pairs: [e.pair, game.sequence.pairAt(e.index + 1), game.sequence.pairAt(e.index + 2)],
    col: e.col,
    rot: e.rot,
    chain: e.chain,
    score: e.score,
    index: e.index,
  }));
}

export const TIPS = {
  wasted: 'Tu error más repetido: reventar grupos sueltos. Esperá a juntar cadenas: un 4 solo suma poco y te saca material.',
  covered: 'Tu error más repetido: tapar el disparador. Antes de soltar una pieza prendé la Visión (V) y fijate dónde está el anillo.',
  lowered: 'Tu error más repetido: bajar la cadena que ya tenías lista. Antes de soltar, mirá con la Visión qué bolitas forman la cadena y no las tapes.',
  early: 'Tu error más repetido: disparar demasiado pronto. Si la cadena todavía puede crecer y hay lugar, seguí armando.',
  bestlong: 'Tu error más repetido: perder la chance de alargar la cadena. Probá la Pista (H) cuando no sepas dónde sigue.',
  bestfire: 'Tu error más repetido: dejar pasar una cadena lista. Cuando la Visión muestra una cadena grande y tenés la pieza, disparala.',
  isolated: 'Tu error más repetido: dejar bolitas sueltas. Apoyá cada bolita al lado de otra de su mismo color, aunque sea de a dos.',
  col3: 'Tu error más repetido: dejar alta la columna 3. Es la que te hace perder: mantenela baja y apilá en los costados.',
  bumpy: 'Tu error más repetido: dejar el tablero desparejo. Tratá de subir las columnas de a poco, parejas, para tener escaleras.',
  death: 'Perdiste por tapar la columna 3: antes de cada pieza mirá qué tan alta está esa columna.',
};
const CLEAN_TIP = 'Jugaste muy parejo. El próximo paso es apuntar a una cadena más larga: prendé la Visión y buscá cadenas de 4 o más.';

/**
 * summarize(moves, results) -> {pieces, maxChain, bestPotential: {chain, index, fired},
 *   counts: {excelente, bien, imprecision, error}, tip, mistakeCode, worst: [indexes, worst first]}
 * results[i] is the analyzeMove/explain output for moves[i] (grade, loss, reasons, potentialAfter).
 */
export function summarize(moves, results) {
  const counts = Object.fromEntries(GRADE_ORDER.map((g) => [g, 0]));
  const freq = {};
  let maxChain = 0;
  let pot = { chain: 0, index: -1 };
  results.forEach((r, i) => {
    if (!r) return;
    counts[r.grade]++;
    maxChain = Math.max(maxChain, moves[i].chain || 0);
    if (r.potentialAfter > pot.chain) pot = { chain: r.potentialAfter, index: i };
    if (r.grade === 'imprecision' || r.grade === 'error') {
      const seen = new Set();
      for (const reason of r.reasons) {
        if (reason.kind === 'bad' && !seen.has(reason.code) && TIPS[reason.code]) { seen.add(reason.code); freq[reason.code] = (freq[reason.code] || 0) + 1; }
      }
    }
  });
  let mistakeCode = null;
  for (const [k, v] of Object.entries(freq)) if (!mistakeCode || v > freq[mistakeCode]) mistakeCode = k;
  const worst = results
    .map((r, i) => ({ i, loss: r ? r.loss : 0, bad: r && (r.grade === 'imprecision' || r.grade === 'error') }))
    .filter((x) => x.bad)
    .sort((a, b) => b.loss - a.loss)
    .map((x) => x.i);
  return {
    pieces: moves.length,
    maxChain,
    bestPotential: { chain: pot.chain, index: pot.index, fired: pot.chain >= 2 && maxChain >= pot.chain },
    counts,
    tip: mistakeCode ? TIPS[mistakeCode] : CLEAN_TIP,
    mistakeCode,
    worst,
  };
}

/** Sentence about the biggest chain the board ever had ready. */
export function potentialText(s) {
  const p = s.bestPotential;
  if (p.chain < 2) return 'Tu tablero nunca llegó a tener una cadena lista.';
  const when = `en la jugada ${p.index + 1}`;
  return p.fired
    ? `La cadena más grande que tuviste lista fue de ${p.chain} (${when}) y la disparaste.`
    : `La cadena más grande que tuviste lista fue de ${p.chain} (${when}) y no la disparaste${s.maxChain >= 2 ? `: la mayor que lograste fue de ${s.maxChain}` : ''}.`;
}

/** Pair sequence of `seed` starting at piece `startIndex` (for "Jugar desde acá"). */
export function offsetSequence(seed, numColors, startIndex) {
  const base = createPairSequence(normalizeSeed(seed), numColors);
  return { colors: base.colors, pairAt: (i) => base.pairAt(i + startIndex) };
}
