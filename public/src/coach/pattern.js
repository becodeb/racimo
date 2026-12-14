// "Encontrá la cadena": generated pattern-recognition puzzles.
// The AI plays a build game from a seed; at positions where a chain of N >= 3 is ready and this
// piece (or this piece plus the next) can trigger it, we snapshot a puzzle:
//   {id, seed, level, n, board (text rows), pairs (1 or 2), goal: chainAtLeast(n)}.
// Puzzles are verified with the same solver the drills use, so the stated N is always reachable.

import {
  newBoard, createPairSequence, applyPlacement, legalPlacements, formatBoard, normalizeSeed,
} from '../core/index.js';
import { bestMoves } from '../ai/search.js';
import { detectChains } from '../ai/chains.js';
import { chainAtLeast, solveDrill, drillBoard } from './drills.js';

export const LEVELS = [
  { id: 1, label: 'Fácil', range: '3 o 4', min: 3, max: 4 },
  { id: 2, label: 'Medio', range: '5 o 6', min: 5, max: 6 },
  { id: 3, label: 'Difícil', range: '7 o más', min: 7, max: 99 },
];

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Best chain reachable with the first pair alone, and how many placements reach it. */
function bestOne(board, pair) {
  let best = 0;
  let count = 0;
  for (const { col, rot } of legalPlacements(pair)) {
    const c = applyPlacement(board, pair, col, rot).chainResult.chain;
    if (c > best) { best = c; count = 1; } else if (c === best) count++;
  }
  return { best, count };
}

/** Best chain reachable with pair 1 then pair 2 (pair 1 may not pop on its own). */
function bestTwo(board, p0, p1) {
  let best = 0;
  for (const a of legalPlacements(p0)) {
    const r = applyPlacement(board, p0, a.col, a.rot);
    if (r.chainResult.chain > 0) continue;
    const { best: b } = bestOne(r.board, p1);
    if (b > best) best = b;
  }
  return best;
}

const toPuzzle = (seed, n, board, pairs) => ({
  id: `${seed}-${n}-${pairs.length}`,
  seed,
  n,
  level: LEVELS.find((l) => n >= l.min && n <= l.max)?.id ?? LEVELS[LEVELS.length - 1].id,
  board: formatBoard(board, 12),
  pairs: pairs.map((p) => ({ axis: p.axis, child: p.child })),
  goal: chainAtLeast(n),
});

/**
 * Self-play one game from `seed` and return the first puzzle whose N lies in [min, max], or null.
 * opts: {min, max, maxPieces (default 40), beam (default 6)}
 */
export function puzzleFromSeed(seedIn, opts = {}) {
  const seed = normalizeSeed(seedIn);
  const min = opts.min ?? 3;
  const max = opts.max ?? 99;
  const seq = createPairSequence(seed, 4);
  let board = newBoard();
  for (let i = 0; i < (opts.maxPieces ?? 40); i++) {
    const p0 = seq.pairAt(i);
    const p1 = seq.pairAt(i + 1);
    const p2 = seq.pairAt(i + 2);
    const pot = detectChains(board, { full: false });
    const clean = board.slice(12 * 6).every((v) => v === 0); // the text rows only carry rows 1-12
    if (clean && pot.chain >= min) {
      const one = bestOne(board, p0);
      if (one.best >= min && one.best <= max && one.count <= 3) return toPuzzle(seed, one.best, board, [p0]);
      if (one.best < min) {
        const two = bestTwo(board, p0, p1);
        if (two >= min && two <= max) return toPuzzle(seed, two, board, [p0, p1]);
      }
    }
    const res = bestMoves(board, [p0, p1, p2], { depth: 2, beam: opts.beam ?? 6 });
    if (!res.best || res.best.value === -Infinity) return null;
    const next = applyPlacement(board, p0, res.best.col, res.best.rot);
    board = next.board;
  }
  return null;
}

/** Search seeds until a puzzle of `level` is found or the time budget runs out. */
export function generatePuzzle({ level = 1, seed, budgetMs = 1500 } = {}) {
  const lv = LEVELS.find((l) => l.id === level) || LEVELS[0];
  const t0 = now();
  let s = normalizeSeed(seed ?? Math.floor(Math.random() * 1e9));
  let tries = 0;
  while (now() - t0 < budgetMs) {
    const p = puzzleFromSeed(s, { min: lv.min, max: lv.max });
    tries++;
    if (p) return { ...p, tries, ms: now() - t0 };
    s = (s + 1) >>> 0;
  }
  return null;
}

/** A puzzle as a drill the drill engine can play (board as cells). */
export const puzzleDrill = (p) => ({
  id: `pattern-${p.id}`,
  title: 'Encontrá la cadena',
  goalText: `Hay una cadena de ${p.n} escondida. Disparala con ${p.pairs.length === 1 ? 'esta pieza' : 'estas piezas'}.`,
  board: p.board,
  pairs: p.pairs,
  goal: p.goal,
  learned: `Era una cadena de ${p.n}.`,
});

export const verifyPuzzle = (p) => {
  const d = puzzleDrill(p);
  return solveDrill({ ...d, boardCells: drillBoard(d) });
};
