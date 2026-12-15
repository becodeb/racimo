// Board evaluator. Pure. All tunable numbers live in WEIGHTS.
// Units: roughly "points of chain value"; a held 5-chain is worth ~90, a lone stray ~ -3.

import {
  W, VISIBLE, GARBAGE, DEATH_X, DEATH_Y, idx, colHeight,
} from '../core/board.js';
import { detectChains } from './chains.js';
import { nuisanceFrom, ALL_CLEAR_BONUS } from '../core/score.js';
import { offset, MAX_DROP } from '../core/garbage.js';

export const WEIGHTS = {
  chainValue: [0, 0, 16, 36, 62, 96, 136, 184, 240, 304, 376, 456, 544, 640, 744],
  neededPenalty: 3, // per extra puyo needed to fire the potential chain beyond the first
  pair2: 2.5, // same-colour pair that is not poppable yet
  pair3: 6, // trio that is not poppable yet (one more puyo away)
  isolated: 3.5, // puyo with no same-colour neighbour
  bump: 2.2, // per unit of height step beyond 1 between neighbour columns
  valley: 1.2, // U shape: edge columns higher than the middle ones (capped at 2)
  garbage: 1.5, // per garbage cell
  danger3Start: 8, // column 3 height where the penalty starts
  danger3: 30, // per row above danger3Start on column 3
  dangerOther: 7, // per row above 10 on the other columns
  dangerAny: 18, // when any column is within 2 rows of the top
  fire: 0.92, // firing converts the chain into points at this share of holding value
  fireVersus: 1.0, // 'versus': firing converts the chain at this share of holding value (needs come on top)
  sendVal: 0.6, // 'versus': per stone that gets past the offset
  landCost: 5, // 'versus': per incoming stone that lands on our board
  buryCost: 1, // 'versus': share of our potential chain lost when a row or more of stones lands
  deathCost: 600, // 'versus': our column 3 filling up
  killBonus: 500, // 'versus': the opponent's column 3 filling up
  clearVal: 3, // 'versus': per stone of ours that a pop clears
  disruptMin: 5, // 'versus': only harass an opponent who is building at least this long a chain
  disruptShare: 0.6, // 'versus': share of the opponent's building chain a hit is worth
  leafShare: 0.7, // 'versus': incoming stones still queued at the end of the search count at this share
  waste1: 24, // popping a lone group of four with no chain
  wasteExtra: 6, // per puyo beyond four in a wasted pop
  allClear: 70,
  // Level-capped coaching (goal 'build' with ctx.target = T, the chain length the learner can read):
  overTarget: 0.4, // per link beyond T: a tiny tiebreak instead of the full chain value
  fireTarget: 1.3, // firing a ready chain of T or more beats holding it ("build T, fire, repeat")
  stairLink: 7, // a vertical 3-stack whose colour waits one row lower in the next column (stairs)
  sandwichLink: 3, // colour, other colour (already in a group), colour in one column (sandwich)
  foldBump: 0.7, // extra bump penalty when T <= 4: tall uneven folds are what he cannot read yet
};

export const DEFAULT_CTX = { goal: 'build', quick: false };

/**
 * Taught shapes the learner can read: a stair link is a vertical 3-stack (colour c, rows y..y+2) sitting on a
 * different colour, with a c next to the cell below it: when the lower colour pops, the stack drops one row
 * and touches that c. A sandwich link is c / d / c in one column where d already has a neighbour of its own.
 * Returns {stairs, sandwiches}.
 */
export function shapeLinks(b) {
  let stairs = 0;
  let sandwiches = 0;
  for (let x = 0; x < W; x++) {
    for (let y = 0; y + 2 < VISIBLE; y++) {
      const c = b[y * W + x];
      if (c === 0 || c === GARBAGE) continue;
      if (y >= 1 && b[(y + 1) * W + x] === c && b[(y + 2) * W + x] === c && (y + 3 >= VISIBLE || b[(y + 3) * W + x] !== c)) {
        const d = b[(y - 1) * W + x];
        if (d !== 0 && d !== c) {
          if ((x > 0 && b[(y - 1) * W + x - 1] === c) || (x < W - 1 && b[(y - 1) * W + x + 1] === c)) stairs++;
        }
      }
      const d = b[(y + 1) * W + x];
      if (d !== 0 && d !== c && d !== GARBAGE && b[(y + 2) * W + x] === c) {
        const side = (x > 0 && b[(y + 1) * W + x - 1] === d) || (x < W - 1 && b[(y + 1) * W + x + 1] === d)
          || (y + 3 < VISIBLE && b[(y + 3) * W + x] === d);
        if (side) sandwiches++;
      }
    }
  }
  return { stairs, sandwiches };
}

/** Probability that `stones` landing on a board whose column 3 has height `h3` fill it up (death). */
export function killProbability(stones, h3) {
  const margin = DEATH_Y + 1 - h3; // stones that must land in column 3 to die
  if (margin <= 0) return 1;
  const n = Math.min(30, stones);
  const rows = Math.floor(n / W);
  if (rows >= margin) return 1;
  if (rows === margin - 1) return (n % W) / W;
  return 0;
}

export const chainValue = (c) => {
  const t = WEIGHTS.chainValue;
  return c < t.length ? t[c] : t[t.length - 1] + (c - t.length + 1) * 110;
};

const seen = new Uint8Array(W * VISIBLE);
const stk = new Int16Array(W * VISIBLE);

/** Group census of the non-garbage puyos: pairs (size 2), trios (size 3), isolated, adjacent links. */
export function census(b) {
  seen.fill(0);
  let pairs = 0;
  let trios = 0;
  let isolated = 0;
  let connections = 0;
  for (let i = 0; i < W * VISIBLE; i++) {
    const c = b[i];
    if (c === 0 || c === GARBAGE || seen[i]) continue;
    let sp = 0;
    let n = 0;
    stk[sp++] = i;
    seen[i] = 1;
    while (sp > 0) {
      const j = stk[--sp];
      n++;
      const x = j % W;
      const y = (j / W) | 0;
      if (x > 0 && !seen[j - 1] && b[j - 1] === c) { seen[j - 1] = 1; stk[sp++] = j - 1; }
      if (x < W - 1 && !seen[j + 1] && b[j + 1] === c) { seen[j + 1] = 1; stk[sp++] = j + 1; }
      if (y > 0 && !seen[j - W] && b[j - W] === c) { seen[j - W] = 1; stk[sp++] = j - W; }
      if (y < VISIBLE - 1 && !seen[j + W] && b[j + W] === c) { seen[j + W] = 1; stk[sp++] = j + W; }
    }
    if (n === 1) isolated++;
    else if (n === 2) { pairs++; connections++; } else if (n === 3) { trios++; connections += 2; } else connections += n - 1;
  }
  return { pairs, trios, isolated, connections };
}

/**
 * evaluate(board, ctx) -> {score, boardValue, moveValue, features}
 * ctx: {goal: 'build' | 'versus', quick?: boolean, leaf?: boolean, vs?: {...}, move?: {chain, score, popped, allClear}}
 * `move` describes the placement that produced `board` (wasted pops, firing, all clear).
 * score === -Infinity when the board is dead.
 */
function landingCost(stones, h3, potential) {
  const w = WEIGHTS;
  const n = Math.min(MAX_DROP, stones);
  let cost = w.landCost * n;
  if (potential >= 2) cost += w.buryCost * chainValue(potential) * Math.min(1, n / W);
  cost += w.deathCost * killProbability(n, h3);
  return cost;
}

export function evaluate(board, ctx = DEFAULT_CTX) {
  const w = WEIGHTS;
  const versus = ctx.goal === 'versus';
  const T = !versus && ctx.target > 0 ? ctx.target : 0; // learner target chain length (0 = uncapped)
  const move = ctx.move || null;
  if (board[idx(DEATH_X, DEATH_Y)] !== 0) {
    return { score: -Infinity, boardValue: -Infinity, moveValue: 0, features: { death: true } };
  }
  const heights = [];
  let garbage = 0;
  for (let x = 0; x < W; x++) heights.push(colHeight(board, x));
  for (let i = 0; i < W * VISIBLE; i++) if (board[i] === GARBAGE) garbage++;
  const det = detectChains(board, { full: false, maxNeeded: ctx.quick ? 2 : 3, top: 1 });
  const best = det.best;
  const potentialChain = best ? best.chain : 0;
  const cs = census(board);

  let bump = 0;
  for (let x = 0; x < W - 1; x++) bump += Math.max(0, Math.abs(heights[x] - heights[x + 1]) - 1);
  const valley = Math.max(0, Math.min(2, (heights[0] + heights[5]) / 2 - (heights[2] + heights[3]) / 2));
  const maxHeight = Math.max(...heights);

  let bv = 0;
  const seenChain = T ? Math.min(potentialChain, T) : potentialChain;
  if (seenChain >= 2) bv += chainValue(seenChain) - w.neededPenalty * (best.needed - 1);
  if (T && potentialChain > T) bv += w.overTarget * (potentialChain - T);
  if (T >= 3) {
    const sh = shapeLinks(board);
    bv += w.stairLink * Math.min(2, sh.stairs) + w.sandwichLink * Math.min(2, sh.sandwiches);
  }
  bv += w.pair2 * cs.pairs + w.pair3 * cs.trios - w.isolated * cs.isolated;
  bv -= (T && T <= 4 ? w.bump + w.foldBump : w.bump) * bump;
  bv += w.valley * valley;
  bv -= w.garbage * garbage;
  const h3 = heights[DEATH_X];
  if (h3 > w.danger3Start) bv -= w.danger3 * (h3 - w.danger3Start);
  for (let x = 0; x < W; x++) if (x !== DEATH_X && heights[x] > 10) bv -= w.dangerOther * (heights[x] - 10);
  if (maxHeight >= 11) bv -= w.dangerAny;

  let mv = 0;
  let wasted = 0;
  if (move && move.chain > 0) {
    if (move.chain === 1) {
      wasted = move.popped;
      mv -= w.waste1 + w.wasteExtra * Math.max(0, move.popped - 4);
    } else if (T) {
      const shown = Math.min(move.chain, T);
      mv += (move.chain >= T ? w.fireTarget : w.fire) * chainValue(shown) + w.overTarget * Math.max(0, move.chain - T);
    } else {
      mv += (versus ? w.fireVersus : w.fire) * chainValue(move.chain);
    }
    if (move.allClear) mv += w.allClear;
  }

  // Versus: what the move does to the garbage race. `vs` is the state going in
  // ({inc, carry, allClearPending} ours, {oppPending, oppH3, oppPotential, disrupt} theirs);
  // `next` is the state going out so a search can chain it along a line.
  let next = null;
  let sent = 0;
  const vs = versus ? ctx.vs : null;
  if (vs) {
    let inc = vs.inc || 0;
    let carry = vs.carry || 0;
    let acp = !!vs.allClearPending;
    if (move && move.chain > 0) {
      if (vs.boardGarbage > garbage) mv += w.clearVal * (vs.boardGarbage - garbage);
      const n = nuisanceFrom(move.score, carry);
      carry = n.carry;
      let attack = n.nuisance;
      if (acp) { attack += ALL_CLEAR_BONUS; acp = false; }
      if (move.allClear) acp = true;
      const o = offset(inc, attack);
      inc = o.pending;
      sent = o.send;
      if (sent > 0) {
        const total = sent + (vs.oppPending || 0);
        mv += w.sendVal * sent;
        mv += w.killBonus * killProbability(total, vs.oppH3 ?? 0);
        if (vs.oppPotential >= w.disruptMin && vs.disrupt) {
          mv += vs.disrupt * w.disruptShare * chainValue(vs.oppPotential) * Math.min(1, total / W);
        }
      }
    }
    if (inc > 0) {
      // Whatever the chain (if any) did not offset lands after this placement.
      mv -= landingCost(inc, heights[DEATH_X], potentialChain);
      inc = Math.max(0, inc - MAX_DROP);
    }
    if (ctx.leaf && inc > 0) mv -= w.leafShare * landingCost(inc, heights[DEATH_X], potentialChain);
    next = {
      ...vs, inc, carry, allClearPending: acp, boardGarbage: garbage,
    };
  }

  return {
    score: bv + mv,
    boardValue: bv,
    moveValue: mv,
    next,
    sent,
    features: {
      death: false,
      potentialChain,
      potentialScore: best ? best.score : 0,
      neededForTrigger: best ? best.needed : 0,
      triggerCol: best ? best.col : -1,
      triggerColor: best ? best.color : 0,
      connections: cs.connections,
      pairs: cs.pairs,
      trios: cs.trios,
      isolated: cs.isolated,
      heights,
      maxHeight,
      col3Height: h3,
      col3Danger: h3 >= w.danger3Start + 1,
      bumpiness: bump,
      valley,
      wastedPops: wasted,
      garbage,
      allClear: !!(move && move.allClear),
      firedChain: move ? move.chain : 0,
    },
  };
}
