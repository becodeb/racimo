// Potential chain detection: which single-colour drop (1-3 puyos on top of one column)
// would start the biggest chain on a resolved board.

import {
  W, VISIBLE, DEATH_X, GARBAGE, idx, colHeight,
} from '../core/board.js';
import { resolveTracked } from './tracked.js';
import { quickResolve } from './fast.js';

const stack = new Int16Array(W * VISIBLE);
const mark = new Uint8Array(W * VISIBLE);

/** Does the (already written) vertical run at (x, h) of `color` join a group of 4+? */
function joinsFour(b, x, h, color) {
  mark.fill(0);
  let sp = 0;
  let n = 0;
  const s = h * W + x;
  stack[sp++] = s;
  mark[s] = 1;
  while (sp > 0) {
    const j = stack[--sp];
    n++;
    if (n >= 4) return true;
    const jx = j % W;
    const jy = (j / W) | 0;
    if (jx > 0 && !mark[j - 1] && b[j - 1] === color) { mark[j - 1] = 1; stack[sp++] = j - 1; }
    if (jx < W - 1 && !mark[j + 1] && b[j + 1] === color) { mark[j + 1] = 1; stack[sp++] = j + 1; }
    if (jy > 0 && !mark[j - W] && b[j - W] === color) { mark[j - W] = 1; stack[sp++] = j - W; }
    if (jy < VISIBLE - 1 && !mark[j + W] && b[j + W] === color) { mark[j + W] = 1; stack[sp++] = j + W; }
  }
  return false;
}

function better(a, b) {
  if (!b) return true;
  if (a.chain !== b.chain) return a.chain > b.chain;
  if (a.needed !== b.needed) return a.needed < b.needed;
  return a.score > b.score;
}

/**
 * detectChains(board, opts?) -> {
 *   chain, best, top, stepOf, boardWithTrigger, trigger
 * }
 * best / top[i]: {chain, score, col, color, needed, trigger (cell index of the first added
 * puyo), added: [cell indexes]}. Sorted best first; `top` holds distinct (col, color) options.
 * stepOf: Int8Array(84) for the best option: chain step per ORIGINAL cell (0 = never pops).
 * opts.maxNeeded (default 3), opts.top (default 4), opts.full (default true: tracked map).
 */
export function detectChains(board, opts = {}) {
  const maxNeeded = opts.maxNeeded ?? 3;
  const topN = opts.top ?? 4;
  const present = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < W * VISIBLE; i++) { const v = board[i]; if (v > 0 && v < GARBAGE) present[v] = 1; }
  const b = board.slice();
  const options = new Map(); // "col:color" -> best option for that pair
  for (let x = 0; x < W; x++) {
    const h = colHeight(board, x);
    const limit = x === DEATH_X ? 11 : 12;
    for (let color = 1; color < GARBAGE; color++) {
      if (!present[color]) continue;
      for (let n = 1; n <= maxNeeded && h + n <= limit; n++) {
        b[(h + n - 1) * W + x] = color;
        if (!joinsFour(b, x, h, color)) continue;
        const r = quickResolve(b.slice());
        const key = x * 8 + color;
        const cur = options.get(key);
        const cand = { chain: r.chain, score: r.score, col: x, color, needed: n, trigger: idx(x, h) };
        if (better(cand, cur)) options.set(key, cand);
        if (r.chain > 0 && cur && cur.chain >= r.chain) break; // more puyos won't change it
      }
      for (let n = 0; n < maxNeeded; n++) if (h + n < 14) b[(h + n) * W + x] = 0;
    }
  }
  const all = [...options.values()].sort((p, q) => (better(p, q) ? -1 : 1));
  const best = all[0] || null;
  const out = {
    chain: best ? best.chain : 0, best, top: all.slice(0, topN), stepOf: null, boardWithTrigger: null, trigger: null,
  };
  if (best) {
    const nb = board.slice();
    best.added = [];
    for (let k = 0; k < best.needed; k++) {
      const i = idx(best.col, colHeight(board, best.col) + k);
      nb[i] = best.color;
      best.added.push(i);
    }
    out.boardWithTrigger = nb;
    out.trigger = best.trigger;
    if (opts.full !== false) {
      const tr = resolveTracked(nb);
      for (const i of best.added) tr.stepOf[i] = 0;
      out.stepOf = tr.stepOf;
    }
  }
  return out;
}

/** Map of cell index -> chain step for the best option (what the vision overlay draws). */
export function stepMap(det) {
  const m = new Map();
  if (!det.stepOf) return m;
  for (let i = 0; i < det.stepOf.length; i++) if (det.stepOf[i] > 0) m.set(i, det.stepOf[i]);
  return m;
}
