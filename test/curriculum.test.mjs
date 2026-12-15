// T26: one new idea per stage (the curriculum data and the migration of progress saved before it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../public/src/progress/store.js';
import { LESSONS } from '../public/src/coach/lessons.js';
import {
  CONCEPT_STAGE, CONCEPTS, allowedAtStage, named, LESSON_CONCEPT,
} from '../public/src/path/concepts.js';
import { STAGES, stageById } from '../public/src/path/stages.js';
import { allowedFoci, STAGE_FOCUS } from '../public/src/path/focus.js';
import { FOCI } from '../public/src/coach/policy.js';
import {
  position, phaseDone, stageDone, settle, migrateCurriculum, CURRICULUM_MARK,
} from '../public/src/path/progress.js';
import { compose } from '../public/src/path/session.js';
import { kindsOfStage, STAGE_OF_KIND } from '../public/src/coach/ideas.js';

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

/** Concept ids that `text` names beyond what stage `stage` has taught. */
const leaks = (text, stage) => named(text).filter((c) => CONCEPT_STAGE[c] > stage);

test('concepts: cumulative per stage, nine stages, one new idea each (stone and fire-or-build share stage 7)', () => {
  assert.deepEqual([...allowedAtStage(1)], ['groups']);
  assert.deepEqual([...allowedAtStage(2)], ['groups', 'chain']);
  assert.deepEqual([...allowedAtStage(4)], ['groups', 'chain', 'stairs', 'sandwich']);
  assert.ok(allowedAtStage(5).has('trigger') && !allowedAtStage(5).has('fold'));
  assert.ok(allowedAtStage(6).has('fold') && !allowedAtStage(6).has('stones'));
  assert.ok(allowedAtStage(7).has('stones') && allowedAtStage(7).has('fireorbuild'));
  assert.equal(allowedAtStage(9).size, CONCEPTS.length);
  assert.equal(allowedAtStage(null).size, CONCEPTS.length, 'free play and the endless tail allow everything');
  assert.equal(allowedAtStage(10).size, CONCEPTS.length);
  for (let s = 1; s < 9; s++) assert.ok([...allowedAtStage(s)].every((c) => allowedAtStage(s + 1).has(c)), 'never shrinks');
});
test('concepts: every lesson is taught by the stage of its concept, and stage copy and lessons name nothing later', () => {
  for (const stage of STAGES) {
    for (const lid of stage.lessons) {
      const own = CONCEPT_STAGE[LESSON_CONCEPT[lid]];
      assert.ok(own <= stage.id, `lesson ${lid} is offered at stage ${stage.id} before its concept (stage ${own})`);
    }
    // the stage copy: title, why and what the games ask
    const copy = [stage.title, stage.why, ...stage.phases.map((p) => p.goalText), ...stage.phases.map((p) => p.question || '')];
    for (const t of copy) assert.deepEqual(leaks(t, stage.id), [], `stage ${stage.id} copy: "${t}"`);
    // every lesson card and drill of the stage
    for (const lid of stage.lessons) {
      const l = LESSONS.find((x) => x.id === lid);
      const texts = [l.title, l.summary, ...l.cards.map((c) => c.text), ...l.drills.flatMap((d) => [d.title, d.goalText, d.learned])];
      for (const t of texts) assert.deepEqual(leaks(t || '', stage.id), [], `lesson ${lid} at stage ${stage.id}: "${t}"`);
    }
  }
});
test('concepts: stage order is the plan (groups, chain, stairs, sandwich, trigger, fold, stones + fire-or-build, speed, real time)', () => {
  assert.deepEqual(STAGES.map((s) => s.lessons), [['juntar'], ['cadena'], ['escalera'], ['sandwich'], ['disparador'], ['gtr'], ['piedras', 'valor', 'disparar'], [], []]);
  assert.deepEqual(STAGES.map((s) => s.title).slice(0, 6), ['Ver los grupos', 'Primera cadena', 'Escalera', 'Sándwich', 'Disparador', 'Plegado']);
  assert.ok(!/gtr/i.test(JSON.stringify(LESSONS.find((l) => l.id === 'gtr').cards.map((c) => c.text))), 'no GTR jargon in the fold lesson');
});
test('concepts: foci wait for their stage, and every stage default focus is allowed there', () => {
  for (const s of STAGES) assert.ok(allowedFoci(s.id).includes(STAGE_FOCUS[s.id]) || s.id >= 5, `stage ${s.id} default focus`);
  for (let s = 1; s <= 9; s++) {
    for (const f of allowedFoci(s)) assert.deepEqual(leaks(FOCI[f].line + FOCI[f].short, s), [], `focus ${f} at stage ${s}`);
  }
});
test('concepts: the speed drill asks the idea of each stage and the ideas move with the stages', () => {
  assert.deepEqual(kindsOfStage(4), ['fire3', 'setup3']);
  assert.deepEqual(kindsOfStage(5), ['keep']);
  assert.deepEqual(kindsOfStage(6), ['fold']);
  assert.deepEqual(kindsOfStage(9), ['fold']);
  assert.equal(STAGE_OF_KIND.keep, 5);
  assert.equal(STAGE_OF_KIND.fold, 6);
});

test('migration: he passed stage 1 and the zen rung of stage 2, and lands on stage 2 with zen done', () => {
  const { p, clock } = makeStore();
  // exactly what the first curriculum saved: three rungs of stage 1, the stage, and one pass on the zen rung of stage 2
  for (const id of ['1-1', '1-2', '1-3']) p.add('phasesDone', id);
  p.add('stagesDone', '1');
  p.add('phasesDone', '2-1');
  p.upsert('checkpoints', { id: 'c1', stage: 2, phase: 1, passed: 1 });
  clock.t += 1000;
  assert.equal(migrateCurriculum(p), true);
  assert.equal(p.has('migrations', CURRICULUM_MARK), true);
  settle(p);
  assert.equal(stageDone(p, stageById(1)), true);
  assert.equal(phaseDone(p, 2, 1), true, 'the zen rung of the chain stage is still passed');
  const pos = position(p);
  assert.deepEqual([pos.stage.id, pos.phase.id], [2, 2], 'he continues at the slow rung of stage 2');
  assert.equal(p.has('phasesDone', '4-1'), false, 'nothing later is invented');
  assert.equal(migrateCurriculum(p), false, 'runs once');
});
test('migration: progress of the first curriculum from stage 4 on maps onto the new stages, only ever adding', () => {
  const { p } = makeStore();
  for (const s of [1, 2, 3]) { p.add('stagesDone', String(s)); for (const k of [1, 2, 3]) p.add('phasesDone', `${s}-${k}`); }
  // old 4 (sándwich + trigger) fully done, old 5 (fold) fully done, old 6 (stones) fully done, old 7 only its first rung
  for (const s of [4, 5, 6]) { p.add('stagesDone', String(s)); for (const k of [1, 2, 3]) p.add('phasesDone', `${s}-${k}`); }
  p.add('phasesDone', '7-1');
  const before = new Set(p.setIds('phasesDone'));
  migrateCurriculum(p);
  for (const id of before) assert.equal(p.has('phasesDone', id), true, 'nothing is removed');
  for (const id of ['4-1', '4-3', '5-1', '5-3', '6-1', '6-3']) assert.equal(p.has('phasesDone', id), true, id);
  for (const k of [1, 2, 3]) assert.equal(p.has('phasesDone', `7-${k}`), true, `the old stones stage is the first half of the new stage 7: 7-${k}`);
  assert.equal(p.has('phasesDone', '7-4'), true, 'the old first rung of fire-or-build is the first rung of its half');
  assert.equal(p.has('phasesDone', '7-5'), false);
  assert.equal(stageDone(p, stageById(4)) && stageDone(p, stageById(5)) && stageDone(p, stageById(6)), true);
  assert.equal(stageDone(p, stageById(7)), false);
  assert.deepEqual([position(p).stage.id, position(p).phase.id], [7, 5]);
});
test('compose: the stage 2 session no longer teaches the value card; it is the third lesson of stage 7', () => {
  const plan = compose({
    id: 's', position: { stage: stageById(2), phase: stageById(2).phases[0], endless: false }, drillsDone: new Set(), cardsSeen: new Set(), patterns: [], metrics: [], needsWelcome: false,
  });
  assert.deepEqual(plan.steps.filter((s) => s.kind === 'lesson').map((s) => s.lessonId), ['cadena']);
});
