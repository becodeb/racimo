// "Cómo jugué": what he sees after a timed game, because the coach stays silent while the clock runs (pure, no DOM).
//   scoreOf(analysis)            good moves (excelente or bien) out of all of them
//   compareScore(prev, cur)      an arrow against his previous timed game at the same rung
//   momentsOf(moves, analysis)   up to 3 key moments: the biggest losses and the chains he did not fire
//   momentFrames(m, plan)        the frames of one moment for the replay viewer (tap to advance)
// The analysis is the one the coach uses everywhere (analyzeGame), so a placement graded "bien" there is good here.

import { placementCells } from '../ai/util.js';
import { planFrames } from './replay.js';

export const MOMENTS_MAX = 3;
export const isGood = (grade) => grade === 'excelente' || grade === 'bien';

/** {good, total} over the analysed moves. */
export function scoreOf(analysis) {
  const list = (analysis || []).filter(Boolean);
  return { good: list.filter((a) => isGood(a.grade)).length, total: list.length };
}

/**
 * compareScore(prev, cur) -> {dir: 'up'|'down'|'same', delta} or null without a previous game. Games differ in length, so the
 * comparison is by share (delta = percentage points, rounded); a difference under 3 points is "same".
 */
export function compareScore(prev, cur) {
  if (!prev || !prev.total || !cur || !cur.total) return null;
  const delta = Math.round((100 * cur.good) / cur.total - (100 * prev.good) / prev.total);
  return { dir: Math.abs(delta) < 3 ? 'same' : delta > 0 ? 'up' : 'down', delta };
}

/**
 * The key moments of a game: moves that were not good, ranked by what they cost, plus chains he left unfired. At most `max`,
 * returned in game order: [{index, kind: 'chain'|'loss', loss}].
 */
export function momentsOf(moves, analysis, max = MOMENTS_MAX) {
  const out = [];
  (analysis || []).forEach((a, i) => {
    const m = moves[i];
    if (!a || !m) return;
    const fired = m.chain || 0;
    const missedChain = (a.bestChain || 0) >= 2 && fired < a.bestChain && a.grade !== 'excelente' && !a.longer;
    const bad = a.grade === 'imprecision' || a.grade === 'error';
    if (!missedChain && !bad) return;
    out.push({ index: i, kind: missedChain ? 'chain' : 'loss', loss: Number.isFinite(a.loss) ? a.loss : 999 });
  });
  out.sort((a, b) => b.loss - a.loss);
  return out.slice(0, max).sort((a, b) => a.index - b.index);
}

const cellsOf = (board, pair, p) => placementCells(board, pair, p.col, p.rot).filter((c) => c.y < 12).map((c) => ({ x: c.x, y: c.y, v: c.v }));

/** One frame for "También vale": his placement and the other one (the coach's), ghosted, on the position as it was. */
export function alternativeFrame({ board, pairs, mine, best }) {
  const pair = pairs[0];
  const own = cellsOf(board, pair, mine);
  const ghost = cellsOf(board, pair, best);
  return {
    board,
    marks: [{ cells: own, style: 'user' }, { cells: ghost, style: 'hint' }],
    tags: [
      ...(own[0] ? [{ x: own[0].x, y: own[0].y, text: 'vos', kind: 'user' }] : []),
      ...(ghost[0] ? [{ x: ghost[0].x, y: ghost[0].y, text: 'la otra', kind: 'best' }] : []),
    ],
    annotations: null,
    caption: '',
  };
}

/**
 * Frames of one moment: his piece and the better one on the position as it was, then what the better move would do (the same
 * numbered steps as everywhere). `m` = {board, pairs, col, rot}, `best` = {col, rot}, `plan` from planFor/hint (or null).
 */
export function momentFrames(m, best, plan, label = '') {
  const pair = m.pairs[0];
  const mine = cellsOf(m.board, pair, { col: m.col, rot: m.rot });
  const ghost = cellsOf(m.board, pair, best);
  const frames = [{
    board: m.board,
    marks: [{ cells: mine, style: 'user' }, { cells: ghost, style: 'hint' }],
    tags: [
      ...(mine[0] ? [{ x: mine[0].x, y: mine[0].y, text: 'vos', kind: 'user' }] : []),
      ...(ghost[0] ? [{ x: ghost[0].x, y: ghost[0].y, text: 'mejor acá', kind: 'best' }] : []),
    ],
    annotations: null,
    caption: label,
  }];
  if (plan) {
    const rest = planFrames(plan);
    rest[0] = { ...rest[0], caption: 'Así queda con la mejor.' };
    frames.push(...rest);
  }
  return frames;
}

/** All the moments in one walk, each frame list's first caption numbered ("1 de 3"). */
export function walk(items) {
  return items.flatMap((frames, j) => frames.map((f, k) => (k === 0 ? { ...f, caption: `${j + 1} de ${items.length}${f.caption ? `. ${f.caption}` : ''}` } : f)));
}
