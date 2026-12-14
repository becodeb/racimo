// Request handlers shared by the worker and the main-thread fallback.
// handle(type, payload, ctx) -> Promise<result>. ctx: {progress(done, total), cancelled(): boolean}.

import { detectChains } from './chains.js';
import { analyzeMove } from './analysis.js';
import { explain, hintReason } from '../coach/explain.js';
import { describePlacement, visionCaption } from '../coach/text.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

function summarizeMove(pair, m) {
  return {
    col: m.col, rot: m.rot, value: m.value, line: m.line, chain: m.chainResult.chain, score: m.chainResult.score, text: describePlacement(pair, m.col, m.rot),
  };
}

function runAnalyze(p) {
  const a = analyzeMove(p);
  const pair = p.pairs[0];
  const ex = explain(p.board, pair, { col: p.col, rot: p.rot }, { col: a.best.col, rot: a.best.rot }, a);
  return {
    ...ex,
    index: p.index,
    userValue: a.user ? a.user.value : null,
    bestValue: a.best.value,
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
        board: p.board, pairs: p.pairs, col: 0, rot: 0, depth: p.depth ?? 3, beam: p.beam ?? 16, goal: p.goal, budgetMs: p.budgetMs,
      });
      return {
        best: summarizeMove(p.pairs[0], a.best),
        reason: hintReason(p.pairs[0], a),
        top: a.moves.slice(0, 3).map((m) => summarizeMove(p.pairs[0], m)),
        ms: a.ms,
        token: p.token,
      };
    }
    case 'vision': {
      const det = detectChains(p.board);
      return { det, caption: visionCaption(det, p.board), token: p.token };
    }
    case 'analyzeMove':
      return { ...runAnalyze({ depth: 2, ...p }), token: p.token };
    case 'analyzeGame': {
      const out = [];
      for (let i = 0; i < p.moves.length; i++) {
        if (ctx.cancelled && ctx.cancelled()) return { cancelled: true, results: out };
        out.push(runAnalyze({ depth: p.depth ?? 2, beam: p.beam ?? 12, goal: p.goal, ...p.moves[i], index: i }));
        if (ctx.progress) ctx.progress(i + 1, p.moves.length);
        await tick();
      }
      return { results: out };
    }
    default:
      throw new Error(`unknown request ${type}`);
  }
}
