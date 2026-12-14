// Drill engine (pure): goals, run state, judge and an exhaustive solver.
//
// A drill is {id, title, goalText, board (text rows, top first), pairs (fixed pair list, <= 4),
// goal, learned}. Goals: {type: 'chainAtLeast', n} | {type: 'noPopAndGroupsOf3', k} |
// {type: 'clearGarbage', k} | {type: 'keepChainAndFire', n} | {type: 'allClear'}.
// A run is the state after some placements; judge(drill, run) says whether it is won, lost or still open.

import {
  parseBoard, applyPlacement, legalPlacements, idx, DEATH_X, DEATH_Y, W, VISIBLE, GARBAGE,
} from '../core/index.js';
import { detectChains } from '../ai/chains.js';

export const chainAtLeast = (n) => ({ type: 'chainAtLeast', n });
export const noPopAndGroupsOf3 = (k) => ({ type: 'noPopAndGroupsOf3', k });
export const clearGarbage = (k) => ({ type: 'clearGarbage', k });
export const keepChainAndFire = (n) => ({ type: 'keepChainAndFire', n });
export const allClear = () => ({ type: 'allClear' });

export const drillBoard = (drill) => (drill.boardCells ? drill.boardCells.slice() : parseBoard(drill.board));

/** Number of connected same-colour groups of exactly `size` cells (garbage ignored). */
export function countGroups(board, size) {
  const seen = new Uint8Array(board.length);
  let groups = 0;
  for (let i = 0; i < W * VISIBLE; i++) {
    const c = board[i];
    if (c === 0 || c === GARBAGE || seen[i]) continue;
    let n = 0;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop();
      n++;
      const x = j % W;
      const y = (j / W) | 0;
      const nb = [];
      if (x > 0) nb.push(j - 1);
      if (x < W - 1) nb.push(j + 1);
      if (y > 0) nb.push(j - W);
      if (y < VISIBLE - 1) nb.push(j + W);
      for (const k of nb) if (!seen[k] && board[k] === c) { seen[k] = 1; stack.push(k); }
    }
    if (n === size) groups++;
  }
  return groups;
}

export function newRun(drill) {
  return { board: drillBoard(drill), placed: 0, results: [], garbageCleared: 0, dead: false, fired: 0 };
}

/** Run after placing pair #run.placed at (col, rot). Does not mutate `run`. */
export function stepRun(drill, run, col, rot) {
  const pair = drill.pairs[run.placed];
  const { board, chainResult } = applyPlacement(run.board, pair, col, rot);
  const r = chainResult;
  return {
    board,
    placed: run.placed + 1,
    results: [...run.results, { chain: r.chain, popped: r.popped, garbageCleared: r.garbageCleared, allClear: r.allClear }],
    garbageCleared: run.garbageCleared + r.garbageCleared,
    dead: board[idx(DEATH_X, DEATH_Y)] !== 0,
    fired: Math.max(run.fired, r.chain),
  };
}

/**
 * judge(drill, run) -> {status: 'won' | 'lost' | 'playing', reason?: string (Spanish, shown to the player)}.
 * Only the last step is examined for "just happened" conditions, earlier steps were judged when they happened.
 */
export function judge(drill, run) {
  const g = drill.goal;
  const last = run.results[run.results.length - 1];
  const left = drill.pairs.length - run.placed;
  if (run.dead) return { status: 'lost', reason: 'Se llenó la columna 3 y perdiste.' };
  if (!last) return { status: 'playing' };
  switch (g.type) {
    case 'chainAtLeast':
      if (last.chain >= g.n) return { status: 'won' };
      if (left === 0) return { status: 'lost', reason: `Se acabaron las piezas y la mayor cadena fue de ${run.fired}.` };
      return { status: 'playing' };
    case 'noPopAndGroupsOf3':
      if (last.chain > 0) return { status: 'lost', reason: 'Reventaste un grupo: acá hay que juntar sin reventar.' };
      if (left > 0) return { status: 'playing' };
      return countGroups(run.board, 3) >= g.k
        ? { status: 'won' }
        : { status: 'lost', reason: `Quedaron ${countGroups(run.board, 3)} grupos de 3 y hacían falta ${g.k}.` };
    case 'clearGarbage':
      if (run.garbageCleared >= g.k) return { status: 'won' };
      if (left === 0) return { status: 'lost', reason: `Sacaste ${run.garbageCleared} piedras y hacían falta ${g.k}.` };
      return { status: 'playing' };
    case 'keepChainAndFire': {
      if (last.chain >= g.n && left === 0) return { status: 'won' };
      if (last.chain > 0) {
        return { status: 'lost', reason: left > 0 ? 'Disparaste antes de tiempo: primero poné todas las piezas y dejá la cadena para el final.' : `Disparaste una cadena de ${last.chain}: había una de ${g.n} esperando.` };
      }
      if (left === 0) return { status: 'lost', reason: 'Se acabaron las piezas sin disparar.' };
      if (detectChains(run.board, { full: false }).chain < g.n) {
        return { status: 'lost', reason: `Tapaste o rompiste la cadena de ${g.n} que tenías lista.` };
      }
      return { status: 'playing' };
    }
    case 'allClear':
      if (last.allClear) return { status: 'won' };
      if (left === 0) return { status: 'lost', reason: 'No quedó el tablero vacío.' };
      return { status: 'playing' };
    default:
      throw new Error(`unknown goal ${g.type}`);
  }
}

/**
 * Exhaustive search from `run` over the remaining fixed pairs (<= 22^4 leaves, pruned by judge).
 * Returns [{col, rot}, ...] (one placement per remaining pair, up to the winning one) or null.
 */
export function solveFrom(drill, run) {
  const line = [];
  const dfs = (r) => {
    if (r.placed >= drill.pairs.length) return false;
    for (const { col, rot } of legalPlacements(drill.pairs[r.placed])) {
      const nr = stepRun(drill, r, col, rot);
      const j = judge(drill, nr);
      line.push({ col, rot });
      if (j.status === 'won') return true;
      if (j.status === 'playing' && dfs(nr)) return true;
      line.pop();
    }
    return false;
  };
  return dfs(run) ? line : null;
}

export const solveDrill = (drill) => solveFrom(drill, newRun(drill));

/** Count of winning complete lines is not needed; this tells how many first placements can still win. */
export function winningFirstMoves(drill) {
  const run = newRun(drill);
  const all = legalPlacements(drill.pairs[0]);
  let winning = 0;
  for (const { col, rot } of all) {
    const nr = stepRun(drill, run, col, rot);
    const j = judge(drill, nr);
    if (j.status === 'won' || (j.status === 'playing' && solveFrom(drill, nr))) winning++;
  }
  return { winning, total: all.length };
}
