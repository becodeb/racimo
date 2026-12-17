// Request handlers shared by the worker and the main-thread fallback.
// handle(type, payload, ctx) -> Promise<result>. ctx: {progress(done, total), cancelled(): boolean}.

import { detectChains } from './chains.js';
import { analyzeMove } from './analysis.js';
import { samePlacement } from './util.js';
import { explain, hintReason } from '../coach/explain.js';
import { hintPrinciple } from '../coach/principles.js';
import { describePlacement, visionCaption } from '../coach/text.js';
import { planFor } from '../coach/replay.js';
import { purposeOf } from '../coach/purpose.js';
import { gateExplain, principleView, gateHintReason } from '../coach/gate.js';
import { allowedFrom } from '../path/concepts.js';
import { LEVELS, puzzleFromSeed } from '../coach/pattern.js';
import { chooseMove, decisionRng } from '../versus/cpu.js';

/** One search setting for hint, live grade, review and goal metrics: the same position always gets the same best move. */
export const ANALYSIS = { depth: 3, beam: 16 };

const tick = () => new Promise((r) => setTimeout(r, 0));

function summarizeMove(pair, m) {
  return {
    col: m.col, rot: m.rot, value: m.value, line: m.line, chain: m.chainResult.chain, score: m.chainResult.score, text: describePlacement(pair, m.col, m.rot),
  };
}

const GRADE_RANK = { excelente: 0, bien: 1, imprecision: 2, error: 3 };

/**
 * Grading never uses the level cap. The cap (target T) only shapes what the coach SUGGESTS (hint, Vision, "mejor acá"):
 * a move is graded with the better of the capped and the uncapped verdict, and a move that sets up a chain longer than T
 * (and at least as long as any the best moves reach) is never a mistake: it is praised (`longer` = its length).
 */
function gradedExplain(p, a, uncapped = null, withPurpose = true) {
  const allowed = p.allowed ? allowedFrom(p.allowed) : null; // concepts he has met (null = all): see coach/gate.js
  const pair = p.pairs[0];
  const place = { col: p.col, rot: p.rot };
  const run = (an) => explain(p.board, pair, place, { col: an.best.col, rot: an.best.rot }, an, { index: p.index, allowed, purpose: withPurpose });
  let ex = run(a);
  let longer = 0;
  const T = p.goal === 'versus' ? 0 : p.target || 0;
  if (T > 0 && a.user && ex.grade !== 'excelente') {
    // a chain longer than the target is a chain idea: before he has met chains nothing is praised for it
    const u = uncapped || analyzeMove({ ...p, target: 0 });
    const exU = run(u);
    if (GRADE_RANK[exU.grade] < GRADE_RANK[ex.grade]) ex = exU;
    const uPot = a.user.features.potentialChain || 0;
    if (a.user.value > -Infinity && uPot >= 2 && uPot > T
      && uPot >= (a.best.features.potentialChain || 0) && uPot >= (u.best.features.potentialChain || 0)
      && (!allowed || allowed.has('chain'))) longer = uPot;
  }
  if (longer) {
    const text = `¡Armaste una de ${longer}!`;
    const praise = {
      code: 'longer', kind: 'good', problem: text, better: '', text, short: text,
    };
    const reasons = [praise, ...ex.reasons.filter((r) => r.kind === 'good')].slice(0, 3);
    const grade = GRADE_RANK[ex.grade] >= GRADE_RANK.imprecision ? 'bien' : ex.grade;
    // the move is praised for what it builds: its purpose says what that is
    const purpose = withPurpose ? purposeOf({
      beforeBoard: p.board, pair, user: a.user, best: a.best, same: true, grade: 'bien', before: a.before, allowed, praise: true,
    }) : null;
    ex = {
      ...ex, grade, reasons, principle: null, tag: null, headline: text, summary: text, purpose,
    };
  }
  return { ex: gateExplain(ex, allowed), longer };
}

/**
 * The verdict of EVERY placement of one position, with exactly the grading above (so the speed drill can never
 * contradict the coach): {best: {col, rot}, bestChain, moves: [{col, rot, grade, ok, longer}]}.
 * `ok` = excelente or bien (within the "bien" margin of the best move, capped or uncapped, or a longer chain than the
 * level cap that the best moves do not beat). One capped and one uncapped search serve all placements.
 */
export function rankMoves(p0) {
  const p = { ...p0, ...ANALYSIS, budgetMs: undefined };
  const pair = p.pairs[0];
  const a = analyzeMove({ ...p, col: 0, rot: 0 });
  const T = p.goal === 'versus' ? 0 : p.target || 0;
  const u = T > 0 ? analyzeMove({ ...p, col: 0, rot: 0, target: 0 }) : null;
  const moves = a.moves.map((m) => {
    const q = { ...p, col: m.col, rot: m.rot, index: p.index || 0 };
    const uu = u ? { ...u, user: u.moves.find((x) => samePlacement(pair, x, m)) || null } : null;
    const { ex, longer } = gradedExplain(q, { ...a, user: m }, uu, false);
    return {
      col: m.col, rot: m.rot, grade: ex.grade, ok: ex.grade === 'excelente' || ex.grade === 'bien', longer,
    };
  });
  return {
    best: { col: a.best.col, rot: a.best.rot },
    bestChain: a.best.chainResult.chain,
    moves,
  };
}

function runAnalyze(p0) {
  const p = { ...p0, ...ANALYSIS, budgetMs: undefined };
  const a = analyzeMove(p);
  const pair = p.pairs[0];
  const { ex, longer } = gradedExplain(p, a);
  return {
    ...ex,
    longer,
    index: p.index,
    userValue: a.user ? a.user.value : null,
    bestValue: a.best.value,
    bestChain: a.best.chainResult.chain,
    potentialBefore: a.before.chain,
    potentialAfter: a.user ? a.user.features.potentialChain : 0,
    top: a.moves.slice(0, 3).map((m) => summarizeMove(pair, m)),
    ms: a.ms,
  };
}

export async function handle(type, p, ctx = {}) {
  switch (type) {
    case 'hint': {
      const a = analyzeMove({
        board: p.board, pairs: p.pairs, col: 0, rot: 0, ...ANALYSIS, goal: p.goal, target: p.target,
      });
      const allowed = p.allowed ? allowedFrom(p.allowed) : null;
      return {
        best: summarizeMove(p.pairs[0], a.best),
        reason: gateHintReason(hintReason(p.pairs[0], { ...a, beforeBoard: p.board }), allowed),
        principle: principleView(hintPrinciple(p.board, p.pairs[0], a), allowed),
        // the replay of a hint is about a chain: before he has met chains there is nothing to replay
        plan: allowed && !allowed.has('chain') ? null : planFor({
          board: p.board, pairs: p.pairs, best: a.best, before: a.before,
        }),
        top: a.moves.slice(0, 3).map((m) => summarizeMove(p.pairs[0], m)),
        ms: a.ms,
        token: p.token,
      };
    }
    case 'cpuMove': {
      // Versus CPU: payload {level, rival?, rung?, board, pairs, own, opp, seed, index, side, budgetMs}.
      const m = chooseMove({
        level: p.level, rival: p.rival, rung: p.rung, board: p.board, pairs: p.pairs, own: p.own, opp: p.opp, budgetMs: p.budgetMs, rng: decisionRng(p.seed, p.index, p.side ?? 2),
      });
      return { ...m, token: p.token };
    }
    case 'vision': {
      const det = detectChains(p.board);
      return { det, caption: visionCaption(det, p.board, p.allowed ? allowedFrom(p.allowed) : null), token: p.token };
    }
    case 'analyzeMove':
      return { ...runAnalyze(p), token: p.token };
    case 'rankMoves':
      return { ...rankMoves(p), token: p.token };
    case 'analyzeGame': {
      const out = [];
      for (let i = 0; i < p.moves.length; i++) {
        if (ctx.cancelled && ctx.cancelled()) return { cancelled: true, results: out };
        out.push(runAnalyze({ goal: p.goal, target: p.target, allowed: p.allowed, ...p.moves[i], index: i }));
        if (ctx.progress) ctx.progress(i + 1, p.moves.length);
        await tick();
      }
      return { results: out };
    }
    case 'genPuzzle': {
      // Search seeds in small slices so a main-thread fallback stays responsive.
      const lv = LEVELS.find((l) => l.id === p.level) || LEVELS[0];
      const t0 = Date.now();
      let seed = p.seed ?? Math.floor(Math.random() * 1e9);
      while (Date.now() - t0 < (p.budgetMs ?? 4000)) {
        if (ctx.cancelled && ctx.cancelled()) return { cancelled: true };
        const puzzle = puzzleFromSeed(seed, { min: lv.min, max: lv.max });
        if (puzzle) return { puzzle: { ...puzzle, ms: Date.now() - t0 } };
        seed = (seed + 1) >>> 0;
        await tick();
      }
      return { puzzle: null };
    }
    default:
      throw new Error(`unknown request ${type}`);
  }
}
