// Animation of one lock result, shared by the player's board and the CPU board.
// buildFrames(result, reduced) -> frames; frameView(anim, motion, view) fills the renderer view for the
// current frame of {r, frames, i, t}.

const sameBoard = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

export function buildFrames(r, reduced) {
  const frames = [];
  const cr = r.chainResult;
  const rows = r.pieceFrom.y - r.pieceTo.y;
  if (rows > 0 && !reduced) frames.push({ type: 'drop', dur: 60 + rows * 12 });
  if (!reduced && !sameBoard(r.lockedBoard, cr.settled)) {
    frames.push({ type: 'fall', from: r.lockedBoard, to: cr.settled, dur: 170 });
  }
  for (const step of cr.steps) {
    frames.push({ type: 'pop', step, dur: 430 });
    if (!reduced) frames.push({ type: 'fall', from: step.boardPop, to: step.boardAfter, dur: 200 });
  }
  if (r.allClear) frames.push({ type: 'banner', dur: 800 });
  if (r.garbageDrop) frames.push({ type: 'garbage', dur: 380 });
  return frames;
}

/** Mutates and returns `view` ({board, texts, annotations}) for the current animation frame. */
export function frameView(anim, motion, view) {
  const f = anim.frames[anim.i];
  const t = Math.min(1, anim.t / (f.dur * motion));
  const r = anim.r;
  if (f.type === 'drop') {
    view.board = r.boardBefore;
    view.piece = { ...r.pieceFrom, y: r.pieceFrom.y + (r.pieceTo.y - r.pieceFrom.y) * t * t };
  } else if (f.type === 'fall') {
    view.board = f.to;
    view.fall = { from: f.from, to: f.to, t };
  } else if (f.type === 'pop') {
    view.board = f.step.before;
    view.pop = { cells: new Set(f.step.poppedCells), garbage: new Set(f.step.garbageCells), t };
  } else if (f.type === 'garbage') {
    view.board = r.garbageDrop.boardAfter;
    view.enter = { cells: new Set(r.garbageDrop.cells), t };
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
