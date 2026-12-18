import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../public/src/progress/store.js';
import { merge } from '../public/src/progress/merge.js';
import {
  weakMoves, whyOf, posKey, saveFixes, pendingFixes, solveFix, fixPosition, REDO_MAX, WEAK_MAX,
} from '../public/src/path/fixes.js';
import { compose } from '../public/src/path/session.js';
import { stageById } from '../public/src/path/stages.js';
import { allowedAtStage } from '../public/src/path/concepts.js';
import { newBoard, W } from '../public/src/core/board.js';

const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const clock = (start = 1000) => { let t = start; return () => ++t; };

const boardWith = (cells) => { const b = newBoard(); for (const [x, y, v] of cells) b[y * W + x] = v; return b; };
const pair = (axis = 1, child = 2) => ({ axis, child });
const mv = (seed, over = {}) => ({
  board: boardWith([[0, 0, 1 + (seed % 4)], [1, 0, 2], [seed % 6, 1, 3]]), pairs: [pair(1 + (seed % 3), 2), pair(), pair()], col: 2, rot: 0, chain: 0, ...over,
});
const reason = (code, problem, better = 'Mejor otra.') => ({ code, kind: 'bad', problem, better, text: `${problem} ${better}` });
const an = (grade, over = {}) => ({
  grade, loss: 0, bestChain: 0, best: { col: 4, rot: 1 }, reasons: [reason('isolated', 'El azul quedó solo.')], ...over,
});

test('weak moves: the costliest not-good moves, today\'s focus first, at most two, in game order', () => {
  const moves = [mv(0), mv(1), mv(2), mv(3), mv(4)];
  const analysis = [
    an('excelente'),
    an('imprecision', { loss: 20, reasons: [reason('wasted', 'Reventaste un grupo suelto.')] }),
    an('error', { loss: 60 }),
    an('bien'),
    an('imprecision', { loss: 30, reasons: [reason('isolated', 'El rojo quedó solo.')] }),
  ];
  const w = weakMoves({ moves, analysis, allowed: allowedAtStage(2), focus: 'join' });
  assert.equal(w.length, WEAK_MAX);
  assert.deepEqual(w.map((x) => x.index), [2, 4], 'the two isolated-bolita moves (the focus), the lone pop (20 loss) left out');
  assert.equal(w[0].why, 'El azul quedó solo.', 'only what happened: the better move is on the board next to it');
  assert.deepEqual(w[0].best, { col: 4, rot: 1 });
  assert.deepEqual(w[0].mine, { col: 2, rot: 0 });
  assert.deepEqual(weakMoves({ moves: [mv(0)], analysis: [an('excelente')] }), []);
});

test('the concept gate: a chain left unfired is not offered before chains, and no why names a later idea', () => {
  const moves = [mv(0), mv(1)];
  const analysis = [
    an('bien', { bestChain: 3, reasons: [] }),
    an('imprecision', { loss: 10, reasons: [reason('covered', 'Tapaste el disparador.')] }),
  ];
  assert.deepEqual(weakMoves({ moves: [moves[0]], analysis: [analysis[0]], allowed: allowedAtStage(1) }), []);
  const stage2 = weakMoves({ moves: [moves[0]], analysis: [analysis[0]], allowed: allowedAtStage(2) });
  assert.equal(stage2.length, 1);
  assert.equal(stage2[0].why, 'Había una cadena de 3 para disparar.');
  assert.equal(stage2[0].kind, 'chain');
  assert.deepEqual(weakMoves({ moves: [moves[1]], analysis: [analysis[1]], allowed: allowedAtStage(2) }), [], '"disparador" is stage 5');
  assert.equal(weakMoves({ moves: [moves[1]], analysis: [analysis[1]], allowed: allowedAtStage(5) }).length, 1);
  assert.equal(whyOf(analysis[1], 0, allowedAtStage(2)), '');
});

test('the same position is never offered twice in one game', () => {
  const m = mv(1);
  const w = weakMoves({ moves: [m, { ...m }], analysis: [an('error', { loss: 50 }), an('error', { loss: 40 })], allowed: allowedAtStage(2) });
  assert.equal(w.length, 1);
});

test('stored positions come back until solved; a solved one is gone, a second failure of it stores a new entry', () => {
  const store = createStore({ storage: memStorage(), now: clock() });
  const p = store.path;
  const weak = weakMoves({
    moves: [mv(1), mv(2), mv(3)], analysis: [an('error', { loss: 50 }), an('error', { loss: 40 }), an('error', { loss: 30 })], allowed: allowedAtStage(2),
  });
  const saved = saveFixes(p, weak, { stage: 2, gid: 'g1' });
  assert.equal(saved.length, 2);
  assert.equal(pendingFixes(p).length, 2);
  assert.equal(saveFixes(p, weak, { stage: 2, gid: 'g2' }).length, 2, 'a pending position is not stored twice');
  assert.equal(p.log('fixes').length, 2);
  solveFix(p, saved[0].id);
  assert.deepEqual(pendingFixes(p).map((e) => e.id), [saved[1].id]);
  const again = saveFixes(p, weak.filter((w) => posKey(w.board, w.pairs[0]) === saved[0].key), { stage: 2, gid: 'g3' });
  assert.equal(again.length, 1);
  assert.notEqual(again[0].id, saved[0].id);
  assert.equal(pendingFixes(p).length, 2);
  const pos = fixPosition(again[0]);
  assert.equal(pos.board.length, newBoard().length);
  assert.deepEqual(pos.pairs[0], weak[0].pairs[0]);
  assert.ok(pendingFixes(p, 1).length === 1 && REDO_MAX === 2);
});

test('merge-safe: two devices that saved and solved different positions agree on what is pending', () => {
  const a = createStore({ storage: memStorage(), now: clock(1000) });
  const b = createStore({ storage: memStorage(), now: clock(5000) });
  const [f1] = saveFixes(a.path, weakMoves({ moves: [mv(1)], analysis: [an('error', { loss: 50 })], allowed: allowedAtStage(2) }), { stage: 2, gid: 'ga' });
  const [f2] = saveFixes(b.path, weakMoves({ moves: [mv(2)], analysis: [an('error', { loss: 50 })], allowed: allowedAtStage(2) }), { stage: 2, gid: 'gb' });
  solveFix(b.path, f1.id); // the solved set is a union: it wins whatever the merge order
  const ab = merge(a.doc(), b.doc());
  const ba = merge(b.doc(), a.doc());
  assert.deepEqual(ab, ba);
  assert.deepEqual(ab.path.sets.fixesDone && Object.keys(ab.path.sets.fixesDone), [f1.id]);
  assert.deepEqual(ab.path.logs.fixes.map((e) => e.id).sort(), [f1.id, f2.id].sort());
});

test('the next session opens with the positions he missed, at most two, and nothing when there are none', () => {
  const stage = stageById(2);
  const input = {
    id: 's1', position: { stage, phase: stage.phases[0], endless: false }, drillsDone: new Set(), cardsSeen: new Set(),
  };
  assert.equal(compose(input).steps.some((s) => s.kind === 'redo'), false);
  const fixes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const plan = compose({ ...input, fixes });
  assert.deepEqual(plan.steps[0], { key: 'redo', kind: 'redo', ids: ['a', 'b'] });
  assert.equal(plan.steps[1].kind, 'findchain');
  assert.equal(plan.steps[2].kind, 'quick');
});
