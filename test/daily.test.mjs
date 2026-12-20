// T35: "Prueba de hoy": the rotation by day, the speed test's grading, the result log (merge-safe) and the report section.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../public/src/progress/store.js';
import { merge } from '../public/src/progress/merge.js';
import { position } from '../public/src/path/progress.js';
import { supportAt } from '../public/src/path/speedrules.js';
import { evaluateGoal } from '../public/src/path/goals.js';
import {
  TESTS, availableTests, dayNumber, dayKey, testOfDay, seedOfDay, testGameStep, missedReady, speedPart, chainGood, chainPart, splitChainSet, chainLimit,
  ideaSet, previousResult, resultEntry, cardRows, logFields, LOG, SPEED_PARTS, SPEED_PIECES,
} from '../public/src/path/daily.js';
import { buildSet } from '../public/src/coach/findchain.js';
import { kindsOfStage } from '../public/src/coach/ideas.js';
import { buildReport, testLine } from '../tools/usage-report.mjs';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}
const clock = (t0 = 1000) => { let t = t0; return () => (t += 1); };
const day = (y, m, d, h = 12) => new Date(y, m - 1, d, h, 0, 0);

test('the test rotates by local day: the same all day, the next one the day after, and chain reading waits for stage 2', () => {
  const morning = day(2026, 12, 20, 0);
  const night = new Date(2026, 11, 20, 23, 59, 59);
  assert.equal(testOfDay(morning, 2), testOfDay(night, 2));
  const seen = [];
  for (let k = 0; k < 6; k++) seen.push(testOfDay(day(2026, 12, 20 + k), 2));
  assert.deepEqual(seen.slice(0, 3).sort(), [...TESTS].sort(), 'three days walk through all three tests');
  assert.deepEqual(seen.slice(0, 3), seen.slice(3, 6), 'then it starts over in the same order');
  assert.equal(dayNumber(day(2026, 12, 21)) - dayNumber(day(2026, 12, 20)), 1);
  assert.equal(dayKey(day(2026, 1, 5)), '2026-01-05');
  assert.deepEqual(availableTests(1), ['speed', 'idea']);
  for (let k = 0; k < 6; k++) assert.notEqual(testOfDay(day(2026, 12, 20 + k), 1), 'chain');
});

test('the seed is the same all day and changes with the day', () => {
  assert.equal(seedOfDay(day(2026, 12, 20, 1)), seedOfDay(day(2026, 12, 20, 22)));
  assert.notEqual(seedOfDay(day(2026, 12, 20)), seedOfDay(day(2026, 12, 21)));
  assert.ok(seedOfDay(day(2026, 12, 20)) > 0);
});

test('a speed-test game is practice with the coach silent and nothing to lean on, whatever the speed', () => {
  const pos = position(createStore({ storage: memoryStorage() }).path);
  const seed = seedOfDay(day(2026, 12, 20));
  const steps = SPEED_PARTS.map((speed) => testGameStep({ position: pos, speed, seed, title: 't' }));
  assert.deepEqual(steps.map((s) => s.speed), ['zen', 'slow', 'normal']);
  for (const s of steps) {
    assert.equal(s.seed, seed, 'the same start for the three speeds');
    assert.equal(s.maxPieces, SPEED_PIECES);
    assert.equal(s.coach, false);
    assert.equal(s.submode, 'test');
    assert.equal(s.extra, true);
    assert.equal(s.goal.type, 'extra');
    assert.equal(evaluateGoal(s.goal, { moves: [], analysis: null }).unverified, true, 'no goal to pass: never a rung');
  }
  assert.equal(supportAt('zen').hints, true, 'zen allows aids by itself: the app turns them off for the test (testGame)');
});

test('good moves and missed ready chains are counted with the coach grading', () => {
  const an = (grade, extra = {}) => ({ grade, bestChain: 0, ...extra });
  const moves = [{ chain: 1 }, { chain: 1 }, { chain: 2 }, { chain: 1 }, { chain: 1 }];
  const analysis = [an('excelente'), an('bien'), an('excelente', { bestChain: 2 }), an('imprecision', { bestChain: 3 }), an('error', { bestChain: 2, longer: true })];
  assert.equal(missedReady(moves, analysis), 1, 'only the move that fired less than the ready chain and was not graded excelente or longer');
  assert.deepEqual(speedPart(moves, analysis), { good: 3, total: 5, missed: 1 });
  assert.deepEqual(speedPart([], null), { good: 0, total: 0, missed: 0 });
});

test('chain reading: a position is good only without wrong taps, at the first piece and on time; the time is the median', () => {
  const ok = { wrong: 0, tries: 1, late: false, gaveUp: false, fired: true, ms: 4000 };
  assert.equal(chainGood(ok), true);
  assert.equal(chainGood({ ...ok, wrong: 1 }), false);
  assert.equal(chainGood({ ...ok, tries: 2 }), false);
  assert.equal(chainGood({ ...ok, late: true, fired: false }), false);
  assert.equal(chainGood(undefined), false);
  const part = chainPart([ok, { ...ok, ms: 6000 }, { ...ok, wrong: 2, ms: 9000 }, { ...ok, late: true, fired: false, ms: 20000 }]);
  assert.deepEqual(part, { good: 2, n: 4, ms: 6000 });
  assert.equal(chainLimit(5000, 2), 15000);
});

test('the chain set splits into two parts with the same mix of lengths and no shared position', () => {
  const set = buildSet({ stage: 4, count: 8, seed: seedOfDay(day(2026, 12, 20)), recent: [] });
  assert.equal(set.length, 8);
  const { untimed, timed } = splitChainSet(set);
  assert.equal(untimed.length, 4);
  assert.equal(timed.length, 4);
  assert.equal(new Set([...untimed, ...timed].map((p) => p.id)).size, 8);
  const lens = (l) => l.map((p) => p.n).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(lens(untimed) - lens(timed)) <= 2, 'alternating from the sorted list keeps the parts even');
  assert.deepEqual(buildSet({ stage: 4, count: 8, seed: seedOfDay(day(2026, 12, 20)), recent: [] }).map((p) => p.id), set.map((p) => p.id), 'same all day');
});

test('the idea check: six positions of the stage idea only, the same all day', () => {
  for (const stage of [1, 2, 3, 5, 6, 9]) {
    const seed = seedOfDay(day(2026, 12, 20));
    const set = ideaSet({ stage, seed });
    assert.equal(set.length, 6, `stage ${stage}`);
    assert.ok(set.every((p) => kindsOfStage(stage).includes(p.kind)), `stage ${stage}: only the ideas of the stage`);
    assert.deepEqual(ideaSet({ stage, seed }).map((p) => p.id), set.map((p) => p.id));
  }
});

const speedEntry = (id, good) => resultEntry({
  id, test: 'speed', day: '2026-12-20', stage: 2, parts: Object.fromEntries(SPEED_PARTS.map((sp, k) => [sp, { good: good - k, total: 15, missed: k }])),
});

test('results are stored by id; the previous one of the same test comes back, never one of another test or the same entry', () => {
  const p = createStore({ storage: memoryStorage(), now: clock(1000) }).path;
  p.upsert(LOG, speedEntry('a', 14));
  p.upsert(LOG, resultEntry({ id: 'i1', test: 'idea', day: '2026-12-21', stage: 2, parts: { idea: { good: 5, n: 6 } } }));
  p.upsert(LOG, speedEntry('b', 12));
  assert.equal(previousResult(p.log(LOG), 'speed', 'b').id, 'a');
  assert.equal(previousResult(p.log(LOG), 'speed', 'a').id, 'b');
  assert.equal(previousResult(p.log(LOG), 'chain', 'x'), null);
  assert.equal(previousResult(p.log(LOG), 'idea', 'i1'), null);
});

test('merge-safe: two devices that took different tests agree, and the card of either one shows the other one as "antes"', () => {
  const a = createStore({ storage: memoryStorage(), now: clock(1000) });
  const b = createStore({ storage: memoryStorage(), now: clock(5000) });
  a.path.upsert(LOG, speedEntry('a', 14));
  b.path.upsert(LOG, speedEntry('b', 12));
  b.path.upsert(LOG, resultEntry({ id: 'c', test: 'chain', day: '2026-12-22', stage: 2, parts: { untimed: { good: 3, n: 4, ms: 7000 }, timed: { good: 2, n: 4, ms: 6000 } } }));
  const ab = merge(a.doc(), b.doc());
  const ba = merge(b.doc(), a.doc());
  assert.deepEqual(ab, ba);
  assert.deepEqual(ab.path.logs[LOG].map((e) => e.id).sort(), ['a', 'b', 'c']);
  a.mergeRemote(b.doc());
  assert.equal(previousResult(a.path.log(LOG), 'speed', 'new').id, 'b', 'the newest of the merged log is the previous one');
  assert.equal(a.path.log(LOG).length, 3);
});

test('the card rows: per speed %, missed chains (only once chains are known) and the previous result under each', () => {
  const now = speedEntry('b', 12);
  const prev = speedEntry('a', 14);
  const rows = cardRows(now, prev);
  assert.deepEqual(rows.map((r) => r.label), ['Sin reloj', 'Lento', 'Normal']);
  assert.deepEqual([rows[0].now, rows[0].detail, rows[0].before], ['80 %', '0 cadenas perdidas', '93 % · 0 cadenas perdidas']);
  assert.deepEqual([rows[1].now, rows[1].detail], ['73 %', '1 cadena perdida']);
  assert.ok(cardRows(now, prev, { chains: false }).every((r) => !/cadena/.test(r.detail + r.before)), 'stage 1 never names chains');
  assert.equal(cardRows(now, null)[0].before, '');
  const chain = resultEntry({ id: 'c', test: 'chain', day: 'd', stage: 2, parts: { untimed: { good: 3, n: 4, ms: 7500 }, timed: { good: 2, n: 4, ms: 6000 } } });
  assert.deepEqual(cardRows(chain, null).map((r) => [r.now, r.detail]), [['3 de 4', '7,5 s'], ['2 de 4', '6,0 s']]);
  const idea = resultEntry({ id: 'i', test: 'idea', day: 'd', stage: 2, parts: { idea: { good: 5, n: 6 } } });
  assert.equal(cardRows(idea, resultEntry({ id: 'j', test: 'idea', day: 'e', stage: 2, parts: { idea: { good: 4, n: 6 } } }))[0].before, '4 de 6');
});

test('the report has a PRUEBAS section with the history of each test', async () => {
  const entries = [speedEntry('a', 14), speedEntry('b', 12)];
  const evs = [{ type: 'app_open', t: 100, id: 'o' }];
  let t = 1000;
  for (const e of entries) {
    evs.push({ type: 'test_start', t: t += 10, id: `s${e.id}`, test: 'speed', day: e.day, stage: 2 });
    evs.push({ type: 'test_result', t: t += 10, id: `r${e.id}`, test: 'speed', day: e.day, stage: 2, ...logFields(e) });
  }
  evs.push({ type: 'test_start', t: t += 10, id: 'sc', test: 'chain', day: '2026-12-21', stage: 2 });
  evs.push({ type: 'test_start', t: t += 10, id: 'si', test: 'idea', day: '2026-12-22', stage: 2 });
  evs.push({ type: 'test_result', t: t += 10, id: 'ri', test: 'idea', day: '2026-12-22', stage: 2, good: 5, n: 6 });
  const text = await buildReport('P'.repeat(22), evs, { analysis: false });
  assert.match(text, /PRUEBAS/);
  assert.match(text, /speed: started 2, finished 2/);
  assert.match(text, /chain: started 1, finished 0 \(1 left halfway\)/);
  assert.match(text, /idea: started 1, finished 1/);
  assert.match(text, /Sin reloj 93% good, 0 missed chains {2}\| {2}Lento 87% good, 1 missed chains/);
  assert.match(text, /first try 5\/6/);
  assert.equal(testLine({ test: 'chain', day: 'd', untimed_good: 3, untimed_n: 4, untimed_ms: 7000, timed_good: 2, timed_n: 4, timed_ms: 5000 }).includes('timed 2/4 in 5.0s'), true);
  assert.match(await buildReport('P'.repeat(22), [{ type: 'app_open', t: 100, id: 'o' }], { analysis: false }), /PRUEBAS[^\n]*\n {2}-/);
});
