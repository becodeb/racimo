// Board evaluator. Pure. All tunable numbers live in WEIGHTS.
// Units: roughly "points of chain value"; a held 5-chain is worth ~90, a lone stray ~ -3.

import {
  W, VISIBLE, GARBAGE, DEATH_X, DEATH_Y, idx, colHeight,
} from '../core/board.js';
import { detectChains } from './chains.js';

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
  fireVersus: 1.4, // 'versus' goal values attacking more (placeholder for T06)
  waste1: 24, // popping a lone group of four with no chain
  wasteExtra: 6, // per puyo beyond four in a wasted pop
  allClear: 70,
};

export const DEFAULT_CTX = { goal: 'build', quick: false };

const chainValue = (c) => {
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
 * ctx: {goal: 'build' | 'versus', quick?: boolean, move?: {chain, score, popped, allClear}}
 * `move` describes the placement that produced `board` (wasted pops, firing, all clear).
 * score === -Infinity when the board is dead.
 */
export function evaluate(board, ctx = DEFAULT_CTX) {
  const w = WEIGHTS;
  const versus = ctx.goal === 'versus';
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
  if (potentialChain >= 2) bv += chainValue(potentialChain) - w.neededPenalty * (best.needed - 1);
  bv += w.pair2 * cs.pairs + w.pair3 * cs.trios - w.isolated * cs.isolated;
  bv -= w.bump * bump;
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
    } else {
      mv += (versus ? w.fireVersus : w.fire) * chainValue(move.chain);
    }
    if (move.allClear) mv += w.allClear;
  }

  return {
    score: bv + mv,
    boardValue: bv,
    moveValue: mv,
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
