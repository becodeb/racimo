// "¿Dónde va?": the speed drill (pure, no DOM). A round is a handful of sparse positions, each with a few seconds to place
// the piece. The verdict of a placement is "did it do the idea of the stage" (coach/ideas.js): every position has one
// clear answer (or one tight family of equivalent placements), found by a solver and checked against the coach's grading
// when the bank is built (tools/gen-speed-bank.mjs, test/speed.test.mjs), so the drill never calls right what the coach
// calls a mistake. This file builds the rounds, judges answers and scores them.
//
// Position shape: {id, kind, board: 12 text rows (top first), pairs: [{axis, child} x3], answers: [{col, rot}], cells, own?: true}
//   - own: from the player's recent analysed games, where he missed the idea (preferred, as long as it is sparse)
//   - the rest: the fixed bank (coach/speedbank.js)

import { parseBoard, formatBoard } from '../core/index.js';
import { SPEED_BANK } from './speedbank.js';
import {
  solveIdea, isIdeaAnswer, kindsOfStage, cellCount, STAGE_OF_KIND,
} from './ideas.js';

export const ROUND = {
  count: 8, // positions per round
  msStart: 6000, // time to place the piece for a new player (the time then follows him: see adaptTime)
  msMin: 2500, // ...the least it ever gets (each right answer in a row takes msStep off)
  msMax: 8000, // ...and the most (each timeout gives msBack back)
  msStep: 250,
  msBack: 1000,
  flashMs: 1000, // how long the verdict (and the "va acá" ghost) stays up
  lateFlashMs: 2000, // a timeout shows where the piece goes for longer, while he is still learning the drill
  practice: 2, // untimed positions the first time, before any clock
  learningRounds: 3, // rounds he plays before the drill counts as known
  ownMax: 3, // at most this many of his own positions in a round, so the round keeps its variety
  ownCells: 24, // his own positions only count when they are sparse enough to read in a glance
  reviewShare: 0.3, // share of a round that comes back from earlier stages' ideas
  askMs: 1500, // the instruction is up this long before the clock starts when it is the same idea as the last position
};

const pairOf = ([axis, child]) => ({ axis, child });

/** The fixed bank as positions. */
export function bankPositions() {
  return SPEED_BANK.map((e, i) => ({
    id: `bank${i}`,
    kind: e.k,
    board: e.b,
    pairs: e.p.map(pairOf),
    answers: e.a.map(([col, rot]) => ({ col, rot })),
    cells: cellCount(parseBoard(e.b)),
  }));
}

/** What he is asked, in a few words (shown while he plays). */
export const PROMPT_OF_KIND = {
  join: 'Juntá 3 del mismo color',
  fire2: 'Hacé explotar la cadena',
  fire3: 'Hacé explotar la cadena',
  setup2: 'Dejá lista una cadena de 2',
  setup3: 'Dejá lista una cadena de 3',
  keep: 'Alargá la cadena sin tapar',
  fold: 'Hacé crecer la cadena',
};

/**
 * Does the instruction wait for a tap ("Listo")? A new idea (or the first position) is read first, as long as he needs; the
 * same idea again only gets a short look (ROUND.askMs), so a round of eight does not ask for eight taps.
 */
export const askNeedsTap = (prevKind, kind) => !prevKind || prevKind !== kind;

/** The one line that says what the drill is, shown with the example before the first round. */
export const GOAL_LINE = 'Poné la pieza donde pide, antes de que se acabe la barra';

/** The ideas of a stage and, after them, the ones of the stages before it (the review share of a round). */
export function kindsFor(stageId) {
  const own = kindsOfStage(stageId);
  const before = Object.keys(STAGE_OF_KIND).filter((k) => STAGE_OF_KIND[k] < STAGE_OF_KIND[own[0]]);
  return { own, before };
}

/**
 * His own positions: moves of recent analysed games on a sparse board where one of the stage's ideas had a clear answer
 * and he played something else. Newest game first, spread over the games. `games` are loadGames() records.
 * Returns positions like the bank's, with own: true.
 */
export function ownPositions(games, stageId = 2, max = ROUND.ownMax) {
  const kinds = kindsFor(stageId).own;
  const perGame = [];
  let scanned = 0;
  for (const g of games) {
    if (!g.moves) continue;
    const picks = [];
    for (let i = 0; i < g.moves.length && scanned < 90; i++) {
      const m = g.moves[i];
      if (!m.pairs || m.pairs.length < 3 || !m.board) continue;
      const cells = cellCount(m.board);
      if (cells < 6 || cells > ROUND.ownCells) continue;
      scanned++;
      for (const kind of kinds) {
        const sol = solveIdea(m.board, m.pairs[0], kind);
        if (!sol || isIdeaAnswer(sol.answers, m.pairs[0], { col: m.col, rot: m.rot })) continue;
        picks.push({
          id: `own:${g.id}:${i}`, kind, board: formatBoard(m.board, 12), pairs: m.pairs.slice(0, 3), answers: sol.answers, cells, own: true,
        });
        break;
      }
    }
    if (picks.length) perGame.push(picks.slice(0, 2));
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
 * buildRound({own, bank, count, seed, recent, stageId}) -> positions. The ideas of the stage (and a review share of the
 * earlier ones), his own misses first (up to ROUND.ownMax), never the same position twice; `recent` ids go last. The
 * round ramps up: sparse positions first, denser ones later.
 */
export function buildRound({
  own = [], bank = bankPositions(), count = ROUND.count, seed = 1, recent = [], stageId = 2,
} = {}) {
  const { own: now, before } = kindsFor(stageId);
  const old = new Set(recent);
  const seen = new Set();
  const out = [];
  const take = (p) => {
    if (out.length >= count || seen.has(p.id)) return false;
    seen.add(p.id);
    out.push(p);
    return true;
  };
  own.filter((p) => now.includes(p.kind)).slice(0, ROUND.ownMax).forEach(take);
  const reviewWant = before.length ? Math.round(count * ROUND.reviewShare) : 0;
  const fresh = (kinds, k) => {
    const pool = shuffle(bank.filter((p) => kinds.includes(p.kind)), seed + k);
    return [...pool.filter((p) => !old.has(p.id)), ...pool.filter((p) => old.has(p.id))];
  };
  let reviewed = 0;
  for (const p of fresh(before, 7)) { if (reviewed >= reviewWant) break; if (take(p)) reviewed++; }
  // alternate the kinds of the stage so a round is not all one idea
  const lanes = now.map((kind, k) => fresh([kind], k + 1));
  for (let i = 0; out.length < count && lanes.some((l) => i < l.length); i++) for (const l of lanes) if (l[i]) take(l[i]);
  for (const p of fresh([...now, ...before], 9)) take(p);
  // easy first: fewer bolitas, then the shuffled order
  return shuffle(out, seed + 1).sort((a, b) => a.cells - b.cells);
}

/** Engine input of a position. */
export const positionInput = (p) => ({ board: parseBoard(p.board), pairs: p.pairs });

/**
 * The time for the next position. `outcomes` are the answers so far ('ok' | 'also' | 'miss' | 'late'), `ms` the time he had.
 * After a timeout he gets a second back (up to msMax); it only shrinks (to msMin) while he strings right answers, never after a
 * wrong one. A new player starts at msStart.
 */
export function adaptTime(ms, outcomes) {
  const good = (o) => o === 'ok' || o === 'also';
  const n = outcomes.length;
  if (!n) return ms;
  if (outcomes[n - 1] === 'late') return Math.min(ROUND.msMax, ms + ROUND.msBack);
  if (n >= 2 && good(outcomes[n - 1]) && good(outcomes[n - 2])) return Math.max(ROUND.msMin, ms - ROUND.msStep);
  return ms;
}

/** A round where every answer ran out of time: he did not understand it, so the end sheet offers a round without the clock. */
export const allLate = (outcomes) => outcomes.length >= 3 && outcomes.every((o) => o === 'late');

/** The positions of the untimed warm-up of the first time: the two easiest of the stage (fewest bolitas), not in the round. */
export function practicePositions(stageId, taken = [], count = ROUND.practice) {
  const used = new Set(taken.map((p) => p.id));
  const { own } = kindsFor(stageId);
  return bankPositions().filter((p) => own.includes(p.kind) && !used.has(p.id)).sort((a, b) => a.cells - b.cells).slice(0, count);
}

/**
 * judgeAnswer(position, placement, graded?) -> {ok, grade}. `graded` is the coach's analysis of the placement (only worth
 * computing when the placement is not in the list: see needsGrade). `placement` is {col, rot} as he locked it (null when time ran out: always
 * a miss). Placements that look different but are the same (a pair of one colour turned over) count as the same.
 */
export function judgeAnswer(position, placement, graded = null) {
  if (!placement) return { ok: false, grade: 'late' };
  const ok = isIdeaAnswer(position.answers, position.pairs[0], placement);
  if (ok) return { ok, grade: 'idea' };
  // Not the answer of the list, but the coach grades it excelente or bien (a longer chain set up, say): never a miss.
  if (graded && (graded.grade === 'excelente' || graded.grade === 'bien')) return { ok: true, grade: 'also' };
  return { ok: false, grade: 'miss' };
}

/** Is the coach's grading needed to judge this answer? Only when it is a placement the list does not know. */
export const needsGrade = (position, placement) => !!placement && !isIdeaAnswer(position.answers, position.pairs[0], placement);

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
