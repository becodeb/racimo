import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../public/src/progress/store.js';
import { supportAt, isTimed, DANGER_FROM } from '../public/src/path/speedrules.js';
import {
  STAGES, ENDLESS, stageById, rungsOf, RUNG_NEED, phaseNeed,
} from '../public/src/path/stages.js';
import {
  position, recordTry, phaseDone, stageDone, ladderState, phaseStatus, settle, tries,
} from '../public/src/path/progress.js';
import { evaluateGoal } from '../public/src/path/goals.js';
import { resultView, FASTER_LINE } from '../public/src/path/result.js';
import { SPEEDS, Game } from '../public/src/core/game.js';

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}
function makeStore(start = 1000000) {
  const clock = { t: start };
  const store = createStore({ storage: memoryStorage(), now: () => clock.t });
  return { store, p: store.path, clock };
}
const tick = (c, ms = 1000) => { c.t += ms; };
const tryAt = (p, clock, stageId, phaseId, passed) => { tick(clock); return recordTry(p, { stageId, phaseId, passed }); };

// ---------- the speed ladder ----------

test('ladder: stage 1 is one zen rung, stages 2 to 6 climb zen, slow, normal, stage 7 climbs twice, stages 8 and 9 end at fast', () => {
  assert.deepEqual(stageById(1).phases.map((ph) => ph.game.speed), ['zen'], 'the intro has no clock');
  assert.deepEqual(rungsOf(stageById(1)), [], 'a single rung is no ladder');
  for (const id of [2, 3, 4, 5, 6]) {
    assert.deepEqual(stageById(id).phases.map((ph) => ph.game.speed), ['zen', 'slow', 'normal'], `stage ${id}`);
    assert.deepEqual(stageById(id).phases.map((ph) => ph.goal.speed), ['zen', 'slow', 'normal']);
    assert.deepEqual(rungsOf(stageById(id)).map((r) => r.label), ['Sin reloj', 'Lento', 'Normal']);
  }
  assert.deepEqual(stageById(7).phases.map((ph) => ph.game.speed), ['zen', 'slow', 'normal', 'zen', 'slow', 'normal'], 'stones, then fire-or-build');
  assert.deepEqual(stageById(7).phases.map((ph) => ph.goal.level), [1, 1, 1, 2, 2, 2]);
  assert.deepEqual(rungsOf(stageById(8)).map((r) => r.label), ['Lento', 'Normal', 'Rápido']);
  assert.equal(stageById(8).phases.at(-1).game.speed, 'fast');
  assert.equal(stageById(9).phases.at(-1).game.speed, 'fast');
  assert.deepEqual(rungsOf(ENDLESS), [], 'a single-phase stage has no ladder');
  assert.equal(SPEEDS.fast.fall, 180);
  assert.ok(SPEEDS.fast.fall < SPEEDS.normal.fall && SPEEDS.normal.fall < SPEEDS.slow.fall);
  assert.equal(new Game({ speed: 'fast', seed: 1 }).speed, 'fast');
});

test('ladder: a pass opens the next rung, passing normal passes the stage', () => {
  const { p, clock } = makeStore();
  assert.deepEqual([position(p).stage.id, position(p).phase.id], [1, 1]);
  const intro = tryAt(p, clock, 1, 1, true); // the intro is one zen rung: its pass is the whole stage
  assert.equal(intro.stageDone, true);
  assert.deepEqual([position(p).stage.id, position(p).phase.id], [2, 1]);
  let r = tryAt(p, clock, 2, 1, true); // zen: one pass is enough
  assert.equal(r.phaseDone, true);
  assert.equal(r.stageDone, false);
  assert.deepEqual([position(p).stage.id, position(p).phase.id], [2, 2], 'now at the slow rung');
  r = tryAt(p, clock, 2, 2, false);
  assert.equal(r.phaseDone, false);
  r = tryAt(p, clock, 2, 2, true); // slow: one pass among the last three
  assert.equal(r.phaseDone, true);
  assert.deepEqual([position(p).stage.id, position(p).phase.id], [2, 3]);
  r = tryAt(p, clock, 2, 3, true); // normal asks for 2 of the last 3
  assert.equal(r.phaseDone, false);
  assert.equal(r.status.need, 2);
  assert.equal(stageDone(p, stageById(2)), false);
  r = tryAt(p, clock, 2, 3, false);
  r = tryAt(p, clock, 2, 3, true);
  assert.equal(r.phaseDone, true);
  assert.equal(r.stageDone, true);
  assert.equal(position(p).stage.id, 3);
  tryAt(p, clock, 2, 1, false);
  assert.equal(position(p).stage.id, 3, 'a later failure never takes a rung away');
  assert.deepEqual(RUNG_NEED, { zen: 1, slow: 1, normal: 2, fast: 2 });
});

test('ladder state for the cards: done, now, locked; all done once the stage is', () => {
  const { p, clock } = makeStore();
  const st = stageById(2);
  assert.deepEqual(ladderState(p, st).map((r) => r.state), ['now', 'locked', 'locked']);
  tryAt(p, clock, 2, 1, true);
  assert.deepEqual(ladderState(p, st).map((r) => r.state), ['done', 'now', 'locked']);
  tryAt(p, clock, 2, 2, true);
  tryAt(p, clock, 2, 3, true);
  tryAt(p, clock, 2, 3, true);
  assert.deepEqual(ladderState(p, st).map((r) => r.state), ['done', 'done', 'done']);
  assert.deepEqual(ladderState(p, ENDLESS), []);
});

test('migration: checkpoint tries saved before the ladder are the zen rung; finished stages stay finished', () => {
  const { p, clock } = makeStore();
  // an old document: stage 2, phase 1 (then the only phase) with one pass and one failure, no ladder fields
  p.upsert('checkpoints', { id: 'old1', stage: 2, phase: 1, passed: 1, t: clock.t - 5000 });
  p.upsert('checkpoints', { id: 'old2', stage: 2, phase: 1, passed: 0, t: clock.t - 4000 });
  for (const id of [1]) { p.add('stagesDone', String(id)); p.add('phasesDone', `${id}-1`); }
  assert.equal(stageDone(p, stageById(1)), true, 'a stage finished before the ladder stays finished (no rungs asked retroactively)');
  settle(p);
  assert.equal(phaseDone(p, 2, 1), true, 'his zen pass counts as rung 1');
  assert.deepEqual([position(p).stage.id, position(p).phase.id], [2, 2], 'he continues at the slow rung of stage 2');
  assert.equal(tries(p, 2, 1).length, 2);
  // a stage that was finished by two zen passes under the old rule is done and never asked again
  const old = makeStore();
  old.p.upsert('checkpoints', { id: 'a', stage: 3, phase: 1, passed: 1 });
  old.p.upsert('checkpoints', { id: 'b', stage: 3, phase: 1, passed: 1 });
  old.p.add('stagesDone', '3');
  assert.equal(stageDone(old.p, stageById(3)), true);
});

test('merge: the ladder facts are logs and sets, so two devices climbing together agree in any order', () => {
  const A = makeStore(2000000);
  const B = makeStore(2000500);
  tryAt(A.p, A.clock, 3, 1, true); // phone: zen pass
  tryAt(B.p, B.clock, 3, 1, true); // pc: another zen pass
  tryAt(B.p, B.clock, 3, 2, true); // pc climbed to slow and passed it
  const a = makeStore();
  const b = makeStore();
  a.store.mergeRemote(A.store.doc());
  a.store.mergeRemote(B.store.doc());
  b.store.mergeRemote(B.store.doc());
  b.store.mergeRemote(A.store.doc());
  for (const x of [a, b]) {
    assert.equal(phaseDone(x.p, 3, 1), true);
    assert.equal(phaseDone(x.p, 3, 2), true);
    assert.deepEqual(ladderState(x.p, stageById(3)).map((r) => r.state), ['done', 'done', 'now'], 'both land at the normal rung');
    assert.equal(tries(x.p, 3, 1).length, 2);
  }
  // normal needs two passes: one from each device together make it
  const C = makeStore(3000000);
  const D = makeStore(3000500);
  tryAt(C.p, C.clock, 4, 3, true);
  tryAt(D.p, D.clock, 4, 3, true);
  assert.equal(phaseStatus(C.p, 4, 3).done, false);
  C.store.mergeRemote(D.store.doc());
  assert.equal(phaseStatus(C.p, 4, 3).done, true, 'two passes from two devices complete the normal rung');
  assert.equal(phaseNeed(stageById(4).phases[2]), 2);
});

test('goals: a rung only counts games played at its own speed', () => {
  const goal = stageById(2).phases[1].goal; // slow
  const moves = [{ chain: 0 }, { chain: 2 }];
  assert.equal(evaluateGoal(goal, { fresh: true, speed: 'slow', moves }).passed, true);
  assert.equal(evaluateGoal(goal, { fresh: true, speed: 'zen', moves }).passed, false, 'a zen game is not a slow try');
  assert.equal(evaluateGoal(stageById(2).phases[2].goal, { speed: 'zen', moves: [{ chain: 0 }] }).passed, false);
  assert.equal(evaluateGoal(stageById(1).phases[0].goal, { speed: 'zen', moves: Array(12).fill({ chain: 0 }) }).passed, true, 'the intro rung is played without a clock');
});

test('result sheet: the ladder with the rung played, and "Ahora más rápido" after a rung pass', () => {
  const { p, clock } = makeStore();
  const st = stageById(2);
  const r = tryAt(p, clock, 2, 1, true);
  const view = resultView({
    goal: st.phases[0].goal, passed: true, stageDone: r.stageDone, stageId: 2, moves: [{ chain: 0 }, { chain: 2 }], goalPieces: 40,
    status: r.status, ladder: ladderState(p, st), playedId: 1, phaseDone: r.phaseDone,
  });
  assert.equal(view.line, FASTER_LINE);
  assert.equal(view.playedId, 1);
  assert.equal(view.dots, null, 'a single-pass rung is shown by the ladder, not by dots');
  assert.deepEqual(view.ladder.map((x) => x.state), ['done', 'now', 'locked']);
  const miss = resultView({
    goal: st.phases[1].goal, passed: false, stageId: 2, moves: [{ chain: 0 }], goalPieces: 40, status: null, ladder: ladderState(p, st), playedId: 2,
  });
  assert.notEqual(miss.line, FASTER_LINE);
  assert.equal(miss.dots, null, 'no status, no dots');
});

// ---------- the coach at speed ----------

test('the coach is silent at speed: no chips, no hints, no key-moment pause, a visual-only danger cue', () => {
  const zen = supportAt('zen');
  assert.deepEqual(zen, {
    coach: true, hints: true, keyMomentPauses: true, keyMomentAfter: false, dangerCue: false, undo: true,
  });
  for (const speed of ['slow', 'normal', 'fast']) {
    const s = supportAt(speed);
    assert.equal(s.coach, false, speed);
    assert.equal(s.hints, false, speed);
    assert.equal(s.keyMomentPauses, false, speed);
    assert.equal(s.keyMomentAfter, true, speed);
    assert.equal(s.dangerCue, true, speed);
    assert.equal(s.undo, false, speed);
    assert.equal(isTimed(speed), true);
  }
  assert.equal(isTimed('zen'), false);
  assert.equal(DANGER_FROM, 9);
  // every ladder phase above zen is a timed game, so the app plays it silent
  for (const st of STAGES) for (const ph of st.phases) if (ph.game.mode === 'practice') assert.equal(supportAt(ph.game.speed).coach, ph.game.speed === 'zen');
});
