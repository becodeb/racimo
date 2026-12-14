// Placement helpers shared by AI, coach and UI.

import { W, colHeight, idx } from '../core/board.js';

/** Equivalent placement used by enumeratePlacements (same-colour pairs have 11, not 22). */
export function canonicalPlacement(pair, col, rot) {
  if (pair.axis !== pair.child) return { col, rot };
  if (rot === 2) return { col, rot: 0 };
  if (rot === 3) return { col: col - 1, rot: 1 };
  return { col, rot };
}

export const samePlacement = (pair, a, b) => {
  const p = canonicalPlacement(pair, a.col, a.rot);
  const q = canonicalPlacement(pair, b.col, b.rot);
  return p.col === q.col && p.rot === q.rot;
};

/** Where the two puyos of a placement end up: [{x, y, v, i, role}] (axis first, then child). */
export function placementCells(board, pair, col, rot) {
  if (rot === 0 || rot === 2) {
    const h = colHeight(board, col);
    const lo = { x: col, y: h };
    const hi = { x: col, y: h + 1 };
    return rot === 0
      ? [{ ...lo, v: pair.axis, role: 'axis' }, { ...hi, v: pair.child, role: 'child' }]
      : [{ ...hi, v: pair.axis, role: 'axis' }, { ...lo, v: pair.child, role: 'child' }];
  }
  const col2 = rot === 1 ? col + 1 : col - 1;
  return [
    { x: col, y: colHeight(board, col), v: pair.axis, role: 'axis' },
    { x: col2, y: colHeight(board, col2), v: pair.child, role: 'child' },
  ];
}

export const withIndex = (cells) => cells.map((c) => ({ ...c, i: idx(c.x, c.y) }));

export const columnLabel = (col) => col + 1;
export { W };
