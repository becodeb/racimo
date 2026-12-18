import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBoard, resolveChain } from '../public/src/core/board.js';
import { applyPlacement, legalPlacements } from '../public/src/core/piece.js';
import { CHAIN_BANK } from '../public/src/coach/chainbank.js';
import {
  FIND, chainPositions, readChain, judgeTap, numbered, orderFrame, fallFrames, firesAll, buildSet, allowedPositions, maxChainAt,
} from '../public/src/coach/findchain.js';
import { compose, FINDCHAIN_FROM_STAGE, STEP_LABEL } from '../public/src/path/session.js';
import { stageById } from '../public/src/path/stages.js';
import { createStore } from '../public/src/progress/store.js';

const positions = chainPositions();

test('the bank has all three lengths and the stage gate keeps a chain of 4 for later', () => {
  for (const n of [2, 3, 4]) assert.ok(positions.filter((p) => p.n === n).length >= 8, `enough chains of ${n}`);
  assert.equal(new Set(positions.map((p) => `${p.board.join('')}|${p.pairs[0].axis}${p.pairs[0].child}`)).size, positions.length, 'no position twice');
  assert.equal(maxChainAt(2), 3);
  assert.equal(maxChainAt(3), 3);
  assert.equal(maxChainAt(4), 4);
  assert.ok(allowedPositions(2).every((p) => p.n <= 3) && allowedPositions(2).length > 0);
  assert.ok(allowedPositions(4).some((p) => p.n === 4));
});

test('every position has a ready chain of the stated length and a trigger that fires it', () => {
  assert.equal(positions.length, CHAIN_BANK.length);
  for (const p of positions) {
    const board = parseBoard(p.board);
    assert.equal(resolveChain(board).chain, 0, `${p.id}: nothing pops by itself`);
    const read = readChain(board);
    assert.ok(read, `${p.id}: a chain is ready and every step pops one group`);
    assert.equal(read.n, p.n, `${p.id}: the length matches`);
    // the trigger the board is ready for really fires it
    assert.equal(resolveChain(read.withTrigger).chain, p.n, `${p.id}: the trigger fires the whole chain`);
    assert.equal(read.groups.length, p.n);
    for (const g of read.groups) assert.ok(g.length >= 4, 'a group has 4 or more bolitas');
    // the stored answers fire it, and nothing else does it wrong: the list is every firing placement of the first pair
    assert.ok(p.answers.length > 0);
    const firing = legalPlacements(p.pairs[0]).filter((pl) => applyPlacement(board, p.pairs[0], pl.col, pl.rot).chainResult.chain >= p.n);
    assert.deepEqual(firing.map((x) => `${x.col},${x.rot}`).sort(), p.answers.map((x) => `${x.col},${x.rot}`).sort(), `${p.id}: answers are exactly the firing placements`);
    for (const a of p.answers) assert.ok(firesAll(p, a));
  }
});

test('the pop order: only the next group counts, a later one is wrong, numbered ones and empty cells are ignored', () => {
  const p = positions.find((x) => x.n === 3);
  const read = readChain(parseBoard(p.board));
  const [g1, g2, g3] = read.groups;
  assert.deepEqual(judgeTap(read, 0, g1[0]), { kind: 'right', step: 1 });
  assert.deepEqual(judgeTap(read, 0, g2[0]), { kind: 'wrong', step: 2 });
  assert.deepEqual(judgeTap(read, 0, g3[0]), { kind: 'wrong', step: 3 });
  assert.deepEqual(judgeTap(read, 1, g1[0]), { kind: 'none' }, 'already numbered');
  assert.deepEqual(judgeTap(read, 1, g2[0]), { kind: 'right', step: 2 });
  assert.deepEqual(judgeTap(read, 2, g3[0]), { kind: 'right', step: 3 });
  assert.deepEqual(judgeTap(read, 0, 6 * 11 + 5), { kind: 'none' }, 'an empty cell');
  assert.deepEqual(judgeTap(read, 0, -1), { kind: 'none' });
  // every cell of a group answers the same
  for (const [k, g] of read.groups.entries()) for (const i of g) assert.equal(judgeTap(read, k, i).kind, 'right');
});

test('numbering: each right tap numbers its group with the glow mark and the trigger stays a ghost', () => {
  const p = positions.find((x) => x.n === 2);
  const read = readChain(parseBoard(p.board));
  assert.equal(numbered(read, 0).marks, null);
  const one = numbered(read, 1);
  assert.deepEqual([...new Set(one.numbers.values())], [1]);
  assert.equal(one.marks[0].style, 'glow');
  assert.equal(one.marks[0].cells.length, read.groups[0].length);
  const both = orderFrame(read, 2, '¡Eso!');
  assert.deepEqual([...new Set(both.annotations.numbers.values())].sort(), [1, 2]);
  assert.equal(both.annotations.trigger.cells.length, read.added.length);
  assert.equal(both.caption, '¡Eso!');
});

test('a wrong tap plays the fall: one frame per step of the chain and the result, self-advancing, short captions', () => {
  const p = positions.find((x) => x.n === 3);
  const read = readChain(parseBoard(p.board));
  const frames = fallFrames(read);
  assert.equal(frames.length, 3 + 1);
  assert.deepEqual(frames.map((f) => f.caption), ['Paso 1', 'Paso 2', 'Paso 3', 'Cadena de 3']);
  assert.ok(frames.slice(0, -1).every((f) => f.auto > 0) && frames[3].auto === undefined);
  assert.ok(frames.slice(0, 3).every((f) => f.play), 'each step pops and falls');
});

test('step 2 is graded by the engine: a placement that fires less does not count, one that fires it all does', () => {
  const p = positions.find((x) => x.n === 3);
  const board = parseBoard(p.board);
  const bad = legalPlacements(p.pairs[0]).find((pl) => applyPlacement(board, p.pairs[0], pl.col, pl.rot).chainResult.chain < p.n);
  assert.ok(bad);
  assert.equal(firesAll(p, bad), false);
  assert.equal(firesAll(p, null), false);
  assert.equal(firesAll(p, p.answers[0]), true);
});

test('a set: shortest chain first, within the stage, no repeats, what he saw lately goes last, same seed same set', () => {
  const s2 = buildSet({ stage: 2, count: 3, seed: 5 });
  assert.equal(s2.length, 3);
  assert.ok(s2.every((p) => p.n <= 3));
  assert.equal(s2[0].n, 2, 'a chain of 2 opens the set at stage 2');
  assert.equal(new Set(s2.map((p) => p.id)).size, 3);
  assert.deepEqual(buildSet({ stage: 2, count: 3, seed: 5 }).map((p) => p.id), s2.map((p) => p.id));
  assert.ok(s2.every((p, i) => i === 0 || s2[i - 1].n <= p.n));
  const again = buildSet({ stage: 2, count: 3, seed: 5, recent: s2.map((p) => p.id) });
  assert.ok(again.every((p) => !s2.some((q) => q.id === p.id)), 'fresh ones first');
  assert.ok(buildSet({ stage: 4, count: 40, seed: 1 }).some((p) => p.n === 4));
  assert.ok(buildSet({ stage: 3, count: 40, seed: 1 }).every((p) => p.n <= 3));
});

test('compose: "Encontrá la cadena" opens the warm-up from stage 2, after "Para repasar" and before the speed drill', () => {
  assert.equal(FINDCHAIN_FROM_STAGE, 2);
  assert.equal(STEP_LABEL.findchain, 'Encontrá la cadena');
  const mk = (stageId, fixes = []) => {
    const stage = stageById(stageId);
    return compose({
      id: 's1', position: { stage, phase: stage.phases[0], endless: false }, drillsDone: new Set(), cardsSeen: new Set(), fixes,
    });
  };
  assert.equal(mk(1).steps.some((s) => s.kind === 'findchain'), false, 'stage 1 has not met chains');
  const plain = mk(2).steps.map((s) => s.kind);
  assert.deepEqual(plain.slice(0, 2), ['findchain', 'quick']);
  const step = mk(2).steps[0];
  assert.deepEqual(step, { key: 'findchain', kind: 'findchain', count: FIND.count, stage: 2 });
  assert.ok(step.count >= 2 && step.count <= 3);
  assert.deepEqual(mk(2, [{ id: 'a' }]).steps.map((s) => s.kind).slice(0, 3), ['redo', 'findchain', 'quick']);
  assert.ok(mk(3).steps.some((s) => s.kind === 'findchain') && !mk(3).steps.some((s) => s.kind === 'warmup'), 'one chain-reading step per session');
});

test('the rounds he saw are a merge-safe log of ids', () => {
  const m = new Map();
  const st = createStore({ storage: { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }, now: () => 1000 });
  st.path.upsert('findRounds', { id: 'r1', ids: ['cb1', 'cb2'] });
  assert.deepEqual(st.path.log('findRounds')[0].ids, ['cb1', 'cb2']);
});
