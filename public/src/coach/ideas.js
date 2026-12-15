// The "idea" of a position for the speed drill "¿Dónde va?" (pure, no DOM, no worker).
//
// A position is kept only when exactly one placement (or one tight family, at most two) achieves the idea of the stage,
// so the verdict is "did you do the idea", never "within a margin of the best eval". Ideas:
//   join    (stage 1)  join colours without popping a lone group: the only placement that leaves a group of 3
//   fire2/3 (stage 2/3) the ready chain fires: the only placement that fires a chain of 2 / 3 or more
//   setup2/3           nothing fires yet; the only placement that leaves a chain of 2 / 3 ready with ONE bolita to add
//   keep    (stage 5)  extend the chain and keep the trigger: leaves a chain longer than the one on the board while
//                      other placements cover its trigger
//   fold    (stage 6+) build the fold: the only placement that leaves a chain of 4 or more ready with one bolita to add

import { W, VISIBLE, idx } from '../core/board.js';
import { enumeratePlacements } from '../core/piece.js';
import { detectChains } from '../ai/chains.js';
import { samePlacement } from '../ai/util.js';

/** Which kinds each stage asks about, newest idea first; earlier ideas come back as review. */
export const KINDS_OF_STAGE = {
  1: ['join'],
  2: ['fire2', 'setup2'],
  3: ['fire3', 'setup3'],
  4: ['fire3', 'setup3'], // the sandwich is a new SHAPE of the same ideas: there is no idea of its own to ask about
  5: ['keep'],
  6: ['fold'],
};
export const kindsOfStage = (stageId) => KINDS_OF_STAGE[Math.min(6, Math.max(1, stageId))];
/** The chain size the live coach is told to aim at for a kind (the `target` of rankMoves). */
export const TARGET_OF_KIND = {
  join: 2, fire2: 2, setup2: 2, fire3: 3, setup3: 3, keep: 4, fold: 5,
};
/** Stage whose ideas a kind belongs to (for the "review" share of a round). */
export const STAGE_OF_KIND = {
  join: 1, fire2: 2, setup2: 2, fire3: 3, setup3: 3, keep: 5, fold: 6,
};

/** Bolitas on the visible board. */
export function cellCount(board) {
  let n = 0;
  for (let i = 0; i < W * VISIBLE; i++) if (board[i]) n++;
  return n;
}

const potentialOf = (board) => {
  const det = detectChains(board, { top: 1, full: false });
  return det.best ? { chain: det.best.chain, needed: det.best.needed } : { chain: 0, needed: 0 };
};

/** Size of the same-colour group that touches cell `i` (4+ would have popped). */
function groupAt(b, i) {
  const c = b[i];
  const seen = new Set([i]);
  const todo = [i];
  while (todo.length) {
    const j = todo.pop();
    const x = j % W;
    const y = (j / W) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= W || ny < 0 || ny >= VISIBLE) continue;
      const k = idx(nx, ny);
      if (b[k] === c && !seen.has(k)) { seen.add(k); todo.push(k); }
    }
  }
  return seen.size;
}

/** Biggest group touched by the two bolitas of a placement (on the resolved board, when nothing popped). */
function joinedSize(board, pair, p) {
  const before = board;
  let best = 0;
  // the placed cells are the ones that differ from the board before
  for (let i = 0; i < W * VISIBLE; i++) if (p.board[i] && !before[i]) best = Math.max(best, groupAt(p.board, i));
  return best;
}

const boardKey = (b) => Array.from(b).join('');

/** Placements that give the same board are one answer. */
function families(list) {
  const seen = new Map();
  for (const p of list) if (!seen.has(boardKey(p.board))) seen.set(boardKey(p.board), p);
  return [...seen.values()];
}

/**
 * solveIdea(board, pair, kind) -> {kind, answers: [{col, rot}], n, trap} or null.
 * answers are every placement that achieves the idea (at most two distinct results, else the position is not clear).
 */
export function solveIdea(board, pair, kind) {
  const all = enumeratePlacements(board, pair);
  const firing = all.filter((p) => p.chainResult.chain >= 2);
  const quiet = all.filter((p) => p.chainResult.chain === 0);
  const done = (sat, extra = {}) => {
    const fam = families(sat);
    if (!fam.length || fam.length > 2) return null;
    const ids = new Set(fam.map((p) => boardKey(p.board)));
    const answers = sat.filter((p) => ids.has(boardKey(p.board))).map((p) => ({ col: p.col, rot: p.rot }));
    return { kind, answers, ...extra };
  };

  if (kind === 'join') {
    if (firing.length) return null;
    const lone = all.some((p) => p.chainResult.chain === 1);
    if (!lone) return null;
    const sat = quiet.filter((p) => joinedSize(board, pair, p) === 3);
    return done(sat, { n: 3 });
  }
  if (kind === 'fire2' || kind === 'fire3') {
    const n = kind === 'fire2' ? 2 : 3;
    // exactly the idea: the chain that fires has the size of the stage (a longer one is a different lesson)
    const sat = all.filter((p) => p.chainResult.chain === n);
    if (firing.some((p) => p.chainResult.chain !== n)) return null;
    return done(sat, { n });
  }
  // setups: nothing fires on this move and the idea is a chain left ready with one bolita to add
  if (firing.length) return null;
  const now = potentialOf(board);
  const after = quiet.map((p) => ({ p, pot: potentialOf(p.board) }));
  const leaves = (n, exact) => after.filter(({ p, pot }) => (exact ? pot.chain === n : pot.chain >= n)
    && pot.needed <= 1 && pot.chain > now.chain && p.chainResult.chain === 0).map((x) => x.p);
  if (kind === 'setup2' || kind === 'setup3') {
    const n = kind === 'setup2' ? 2 : 3;
    if (now.chain >= n) return null;
    return done(leaves(n, true), { n });
  }
  if (kind === 'keep') {
    if (now.chain < 2 || now.chain > 3 || now.needed > 1) return null;
    const n = now.chain + 1;
    const trap = after.some(({ pot }) => pot.chain < now.chain);
    if (!trap) return null;
    return done(leaves(n, true), { n, trap });
  }
  if (kind === 'fold') {
    if (now.chain < 3 || now.chain > 4) return null;
    return done(leaves(now.chain + 1, true), { n: now.chain + 1 });
  }
  return null;
}

/** Is the placement one of the answers? (equivalent placements of a same-colour pair count as the same.) */
export function isIdeaAnswer(answers, pair, placement) {
  return !!placement && answers.some((a) => samePlacement(pair, a, placement));
}
