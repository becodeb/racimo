// Headless versus match: two core Games with the same seed (same pair sequence, each at its own
// index), a garbage router between them and a winner. No DOM, no timers: the UI and the tests
// both drive it through place() / settle().
//
// Tsu garbage flow (all of it is in the core's lock(); the match only moves the stones across):
//   - a chain's attack first offsets the attacker's own pending stones, the rest goes to the other
//     player's pending queue (settle() below);
//   - what is still pending after the offset lands after every placement, chain or not (max 30 per landing);
//   - stones that arrive while a player is mid-chain wait in the queue until that chain is over.
// Turn-based order: the player places first, then the CPU, so what the CPU sends after your move
// lands on you after your next placement resolves.

import { Game } from '../core/game.js';
import { normalizeSeed, randomSeed } from '../core/rng.js';
import { chooseMove, decisionRng } from './cpu.js';

const OTHER = { you: 'cpu', cpu: 'you' };

export class Match {
  /** opts: seed, numColors (3|4), tempo ('turns'|'realtime'), speed (gravity for realtime), levels unused here. */
  constructor(opts = {}) {
    this.seed = normalizeSeed(opts.seed ?? randomSeed());
    this.numColors = opts.numColors ?? 4;
    this.tempo = opts.tempo ?? 'turns';
    const speed = this.tempo === 'turns' ? 'zen' : (opts.speed ?? 'slow');
    this.sides = {
      you: new Game({ seed: this.seed, numColors: this.numColors, speed, garbageSeed: this.seed ^ 0x51ed270b }),
      cpu: new Game({ seed: this.seed, numColors: this.numColors, speed: 'zen', garbageSeed: this.seed ^ 0x2545f491 }),
    };
    this.winner = null; // 'you' | 'cpu' | null
    this.received = { you: 0, cpu: 0 }; // stones that actually landed on each side
    this.log = []; // [{side, index, chain, attack, score}]
  }

  get you() { return this.sides.you; }
  get cpu() { return this.sides.cpu; }

  /** What a controller needs to decide for `side`. */
  view(side) {
    const own = this.sides[side];
    const opp = this.sides[OTHER[side]];
    return {
      side,
      index: own.pieceIndex,
      board: own.board,
      pairs: [own.pair, ...own.nextPairs(2)],
      own: { pending: own.pendingGarbage, carry: own.carry, allClearPending: own.allClearPending },
      opp: { board: opp.board, pending: opp.pendingGarbage },
    };
  }

  /** Route the result of `side`'s lock: send its attack across and decide the winner. */
  settle(side, r) {
    const foe = this.sides[OTHER[side]];
    if (r.attack > 0) foe.receiveGarbage(r.attack);
    if (r.garbageDrop) this.received[side] += r.garbageDrop.dropped;
    this.log.push({
      side, index: this.sides[side].pieceIndex, chain: r.chainResult.chain, attack: r.attack, score: r.score,
    });
    if (r.over && !this.winner) this.winner = OTHER[side];
    return r;
  }

  /** Place `side`'s current piece at (col, rot) and resolve it (used for the CPU and in tests). */
  place(side, col, rot) {
    const g = this.sides[side];
    g.placeAt(col, rot);
    return this.settle(side, g.lock());
  }

  /** Stones waiting to land on `side`. */
  pending(side) { return this.sides[side].pendingGarbage; }
}

/**
 * Controller for a CPU level (optionally a rival and the stage rung): view -> {col, rot}.
 * `budgetMs` only in the UI (it makes search time-dependent).
 */
export function cpuController(level, seed, budgetMs, { rival, rung } = {}) {
  return (view) => chooseMove({
    level,
    rival,
    rung,
    board: view.board,
    pairs: view.pairs,
    own: view.own,
    opp: view.opp,
    rng: decisionRng(seed, view.index, view.side === 'you' ? 1 : 2),
    budgetMs,
  });
}

/**
 * Play a whole match with two controllers (turn order: 'you' then 'cpu'), headless.
 * opts: seed, numColors, a, b (controllers), maxPieces (per side; undecided matches go to the side that
 * sent more stones, ties to nobody).
 * Returns {winner, pieces, sent: {you, cpu}, maxChain: {you, cpu}, match}.
 */
export function playMatch({
  seed, numColors = 4, a, b, maxPieces = 120,
}) {
  const m = new Match({ seed, numColors, tempo: 'turns' });
  const ctrl = { you: a, cpu: b };
  let turns = 0;
  while (!m.winner && turns < maxPieces) {
    for (const side of ['you', 'cpu']) {
      const mv = ctrl[side](m.view(side));
      m.place(side, mv.col, mv.rot);
      if (m.winner) break;
    }
    turns++;
  }
  let winner = m.winner;
  if (!winner) {
    const d = m.you.totalSent - m.cpu.totalSent;
    winner = d > 0 ? 'you' : d < 0 ? 'cpu' : 'draw';
  }
  return {
    winner,
    decided: !!m.winner,
    pieces: turns,
    sent: { you: m.you.totalSent, cpu: m.cpu.totalSent },
    maxChain: { you: m.you.maxChain, cpu: m.cpu.maxChain },
    match: m,
  };
}
