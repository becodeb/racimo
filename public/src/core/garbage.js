// Nuisance (garbage) queue helpers.

import { W, colHeight, VANISH_Y } from './board.js';

export const MAX_DROP = 30;

/** Offsetting: an attack first cancels pending garbage, the rest is sent. */
export function offset(pending, attack) {
  if (attack >= pending) return { pending: 0, send: attack - pending };
  return { pending: pending - attack, send: 0 };
}

/**
 * Drop up to 30 stones: full rows first, then one stone in random distinct columns.
 * Returns {board (new), dropped, remaining, cells}.
 */
export function dropGarbage(board, pending, rng) {
  const b = board.slice();
  const n = Math.min(pending, MAX_DROP);
  const rows = Math.floor(n / W);
  const rest = n % W;
  const cols = [0, 1, 2, 3, 4, 5];
  for (let i = cols.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [cols[i], cols[j]] = [cols[j], cols[i]];
  }
  const cells = [];
  for (let x = 0; x < W; x++) {
    const count = rows + (cols.indexOf(x) < rest ? 1 : 0);
    let h = colHeight(b, x);
    for (let k = 0; k < count; k++, h++) {
      if (h < VANISH_Y) {
        b[h * W + x] = 6;
        cells.push(h * W + x);
      }
    }
  }
  return { board: b, dropped: n, remaining: pending - n, cells };
}
