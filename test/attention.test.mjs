import test from 'node:test';
import assert from 'node:assert/strict';
import { FOCI } from '../public/src/coach/policy.js';
import { pickFocus, allowedFoci, STAGE_FOCUS } from '../public/src/path/focus.js';
import { compose } from '../public/src/path/session.js';
import { STAGES } from '../public/src/path/stages.js';
import { keyMomentWanted, keyFound, KEY_MIN_PIECES } from '../public/src/path/keymoment.js';
import { missedChance, recapEligible } from '../public/src/path/recap.js';

const bad = (code, text = `mal ${code}`) => ({ kind: 'bad', code, text, problem: text });
const an = (grade, reasons = [], extra = {}) => ({
  grade, reasons, potentialBefore: 0, potentialAfter: 0, bestChain: 0, loss: grade === 'error' ? 80 : grade === 'imprecision' ? 25 : 0, ...extra,
});

// ---------- focus ----------
const metric = (extra = {}) => ({
  id: Math.random().toString(36), pieces: 30, lone: 0, grade: 200, chain: 2, pot: 2, covered: 0, isolated: 0, ...extra,
});

test('focus: the stage decides when nothing is weak', () => {
  for (const s of STAGES) assert.ok(Object.keys(FOCI).includes(STAGE_FOCUS[s.id]), `stage ${s.id}`);
  assert.equal(pickFocus({ stageId: 1, metrics: [] }), 'lone');
  assert.equal(pickFocus({ stageId: 3, metrics: [metric(), metric()] }), 'stairs');
  assert.equal(pickFocus({ stageId: 5, metrics: [] }), 'trigger');
});

test('focus: the weakest recent metric wins, but only among the foci the stage allows', () => {
  const lots = Array.from({ length: 4 }, () => metric({ covered: 5 }));
  assert.equal(pickFocus({ stageId: 5, metrics: lots }), 'trigger');
  assert.equal(pickFocus({ stageId: 4, metrics: lots }), 'stairs', 'the trigger is not taught before stage 5');
  assert.equal(pickFocus({ stageId: 1, metrics: lots }), 'lone', 'the trigger is not taught at stage 1');
  assert.deepEqual(allowedFoci(1), ['lone', 'join']);
  assert.deepEqual(allowedFoci(2), ['lone', 'join']);
  assert.deepEqual(allowedFoci(3), ['lone', 'join', 'stairs']);
  const loose = Array.from({ length: 4 }, () => metric({ isolated: 15 }));
  assert.equal(pickFocus({ stageId: 3, metrics: loose }), 'join');
  const both = Array.from({ length: 4 }, () => metric({ isolated: 12, lone: 9 }));
  assert.equal(pickFocus({ stageId: 3, metrics: both }), 'lone', 'the one furthest over its threshold');
});

test('focus: one game is not a pattern', () => {
  assert.equal(pickFocus({ stageId: 3, metrics: [metric({ covered: 9 })] }), 'stairs');
});

test('focus: compose puts the focus in the game step', () => {
  const pos = { stage: STAGES[4], phase: STAGES[4].phases[0], endless: false };
  const plan = compose({
    id: 's', position: pos, drillsDone: new Set(), cardsSeen: new Set(), metrics: Array.from({ length: 3 }, () => metric({ covered: 4 })),
  });
  assert.equal(plan.steps.find((s) => s.kind === 'game').focus, 'trigger');
  assert.equal(plan.steps.some((s) => s.kind === 'review'), false, 'no always-on review step');
  assert.doesNotThrow(() => JSON.stringify(plan));
});

// ---------- momento clave ----------
test('key moment: never in the first pieces, needs a chain of the target size now', () => {
  const base = { pieces: 8, bestChain: 3, target: 3 };
  assert.equal(keyMomentWanted(base), true);
  assert.equal(keyMomentWanted({ ...base, pieces: KEY_MIN_PIECES - 1 }), false);
  assert.equal(keyMomentWanted({ ...base, pieces: KEY_MIN_PIECES }), true);
  assert.equal(keyMomentWanted({ ...base, bestChain: 2 }), false, 'below the target');
  assert.equal(keyMomentWanted({ ...base, bestChain: 0, target: 0 }), false, 'no chain at all');
});

test('key moment: at most once per game', () => {
  assert.equal(keyMomentWanted({ pieces: 9, bestChain: 4, target: 3, done: true }), false);
});

test('key moment: not in two consecutive games when he skipped the last one', () => {
  const base = { pieces: 9, bestChain: 3, target: 3 };
  assert.equal(keyMomentWanted({ ...base, lastMoment: { id: 'g1', skipped: 1 }, lastGameId: 'g1' }), false);
  assert.equal(keyMomentWanted({ ...base, lastMoment: { id: 'g1', skipped: 1 }, lastGameId: 'g2' }), true, 'a game went by since');
  assert.equal(keyMomentWanted({ ...base, lastMoment: { id: 'g1', skipped: 0 }, lastGameId: 'g1' }), true, 'he did play it');
});

test('key moment: found by firing the target chain or playing the best placement', () => {
  assert.equal(keyFound({ chain: 3, target: 3, isBest: false }), true);
  assert.equal(keyFound({ chain: 0, target: 3, isBest: true }), true);
  assert.equal(keyFound({ chain: 1, target: 3, isBest: false }), false);
});

// ---------- recap ----------
test('recap: a missed chain of the target size or a big-loss mistake; the biggest loss wins', () => {
  const moves = [{ chain: 0 }, { chain: 0 }, { chain: 1 }, { chain: 0 }];
  const analysis = [
    an('excelente'),
    an('imprecision', [bad('bestfire')], { bestChain: 3, loss: 30 }),
    an('imprecision', [bad('wasted')], { bestChain: 3, loss: 60 }),
    an('error', [bad('covered')], { loss: 45 }),
  ];
  const m = missedChance(moves, analysis, 3);
  assert.deepEqual(m, { index: 2, kind: 'chain', loss: 60 });
  assert.equal(missedChance(moves, analysis.slice(0, 2), 4), null, 'a chain below the target is not a missed chance');
  assert.deepEqual(missedChance([{ chain: 0 }], [an('error', [bad('death')], { loss: 99 })], 2), { index: 0, kind: 'big', loss: 99 });
  assert.equal(missedChance(moves, null, 3), null);
  assert.equal(missedChance([{ chain: 3 }], [an('imprecision', [], { bestChain: 3 })], 3), null, 'he did fire it');
  assert.equal(missedChance([{ chain: 0 }], [an('imprecision', [bad('bumpy')])], 2), null, 'a small mistake is not a recap');
});

test('recap: only with a missed chance and none in the last two sessions', () => {
  const missed = { index: 1, kind: 'chain', loss: 30 };
  assert.equal(recapEligible({ missed: null, recaps: [], recentSids: [] }), false);
  assert.equal(recapEligible({ missed, recaps: [], recentSids: ['s2', 's1'] }), true);
  assert.equal(recapEligible({ missed, recaps: [{ sid: 's2' }], recentSids: ['s2', 's1'] }), false);
  assert.equal(recapEligible({ missed, recaps: [{ sid: 's1' }], recentSids: ['s2', 's1'] }), false);
  assert.equal(recapEligible({ missed, recaps: [{ sid: 's0' }], recentSids: ['s2', 's1', 's0'] }), true, 'only the last two count');
});

