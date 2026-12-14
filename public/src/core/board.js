// Board: 6 columns x 14 rows in a Uint8Array, index = y * 6 + x, y = 0 is the floor.
// y 0..11 visible rows (rows 1-12), y 12 hidden row 13, y 13 vanish row 14.
// Cell values: 0 empty, 1..5 colours, 6 garbage.

import { groupBonus, stepScore } from './score.js';

export const W = 6;
export const H = 14;
export const VISIBLE = 12;
export const HIDDEN_Y = 12;
export const VANISH_Y = 13;
export const GARBAGE = 6;
export const DEATH_X = 2;
export const DEATH_Y = 11;
export const SIZE = W * H;

export const idx = (x, y) => y * W + x;
export const newBoard = () => new Uint8Array(SIZE);
export const cloneBoard = (b) => b.slice();

export function colHeight(b, x) {
  for (let y = H - 1; y >= 0; y--) if (b[y * W + x] !== 0) return y + 1;
  return 0;
}

export function isEmpty(b) {
  for (let i = 0; i < SIZE; i++) if (b[i] !== 0) return false;
  return true;
}

/** Row 14 cells disappear. */
export function vanish(b) {
  for (let x = 0; x < W; x++) b[VANISH_Y * W + x] = 0;
}

/** Gravity. Returns true when something moved. */
export function settle(b) {
  let moved = false;
  for (let x = 0; x < W; x++) {
    let w = 0;
    for (let y = 0; y < H; y++) {
      const v = b[y * W + x];
      if (v !== 0) {
        if (w !== y) {
          b[w * W + x] = v;
          b[y * W + x] = 0;
          moved = true;
        }
        w++;
      }
    }
  }
  return moved;
}

const seen = new Uint8Array(SIZE);
const stack = new Int16Array(SIZE);

/** Groups of 4+ same-colour cells in the visible rows (row 13 is ignored). */
export function findGroups(b) {
  seen.fill(0);
  const groups = [];
  for (let i = 0; i < W * VISIBLE; i++) {
    const c = b[i];
    if (c === 0 || c === GARBAGE || seen[i] === 1) continue;
    let sp = 0;
    const cells = [];
    stack[sp++] = i;
    seen[i] = 1;
    while (sp > 0) {
      const j = stack[--sp];
      cells.push(j);
      const x = j % W;
      const y = (j / W) | 0;
      if (x > 0 && seen[j - 1] === 0 && b[j - 1] === c) { seen[j - 1] = 1; stack[sp++] = j - 1; }
      if (x < W - 1 && seen[j + 1] === 0 && b[j + 1] === c) { seen[j + 1] = 1; stack[sp++] = j + 1; }
      if (y > 0 && seen[j - W] === 0 && b[j - W] === c) { seen[j - W] = 1; stack[sp++] = j - W; }
      if (y < VISIBLE - 1 && seen[j + W] === 0 && b[j + W] === c) { seen[j + W] = 1; stack[sp++] = j + W; }
    }
    if (cells.length >= 4) groups.push({ color: c, cells });
  }
  return groups;
}

/**
 * Resolve gravity + chains on a board.
 * opts.inPlace mutates `board`; opts.detail adds snapshots, groups and cells.
 * Returns {board, chain, score, popped, garbageCleared, allClear, steps, settled?}.
 * Step: {chain, popped, colors, groupSizes, score, [before, groups, poppedCells,
 * garbageCells, boardPop, boardAfter]}.
 */
export function resolveChain(board, opts = {}) {
  const detail = opts.detail === true;
  const b = opts.inPlace === true ? board : board.slice();
  vanish(b);
  settle(b);
  const res = { board: b, chain: 0, score: 0, popped: 0, garbageCleared: 0, allClear: false, steps: [] };
  if (detail) res.settled = b.slice();
  for (;;) {
    const groups = findGroups(b);
    if (groups.length === 0) break;
    const chain = ++res.chain;
    let popped = 0;
    let colorMask = 0;
    let gb = 0;
    const groupSizes = [];
    for (const g of groups) {
      popped += g.cells.length;
      colorMask |= 1 << g.color;
      gb += groupBonus(g.cells.length);
      groupSizes.push(g.cells.length);
    }
    let colors = 0;
    for (let m = colorMask; m; m &= m - 1) colors++;
    const score = stepScore(chain, popped, colors, gb);
    const step = { chain, popped, colors, groupSizes, score };
    if (detail) {
      step.before = b.slice();
      step.groups = groups;
      step.poppedCells = [];
      step.garbageCells = [];
    }
    for (const g of groups) for (const i of g.cells) b[i] = 0;
    let garbage = 0;
    for (const g of groups) {
      for (const i of g.cells) {
        if (detail) step.poppedCells.push(i);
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
            garbage++;
            if (detail) step.garbageCells.push(j);
          }
        }
      }
    }
    step.garbageCleared = garbage;
    if (detail) step.boardPop = b.slice();
    settle(b);
    if (detail) step.boardAfter = b.slice();
    res.steps.push(step);
    res.score += score;
    res.popped += popped;
    res.garbageCleared += garbage;
  }
  res.allClear = res.chain > 0 && isEmpty(b);
  return res;
}

/** Test/drill helper: rows top to bottom, '.' empty, 1-5 colours, 'G' garbage. */
export function parseBoard(rows) {
  const b = newBoard();
  const n = rows.length;
  for (let r = 0; r < n; r++) {
    const y = n - 1 - r;
    for (let x = 0; x < W; x++) {
      const ch = rows[r][x];
      if (ch === undefined || ch === '.' || ch === ' ') continue;
      b[y * W + x] = ch === 'G' ? GARBAGE : Number(ch);
    }
  }
  return b;
}

export function formatBoard(b, rows = VISIBLE) {
  const out = [];
  for (let y = rows - 1; y >= 0; y--) {
    let line = '';
    for (let x = 0; x < W; x++) {
      const v = b[y * W + x];
      line += v === 0 ? '.' : v === GARBAGE ? 'G' : String(v);
    }
    out.push(line);
  }
  return out;
}
