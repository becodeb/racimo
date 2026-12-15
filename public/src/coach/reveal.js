// What the board shows while the learner presses and holds a coach note. Pure.
// The note says the idea; this says where: the better placement as a solid ghost with "mejor acá", plus a ring and a
// tiny label on the bolita the idea is about.

import { placementCells } from '../ai/util.js';
import { detectChains } from '../ai/chains.js';
import { annotationsFor } from '../ai/preview.js';

export const BEST_LABEL = 'mejor acá';

/**
 * revealFor({board, pair, best: {col, rot}, tag?}) -> {marks: [{cells, style}], tags: [{x, y, text, kind} | {col, text, kind}]}
 * board is the board BEFORE the move; tag is explain's {x, y, text} (or null).
 */
export function revealFor({
  board, pair, best, tag = null,
}) {
  if (!best || !pair || !board) return null;
  const cells = placementCells(board, pair, best.col, best.rot);
  const tags = [];
  if (tag) tags.push({ x: tag.x, y: tag.y, text: tag.text, kind: 'bad' });
  tags.push({ col: best.col, text: BEST_LABEL, kind: 'best' });
  return { marks: [{ cells, style: 'hint' }], tags };
}

/** True when a note line would describe a position in words (it must not: the board shows it). */
export const describesPosition = (text) => /columna \d|\bla \d\b|abajo|arriba de|a la izquierda|a la derecha/i.test(text || '');

/**
 * chainReveal({board, placed}) -> {annotations, marks, tags} | null
 * For a note about a chain he built: the steps 1..N on the bolitas that pop (same badges as the replay) and a dashed
 * ring on the piece he just placed. board is the settled board after the move; placed the cells of that piece
 * (pass [] when the move fired and the cells are gone).
 */
export function chainReveal({ board, placed = [] }) {
  const det = detectChains(board);
  const annotations = annotationsFor(det);
  if (!annotations && !placed.length) return null;
  return {
    annotations,
    marks: placed.length ? [{ cells: placed, style: 'user' }] : [],
    tags: [],
    steps: annotations ? det.best.chain : 0,
  };
}
