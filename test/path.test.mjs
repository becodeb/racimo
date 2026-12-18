import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../public/src/progress/store.js';
import { LESSONS } from '../public/src/coach/lessons.js';
import {
  STAGES, ENDLESS, GOAL_TYPES, stageById, resolveGoal, stageOfLesson,
} from '../public/src/path/stages.js';
import {
  evaluateGoal, lonePops, metricsFromGame, lonePer30,
} from '../public/src/path/goals.js';
import {
  tries, checkpointStatus, phaseDone, stageDone, position, recordTry, recordMetrics, metricsList, weakPoint, series, freeModes, settle,
} from '../public/src/path/progress.js';
import {
  compose, warmupLevel, remedies, progressOf, previewText, WARMUP_FROM_STAGE, SESSION_TTL_MS,
} from '../public/src/path/session.js';
import {
  openSession, markStep, doneKeys, activeSession, stepEntry,
} from '../public/src/path/sessions.js';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

function makeStore(start = 1000000) {
  const clock = { t: start };
  const store = createStore({ storage: memoryStorage(), now: () => clock.t });
  return { store, p: store.path, clock };
}

const tick = (c, ms = 1000) => { c.t += ms; };

/** Two passes at every rung of a stage (enough for any rung's cushion). */
function passStage(p, clock, stageId) {
  for (const ph of stageById(stageId).phases) {
    for (let i = 0; i < 2; i++) { tick(clock); recordTry(p, { stageId, phaseId: ph.id, passed: true }); }
  }
}

// ---------- stage data ----------

test('stages: nine ordered stages, known goal types, existing lessons, each lesson taught once', () => {
  assert.deepEqual(STAGES.map((s) => s.id), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const lessonIds = new Set(LESSONS.map((l) => l.id));
  const taught = [];
  for (const s of STAGES) {
    assert.ok(s.title && s.why.length > 20, `stage ${s.id} copy`);
    for (const lid of s.lessons) { assert.ok(lessonIds.has(lid), `lesson ${lid} exists`); taught.push(lid); }
    assert.ok(s.phases.length >= 1);
    s.phases.forEach((ph, i) => {
      assert.equal(ph.id, i + 1);
      assert.ok(GOAL_TYPES.includes(ph.goal.type), `${s.id}.${ph.id} goal type`);
      assert.ok(ph.goalText.length > 10);
      if (ph.goal.type === 'beatCpu') {
        assert.equal(ph.game.mode, 'versus');
        assert.equal(ph.game.level, ph.goal.level);
        assert.equal(ph.game.tempo, ph.goal.tempo);
      } else {
        assert.equal(ph.game.mode, 'practice');
        assert.ok(['zen', 'slow', 'normal', 'fast'].includes(ph.game.speed));
        assert.ok(ph.game.maxPieces >= (ph.goal.pieces || 1));
        if (ph.goal.speed) assert.equal(ph.game.speed, ph.goal.speed);
      }
    });
  }
  assert.deepEqual([...taught].sort(), LESSONS.map((l) => l.id).sort(), 'every lesson belongs to exactly one stage');
  assert.equal(stageOfLesson('gtr').id, 6);
  assert.equal(stageOfLesson('valor').id, 7, 'the value card moved to the stage that decides when to fire');
  assert.equal(stageById(10), ENDLESS);
});

test('stages: live coach on for stages 1 to 6, versus at stage 7, real time at stage 9, copy never says puyo', () => {
  for (const s of STAGES) assert.equal(s.coach, s.id <= 6, `coach at stage ${s.id}`);
  assert.deepEqual(STAGES.filter((s) => s.phases[0].game.mode === 'versus').map((s) => s.id), [7, 9]);
  assert.deepEqual(STAGES[6].phases.map((p) => [p.goal.tempo, p.goal.speed]), [['turns', 'zen'], ['realtime', 'slow'], ['realtime', 'normal'], ['turns', 'zen'], ['realtime', 'slow'], ['realtime', 'normal']]);
  assert.ok(STAGES[6].phases.every((p) => p.question), 'each versus phase asks its own question');
  assert.notEqual(STAGES[6].phases[0].question, STAGES[6].phases[3].question);
  assert.deepEqual(STAGES[8].phases.map((p) => p.goal.tempo), ['realtime', 'realtime']);
  assert.deepEqual(STAGES[7].phases.map((p) => p.game.speed), ['slow', 'normal', 'fast']);
  assert.deepEqual(STAGES[8].phases.map((p) => p.game.speed), ['normal', 'fast'], 'the real-time stage finishes at fast');
  assert.ok(!/puyo/i.test(JSON.stringify(STAGES) + JSON.stringify(ENDLESS)));
  assert.ok(STAGES.every((s) => !/[A-ZÁÉÍÓÚ]{4,}/.test(s.title)), 'no all-caps titles');
});

test('stages: the endless goal follows the recent best chain, never below 6 or above 12', () => {
  const ph = ENDLESS.phases[0];
  assert.equal(resolveGoal(ph, { recentMaxChain: 0 }).n, 6);
  assert.equal(resolveGoal(ph, { recentMaxChain: 7 }).n, 8);
  assert.equal(resolveGoal(ph, { recentMaxChain: 30 }).n, 12);
  assert.equal(resolveGoal(STAGES[2].phases[0], { recentMaxChain: 9 }).n, 3, 'fixed goals do not move');
});

// ---------- goals ----------

const mv = (...chains) => chains.map((chain) => ({ chain }));
const analysisWith = (n, at, codes) => Array.from({ length: n }, (_, i) => ({
  grade: 'bien', reasons: i === at ? codes.map((code) => ({ code, kind: 'bad' })) : [], potentialAfter: 0,
}));

test('goal lonePopsAtMost: counts single-step pops in the first 30 pieces only', () => {
  const goal = { type: 'lonePopsAtMost', pieces: 30, max: 2 };
  const base = Array(30).fill(0);
  const ok = base.slice(); ok[3] = 1; ok[9] = 1; ok[20] = 2; // a 2-chain is not a lone pop
  assert.equal(lonePops(mv(...ok)), 2);
  assert.equal(evaluateGoal(goal, { moves: mv(...ok) }).passed, true);
  const bad = ok.slice(); bad[25] = 1;
  const r = evaluateGoal(goal, { moves: mv(...bad) });
  assert.equal(r.passed, false);
  assert.match(r.text, /3 grupos sueltos/);
  const late = [...ok, 1, 1, 1];
  assert.equal(evaluateGoal(goal, { moves: mv(...late) }).passed, true, 'pops after piece 30 do not count');
  const short = evaluateGoal(goal, { moves: mv(...Array(12).fill(0)) });
  assert.equal(short.passed, false);
  assert.match(short.text, /pieza 12/);
});

test('goal fireChainAtLeast: needs the chain size, a fresh board, the speed, and no covered trigger before firing', () => {
  const g = { type: 'fireChainAtLeast', n: 3, selfBuilt: true };
  assert.equal(evaluateGoal(g, { fresh: true, moves: mv(0, 0, 3, 0) }).passed, true);
  assert.equal(evaluateGoal(g, { fresh: true, moves: mv(0, 2, 0) }).passed, false);
  assert.match(evaluateGoal(g, { fresh: true, moves: mv(0, 2, 0) }).text, /fue de 2/);
  assert.equal(evaluateGoal(g, { fresh: true, moves: mv(0, 0) }).passed, false);
  assert.equal(evaluateGoal(g, { fresh: false, moves: mv(4) }).passed, false, 'a chain from a drill position is not self-built');
  assert.equal(evaluateGoal({ ...g, n: 2 }, { fresh: true, moves: mv(5) }).passed, true, 'a bigger chain also passes');

  const slow = { type: 'fireChainAtLeast', n: 5, speed: 'slow' };
  assert.equal(evaluateGoal(slow, { speed: 'slow', moves: mv(5) }).passed, true);
  assert.equal(evaluateGoal(slow, { speed: 'zen', moves: mv(5) }).passed, false);

  const key = { type: 'fireChainAtLeast', n: 4, selfBuilt: true, keepTrigger: true };
  const moves = mv(0, 0, 0, 4);
  assert.equal(evaluateGoal(key, { fresh: true, moves, analysis: analysisWith(4, 1, ['isolated']) }).passed, true);
  const covered = evaluateGoal(key, { fresh: true, moves, analysis: analysisWith(4, 1, ['covered']) });
  assert.equal(covered.passed, false);
  assert.match(covered.text, /jugada 2/);
  assert.equal(evaluateGoal(key, { fresh: true, moves, analysis: analysisWith(4, 3, ['covered']) }).passed, true, 'only moves before the firing one count');
  const none = evaluateGoal(key, { fresh: true, moves, analysis: null });
  assert.equal(none.passed, false);
  assert.equal(none.unverified, true, 'without analysis the try is not judged');
});

test('goal beatCpu: level and tempo must match and the player must win', () => {
  const g = { type: 'beatCpu', level: 2, tempo: 'turns' };
  const win = { kind: 'versus', won: true, level: 2, tempo: 'turns', moves: [] };
  assert.equal(evaluateGoal(g, win).passed, true);
  assert.equal(evaluateGoal(g, { ...win, won: false }).passed, false);
  assert.equal(evaluateGoal(g, { ...win, level: 1 }).passed, false);
  assert.equal(evaluateGoal(g, { ...win, tempo: 'realtime' }).passed, false);
  assert.equal(evaluateGoal(g, { kind: 'practice', moves: [] }).passed, false);
});

test('metrics: lone pops, average grade, best chain, best potential, covered and isolated moves', () => {
  const moves = mv(0, 1, 0, 3, 1);
  const analysis = [
    { grade: 'excelente', reasons: [], potentialAfter: 0 },
    { grade: 'error', reasons: [{ code: 'wasted' }, { code: 'isolated' }], potentialAfter: 2 },
    { grade: 'bien', reasons: [{ code: 'covered' }], potentialAfter: 4 },
    { grade: 'bien', reasons: [], potentialAfter: 3 },
    { grade: 'imprecision', reasons: [{ code: 'isolated' }], potentialAfter: 0 },
  ];
  const m = metricsFromGame({ moves, analysis });
  assert.deepEqual(m, {
    pieces: 5, lone: 2, grade: 160, chain: 3, pot: 4, covered: 1, isolated: 2,
  });
  assert.equal(lonePer30({ pieces: 60, lone: 6 }), 3);
  assert.equal(lonePer30({ pieces: 0, lone: 0 }), 0);
  assert.equal(metricsFromGame({ moves: [], analysis: null }).grade, 0);
});

// ---------- checkpoints ----------

test('checkpoint rule: 2 passes in the last 3 tries, older tries stop counting', () => {
  const s = (...passed) => checkpointStatus(passed.map((x, i) => ({ id: String(i), t: i, passed: x ? 1 : 0 })));
  assert.equal(s(1, 1).done, true);
  assert.equal(s(1, 0, 1).done, true);
  assert.equal(s(1, 0, 0).done, false);
  assert.equal(s(0, 0, 1, 1).done, false, 'the two old passes fell out of the window');
  assert.equal(s(1, 0, 0, 1, 1).done, false);
  assert.deepEqual(s(1, 0).last, [true, false]);
  assert.equal(s().passes, 0);
});

test('recordTry: the last rung of a stage completes after two passes and the position moves on; the done fact is a set', () => {
  const { p, clock } = makeStore();
  for (let id = 1; id <= 4; id++) passStage(p, clock, id);
  assert.equal(position(p).stage.id, 5);
  for (const id of [1, 2]) { tick(clock); recordTry(p, { stageId: 5, phaseId: id, passed: true }); }
  let r = recordTry(p, { stageId: 5, phaseId: 3, passed: true });
  assert.equal(r.phaseDone, false);
  assert.equal(r.status.passes, 1);
  tick(clock);
  r = recordTry(p, { stageId: 5, phaseId: 3, passed: false });
  assert.equal(r.phaseDone, false);
  tick(clock);
  r = recordTry(p, { stageId: 5, phaseId: 3, passed: true });
  assert.equal(r.phaseDone, true);
  assert.equal(r.stageDone, true);
  assert.equal(p.has('stagesDone', '5'), true);
  assert.equal(position(p).stage.id, 6);
  tick(clock);
  r = recordTry(p, { stageId: 5, phaseId: 3, passed: false });
  assert.equal(r.phaseDone, false, 'only the completing try reports it');
  assert.equal(position(p).stage.id, 6, 'done is never undone by later failures');
});

test('position: multi-phase stages go phase by phase, and after stage 9 the endless tail starts', () => {
  const { p, clock } = makeStore();
  const pass = (stageId, phaseId) => {
    for (let i = 0; i < 2; i++) { tick(clock); recordTry(p, { stageId, phaseId, passed: true }); }
  };
  for (let id = 1; id <= 7; id++) passStage(p, clock, id);
  assert.equal(position(p).stage.id, 8);
  assert.equal(position(p).phase.id, 1);
  pass(8, 1);
  assert.equal(position(p).stage.id, 8);
  assert.equal(position(p).phase.id, 2, 'second phase of stage 8 is next');
  assert.equal(stageDone(p, stageById(8)), false);
  pass(8, 2);
  assert.equal(position(p).phase.id, 3, 'stage 8 ends at the fast rung');
  pass(8, 3);
  assert.equal(position(p).stage.id, 9);
  pass(9, 1);
  pass(9, 2);
  const pos = position(p);
  assert.equal(pos.endless, true);
  assert.equal(pos.stage.id, 10);
});

test('checkpoints from two devices merge: neither alone passes, together they do (any merge order)', () => {
  const A = makeStore(2000000);
  const B = makeStore(2000500);
  for (const s of [A, B]) for (const id of [1, 2]) recordTry(s.p, { stageId: 5, phaseId: id, passed: true });
  assert.notEqual(A.store.deviceId, B.store.deviceId);
  recordTry(A.p, { stageId: 5, phaseId: 3, passed: true });
  recordTry(B.p, { stageId: 5, phaseId: 3, passed: true });
  assert.equal(phaseDone(A.p, 5, 3), false);
  assert.equal(phaseDone(B.p, 5, 3), false);
  const A2 = makeStore();
  const B2 = makeStore();
  A2.store.mergeRemote(A.store.doc());
  B2.store.mergeRemote(B.store.doc());
  A2.store.mergeRemote(B.store.doc());
  B2.store.mergeRemote(A.store.doc());
  assert.equal(tries(A2.p, 5, 3).length, 2);
  assert.deepEqual(tries(A2.p, 5, 3).map((e) => e.id), tries(B2.p, 5, 3).map((e) => e.id));
  assert.equal(phaseDone(A2.p, 5, 3), true, 'two passes from two devices complete the checkpoint');
  assert.equal(phaseDone(B2.p, 5, 3), true);
  settle(A2.p);
  assert.equal(A2.p.has('stagesDone', '5'), true, 'settle writes the derived fact into the set');
});

test('the done sets survive even when the try log forgets old tries', () => {
  const { p, clock } = makeStore();
  for (const id of [1, 2]) { tick(clock); recordTry(p, { stageId: 5, phaseId: id, passed: true }); }
  for (let i = 0; i < 2; i++) { tick(clock); recordTry(p, { stageId: 5, phaseId: 3, passed: true }); }
  assert.equal(p.has('phasesDone', '5-3'), true);
  assert.equal(p.has('stagesDone', '5'), true);
});

// ---------- metrics and weak point ----------

test('metrics: newest first, weak point picks the rule that fires, series is oldest first', () => {
  const { p, clock } = makeStore();
  assert.equal(weakPoint(metricsList(p)), null);
  const game = (lone, extra = {}) => {
    tick(clock);
    recordMetrics(p, `g${clock.t}`, 1, {
      pieces: 30, lone, grade: 200, chain: 2, pot: 3, covered: 0, isolated: 0, ...extra,
    });
  };
  game(0); game(1); game(0);
  assert.equal(weakPoint(metricsList(p)).code, 'none');
  for (let i = 0; i < 5; i++) game(5);
  assert.equal(weakPoint(metricsList(p)).code, 'lone');
  assert.match(weakPoint(metricsList(p)).text, /grupos sueltos/);
  for (let i = 0; i < 5; i++) game(0, { covered: 2 });
  assert.equal(weakPoint(metricsList(p)).code, 'covered');
  assert.deepEqual(series(metricsList(p), 3).lone, [0, 0, 0]);
  const s = series(metricsList(p), 10);
  assert.equal(s.lone.length, 10);
  assert.equal(s.grade[0], 2);
});

// ---------- session composer ----------

const drillIdsOf = (lessonId) => LESSONS.find((l) => l.id === lessonId).drills.map((d) => d.id);
const baseInput = (extra = {}) => ({
  id: 's1', drillsDone: new Set(), cardsSeen: new Set(), patterns: [], metrics: [], needsWelcome: false, ...extra,
});
const posOf = (stageId, phaseId = 1) => {
  const stage = stageById(stageId);
  return { stage, phase: stage.phases.find((p) => p.id === phaseId), endless: !!stage.endless };
};

test('compose: a new user gets stage 1 with the welcome, the first lesson, and one game, with no review step (no warm-up yet)', () => {
  const plan = compose(baseInput({ position: posOf(1), needsWelcome: true }));
  assert.equal(plan.welcome, true);
  assert.equal(plan.stage, 1);
  assert.deepEqual(plan.steps.map((s) => s.key), ['lesson', 'game']);
  const lesson = plan.steps[0];
  assert.equal(lesson.lessonId, 'juntar');
  assert.equal(lesson.cards, 'all');
  assert.deepEqual(lesson.drillIds, drillIdsOf('juntar'));
  const game = plan.steps[1];
  assert.equal(game.mode, 'practice');
  assert.equal(game.speed, 'zen');
  assert.equal(game.colors, 4);
  assert.equal(game.coach, true);
  assert.equal(game.maxPieces, 12, 'stage 1 is a short intro');
  assert.deepEqual(game.goal, { type: 'lonePopsAtMost', pieces: 12, max: 1, speed: 'zen' });
  assert.equal(game.focus, 'lone');
  assert.doesNotThrow(() => JSON.stringify(plan), 'the plan is plain JSON');
});

test('compose: lessons already done are skipped, partial drills only offer what is left, no lesson step when all done', () => {
  const done = new Set(drillIdsOf('juntar'));
  let plan = compose(baseInput({ position: posOf(1), drillsDone: done }));
  assert.deepEqual(plan.steps.map((s) => s.key), ['game'], 'an existing user with the lesson done goes straight to the game');
  const some = new Set([drillIdsOf('juntar')[0]]);
  plan = compose(baseInput({ position: posOf(1), drillsDone: some }));
  const lesson = plan.steps[0];
  assert.deepEqual(lesson.cards, [], 'doing a drill means the cards were read');
  assert.deepEqual(lesson.drillIds, drillIdsOf('juntar').slice(1));
  plan = compose(baseInput({ position: posOf(1), cardsSeen: new Set(['juntar']) }));
  assert.deepEqual(plan.steps[0].cards, []);
  assert.equal(plan.steps[0].drillIds.length, 3);
});

test('compose: one idea per stage: 4 the sándwich, 5 the trigger (and it guards it), 7 stones, then the value and when to fire', () => {
  let plan = compose(baseInput({ position: posOf(4) }));
  assert.equal(plan.steps.find((s) => s.kind === 'lesson').lessonId, 'sandwich');
  assert.deepEqual(plan.steps.find((s) => s.kind === 'game').goal, { type: 'fireChainAtLeast', n: 4, selfBuilt: true, speed: 'zen' });
  plan = compose(baseInput({ position: posOf(5) }));
  assert.equal(plan.steps.find((s) => s.kind === 'lesson').lessonId, 'disparador');
  assert.deepEqual(plan.steps.find((s) => s.kind === 'game').goal, { type: 'fireChainAtLeast', n: 4, selfBuilt: true, keepTrigger: true, speed: 'zen' });
  const lessonsAt7 = [];
  let seen = new Set();
  for (let i = 0; i < 3; i++) {
    const l = compose(baseInput({ position: posOf(7), drillsDone: seen })).steps.find((s) => s.kind === 'lesson');
    lessonsAt7.push(l.lessonId);
    seen = new Set([...seen, ...drillIdsOf(l.lessonId)]);
  }
  assert.deepEqual(lessonsAt7, ['piedras', 'valor', 'disparar'], 'stage 7: stones first, then what a chain is worth, then when to fire');
});

test('compose: the speed drill opens the session from stage 2; the puzzle warm-up (shorter) starts at stage 3 with an adaptive level', () => {
  assert.equal(WARMUP_FROM_STAGE, 3);
  assert.equal(compose(baseInput({ position: posOf(1) })).steps.some((s) => s.kind === 'quick'), false);
  assert.deepEqual(compose(baseInput({ position: posOf(2) })).steps.map((s) => s.key), ['findchain', 'quick', 'lesson', 'game']);
  const plan = compose(baseInput({ position: posOf(3) }));
  assert.equal(plan.steps[0].key, 'findchain');
  assert.equal(plan.steps[1].key, 'quick');
  assert.equal(plan.steps[1].count, 8);
  assert.equal(plan.steps[2].key, 'warmup');
  assert.equal(plan.steps[2].count, 2);
  assert.equal(plan.steps[2].level, 1);
  assert.doesNotThrow(() => JSON.stringify(plan));
  const rec = (n, first, lv) => Array.from({ length: n }, () => ({ lv, first }));
  assert.equal(warmupLevel([]), 1);
  assert.equal(warmupLevel(rec(5, 1, 1)), 2, '80% or more goes up');
  assert.equal(warmupLevel([...rec(4, 1, 2), ...rec(1, 0, 2)]), 3);
  assert.equal(warmupLevel(rec(5, 1, 3)), 3, 'capped at 3');
  assert.equal(warmupLevel([...rec(2, 1, 2), ...rec(4, 0, 2)]), 1, '40% or less goes down');
  assert.equal(warmupLevel(rec(5, 0, 1)), 1, 'floored at 1');
  assert.equal(warmupLevel([...rec(3, 1, 2), ...rec(2, 0, 2)]), 2, 'in between stays');
  assert.equal(warmupLevel(rec(2, 1, 2)), 2, 'too few puzzles to move');
  const up = compose(baseInput({ position: posOf(5), patterns: rec(6, 1, 1) }));
  assert.equal(up.steps.find((s) => s.kind === 'warmup').level, 2);
});

test('compose: weak metrics insert remedial work before the game', () => {
  const m = (extra) => ({ pieces: 30, lone: 0, grade: 200, chain: 2, pot: 2, covered: 0, isolated: 0, ...extra });
  const lots = Array.from({ length: 5 }, () => m({ lone: 5 }));
  const drillsDone = new Set([...drillIdsOf('juntar'), ...drillIdsOf('cadena')]);
  // stage 3 (escalera) with lone pops everywhere: 2 drills of lesson 1 before the game
  let plan = compose(baseInput({ position: posOf(3), drillsDone, metrics: lots }));
  let keys = plan.steps.map((s) => s.key);
  assert.deepEqual(keys, ['findchain', 'quick', 'warmup', 'lesson', 'remedy1', 'game']);
  const r1 = plan.steps[4];
  assert.equal(r1.lessonId, 'juntar');
  assert.deepEqual(r1.drillIds, drillIdsOf('juntar').slice(0, 2));
  assert.equal(r1.remedy, true);
  assert.ok(keys.indexOf('remedy1') < keys.indexOf('game'));

  // a rate under the threshold adds nothing
  plan = compose(baseInput({ position: posOf(3), drillsDone, metrics: Array.from({ length: 5 }, () => m({ lone: 3 })) }));
  assert.equal(plan.steps.some((s) => s.remedy), false, '3 per 30 pieces is the limit, not above it');

  // covered trigger often: one drill of lesson 5, only when that lesson was reached
  const covered = Array.from({ length: 5 }, () => m({ covered: 2 }));
  plan = compose(baseInput({ position: posOf(4), drillsDone: new Set([...drillsDone, ...drillIdsOf('escalera')]), metrics: covered }));
  const rem = plan.steps.filter((s) => s.remedy);
  assert.equal(rem.length, 0, 'disparador has not been taught yet at stage 4 (sandwich is current): nothing to revisit');
  plan = compose(baseInput({ position: posOf(5), drillsDone: new Set([...drillsDone, ...drillIdsOf('disparador')]), metrics: covered }));
  assert.deepEqual(plan.steps.find((s) => s.remedy).drillIds, [drillIdsOf('disparador')[0]]);
  plan = compose(baseInput({ position: posOf(2), drillsDone, metrics: covered }));
  assert.equal(plan.steps.some((s) => s.remedy), false, 'lesson 5 is not reached at stage 2');

  // loose bolitas: card reminder of lesson 1, merged with the drills when both fire
  const loose = Array.from({ length: 5 }, () => m({ isolated: 9 }));
  plan = compose(baseInput({ position: posOf(3), drillsDone, metrics: loose }));
  assert.deepEqual(plan.steps.find((s) => s.remedy).cards, [1]);
  assert.deepEqual(plan.steps.find((s) => s.remedy).drillIds, []);
  const both = Array.from({ length: 5 }, () => m({ isolated: 9, lone: 6 }));
  const merged = remedies(both, new Set(['juntar']), null);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].cards, [1]);
  assert.equal(merged[0].drillIds.length, 2);

  // the stage's own lesson already covers it at stage 1
  plan = compose(baseInput({ position: posOf(1), metrics: lots }));
  assert.equal(plan.steps.some((s) => s.remedy), false);
  // one game is not a pattern, and a few loose moves are not either
  assert.equal(remedies([m({ lone: 9 })], new Set(['juntar']), null).length, 0);
  assert.equal(remedies(Array.from({ length: 5 }, () => m({ isolated: 6, covered: 1 })), new Set(['juntar', 'disparador']), null).length, 0);
  // only the last 5 games count
  const old = [...Array.from({ length: 5 }, () => m()), ...lots];
  assert.equal(remedies(old, new Set(['juntar']), null).length, 0);
});

test('compose: stage 7 plays versus turns (two questions: stones, then fire-or-build), stage 9 real time; no live coach; goal carries the level', () => {
  for (const [stageId, phaseId, level, tempo, rival] of [[7, 1, 1, 'turns', 'apurada'], [7, 4, 2, 'turns', 'paciente']]) {
    const plan = compose(baseInput({ position: posOf(stageId, phaseId), drillsDone: new Set(LESSONS.flatMap((l) => l.drills.map((d) => d.id))) }));
    const game = plan.steps.find((s) => s.kind === 'game');
    assert.equal(game.mode, 'versus');
    assert.equal(game.level, level);
    assert.equal(game.tempo, tempo);
    assert.equal(game.coach, false);
    assert.deepEqual(game.goal, { type: 'beatCpu', level, tempo, speed: 'zen', rival });
    assert.equal(game.rival, rival);
  }
  const p9 = compose(baseInput({ position: posOf(9, 2) }));
  const g9 = p9.steps.find((s) => s.kind === 'game');
  assert.equal(g9.tempo, 'realtime');
  assert.equal(g9.level, 3);
  assert.equal(g9.phase, 2);
  assert.equal(p9.steps.some((s) => s.kind === 'lesson'), false);
  const p8 = compose(baseInput({ position: posOf(8, 2) }));
  assert.equal(p8.steps.find((s) => s.kind === 'game').speed, 'normal');
  const end = compose(baseInput({ position: posOf(10), metrics: [{ pieces: 40, lone: 0, grade: 200, chain: 7, pot: 8, covered: 0, isolated: 0 }] }));
  assert.equal(end.steps.find((s) => s.kind === 'game').goal.n, 8);
});

test('session resume: completed steps are facts in the path log; the next step is the first one missing', () => {
  const { p, clock } = makeStore();
  const plan = compose(baseInput({ id: 'sess1', position: posOf(3) }));
  openSession(p, plan);
  let a = activeSession(p, clock.t);
  assert.equal(a.id, 'sess1');
  assert.deepEqual(a.steps.map((s) => s.key), plan.steps.map((s) => s.key));
  assert.equal(progressOf({ steps: a.steps }, a.done).next, 0);
  tick(clock);
  markStep(p, 'sess1', 'findchain', { n: 3 });
  tick(clock);
  markStep(p, 'sess1', 'quick', { score: 6 });
  tick(clock);
  markStep(p, 'sess1', 'warmup', { n: 2 });
  tick(clock);
  markStep(p, 'sess1', 'lesson');
  a = activeSession(p, clock.t);
  const pr = progressOf({ steps: a.steps }, a.done);
  assert.equal(pr.done, 4);
  assert.equal(a.steps[pr.next].key, 'game');
  assert.equal(stepEntry(p, 'sess1', 'warmup').n, 2);
  assert.equal(stepEntry(p, 'sess1', 'quick').score, 6);
  assert.deepEqual([...doneKeys(p, 'sess1')].sort(), ['findchain', 'lesson', 'quick', 'warmup']);
  tick(clock);
  markStep(p, 'sess1', 'end');
  assert.equal(activeSession(p, clock.t), null, 'a closed session is not resumed');
});

test('session resume works across devices after a merge, and stale sessions are dropped', () => {
  const A = makeStore(5000000);
  const B = makeStore(5000100);
  const plan = compose(baseInput({ id: 'sessX', position: posOf(3) }));
  openSession(A.p, plan);
  tick(A.clock);
  markStep(A.p, 'sessX', 'findchain');
  tick(A.clock);
  markStep(A.p, 'sessX', 'quick');
  tick(A.clock);
  markStep(A.p, 'sessX', 'warmup');
  B.store.mergeRemote(A.store.doc());
  let b = activeSession(B.p, B.clock.t);
  assert.equal(b.id, 'sessX');
  assert.equal(b.steps[progressOf({ steps: b.steps }, b.done).next].key, 'lesson', 'the phone continues where the PC left');
  tick(B.clock);
  markStep(B.p, 'sessX', 'lesson');
  A.store.mergeRemote(B.store.doc());
  b = activeSession(A.p, A.clock.t);
  assert.deepEqual([...b.done].sort(), ['findchain', 'lesson', 'quick', 'warmup']);
  assert.equal(activeSession(A.p, A.clock.t + SESSION_TTL_MS + 1), null);
});

test('previewText: says what comes next in plain Spanish', () => {
  const plan = compose(baseInput({ position: posOf(2) }));
  assert.match(previewText(plan), /Primera cadena|Una cadena|paso nuevo/i);
  const next = compose(baseInput({ position: posOf(8) }));
  assert.match(previewText(next), /una partida/i);
});

// ---------- the free modes under "Más" ----------

test('freeModes: practice after stage 1, the trainer after stage 2, versus after the stones half of stage 7 with only the levels reached', () => {
  const { p, clock } = makeStore();
  const pass = (stageId, phaseId) => {
    for (const ph of stageById(stageId).phases) {
      if (phaseId && ph.id !== phaseId) continue;
      for (let i = 0; i < 2; i++) { tick(clock); recordTry(p, { stageId, phaseId: ph.id, passed: true }); }
    }
  };
  let f = freeModes(p);
  assert.equal(f.practice, false);
  assert.equal(f.pattern, false);
  assert.equal(f.vs.open, false);
  assert.match(f.lines.practice, /etapa 1: Ver los grupos/);
  assert.match(f.lines.pattern, /etapa 2/);
  assert.match(f.lines.vs, /etapa 7/);
  assert.deepEqual([...f.lessons], ['juntar'], 'lessons already reached stay open');
  pass(1);
  f = freeModes(p);
  assert.equal(f.practice, true);
  assert.equal(f.pattern, false);
  assert.equal(f.lines.practice, '');
  assert.deepEqual([...f.lessons].sort(), ['cadena', 'juntar']);
  pass(2);
  assert.equal(freeModes(p).pattern, true);
  for (const id of [3, 4, 5]) pass(id);
  f = freeModes(p);
  assert.equal(f.vs.open, false, 'at stage 6 itself it is still locked');
  assert.equal(f.vs.maxLevel, 1);
  assert.equal(f.lessons.has('piedras'), false, 'the stones lesson waits for stage 7');
  pass(6);
  f = freeModes(p);
  assert.equal(f.vs.open, false, 'stage 7 just started: the stones half is not done');
  assert.equal(f.lessons.has('piedras'), true);
  for (const id of [1, 2, 3]) pass(7, id);
  f = freeModes(p);
  assert.equal(f.vs.open, true);
  assert.equal(f.vs.maxLevel, 2, 'the second half of stage 7 is current: level 2 is reached');
  assert.equal(f.vs.realtime, true, 'the stones half already climbed to real time');
  pass(7); pass(8);
  f = freeModes(p);
  assert.equal(f.vs.maxLevel, 2);
  assert.equal(f.vs.realtime, true, 'stage 9 is current: real time is reached');
  pass(9, 1);
  assert.equal(freeModes(p).vs.maxLevel, 3);
  pass(9, 2);
  assert.equal(freeModes(p).lessons.size, LESSONS.length);
});

// ---- "Seguir jugando": extra games ----
import { extraStep, EXTRA_PIECES } from '../public/src/path/extra.js';
import { supportAt } from '../public/src/path/speedrules.js';

test('extra game: the speed of his current rung, his weakest principle, coach on, never a checkpoint goal', () => {
  const pos = position(makeStore().p);
  const step = extraStep({ position: pos, metrics: [], title: pos.stage.title });
  assert.equal(step.extra, true);
  assert.equal(step.mode, 'practice');
  assert.equal(step.speed, pos.phase.game.speed);
  assert.equal(step.coach, true);
  assert.equal(step.maxPieces, EXTRA_PIECES);
  assert.equal(step.goal.type, 'extra', 'not a goal evaluateGoal knows: it cannot pass or fail a rung');
  const weak = Array.from({ length: 5 }, (_, i) => ({
    id: `m${i}`, pieces: 30, lone: 0, grade: 200, chain: 2, pot: 3, covered: 6, isolated: 0,
  }));
  assert.equal(extraStep({ position: { ...pos, stage: { ...pos.stage, id: 5 } }, metrics: weak }).focus, 'trigger');
});

test('at speed an extra game still gets no hints, no undo and no key-moment pause', () => {
  const s = supportAt('slow');
  assert.equal(s.hints, false);
  assert.equal(s.undo, false);
  assert.equal(s.keyMomentPauses, false);
});
