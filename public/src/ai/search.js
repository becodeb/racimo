// Beam search over the current pair and the known next pairs.

import { fastPlacements as enumeratePlacements } from './fast.js';
import { evaluate } from './evaluate.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function summarize(r) {
  return { chain: r.chain, score: r.score, popped: r.popped, allClear: r.allClear };
}

/**
 * bestMoves(board, pairs, opts) -> {moves, best, depth, nodes, ms}
 * pairs: [current, next1, next2, ...] ({axis, child}); depth = min(opts.depth ?? 3, pairs.length).
 * opts: {goal: 'build'|'versus', beam: 16, depth: 3, budgetMs, diverse: true, target}
 *   target: the chain length the learner can read (build goal only): longer chains add almost nothing.
 *   diverse keeps the best state of every first placement in the beam so every first move
 *   has a value reached at the same depth (needed to compare the player's move to the best).
 * Each move: {col, rot, value, immediate (value of the board right after it), board,
 *   chainResult: {chain, score, popped, allClear}, features (of that board), line: [{col, rot}]}.
 * Sorted best first; moves that lead to death have value -Infinity.
 */
export function bestMoves(board, pairs, opts = {}) {
  const t0 = now();
  const goal = opts.goal || 'build';
  const beam = opts.beam ?? 16;
  const depth = Math.max(1, Math.min(opts.depth ?? 3, pairs.length));
  const budget = opts.budgetMs ?? Infinity;
  const diverse = opts.diverse !== false;
  const target = goal === 'versus' ? 0 : opts.target || 0; // learner's target chain length (see evaluate.js)
  const vs0 = goal === 'versus' ? opts.vs || null : null; // garbage-race state, see evaluate()
  let nodes = 0;

  const first = enumeratePlacements(board, pairs[0]).map((p) => {
    const ev = evaluate(p.board, {
      goal, move: p.chainResult, vs: vs0, leaf: depth === 1, target,
    });
    nodes++;
    return {
      col: p.col,
      rot: p.rot,
      board: p.board,
      chainResult: summarize(p.chainResult),
      features: ev.features,
      immediate: ev.score,
      value: ev.score,
      reached: 1,
      line: [{ col: p.col, rot: p.rot }],
    };
  });
  let states = first.map((m, fi) => {
    const ev = evaluate(m.board, {
      goal, move: m.chainResult, quick: depth > 1, vs: vs0, leaf: depth === 1, target,
    });
    nodes++;
    return {
      fi, board: m.board, acc: ev.moveValue, value: ev.score, line: m.line, dead: ev.score === -Infinity, vs: ev.next,
    };
  });

  for (let d = 1; d < depth; d++) {
    if (now() - t0 > budget) break;
    const alive = states.filter((s) => !s.dead).sort((a, b) => b.value - a.value);
    if (alive.length === 0) break;
    const chosen = new Set(alive.slice(0, beam));
    if (diverse) {
      const byFirst = new Set();
      for (const s of alive) if (!byFirst.has(s.fi)) { byFirst.add(s.fi); chosen.add(s); }
    }
    const leaf = d === depth - 1;
    const next = [];
    const bestAt = new Map();
    let timedOut = false;
    for (const s of chosen) {
      if (now() - t0 > budget) { timedOut = true; break; }
      for (const p of enumeratePlacements(s.board, pairs[d])) {
        const ev = evaluate(p.board, {
          goal, move: p.chainResult, quick: !leaf, vs: s.vs, leaf, target,
        });
        nodes++;
        const total = s.acc + ev.score;
        const st = {
          fi: s.fi, board: p.board, acc: s.acc + ev.moveValue, value: total, line: [...s.line, { col: p.col, rot: p.rot }], dead: ev.score === -Infinity, vs: ev.next,
        };
        next.push(st);
        const cur = bestAt.get(s.fi);
        if (!cur || total > cur.value) bestAt.set(s.fi, st);
      }
    }
    if (timedOut && next.length === 0) break;
    for (const [fi, st] of bestAt) {
      const m = first[fi];
      m.value = st.value;
      m.reached = d + 1;
      m.line = st.line;
    }
    states = next.length ? next : states;
    if (timedOut) break;
  }

  // Moves that were never expanded deeper are capped so they cannot outrank deeper-evaluated ones.
  const maxReached = Math.max(...first.map((m) => m.reached));
  const deepVals = first.filter((m) => m.reached === maxReached && m.value > -Infinity).map((m) => m.value);
  const floor = deepVals.length ? Math.min(...deepVals) : -Infinity;
  for (const m of first) {
    if (m.reached < maxReached && m.value > floor) m.value = floor - 0.01;
  }
  first.sort((a, b) => (b.value - a.value) || (b.immediate - a.immediate));
  return { moves: first, best: first[0], depth: maxReached, nodes, ms: now() - t0 };
}
