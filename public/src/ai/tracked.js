// Tracked resolve: like core resolveChain, but carries an id array through gravity so every
// ORIGINAL cell of the input board learns at which chain step it pops (0 = never).

import {
  W, H, VISIBLE, SIZE, GARBAGE, vanish, findGroups, isEmpty,
} from '../core/board.js';
import { stepScore, groupBonus } from '../core/score.js';

/** Gravity on board + parallel id array. */
function settleIds(b, ids) {
  for (let x = 0; x < W; x++) {
    let w = 0;
    for (let y = 0; y < H; y++) {
      const i = y * W + x;
      if (b[i] !== 0) {
        if (w !== y) {
          const j = w * W + x;
          b[j] = b[i];
          ids[j] = ids[i];
          b[i] = 0;
          ids[i] = -1;
        }
        w++;
      }
    }
  }
}

/**
 * resolveTracked(board) -> {board, chain, score, popped, allClear, stepOf, steps}
 * stepOf: Int8Array(SIZE), stepOf[i] = chain step (1..n) at which the cell that STARTED at
 * index i pops (garbage cleared in a step counts for that step too); 0 when it never pops.
 * steps: [{chain, popped, colors, groupSizes, score, cells: [original indexes popped]}].
 * Cells that vanish from the hidden row 14 before resolving are never tracked (stepOf = 0).
 */
export function resolveTracked(board) {
  const b = board.slice();
  const ids = new Int16Array(SIZE);
  for (let i = 0; i < SIZE; i++) ids[i] = b[i] ? i : -1;
  vanish(b);
  for (let x = 0; x < W; x++) ids[(H - 1) * W + x] = -1;
  settleIds(b, ids);
  const stepOf = new Int8Array(SIZE);
  const res = { board: b, chain: 0, score: 0, popped: 0, allClear: false, stepOf, steps: [] };
  for (;;) {
    const groups = findGroups(b);
    if (groups.length === 0) break;
    const chain = ++res.chain;
    let popped = 0;
    let colorMask = 0;
    let gb = 0;
    const groupSizes = [];
    const cells = [];
    for (const g of groups) {
      popped += g.cells.length;
      colorMask |= 1 << g.color;
      gb += groupBonus(g.cells.length);
      groupSizes.push(g.cells.length);
    }
    let colors = 0;
    for (let m = colorMask; m; m &= m - 1) colors++;
    for (const g of groups) {
      for (const i of g.cells) {
        b[i] = 0;
        if (ids[i] >= 0) { stepOf[ids[i]] = chain; cells.push(ids[i]); }
        ids[i] = -1;
      }
    }
    for (const g of groups) {
      for (const i of g.cells) {
        const x = i % W;
        const y = (i / W) | 0;
        const n = [];
        if (x > 0) n.push(i - 1);
        if (x < W - 1) n.push(i + 1);
        if (y > 0) n.push(i - W);
        if (y < VISIBLE - 1) n.push(i + W);
        for (const j of n) {
          if (b[j] === GARBAGE) {
            b[j] = 0;
            if (ids[j] >= 0) { stepOf[ids[j]] = chain; cells.push(ids[j]); }
            ids[j] = -1;
          }
        }
      }
    }
    settleIds(b, ids);
    const score = stepScore(chain, popped, colors, gb);
    res.steps.push({ chain, popped, colors, groupSizes, score, cells });
    res.score += score;
    res.popped += popped;
  }
  res.allClear = res.chain > 0 && isEmpty(b);
  return res;
}
