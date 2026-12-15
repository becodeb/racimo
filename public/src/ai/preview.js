// Study-board annotations and step-by-step chain frames (pure; the UI just draws them).

import { W, resolveChain } from '../core/board.js';
import { applyPlacement } from '../core/piece.js';
import { detectChains, stepMap } from './chains.js';
import { colorAdj } from './names.js';
import { placementCells } from './util.js';

/** Annotations for the renderer from a detectChains result: step numbers, trigger ring, ghost puyos. */
export function annotationsFor(det) {
  if (!det.best || det.best.chain < 2) return null;
  return {
    numbers: stepMap(det),
    ring: det.trigger,
    trigger: { color: det.best.color, cells: det.best.added.map((i) => ({ x: i % W, y: (i / W) | 0 })) },
  };
}

const groupText = (step) => {
  const names = [...new Set(step.groups.map((g) => colorAdj(g.color, 2)))].join(' y ');
  return `se juntan ${step.popped} bolitas ${names}`;
};

/** Frames that walk through the resolution of `board` (cells already placed, nothing resolved yet). */
export function framesFromBoard(board, intro) {
  const res = resolveChain(board, { detail: true });
  const frames = [];
  if (intro) frames.push(intro);
  res.steps.forEach((step, k) => {
    const numbers = new Map(step.poppedCells.map((i) => [i, k + 1]));
    frames.push({
      board: step.before,
      annotations: { numbers },
      caption: `Paso ${k + 1} de ${res.steps.length}: ${groupText(step)} (+${step.score}).`,
    });
  });
  if (res.chain > 0) {
    frames.push({ board: res.board, annotations: null, caption: `Cadena de ${res.chain}: ${res.score} puntos en total.` });
  }
  return frames;
}

/**
 * chainPreview({board, pair, col, rot}) -> frames: [{board, annotations, caption}].
 * If the placement fires, walks through that chain; otherwise shows the chain it leaves ready.
 */
export function chainPreview({
  board, pair, col, rot,
}) {
  const dropped = board.slice();
  for (const c of placementCells(board, pair, col, rot)) if (c.y < 13) dropped[c.y * W + c.x] = c.v;
  const ap = applyPlacement(board, pair, col, rot);
  if (ap.chainResult.chain > 0) {
    return framesFromBoard(dropped, {
      board: dropped, annotations: null, caption: 'Al soltar la pieza ya se dispara una cadena. Mirá cómo sigue.',
    });
  }
  const det = detectChains(ap.board);
  if (det.best && det.best.chain >= 2) {
    const b = det.best;
    const intro = {
      board: ap.board,
      annotations: annotationsFor(det),
      caption: `Esta jugada deja lista una cadena de ${b.chain}: falta ${b.needed === 1 ? `una bolita ${colorAdj(b.color)}` : `${b.needed} bolitas ${colorAdj(b.color, 2)}`} en la columna ${b.col + 1}.`,
    };
    const frames = framesFromBoard(det.boardWithTrigger, null);
    return [intro, ...frames];
  }
  return [{ board: ap.board, annotations: null, caption: 'Esta jugada no deja una cadena lista: sirve para ir juntando.' }];
}
