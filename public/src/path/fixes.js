// "Probala de nuevo": the weak moves of a timed game and the positions he missed (pure, no DOM).
//
// After a timed game the coach stayed silent, so the game ends with his 1-2 weakest moves for the idea of the stage, each with
// the why in plain words and a retry of that exact position without a clock. A position he missed is stored (path log `fixes`)
// and comes back as the warm-up of his next session until he places a good move there (path set `fixesDone`).
// Both containers are merge-safe on their own: a log is a union by id and a set is a union of ids, so two devices that saved
// and solved different things always agree on what is still pending (pending = in the log and not in the set).

import { allows } from './concepts.js';
import { plainWhere } from '../coach/text.js';
import { formatBoard, parseBoard } from '../core/index.js';

export const WEAK_MAX = 2; // moves shown after a game
export const REDO_MAX = 2; // positions that come back in the next session
export const isGood = (grade) => grade === 'excelente' || grade === 'bien';

/** The reason codes (coach/explain.js) that belong to each focus of the session, so the idea of the stage comes first. */
export const FOCUS_CODES = {
  lone: ['wasted'],
  join: ['isolated'],
  trigger: ['covered', 'lowered'],
  stairs: ['lowered', 'bestlong', 'bestfire', 'early'],
};

/** A short stable key of a position (the board and the piece to place): the same position is never stored twice. */
export function posKey(board, pair) {
  let h = 0x811c9dc5;
  const s = `${Array.from(board).join('')}|${pair.axis}${pair.child}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `f${h.toString(36)}`;
}

/** The why of a move in plain words he may read at his stage, or '' when there is nothing useful and speakable to say. */
export function whyOf(a, fired, allowed) {
  // what the move did for him on the real board, and what a better one built (coach/purpose.js, already gated)
  if (a.purpose && a.purpose.text && allows(a.purpose.text, allowed)) return a.purpose.text;
  // One sentence: what happened. The board next to it shows the better move, so "what was better" is not repeated in words.
  const bad = (a.reasons || []).find((r) => r.kind === 'bad' && r.code !== 'other');
  let text = bad ? (bad.problem || bad.text) : '';
  if (!text && (a.bestChain || 0) >= 2 && fired < a.bestChain && (!allowed || allowed.has('chain'))) {
    text = `Había una cadena de ${a.bestChain} para disparar.`;
  }
  if (!text) text = (a.reasons || []).find((r) => r.kind === 'bad')?.problem || '';
  // The card shows both moves on a board: the sentence says the idea, not the column.
  return text && allows(text, allowed) ? plainWhere(text) : '';
}

/**
 * weakMoves({moves, analysis, allowed, focus, max}) -> [{index, kind, board, pairs, mine, best, bestChain, why, code, loss}] in
 * game order. The moves that were not good (imprecisión or error) or left a chain unfired, ranked by what they cost, with the
 * ones about today's focus first. Every why is already gated by the concepts he has met; a move without a speakable why is skipped.
 */
export function weakMoves({
  moves, analysis, allowed = null, focus = null, max = WEAK_MAX,
}) {
  const codes = FOCUS_CODES[focus] || [];
  const found = [];
  (analysis || []).forEach((a, i) => {
    const m = moves[i];
    if (!a || !m || !m.board || !m.pairs || !m.pairs.length) return;
    const fired = m.chain || 0;
    const chainOk = !allowed || allowed.has('chain');
    const missed = chainOk && (a.bestChain || 0) >= 2 && fired < a.bestChain && a.grade !== 'excelente' && !a.longer;
    const bad = a.grade === 'imprecision' || a.grade === 'error';
    if (!missed && !bad) return;
    const why = whyOf(a, fired, allowed);
    if (!why) return;
    const lead = (a.reasons || []).find((r) => r.kind === 'bad');
    const code = lead ? lead.code : 'chain';
    const loss = Number.isFinite(a.loss) ? a.loss : 999;
    const score = loss + (codes.includes(code) ? 50 : 0) + (missed ? 30 : 0) + (code === 'other' ? -20 : 0);
    found.push({
      index: i,
      kind: missed && !bad ? 'chain' : 'loss',
      board: Array.from(m.board),
      pairs: m.pairs.map((p) => ({ axis: p.axis, child: p.child })),
      mine: { col: m.col, rot: m.rot },
      best: { col: a.best.col, rot: a.best.rot },
      bestChain: a.bestChain || 0,
      why,
      code,
      loss,
      score,
    });
  });
  const seen = new Set();
  const top = [];
  for (const w of found.sort((x, y) => y.score - x.score)) {
    const key = posKey(w.board, w.pairs[0]);
    if (seen.has(key)) continue;
    seen.add(key);
    top.push(w);
    if (top.length >= max) break;
  }
  return top.sort((x, y) => x.index - y.index);
}

/** The stored form of a weak move (what the next session needs to put the same position on the board). */
export function fixEntry(w, { id, stage, gid }) {
  return {
    id,
    key: posKey(w.board, w.pairs[0]),
    board: formatBoard(w.board, 12),
    pairs: w.pairs.slice(0, 3),
    best: w.best,
    mine: w.mine,
    why: w.why,
    kind: w.kind,
    bestChain: w.bestChain,
    stage,
    gid,
  };
}

/** A stored fix as the position to play: {board (cells), pairs, best, why}. */
export const fixPosition = (e) => ({
  board: parseBoard(e.board), pairs: e.pairs, best: e.best, why: e.why, bestChain: e.bestChain || 0, kind: e.kind,
});

/** Pending fixes, newest first, at most `max`: in the log and not in the solved set. Older stages' fixes stay speakable (their why was gated when saved). */
export function pendingFixes(p, max = REDO_MAX) {
  const done = new Set(p.setIds('fixesDone'));
  const seen = new Set();
  const out = [];
  for (const e of p.log('fixes').slice().sort((a, b) => (b.t - a.t) || (a.id < b.id ? 1 : -1))) {
    if (done.has(e.id) || seen.has(e.key) || !e.board || !e.pairs) continue;
    seen.add(e.key);
    out.push(e);
    if (out.length >= max) break;
  }
  return out;
}

/** Store the weak moves of a game; returns the entries (a position already pending is not stored twice; a solved one may come back). */
export function saveFixes(p, weak, { stage, gid }) {
  const solved = new Set(p.setIds('fixesDone'));
  const out = [];
  for (const w of weak) {
    const key = posKey(w.board, w.pairs[0]);
    const existing = p.log('fixes').find((e) => e.key === key && !solved.has(e.id));
    if (existing) { out.push(existing); continue; }
    let id = key;
    for (let n = 2; solved.has(id); n++) id = `${key}-${n}`; // failed again after solving it once
    out.push(p.upsert('fixes', fixEntry(w, { id, stage, gid })));
  }
  return out;
}

/** He placed a good move there: it never comes back. */
export function solveFix(p, id) {
  return p.add('fixesDone', id);
}
