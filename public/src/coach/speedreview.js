// "Ver las que fallaste": the slow walkthrough of the positions he missed in a "¿Dónde va?" round (pure, no DOM).
// Each miss is a few frames he advances with a tap, no timer: what he played, the right placement as a ghost, and what it
// does (the same step-by-step replay as everywhere else, with the numbered pop steps). Frames: {board, marks, tags, annotations, caption, play?}.

import { parseBoard } from '../core/board.js';
import { enumeratePlacements } from '../core/piece.js';
import { detectChains } from '../ai/chains.js';
import { placementCells } from '../ai/util.js';
import { planFor, planFrames } from './replay.js';
import { isIdeaAnswer } from './ideas.js';

/** One line per idea: why the ghosted placement is the answer. Short plain words, no board positions. */
export const IDEA_LINE = {
  join: 'Acá juntás el color sin reventar nada.',
  fire2: 'Acá se dispara la cadena que ya estaba lista.',
  fire3: 'Acá se dispara la cadena que ya estaba lista.',
  setup2: 'Acá dejás lista una cadena: después solo falta una bolita.',
  setup3: 'Acá dejás lista una cadena de 3: después solo falta una bolita.',
  keep: 'Acá la cadena crece y el disparador queda libre.',
  fold: 'Acá seguís el plegado: la cadena crece y el disparador queda libre.',
};

const cellsOf = (board, pair, p) => placementCells(board, pair, p.col, p.rot).filter((c) => c.y < 12).map((c) => ({ x: c.x, y: c.y, v: c.v }));

/** Frames for one missed position. `placed` is {col, rot} or null when time ran out. */
export function missFrames(position, placed) {
  const board = parseBoard(position.board);
  const pair = position.pairs[0];
  const answer = position.answers[0];
  const entry = enumeratePlacements(board, pair).find((p) => isIdeaAnswer([answer], pair, p));
  const frames = [];
  if (placed) {
    const mine = cellsOf(board, pair, placed);
    frames.push({
      board, marks: [{ cells: mine, style: 'user' }], tags: null, annotations: null, caption: 'Esto hiciste vos.',
    });
  } else {
    frames.push({
      board, marks: null, tags: null, annotations: null, caption: 'No llegaste a poner la pieza.',
    });
  }
  const ghost = cellsOf(board, pair, answer);
  frames.push({
    board,
    marks: [{ cells: ghost, style: 'hint' }],
    tags: ghost[0] ? [{ x: ghost[0].x, y: ghost[0].y, text: 'va acá', kind: 'best' }] : null,
    annotations: null,
    caption: IDEA_LINE[position.kind] || 'Esta es la jugada.',
  });
  if (!entry) return frames;
  const before = detectChains(board, { top: 1, full: false });
  const plan = position.kind === 'join' ? null : planFor({
    board, pairs: position.pairs, best: { col: entry.col, rot: entry.rot, chainResult: entry.chainResult, board: entry.board, line: [] }, before,
  });
  if (plan) frames.push(...planFrames(plan));
  else {
    frames.push({
      board: entry.board, marks: null, tags: null, annotations: null,
      caption: 'Así queda: ya hay tres bolitas juntas del mismo color y no reventaste nada.',
    });
  }
  return frames;
}

/** All the misses of a round in one walk: [{index, frames}] (the UI chains them and shows "n de m"). */
export function walkthrough(positions, results, placements) {
  const out = [];
  positions.forEach((pos, i) => { if (results[i] === false) out.push({ index: i, frames: missFrames(pos, placements[i] || null) }); });
  return out;
}
