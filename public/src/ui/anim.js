// Animation of one lock result, shared by the player's board and the CPU board.
// buildFrames(result, reduced) -> frames; frameView(anim, motion, view) fills the renderer view for the
// current frame of {r, frames, i, t}.
//
// Everything here is drawing only: the game state was already resolved by lock(), so how long or how smoothly it is
// shown never changes a move, a score or the log. The frames carry what the per-frame code needs (sets, the shared
// piece object) so nothing is allocated while a frame is drawn.

export const LAND_MS = 90; // the squash of a piece that has just landed (part of the drop frame)

const sameBoard = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** `glide`: how far the falling piece was drawn below its row when it locked, so a hard drop continues from where it was seen. */
export function buildFrames(r, reduced, glide = 0) {
  const frames = [];
  const cr = r.chainResult;
  const rows = r.pieceFrom.y - r.pieceTo.y;
  if (rows > 0 && !reduced) {
    const move = 60 + rows * 12;
    frames.push({
      type: 'drop', dur: move + LAND_MS, move: move / (move + LAND_MS), piece: { ...r.pieceFrom }, from: r.pieceFrom.y - glide,
    });
  }
  if (!reduced && !sameBoard(r.lockedBoard, cr.settled)) {
    frames.push({ type: 'fall', from: r.lockedBoard, to: cr.settled, dur: 190 });
  }
  for (const step of cr.steps) {
    frames.push({
      type: 'pop', step, dur: 430, cells: new Set(step.poppedCells), garbage: new Set(step.garbageCells), pop: { cells: null, garbage: null, t: 0 },
    });
    if (!reduced) frames.push({ type: 'fall', from: step.boardPop, to: step.boardAfter, dur: 220 });
  }
  if (r.allClear) frames.push({ type: 'banner', dur: 800 });
  if (r.garbageDrop) frames.push({ type: 'garbage', dur: reduced ? 380 : 520, cells: new Set(r.garbageDrop.cells), enter: { cells: null, t: 0 } });
  return frames;
}

/** Mutates and returns `view` ({board, texts, annotations}) for the current animation frame. */
export function frameView(anim, motion, view) {
  const f = anim.frames[anim.i];
  const t = Math.min(1, anim.t / (f.dur * motion));
  const r = anim.r;
  if (f.type === 'drop') {
    view.board = r.boardBefore;
    const p = f.piece;
    const k = t < f.move ? t / f.move : 1;
    p.y = f.from + (r.pieceTo.y - f.from) * k * k;
    // the piece squashes for a moment when it lands, then the next frame (fall or pop) takes over
    p.squash = t > f.move ? 0.16 * Math.sin(((t - f.move) / (1 - f.move)) * Math.PI) : 0;
    view.piece = p;
  } else if (f.type === 'fall') {
    view.board = f.to;
    if (!f.view) f.view = { from: f.from, to: f.to, t: 0 };
    f.view.t = t;
    view.fall = f.view;
  } else if (f.type === 'pop') {
    view.board = f.step.before;
    f.pop.cells = f.cells;
    f.pop.garbage = f.garbage;
    f.pop.t = t;
    view.pop = f.pop;
  } else if (f.type === 'garbage') {
    view.board = r.garbageDrop.boardAfter;
    f.enter.cells = f.cells;
    f.enter.t = t;
    view.enter = f.enter;
  } else {
    view.board = r.boardBeforeGarbage;
  }
  return view;
}

/** Centre of a popping step in canvas pixels, kept away from the walls so labels stay inside. */
export function stepCenter(rd, step) {
  let sx = 0;
  let sy = 0;
  for (const c of step.poppedCells) {
    const [cx, cy] = rd.cellCenter(c % 6, (c / 6) | 0);
    sx += cx;
    sy += cy;
  }
  const n = step.poppedCells.length;
  return {
    x: Math.max(rd.cell * 2, Math.min(rd.cell * 4, sx / n)),
    y: Math.max(rd.cell * 2, sy / n),
  };
}
