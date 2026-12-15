// "¿Dónde va?": the speed drill (pure, no DOM). A round is a handful of positions, each with ~3 seconds to place the
// piece. The verdict of a placement is the coach's own grading (ai/handlers.js rankMoves), so the drill can never
// disagree with the live coach or the review. This file only builds the rounds and scores them.
//
// Position shape: {id, board: 12 text rows (top first), pairs: [{axis, child} x3], own?: true}
//   - own: from the player's recent analysed games, where he missed something (preferred)
//   - the rest: the fixed bank (coach/speedbank.js, self-play positions) and the first position of the lesson drills

import { parseBoard, formatBoard, createPairSequence } from '../core/index.js';
import { SPEED_BANK } from './speedbank.js';
import { LESSONS } from './lessons.js';
import { samePlacement } from '../ai/util.js';

export const ROUND = {
  count: 8, // positions per round
  ms: 3000, // time to place the piece
  flashMs: 1000, // how long the verdict (and the "mejor acá" ghost) stays up
  ownMax: 4, // at most this many of his own positions in a round, so the round keeps its variety
};

const pairOf = ([axis, child]) => ({ axis, child });

/** The fixed bank as positions. */
export function bankPositions() {
  return SPEED_BANK.map((e, i) => ({ id: `bank${i}`, board: e.b, pairs: e.p.map(pairOf) }));
}

/** First position of each lesson drill that has no garbage and at least two pieces (the next ones are padded). */
export function drillPositions() {
  const pad = createPairSequence(7, 4);
  const out = [];
  for (const l of LESSONS) {
    for (const d of l.drills) {
      if (d.pairs.length < 2 || d.board.some((r) => r.includes('G'))) continue;
      const pairs = [...d.pairs];
      for (let k = 0; pairs.length < 3; k++) pairs.push(pad.pairAt(k));
      out.push({
        id: `drill:${d.id}`, board: [...Array(12 - d.board.length).fill('......'), ...d.board], pairs: pairs.slice(0, 3),
      });
    }
  }
  return out;
}

/**
 * His own positions: moves of recent analysed games that were not played well (grade below "bien") or where a chain
 * of 2+ was available. Newest game first, spread over the games. `games` are loadGames() records.
 * Returns positions {id, board (rows), pairs, own: true}.
 */
export function ownPositions(games, max = ROUND.ownMax) {
  const perGame = [];
  for (const g of games) {
    if (!g.analysis || !g.moves) continue;
    const picks = [];
    g.moves.forEach((m, i) => {
      const a = g.analysis[i];
      if (!a || i < 4 || !m.pairs || m.pairs.length < 3) return;
      const bad = a.grade === 'imprecision' || a.grade === 'error';
      if (!bad && !((a.bestChain || 0) >= 2 && (m.chain || 0) < 2)) return;
      picks.push({ at: i, loss: Number.isFinite(a.loss) ? a.loss : 999, m });
    });
    picks.sort((x, y) => y.loss - x.loss);
    perGame.push(picks.map((p) => ({
      id: `own:${g.id}:${p.at}`, board: formatBoard(p.m.board, 12), pairs: p.m.pairs.slice(0, 3), own: true,
    })));
  }
  const out = [];
  for (let round = 0; out.length < max; round++) {
    let any = false;
    for (const list of perGame) {
      if (list[round] && out.length < max) { out.push(list[round]); any = true; }
    }
    if (!any) break;
  }
  return out;
}

/** Deterministic shuffle (a tiny LCG), so a round is reproducible from its seed. */
function shuffle(list, seed) {
  const a = list.slice();
  let s = (seed >>> 0) || 1;
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * buildRound({own, bank, count, seed, recent}) -> positions. His own first (up to ROUND.ownMax), then the bank in a
 * seeded order, never the same position twice. `recent` are ids shown in the last round: they go last.
 */
export function buildRound({
  own = [], bank = [...bankPositions(), ...drillPositions()], count = ROUND.count, seed = 1, recent = [],
} = {}) {
  const seen = new Set();
  const out = [];
  const take = (p) => {
    if (out.length >= count || seen.has(p.id)) return;
    seen.add(p.id);
    out.push(p);
  };
  own.slice(0, ROUND.ownMax).forEach(take);
  const rest = shuffle(bank, seed);
  const old = new Set(recent);
  rest.filter((p) => !old.has(p.id)).forEach(take);
  rest.filter((p) => old.has(p.id)).forEach(take);
  return shuffle(out, seed + 1);
}

/** Engine input of a position. */
export const positionInput = (p) => ({ board: parseBoard(p.board), pairs: p.pairs });

/**
 * judgeAnswer(ranking, placement, pair) -> {ok, best, grade}. `ranking` is rankMoves()'s result; `placement` is {col, rot}
 * as he locked it (null when time ran out: always a miss). Placements that look different but are the same (a pair of
 * one colour turned over) are the same row in the ranking, because rankMoves only lists distinct placements: find the
 * equivalent one.
 */
export function judgeAnswer(ranking, placement, pair) {
  if (!placement) return { ok: false, best: ranking.best, grade: 'late' };
  const m = ranking.moves.find((x) => samePlacement(pair, x, placement));
  if (!m) return { ok: false, best: ranking.best, grade: 'error' };
  return { ok: m.ok, best: ranking.best, grade: m.grade };
}

/** Streaks: results is [bool]. best = longest run of right answers, run = the current one at the end. */
export function streaks(results) {
  let best = 0;
  let run = 0;
  for (const r of results) {
    run = r ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return { best, run };
}

/** Round summary for the end sheet: {score, of, streak, dots: ['ok'|'miss']}. */
export function summarize(results) {
  const score = results.filter(Boolean).length;
  return {
    score, of: results.length, streak: streaks(results).best, dots: results.map((r) => (r ? 'ok' : 'miss')),
  };
}
