// Falling pair: axis cell + child cell. rot 0 child above, 1 right, 2 below, 3 left.

import { W, H, DEATH_X, DEATH_Y, VANISH_Y, colHeight, resolveChain } from './board.js';

export const OFF_X = [0, 1, 0, -1];
export const OFF_Y = [1, 0, -1, 0];

export function spawnPiece(pair) {
  return { x: DEATH_X, y: DEATH_Y, rot: 0, a: pair.axis, c: pair.child };
}

export function childOf(p) {
  return { x: p.x + OFF_X[p.rot], y: p.y + OFF_Y[p.rot] };
}

function free(b, x, y) {
  return x >= 0 && x < W && y >= 0 && y < H && b[y * W + x] === 0;
}

export function canPlace(b, x, y, rot) {
  return free(b, x, y) && free(b, x + OFF_X[rot], y + OFF_Y[rot]);
}

/** Returns the moved piece or null. */
export function movePiece(b, p, dx, dy = 0) {
  if (!canPlace(b, p.x + dx, p.y + dy, p.rot)) return null;
  return { ...p, x: p.x + dx, y: p.y + dy };
}

/**
 * Rotate (dir +1 clockwise, -1 counter-clockwise) with wall kick, floor kick
 * and quick turn (180 degree flip when both sides are blocked). Null if impossible.
 */
export function rotatePiece(b, p, dir) {
  const nr = (p.rot + dir + 4) % 4;
  if (canPlace(b, p.x, p.y, nr)) return { ...p, rot: nr };
  if (nr === 1 || nr === 3) {
    const kx = p.x - OFF_X[nr];
    if (canPlace(b, kx, p.y, nr)) return { ...p, x: kx, rot: nr };
    const flip = (p.rot + 2) % 4;
    if (canPlace(b, p.x, p.y, flip)) return { ...p, rot: flip };
    if (flip === 2 && canPlace(b, p.x, p.y + 1, flip)) return { ...p, y: p.y + 1, rot: flip };
    return null;
  }
  if (nr === 2 && canPlace(b, p.x, p.y + 1, nr)) return { ...p, y: p.y + 1, rot: nr };
  return null;
}

export function dropDistance(b, p) {
  let d = 0;
  while (canPlace(b, p.x, p.y - d - 1, p.rot)) d++;
  return d;
}

export function landingPiece(b, p) {
  return { ...p, y: p.y - dropDistance(b, p) };
}

/** Write the two cells at their current position (cells in row 14 vanish). */
export function lockPiece(b, p) {
  const ch = childOf(p);
  if (p.y < VANISH_Y) b[p.y * W + p.x] = p.a;
  if (ch.y < VANISH_Y) b[ch.y * W + ch.x] = p.c;
}

function put(b, x, y, v) {
  if (y < VANISH_Y) b[y * W + x] = v;
}

/** Placement-level drop, in place, no resolution. */
export function dropPair(b, a, c, col, rot) {
  if (rot === 0) {
    const h = colHeight(b, col);
    put(b, col, h, a);
    put(b, col, h + 1, c);
  } else if (rot === 2) {
    const h = colHeight(b, col);
    put(b, col, h, c);
    put(b, col, h + 1, a);
  } else {
    const col2 = rot === 1 ? col + 1 : col - 1;
    put(b, col, colHeight(b, col), a);
    put(b, col2, colHeight(b, col2), c);
  }
}

/** Fast placement API for the AI: returns {board, chainResult}. Input is not mutated. */
export function applyPlacement(board, pair, col, rot, opts = {}) {
  const b = board.slice();
  dropPair(b, pair.axis, pair.child, col, rot);
  const chainResult = resolveChain(b, { inPlace: true, detail: opts.detail === true });
  return { board: b, chainResult };
}

export function isLegalPlacement(col, rot) {
  if (col < 0 || col >= W) return false;
  if (rot === 1) return col <= W - 2;
  if (rot === 3) return col >= 1;
  return rot === 0 || rot === 2;
}

/** Legal {col, rot} placements: 22, or 11 distinct when both cells share a colour. */
export function legalPlacements(pair) {
  const out = [];
  const same = pair.axis === pair.child;
  for (let rot = 0; rot < 4; rot++) {
    if (same && (rot === 2 || rot === 3)) continue;
    for (let col = 0; col < W; col++) if (isLegalPlacement(col, rot)) out.push({ col, rot });
  }
  return out;
}

/** Every distinct placement with its resulting board (resolved unless opts.resolve === false). */
export function enumeratePlacements(board, pair, opts = {}) {
  const resolve = opts.resolve !== false;
  return legalPlacements(pair).map(({ col, rot }) => {
    if (resolve) {
      const { board: nb, chainResult } = applyPlacement(board, pair, col, rot);
      return { col, rot, board: nb, chainResult };
    }
    const nb = board.slice();
    dropPair(nb, pair.axis, pair.child, col, rot);
    return { col, rot, board: nb, chainResult: null };
  });
}

