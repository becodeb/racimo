import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBoard, formatBoard, newBoard, resolveChain, idx, mulberry32, createPairSequence, applyPlacement,
  DEATH_X, DEATH_Y, W,
} from '../public/src/core/index.js';
import { resolveTracked } from '../public/src/ai/tracked.js';
import { quickResolve } from '../public/src/ai/fast.js';
import { detectChains, stepMap } from '../public/src/ai/chains.js';
import { evaluate, WEIGHTS } from '../public/src/ai/evaluate.js';
import { bestMoves } from '../public/src/ai/search.js';
import { canonicalPlacement, samePlacement } from '../public/src/ai/util.js';

const B = (rows) => parseBoard(rows);

function randomBoard(rng) {
  const b = newBoard();
  for (let x = 0; x < W; x++) {
    const h = rng.int(10);
    for (let y = 0; y < h; y++) b[y * W + x] = rng.int(8) === 0 ? 6 : 1 + rng.int(3);
  }
  return b;
}

test('quickResolve and resolveTracked agree with core resolveChain on random boards', () => {
  const rng = mulberry32(99);
  for (let n = 0; n < 400; n++) {
    const b = randomBoard(rng);
    const ref = resolveChain(b);
    const q = b.slice();
    const qr = quickResolve(q);
    assert.equal(qr.chain, ref.chain);
    assert.equal(qr.score, ref.score);
    assert.equal(qr.popped, ref.popped);
    assert.deepEqual([...q], [...ref.board]);
    const tr = resolveTracked(b);
    assert.equal(tr.chain, ref.chain);
    assert.equal(tr.score, ref.score);
    assert.equal(tr.popped, ref.popped);
    assert.deepEqual([...tr.board], [...ref.board]);
    // every popped puyo got exactly one step; garbage cleared is tracked too
    const marked = tr.stepOf.reduce((s, v) => s + (v > 0 ? 1 : 0), 0);
    assert.equal(marked, ref.popped + ref.garbageCleared);
  }
});

test('tracked resolve: step map on a hand-verified 3-chain, garbage counts for its step', () => {
  const b = B(['...1..', '...21.', '...22.', '...331', '..2312']);
  const tr = resolveTracked(b);
  assert.equal(tr.chain, 0); // nothing pops until the trigger arrives
  const withTrigger = b.slice();
  withTrigger[idx(2, 1)] = 3;
  const t = resolveTracked(withTrigger);
  assert.equal(t.chain, 3);
  const at = (x, y) => t.stepOf[idx(x, y)];
  assert.deepEqual([at(2, 1), at(3, 1), at(4, 1), at(3, 0)], [1, 1, 1, 1]);
  assert.deepEqual([at(2, 0), at(3, 2), at(3, 3), at(4, 2)], [2, 2, 2, 2]);
  assert.deepEqual([at(3, 4), at(4, 0), at(4, 3), at(5, 1)], [3, 3, 3, 3]);
  assert.equal(at(5, 0), 0);
  const g = resolveTracked(B(['G1111.']));
  assert.equal(g.stepOf[idx(0, 0)], 1);
});

test('detectChains: 2-chain', () => {
  const b = B(['......', '....2.', '..3.13', '..2213', '331213']);
  const d = detectChains(b);
  assert.equal(d.chain, 2);
  assert.deepEqual([d.best.col, d.best.color, d.best.needed], [3, 1, 1]);
  assert.equal(d.trigger, idx(3, 2));
  const steps = new Set(stepMap(d).values());
  assert.deepEqual([...steps].sort(), [1, 2]);
  assert.equal(resolveChain(d.boardWithTrigger).chain, 2);
});

test('detectChains: hand-verified 3-chain, trigger column, colour and step map', () => {
  const b = B(['...1..', '...21.', '...22.', '...331', '..2312']);
  const d = detectChains(b);
  assert.equal(d.chain, 3);
  assert.deepEqual([d.best.col, d.best.color, d.best.needed], [2, 3, 1]);
  assert.equal(d.trigger, idx(2, 1));
  const m = stepMap(d);
  assert.equal(m.get(idx(3, 1)), 1);
  assert.equal(m.get(idx(4, 3)), 3);
  assert.equal(m.has(idx(2, 1)), false); // the trigger itself is not an original cell
  assert.ok(d.top.length >= 1 && d.top[0] === d.best);
});

test('detectChains: staircase 4-chain that needs two puyos', () => {
  const b = B(['41....', '43....', '43....', '14....', '343...', '1141..', '4431..']);
  const d = detectChains(b);
  assert.equal(d.chain, 4);
  assert.deepEqual([d.best.col, d.best.color, d.best.needed], [2, 4, 2]);
  assert.equal(d.best.added.length, 2);
  assert.equal(resolveChain(d.boardWithTrigger).chain, 4);
  assert.equal(Math.max(...stepMap(d).values()), 4);
});

test('detectChains: interleaved (sandwich-like) columns still resolve to the reported chain', () => {
  const b = B(['.2.2..', '.1.1..', '.3.3..', '.3233.', '.1112.']);
  const d = detectChains(b);
  assert.ok(d.chain >= 3);
  assert.equal(resolveChain(d.boardWithTrigger).chain, d.chain);
});

test('detectChains: nothing to find on an empty board and no illegal death-cell drops', () => {
  assert.equal(detectChains(newBoard()).best, null);
  // column 3 at height 10: a trigger that would need to sit in the death cell must be skipped
  const b = newBoard();
  for (let y = 0; y < 10; y++) b[y * W + DEATH_X] = y % 2 ? 2 : 1;
  for (const o of detectChains(b).top) assert.ok(o.col !== DEATH_X || o.trigger + o.needed * W <= idx(DEATH_X, DEATH_Y));
});

test('evaluate: death is -Infinity, features present', () => {
  const dead = newBoard();
  dead[idx(DEATH_X, DEATH_Y)] = 1;
  assert.equal(evaluate(dead).score, -Infinity);
  const ev = evaluate(B(['...1..', '...21.', '...22.', '...331', '..2312']));
  assert.equal(ev.features.potentialChain, 3);
  for (const k of ['potentialScore', 'neededForTrigger', 'connections', 'isolated', 'heights', 'col3Danger', 'bumpiness', 'wastedPops', 'garbage', 'allClear']) {
    assert.ok(k in ev.features, k);
  }
  assert.ok(typeof WEIGHTS.fire === 'number');
});

function deadliestBoard() {
  const b = newBoard();
  const cols = [[1, 2, 3, 4], [2, 1, 4, 3]];
  for (let y = 0; y < 11; y++) b[y * W + DEATH_X] = 1 + ((y + (y >> 1)) % 4);
  for (let x of [0, 1, 3, 4, 5]) b[x] = cols[x % 2][x % 4];
  return b;
}

test('bestMoves never kills when a safe placement exists', () => {
  const b = deadliestBoard();
  const r = bestMoves(b, [{ axis: 3, child: 4 }, { axis: 1, child: 2 }, { axis: 3, child: 3 }]);
  assert.ok(r.best.value > -Infinity);
  assert.notEqual(r.best.col, DEATH_X);
  const killers = r.moves.filter((m) => m.value === -Infinity);
  assert.ok(killers.length > 0);
  for (const m of killers) assert.ok([m.col, m.rot === 1 ? m.col + 1 : m.rot === 3 ? m.col - 1 : m.col].includes(DEATH_X));
});

test('bestMoves handles same-colour pairs (11 placements) and the shallow mode', () => {
  const r = bestMoves(newBoard(), [{ axis: 2, child: 2 }, { axis: 1, child: 3 }, { axis: 4, child: 4 }]);
  assert.equal(r.moves.length, 11);
  const r2 = bestMoves(newBoard(), [{ axis: 1, child: 2 }, { axis: 3, child: 3 }], { depth: 2, beam: 6 });
  assert.equal(r2.moves.length, 22);
  assert.equal(r2.depth, 2);
});

test('bestMoves prefers building over a wasted pop of a lone group', () => {
  const b = B(['......', '1.....', '1.....', '1.....', '2323..']);
  const pairs = [{ axis: 1, child: 2 }, { axis: 3, child: 2 }, { axis: 1, child: 3 }];
  const r = bestMoves(b, pairs);
  assert.equal(r.best.chainResult.chain, 0);
  const pop = r.moves.find((m) => m.chainResult.chain === 1);
  assert.ok(pop, 'a wasteful pop exists among the options');
  assert.ok(pop.value < r.best.value);
  assert.ok(pop.features.wastedPops >= 4);
});

test('bestMoves with a ready 3-chain and the trigger colour in hand: build goal and versus goal both fire it', () => {
  // Documented behaviour: the ready chain is worth more fired than held once no better build exists;
  // 'versus' with stones queued against us values the attack even more (the margin over the best
  // non-firing move is larger). The detailed firing decisions are tested in test/versus.test.mjs.
  const b = B(['...1..', '...21.', '...22.', '...331', '..2312']);
  const pairs = [{ axis: 3, child: 1 }, { axis: 2, child: 4 }, { axis: 4, child: 4 }];
  const build = bestMoves(b, pairs, { goal: 'build' });
  const versus = bestMoves(b, pairs, { goal: 'versus', vs: { inc: 12, oppH3: 4 } });
  assert.equal(build.best.chainResult.chain, 3);
  assert.equal(versus.best.chainResult.chain, 3);
  const gap = (r) => r.best.value - r.moves.find((m) => m.chainResult.chain === 0).value;
  assert.ok(gap(versus) > gap(build));
});

test('placement helpers', () => {
  const same = { axis: 2, child: 2 };
  assert.deepEqual(canonicalPlacement(same, 3, 2), { col: 3, rot: 0 });
  assert.deepEqual(canonicalPlacement(same, 3, 3), { col: 2, rot: 1 });
  assert.ok(samePlacement(same, { col: 3, rot: 3 }, { col: 2, rot: 1 }));
  assert.ok(!samePlacement({ axis: 1, child: 2 }, { col: 3, rot: 2 }, { col: 3, rot: 0 }));
});

test('self-play (build goal, depth 3, beam 16): survives 60 pieces and builds a big chain', () => {
  const out = [];
  let calls = 0;
  let ms = 0;
  for (const seed of [1, 2, 3]) {
    const seq = createPairSequence(seed, 4);
    let b = newBoard();
    let maxPot = 0;
    for (let i = 0; i < 60; i++) {
      const pairs = [seq.pairAt(i), seq.pairAt(i + 1), seq.pairAt(i + 2)];
      const r = bestMoves(b, pairs, { depth: 3, beam: 16 });
      calls++;
      ms += r.ms;
      assert.ok(r.best.value > -Infinity, `seed ${seed} piece ${i} has no safe move`);
      b = applyPlacement(b, pairs[0], r.best.col, r.best.rot).board;
      assert.equal(b[idx(DEATH_X, DEATH_Y)], 0, `seed ${seed} died at piece ${i}`);
      maxPot = Math.max(maxPot, detectChains(b, { full: false }).chain);
    }
    out.push(maxPot);
    assert.ok(maxPot >= 6, `seed ${seed} max potential chain ${maxPot}`);
  }
  console.log(`# self-play max potential chains per seed: ${out.join(', ')}; avg bestMoves ${(ms / calls).toFixed(1)} ms`);
  assert.ok(ms / calls < 500);
});

test('performance: bestMoves depth 3 beam 16 on a mid-game board', () => {
  const seq = createPairSequence(5, 4);
  let b = newBoard();
  for (let i = 0; i < 14; i++) {
    const pairs = [seq.pairAt(i), seq.pairAt(i + 1), seq.pairAt(i + 2)];
    b = applyPlacement(b, pairs[0], bestMoves(b, pairs, { depth: 2, beam: 6 }).best.col, bestMoves(b, pairs, { depth: 2, beam: 6 }).best.rot).board;
  }
  const pairs = [seq.pairAt(14), seq.pairAt(15), seq.pairAt(16)];
  const times = [];
  for (let k = 0; k < 8; k++) times.push(bestMoves(b, pairs, { depth: 3, beam: 16 }).ms);
  const avg = times.reduce((s, v) => s + v, 0) / times.length;
  console.log(`# bestMoves depth 3 beam 16: avg ${avg.toFixed(1)} ms (board: ${formatBoard(b, 5).join('/')})`);
  assert.ok(avg < 400);
  const quick = bestMoves(b, pairs.slice(0, 2), { depth: 2, beam: 8 }).ms;
  console.log(`# bestMoves depth 2 beam 8: ${quick.toFixed(1)} ms`);
});
