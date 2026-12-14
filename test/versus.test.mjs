import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBoard, createGame, createFixedSequence, idx, W, GARBAGE, nuisanceFrom,
} from '../public/src/core/index.js';
import { bestMoves } from '../public/src/ai/search.js';
import { killProbability } from '../public/src/ai/evaluate.js';
import { Match, playMatch, cpuController } from '../public/src/versus/match.js';
import { LEVELS, chooseMove } from '../public/src/versus/cpu.js';

const B = (rows) => parseBoard(rows);
const stones = (b) => [...b].filter((v) => v === GARBAGE).length;

// A ready 2-chain (colours 4 and 5 on the right, trigger pair 4/5) next to a 3-chain staircase that
// the next pair (colour 1) fires. Used for the firing-decision tests.
function twoAndStairs() {
  const b = B(['.23...', '.23...', '123...', '1123..']);
  [4, 4].forEach((v, y) => { b[y * W + 4] = v; });
  [5, 5, 5, 4].forEach((v, y) => { b[y * W + 5] = v; });
  return b;
}
const PAIRS = [{ axis: 4, child: 5 }, { axis: 1, child: 2 }, { axis: 4, child: 4 }];
const search = (vs, depth = 3, pairs = PAIRS) => bestMoves(twoAndStairs(), pairs, {
  goal: 'versus', depth, beam: 16, vs,
});
const bestFire = (r) => r.moves.find((m) => m.chainResult.chain >= 2);
const bestHold = (r) => r.moves.find((m) => m.chainResult.chain === 0);

test('core: what a chain does not offset still lands right after the chain (Tsu)', () => {
  // 13 pending, a 2-chain attacks with 5: offset leaves 8 and those 8 drop on the same placement
  const m = new Match({ seed: 5 });
  m.you.board = twoAndStairs();
  m.you.piece = { ...m.you.piece, a: 4, c: 5 };
  m.you.receiveGarbage(13);
  const r = m.place('you', 3, 1);
  assert.equal(r.chainResult.chain, 2);
  assert.equal(r.attack, 0);
  assert.equal(r.garbageDrop.dropped, 8);
  assert.equal(m.you.pendingGarbage, 0);
  assert.equal(m.cpu.pendingGarbage, 0);
  assert.equal(stones(m.you.board), 8);
  // fully offset: nothing lands
  const n = new Match({ seed: 5 });
  n.you.board = twoAndStairs();
  n.you.piece = { ...n.you.piece, a: 4, c: 5 };
  n.you.receiveGarbage(5);
  assert.equal(n.place('you', 3, 1).garbageDrop, null);
});

test('core: placeAt puts the piece where the AI placement says, even next to tall columns', () => {
  const g = createGame({ seed: 4, sequence: createFixedSequence([{ axis: 2, child: 3 }]) });
  g.placeAt(5, 2);
  const r = g.lock();
  assert.equal(r.pieceTo.x, 5);
  assert.equal(g.board[idx(5, 0)], 3); // child below (rot 2)
  assert.equal(g.board[idx(5, 1)], 2);
  // a tall column on the spawn row: falls back to the landing spot instead of overwriting
  const h = createGame({ seed: 4, sequence: createFixedSequence([{ axis: 2, child: 3 }]) });
  for (let y = 0; y < 12; y++) h.board[idx(0, y)] = 1 + (y % 3 === 0 ? 3 : 0) + (y % 2);
  h.board[idx(0, 11)] = 1;
  h.board[idx(0, 10)] = 2;
  const before = stones(h.board);
  h.placeAt(1, 1);
  const r2 = h.lock();
  assert.equal(r2.pieceTo.x, 1);
  assert.equal(h.board[idx(1, 0)], 2);
  assert.equal(h.board[idx(2, 0)], 3);
  assert.equal(stones(h.board), before);
});

test('match: both sides get the same pair sequence, each at its own index', () => {
  const m = new Match({ seed: 31337 });
  for (let i = 0; i < 40; i++) assert.deepEqual(m.you.sequence.pairAt(i), m.cpu.sequence.pairAt(i));
  m.place('you', 0, 0);
  m.place('you', 1, 0);
  assert.equal(m.you.pieceIndex, 2);
  assert.equal(m.cpu.pieceIndex, 0);
  assert.deepEqual(m.view('cpu').pairs[0], m.you.sequence.pairAt(0));
  assert.deepEqual(m.view('you').pairs[0], m.you.sequence.pairAt(2));
});

test('match: attack offsets the attacker queue first, the rest goes to the other queue', () => {
  const m = new Match({ seed: 5 });
  m.you.board = twoAndStairs();
  m.you.piece = { ...m.you.piece, a: 4, c: 5 };
  m.you.receiveGarbage(3);
  const r = m.place('you', 3, 1); // the 2-chain: 360 points = 5 stones
  assert.equal(r.chainResult.chain, 2);
  assert.equal(r.score, 360);
  assert.equal(nuisanceFrom(360, 0).nuisance, 5);
  assert.equal(m.you.pendingGarbage, 0); // 3 offset
  assert.equal(r.attack, 2); // 5 - 3 sent
  assert.equal(m.cpu.pendingGarbage, 2);
  assert.equal(m.you.carry, 10);
  assert.equal(r.garbageDrop, null);

  // nothing queued against us: everything goes across, and an all clear adds 30
  const n = new Match({ seed: 5 });
  n.you.board = twoAndStairs();
  n.you.piece = { ...n.you.piece, a: 4, c: 5 };
  n.you.allClearPending = true;
  const r2 = n.place('you', 3, 1);
  assert.equal(r2.attack, 35);
  assert.equal(n.cpu.pendingGarbage, 35);
  assert.equal(n.you.allClearPending, false);
});

test('match: stones sent by the CPU land on you after your next placement resolves', () => {
  const m = new Match({ seed: 9 });
  m.cpu.board = twoAndStairs();
  m.cpu.piece = { ...m.cpu.piece, a: 4, c: 5 };
  m.place('you', 0, 0); // you place first
  assert.equal(stones(m.you.board), 0);
  const r = m.place('cpu', 3, 1); // the CPU fires 5 stones
  assert.equal(r.attack, 5);
  assert.equal(m.pending('you'), 5);
  assert.equal(stones(m.you.board), 0); // not instantly
  const r2 = m.place('you', 1, 0); // your next placement resolves: they land
  assert.equal(r2.garbageDrop.dropped, 5);
  assert.equal(stones(m.you.board), 5);
  assert.equal(m.pending('you'), 0);
  assert.equal(m.received.you, 5);
});

test('match: leftovers after a chain land too, max 30 per placement', () => {
  const m = new Match({ seed: 12 });
  m.you.board = twoAndStairs();
  m.you.piece = { ...m.you.piece, a: 4, c: 5 };
  m.you.receiveGarbage(40);
  const r = m.place('you', 3, 1); // 5 offset, 35 left: 30 land now (max per drop), 5 stay queued
  assert.equal(r.garbageDrop.dropped, 30);
  assert.equal(m.pending('you'), 5);
  assert.equal(m.received.you, 30);
});

test('match: whoever fills column 3 loses, and the other one wins', () => {
  const m = new Match({ seed: 2 });
  for (let y = 0; y < 11; y++) m.cpu.board[idx(2, y)] = 1 + (y % 2);
  m.cpu.receiveGarbage(6); // one full row lands: column 3 reaches the death row
  const r = m.place('cpu', 5, 0);
  assert.equal(r.over, true);
  assert.equal(m.winner, 'you');
});

test('firing decision (a): a lot of garbage on the way and a chain ready: fire it', () => {
  // the staircase trigger (colour 1) is in hand; stones land after every placement unless the chain cancels them
  const stairs = B(['.23...', '.23...', '123...', '1123..']);
  const now = [{ axis: 1, child: 4 }, { axis: 4, child: 5 }, { axis: 5, child: 5 }];
  const run = (inc) => bestMoves(stairs, now, { goal: 'versus', depth: 3, beam: 16, vs: { inc, oppH3: 4 } });
  const gap = (r) => r.best.value - bestHold(r).value;
  const calm = run(0);
  const threatened = run(24);
  assert.ok(threatened.best.chainResult.chain >= 3, 'stones incoming: fires the 3-chain');
  assert.ok(gap(threatened) > gap(calm) + 40, 'the incoming stones make firing worth much more');
});

test('firing decision (b): nothing incoming, a small chain ready and a bigger one building: keep building', () => {
  const r = search({ inc: 0, oppH3: 4, oppPending: 0 });
  assert.ok(bestFire(r), 'the small chain is available');
  assert.equal(r.best.chainResult.chain, 0);
  // the held line is the 3-chain staircase going off next turn
  assert.ok(r.best.value > bestFire(r).value + 20);
  // the same call from the CPU controller at level 3
  const mv = chooseMove({
    level: 3,
    board: twoAndStairs(),
    pairs: PAIRS,
    own: { pending: 0 },
    opp: { board: new Uint8Array(84), pending: 0 },
    rng: { next: () => 0.99, int: () => 0 }, // level 3 slips now and then; this call must be the considered move
  });
  assert.equal(mv.chain, 0);
  assert.equal(mv.kind, 'build');
});

test('firing decision (c): opponent one row from death: a small attack is preferred', () => {
  const gap = (h3) => {
    const r = search({ inc: 0, oppH3: h3 }, 2);
    return bestFire(r).value - bestHold(r).value;
  };
  assert.equal(killProbability(5, 11) > 0.8, true); // 5 stones on a column with one cell left
  assert.equal(killProbability(5, 4), 0);
  assert.ok(gap(11) > gap(10) + 100, `gap at 11 (${gap(11)}) should dwarf the gap at 10 (${gap(10)})`);
  const near = search({ inc: 0, oppH3: 11 }, 2);
  assert.equal(near.best.chainResult.chain, 2);
});

test('levels: 4 levels with the specified depth and pace', () => {
  assert.deepEqual(LEVELS.map((l) => l.depth), [1, 2, 3, 3]);
  assert.deepEqual(LEVELS.map((l) => l.delay), [2500, 1500, 900, 500]);
  assert.ok(LEVELS[3].beam > LEVELS[2].beam);
  assert.equal(LEVELS[2].beam, 16);
});

test('level 1 fires any chain of 2+ when it has one; level 2 waits for 4+ unless stones are coming', () => {
  const b = twoAndStairs();
  const opp = { board: new Uint8Array(84), pending: 0 };
  const rng = { next: () => 0.99, int: () => 0 }; // never a mistake
  const l1 = chooseMove({ level: 1, board: b, pairs: PAIRS, own: {}, opp, rng });
  assert.equal(l1.kind, 'fire');
  assert.ok(l1.chain >= 2);
  const l2 = chooseMove({ level: 2, board: b, pairs: PAIRS, own: { pending: 0 }, opp, rng });
  assert.notEqual(l2.kind, 'fire');
  const l2t = chooseMove({ level: 2, board: b, pairs: PAIRS, own: { pending: 12 }, opp, rng });
  assert.equal(l2t.kind, 'fire');
});

test('headless AI vs AI with the same seed is deterministic', () => {
  const run = () => {
    const seed = 777;
    const r = playMatch({
      seed, a: cpuController(3, seed), b: cpuController(2, seed), maxPieces: 60,
    });
    return { winner: r.winner, pieces: r.pieces, sent: r.sent, log: r.match.log, a: Array.from(r.match.you.board), b: Array.from(r.match.cpu.board) };
  };
  const one = run();
  const two = run();
  assert.deepEqual(one, two);
  assert.ok(one.pieces > 5);
});

test('level 3 beats level 1 in most of 6 headless matches', (t) => {
  let wins = 0;
  const lines = [];
  for (const seed of [101, 202, 303]) {
    for (const first of [true, false]) {
      const hi = cpuController(3, seed);
      const lo = cpuController(1, seed);
      const r = playMatch({
        seed, a: first ? hi : lo, b: first ? lo : hi, maxPieces: 100,
      });
      const hiSide = first ? 'you' : 'cpu';
      const won = r.winner === hiSide;
      if (won) wins++;
      lines.push(`seed ${seed} ${first ? 'L3 first' : 'L1 first'}: ${won ? 'L3' : 'L1'} wins after ${r.pieces} pieces (sent ${r.sent[hiSide]} vs ${r.sent[hiSide === 'you' ? 'cpu' : 'you']})`);
    }
  }
  t.diagnostic(`L3 won ${wins} of 6\n${lines.join('\n')}`);
  assert.ok(wins >= 4, `L3 won only ${wins} of 6`);
});
