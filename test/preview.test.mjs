// T26: "Probar lo que viene" (path/extra.js): the next stage's lesson and a practice game, never counting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../public/src/progress/store.js';
import { stageById } from '../public/src/path/stages.js';
import { position } from '../public/src/path/progress.js';
import { extraStep, previewSteps, previewStageOf, EXTRA_PIECES } from '../public/src/path/extra.js';
import { labelOf } from '../public/src/path/session.js';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}
const makeStore = () => {
  const clock = { t: 5000000 };
  const store = createStore({ storage: memoryStorage(), now: () => clock.t });
  return { store, p: store.path, clock };
};


test('preview: the next stage lesson plus a practice game on it, never a checkpoint, never the real lesson marked as seen', () => {
  const { p } = makeStore();
  const pos = position(p); // stage 1
  assert.equal(previewStageOf(pos).id, 2);
  const steps = previewSteps({ position: pos });
  assert.deepEqual(steps.map((s) => s.kind), ['lesson', 'game']);
  assert.equal(steps[0].lessonId, 'cadena');
  assert.equal(steps[0].remedy, true, 'a remedy-style lesson never marks the cards as seen');
  assert.equal(steps[0].cards, 'all');
  assert.equal(labelOf(steps[0]), 'Lo que viene');
  const g = steps[1];
  assert.equal(g.stage, 2);
  assert.equal(g.extra, true);
  assert.equal(g.preview, true);
  assert.equal(g.goal.type, 'extra', 'no rung can pass or fail on it');
  assert.equal(g.coach, true);
  assert.equal(g.maxPieces, EXTRA_PIECES);
  assert.equal(g.speed, 'zen');
  assert.doesNotThrow(() => JSON.stringify(steps));
  // a versus stage (7, 9) has no practice game: the preview is the lesson alone
  const six = { stage: stageById(6), phase: stageById(6).phases[0], endless: false };
  assert.deepEqual(previewSteps({ position: six }).map((s) => s.kind), ['lesson']);
  // the end of the path has nothing ahead
  assert.deepEqual(previewSteps({ position: { stage: stageById(9), phase: stageById(9).phases[0], endless: false } }), []);
  assert.deepEqual(previewSteps({ position: { stage: stageById(10), phase: stageById(10).phases[0], endless: true } }), []);
  // an ordinary extra game of the same position stays on his own stage
  assert.equal(extraStep({ position: pos, metrics: [] }).stage, 1);
});

// ---------- his stored progress keeps working ----------
