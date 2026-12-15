// Request handlers shared by the worker and the main-thread fallback.
// handle(type, payload, ctx) -> Promise<result>. ctx: {progress(done, total), cancelled(): boolean}.

import { detectChains } from './chains.js';
import { analyzeMove } from './analysis.js';
import { explain, hintReason } from '../coach/explain.js';
import { hintPrinciple } from '../coach/principles.js';
import { describePlacement, visionCaption } from '../coach/text.js';
import { planFor } from '../coach/replay.js';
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

function runAnalyze(p0) {
  const p = { ...p0, ...ANALYSIS, budgetMs: undefined };
  const a = analyzeMove(p);
  const pair = p.pairs[0];
  const ex = explain(p.board, pair, { col: p.col, rot: p.rot }, { col: a.best.col, rot: a.best.rot }, a, { index: p.index });
  return {
    ...ex,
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
      return {
        best: summarizeMove(p.pairs[0], a.best),
        reason: hintReason(p.pairs[0], { ...a, beforeBoard: p.board }),
        principle: hintPrinciple(p.board, p.pairs[0], a),
        plan: planFor({
          board: p.board, pairs: p.pairs, best: a.best, before: a.before,
        }),
        top: a.moves.slice(0, 3).map((m) => summarizeMove(p.pairs[0], m)),
        ms: a.ms,
        token: p.token,
      };
    }
    case 'cpuMove': {
      // Versus CPU: payload {level, board, pairs, own, opp, seed, index, side, budgetMs}.
      const m = chooseMove({
        level: p.level, board: p.board, pairs: p.pairs, own: p.own, opp: p.opp, budgetMs: p.budgetMs, rng: decisionRng(p.seed, p.index, p.side ?? 2),
      });
      return { ...m, token: p.token };
    }
    case 'vision': {
      const det = detectChains(p.board);
      return { det, caption: visionCaption(det, p.board), token: p.token };
    }
    case 'analyzeMove':
      return { ...runAnalyze(p), token: p.token };
    case 'analyzeGame': {
      const out = [];
      for (let i = 0; i < p.moves.length; i++) {
        if (ctx.cancelled && ctx.cancelled()) return { cancelled: true, results: out };
        out.push(runAnalyze({ goal: p.goal, target: p.target, ...p.moves[i], index: i }));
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
