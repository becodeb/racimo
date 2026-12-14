// Allocation-free chain resolver for search and detection. Must agree with core resolveChain
// (checked by test/ai.test.mjs on random boards).

import {
  W, VISIBLE, GARBAGE, settle, isEmpty,
} from '../core/board.js';
import { stepScore, groupBonus } from '../core/score.js';
import { dropPair, legalPlacements } from '../core/piece.js';

const seen = new Uint8Array(W * VISIBLE);
const stk = new Int16Array(W * VISIBLE);
const comp = new Int16Array(W * VISIBLE);
const pops = new Int16Array(W * VISIBLE);

/** Resolve gravity/pops in place on a board that has no cells in row 14. */
export function quickResolve(b) {
  let chain = 0;
  let score = 0;
  let total = 0;
  for (;;) {
    seen.fill(0);
    let np = 0;
    let mask = 0;
    let gb = 0;
    for (let i = 0; i < W * VISIBLE; i++) {
      const c = b[i];
      if (c === 0 || c === GARBAGE || seen[i]) continue;
      let sp = 0;
      let n = 0;
      stk[sp++] = i;
      seen[i] = 1;
      while (sp > 0) {
        const j = stk[--sp];
        comp[n++] = j;
        const x = j % W;
        const y = (j / W) | 0;
        if (x > 0 && !seen[j - 1] && b[j - 1] === c) { seen[j - 1] = 1; stk[sp++] = j - 1; }
        if (x < W - 1 && !seen[j + 1] && b[j + 1] === c) { seen[j + 1] = 1; stk[sp++] = j + 1; }
        if (y > 0 && !seen[j - W] && b[j - W] === c) { seen[j - W] = 1; stk[sp++] = j - W; }
        if (y < VISIBLE - 1 && !seen[j + W] && b[j + W] === c) { seen[j + W] = 1; stk[sp++] = j + W; }
      }
      if (n >= 4) {
        for (let k = 0; k < n; k++) pops[np++] = comp[k];
        mask |= 1 << c;
        gb += groupBonus(n);
      }
    }
    if (np === 0) break;
    chain++;
    let colors = 0;
    for (let m = mask; m; m &= m - 1) colors++;
    for (let k = 0; k < np; k++) b[pops[k]] = 0;
    for (let k = 0; k < np; k++) {
      const i = pops[k];
      const x = i % W;
      const y = (i / W) | 0;
      if (x > 0 && b[i - 1] === GARBAGE) b[i - 1] = 0;
      if (x < W - 1 && b[i + 1] === GARBAGE) b[i + 1] = 0;
      if (y > 0 && b[i - W] === GARBAGE) b[i - W] = 0;
      if (y < VISIBLE - 1 && b[i + W] === GARBAGE) b[i + W] = 0;
    }
    settle(b);
    score += stepScore(chain, np, colors, gb);
    total += np;
  }
  return { chain, score, popped: total, allClear: chain > 0 && isEmpty(b) };
}

/** Fast version of enumeratePlacements: [{col, rot, board, chainResult: {chain, score, popped, allClear}}]. */
export function fastPlacements(board, pair) {
  return legalPlacements(pair).map(({ col, rot }) => {
    const b = board.slice();
    dropPair(b, pair.axis, pair.child, col, rot);
    return { col, rot, board: b, chainResult: quickResolve(b) };
  });
}
