// CPU opponent: levels, firing rules and the move chooser. Pure and synchronous, so the same
// code runs in the AI worker (the app), in the main-thread fallback and in headless tests.

import {
  colHeight, DEATH_X, GARBAGE, W, VISIBLE,
} from '../core/board.js';
import { mulberry32 } from '../core/rng.js';
import { nuisanceFrom } from '../core/score.js';
import { bestMoves } from '../ai/search.js';
import { detectChains } from '../ai/chains.js';
import { rivalInfo } from './rivals.js';

/**
 * Level table. `fire` describes the rule layer on top of the search:
 *   any:   fire the best chain of 2+ as soon as one is available
 *   min:   fire only chains of at least this size, or when stones are queued against us
 *   null:  no rule, the 'versus' evaluator decides (see evaluate.js)
 * `delay` is the real-time pace (ms between pieces). `slip` is how many of the best moves a mistake picks among (default 5).
 */
export const LEVELS = [
  {
    id: 1, name: 'Tranquila', blurb: 'Se equivoca seguido y dispara apenas puede.', depth: 1, beam: 6, goal: 'build', noise: 0.4, fire: { min: 2 }, disrupt: 0, delay: 2500,
  },
  {
    id: 2, name: 'Media', blurb: 'Arma de a poco y contesta cuando le tiran piedras.', depth: 2, beam: 10, goal: 'build', noise: 0.08, fire: { min: 4, threat: 6 }, disrupt: 0, delay: 1500,
  },
  {
    id: 3, name: 'Fuerte', blurb: 'Arma cadenas largas y dispara cuando lo necesita.', depth: 3, beam: 16, goal: 'versus', noise: 0.1, fire: null, disrupt: 0, delay: 900,
  },
  {
    id: 4, name: 'Experta', blurb: 'Como la Fuerte, y además te molesta mientras armás.', depth: 3, beam: 28, diverse: false, goal: 'versus', noise: 0, fire: null, disrupt: 0.4, delay: 500,
  },
];

export const levelInfo = (id) => LEVELS.find((l) => l.id === id) || LEVELS[0];

/**
 * The parameters of one CPU: a base level, optionally with a rival's style merged over it and its noise/pace for
 * the stage rung ('zen' | 'slow' | 'normal' | 'fast'; the default is the hardest, 'normal').
 */
export function resolveCpu({ level, rival, rung } = {}) {
  const L = levelInfo(level);
  const R = rival ? rivalInfo(rival) : null;
  if (!R) return L;
  return {
    ...L, ...R.style, ...(R.rungs[rung] || R.rungs.normal), name: R.name, blurb: R.blurb, rival: R.id,
  };
}

const maxHeight = (board) => {
  let h = 0;
  for (let x = 0; x < W; x++) h = Math.max(h, colHeight(board, x));
  return h;
};

/** How far a board leans to the stacking side: the two outer columns of that side against the three of the other. */
const lean = (board, side) => {
  const h = (x) => colHeight(board, x);
  const tall = side === 'right' ? h(W - 1) + h(W - 2) : h(0) + h(1);
  const low = side === 'right' ? h(0) + h(1) + h(2) : h(W - 1) + h(W - 2) + h(W - 3);
  return tall - (2 / 3) * low;
};

/** Stones a firing move would send (before offsetting what is already queued against us). */
const stonesOf = (m) => nuisanceFrom(m.chainResult.score, 0).nuisance;

/** Deterministic rng for one decision: the same match and move always gets the same noise. */
export const decisionRng = (seed, index, side = 0) => mulberry32(((seed >>> 0) * 2654435761 + index * 40503 + side * 977) >>> 0);

/** Garbage-race state for the search, from the controller's point of view. */
export function versusState(own, opp, disrupt, board) {
  let boardGarbage = 0;
  for (let i = 0; i < W * VISIBLE; i++) if (board[i] === GARBAGE) boardGarbage++;
  let oppPotential = 0;
  if (disrupt > 0 && opp.board) {
    const det = detectChains(opp.board, { full: false, maxNeeded: 2, top: 1 });
    oppPotential = det.best ? det.best.chain : 0;
  }
  return {
    inc: own.pending || 0,
    boardGarbage,
    carry: own.carry || 0,
    allClearPending: !!own.allClearPending,
    oppPending: opp.pending || 0,
    oppH3: opp.board ? colHeight(opp.board, DEATH_X) : 0,
    oppPotential,
    disrupt,
  };
}

/**
 * chooseMove({level, rival?, rung?, board, pairs, own, opp, rng, budgetMs}) -> {col, rot, kind, chain}
 *   pairs: [current, next1, next2]; own: {pending, carry, allClearPending}; opp: {board, pending}.
 *   kind: 'fire' | 'build' | 'mistake' (for tests and the UI's status line)
 */
export function chooseMove({
  level, rival, rung, board, pairs, own = {}, opp = {}, rng = Math, budgetMs,
}) {
  const L = resolveCpu({ level, rival, rung });
  const vs = L.goal === 'versus' ? versusState(own, opp, L.disrupt, board) : undefined;
  const res = bestMoves(board, pairs, {
    goal: L.goal, depth: L.depth, beam: L.beam, budgetMs, vs, diverse: L.diverse !== false, target: L.target,
  });
  const alive = res.moves.filter((m) => m.value > -Infinity);
  const pool = alive.length ? alive : res.moves;
  const done = (m, kind) => ({
    col: m.col, rot: m.rot, kind, chain: m.chainResult.chain, value: m.value,
  });

  // The firing rule: which chains this style would fire now (see the field list in rivals.js).
  let wanted = [];
  if (L.fire) {
    const fires = pool.filter((m) => m.chainResult.chain >= 2);
    const pending = own.pending || 0;
    const urgent = pending >= (L.fire.threat ?? Infinity)
      || (L.fire.counter && pending > 0)
      || (L.fire.high && maxHeight(board) >= L.fire.high);
    if (L.fire.match) {
      // mirror: answer stones with the chain that sends about as many back (never less than what lands on us, if it can)
      const enough = fires.filter((m) => stonesOf(m) >= pending);
      const near = (enough.length ? enough : fires).slice().sort((a, b) => Math.abs(stonesOf(a) - pending) - Math.abs(stonesOf(b) - pending)
        || (b.value - a.value));
      wanted = pending > 0 || urgent ? near.slice(0, 1) : [];
    } else {
      wanted = fires.filter((m) => m.chainResult.chain >= L.fire.min || (urgent && m.chainResult.chain >= 2));
      if (L.fire.small) wanted.sort((a, b) => (a.chainResult.chain - b.chainResult.chain) || (b.value - a.value));
      else wanted.sort((a, b) => (b.chainResult.score - a.chainResult.score) || (b.value - a.value));
    }
  }

  // A style that never fumbles a firing move (deep on the shot, loose everywhere else).
  if (L.fire && L.fire.sure && wanted.length) return done(wanted[0], 'fire');
  if (L.noise > 0 && rng.next() < L.noise) {
    const top = pool.slice(0, L.slip || 5);
    return done(top[rng.int(top.length)], 'mistake');
  }
  if (L.fire) {
    if (wanted.length) return done(wanted[0], 'fire');
    // Without a firing move the search value would still happily pop small groups: skip those.
    const calm = pool.filter((m) => m.chainResult.chain === 0);
    if (L.lean && calm.length) {
      const best = calm.slice(0, L.lean.look || 10).reduce((a, m) => (lean(m.board, L.lean.side) > lean(a.board, L.lean.side) ? m : a));
      return done(best, 'build');
    }
    const best = pool[0].chainResult.chain >= 1 ? (calm[0] || pool[0]) : pool[0];
    return done(best, 'build');
  }
  const m = pool[0];
  return done(m, m.chainResult.chain >= 2 ? 'fire' : 'build');
}
