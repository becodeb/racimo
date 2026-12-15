import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decide, newHistory, critiqueOf, PRAISE_GAP, CRITIQUE_GAP, STREAK,
} from '../public/src/coach/policy.js';

// ---------- fixtures ----------
const bad = (code, text = `mal ${code}`) => ({ kind: 'bad', code, text, problem: text });
const good = (code, text = `bien ${code}`) => ({ kind: 'good', code, text });
const PR = { id: 'junta', short: 'Juntá cada color con su mismo color.', full: 'Dos pegadas ya son medio camino.', here: 'Acá quedó sola.' };
const an = (grade, reasons = [], extra = {}) => ({
  grade, reasons, potentialBefore: 0, potentialAfter: 0, bestChain: 0, loss: grade === 'error' ? 80 : grade === 'imprecision' ? 25 : 0,
  principle: grade === 'imprecision' || grade === 'error' ? PR : null, ...extra,
});
const run = (steps, focus = null, target = 2) => {
  let h = newHistory();
  return steps.map((s) => {
    const d = decide(h, { analysis: s.a, chain: s.chain || 0, focus, target });
    h = d.history;
    return d.say;
  });
};
const meh = an('imprecision', [bad('bumpy')]);
const ok = an('bien', []);

// ---------- policy ----------
test('policy: silent by default, even when the move was not the best', () => {
  const out = run([{ a: ok }, { a: meh }, { a: an('bien', [bad('isolated')]) }, { a: an('error', [bad('bumpy')]) }]);
  assert.deepEqual(out, [null, null, null, null]);
});

test('policy: the first chain is praised, with the chain size', () => {
  const [say] = run([{ a: an('excelente', [good('fired')], { potentialAfter: 0 }), chain: 3 }]);
  assert.equal(say.kind, 'praise');
  assert.match(say.text, /primera cadena de 3/);
});

test('policy: a best move that builds a chain is praised once, the next ones wait for the gap', () => {
  const build = (pb, pa) => ({ a: an('excelente', [good('keeps', `Alargaste de ${pb} a ${pa}`)], { potentialBefore: pb, potentialAfter: pa }) });
  const out = run([build(0, 2), build(2, 3), build(3, 4), build(4, 5)]);
  assert.equal(out[0].kind, 'praise', 'first step of a chain speaks');
  assert.equal(out[1], null, 'inside the praise gap');
  assert.equal(out[2], null);
  assert.equal(out[3].kind, 'praise', `speaks again after ${PRAISE_GAP} moves`);
});

test('policy: a best move that builds nothing stays silent', () => {
  assert.deepEqual(run([{ a: an('excelente', [good('keeps')], { potentialBefore: 3, potentialAfter: 3 }) }, { a: an('excelente') }]), [null, null]);
});

test('policy: three good moves in a row say so once', () => {
  const out = run([{ a: ok }, { a: an('excelente') }, { a: ok }, { a: ok }]);
  assert.equal(out[2].text, `${STREAK} buenas seguidas.`);
  assert.equal(out[3], null, 'the streak starts over');
});

test('policy: the streak line is rare, and "primera cadena" is only said once ever', () => {
  const out = run(Array.from({ length: 12 }, () => ({ a: ok })));
  assert.deepEqual(out.map((x, i) => (x ? i : -1)).filter((i) => i >= 0), [2, 10], 'streak lines are 8 moves apart');
  let h = newHistory();
  const d = decide(h, { analysis: an('excelente', [good('fired')]), chain: 2, target: 2, priorBest: 3 });
  assert.equal(d.say.text, '¡Cadena de 2, armada por vos!');
  h = d.history;
});

test('policy: a mistake about the focus speaks, then the limiter holds the next ones', () => {
  const iso = an('imprecision', [bad('isolated', 'Quedó sola.')]);
  const out = run([{ a: iso }, { a: ok }, { a: ok }, { a: iso }, { a: ok }, { a: iso }], 'join');
  assert.equal(out[0].kind, 'focus');
  assert.equal(out[0].text, PR.short, 'the line is the principle, never a bare "mejor"');
  assert.equal(out[0].why, `${PR.full} ${PR.here}`);
  assert.equal(out[0].fresh, true);
  assert.equal(out[3], null, 'only 3 moves after the last critique');
  assert.equal(CRITIQUE_GAP, 4);
  assert.equal(out[5].kind, 'focus', `${CRITIQUE_GAP} moves went by`);
  assert.equal(run([{ a: iso }, { a: iso }], 'join')[1], null, 'never two in a row');
});

test('policy: an issue the limiter held back can speak a little sooner when it repeats', () => {
  const iso = an('imprecision', [bad('isolated', 'Quedó sola.')]);
  const out = run([{ a: iso }, { a: iso }, { a: ok }, { a: iso }], 'join');
  assert.equal(out[0].kind, 'focus');
  assert.equal(out[1], null, 'held back (consecutive)');
  assert.equal(out[3].kind, 'focus', 'it repeats 3 moves later: it speaks');
  assert.equal(run([{ a: iso }, { a: ok }, { a: ok }, { a: iso }], 'join')[3], null, 'a first repeat is not held: it waits for the gap');
});

test('policy: a mistake outside the focus stays silent', () => {
  assert.deepEqual(run([{ a: an('imprecision', [bad('isolated')]) }], 'trigger'), [null]);
  assert.deepEqual(run([{ a: an('imprecision', [bad('isolated')]) }], null), [null]);
});

test('policy: only imprecision and error count as mistakes', () => {
  assert.deepEqual(run([{ a: an('bien', [bad('isolated')]) }], 'join'), [null]);
  assert.equal(critiqueOf(an('bien', [bad('covered')]), 'trigger'), null);
});

test('policy: big mistakes speak whatever the focus, skip the gap, but never come two in a row', () => {
  const focusMiss = an('imprecision', [bad('isolated', 'sola')]);
  const big = (code) => an('error', [bad(code, `grande ${code}`)], { potentialBefore: 2 });
  const out = run([{ a: focusMiss }, { a: ok }, { a: big('covered') }, { a: big('lowered') }, { a: ok }, { a: big('death') }], 'join');
  assert.equal(out[0].kind, 'focus');
  assert.equal(out[2].kind, 'big', 'two moves after a focus critique: the gap does not apply');
  assert.equal(out[3], null, 'never two in a row');
  assert.equal(out[5].kind, 'big');
  for (const code of ['death', 'col3', 'covered', 'lowered', 'bestfire']) {
    assert.equal(critiqueOf(an('error', [bad(code)]), null).kind, 'big', code);
  }
});

test('policy: a wasted pop is big only when a chain was ready or reachable', () => {
  assert.equal(critiqueOf(an('imprecision', [bad('wasted')]), null), null);
  assert.equal(critiqueOf(an('imprecision', [bad('wasted')], { potentialBefore: 2 }), null).kind, 'big');
  assert.equal(critiqueOf(an('imprecision', [bad('wasted')], { bestChain: 3 }), null).kind, 'big');
  assert.equal(critiqueOf(an('imprecision', [bad('wasted')]), 'lone').kind, 'focus');
});

test('policy: decide never mutates its history', () => {
  const h = newHistory();
  const snap = JSON.stringify(h);
  decide(h, { analysis: an('excelente', [good('fired')]), chain: 3, focus: 'lone', target: 2 });
  assert.equal(JSON.stringify(h), snap);
  assert.equal(decide(h, {}).say, null);
});


test('policy: a focus critique with no principle stays silent; a big one keeps its own reason', () => {
  assert.deepEqual(run([{ a: an('imprecision', [bad('isolated')], { principle: null }) }], 'join'), [null]);
  const big = run([{ a: an('error', [{ ...bad('bestfire'), tiny: 'Había una cadena para disparar.' }], { principle: null }) }]);
  assert.equal(big[0].text, 'Había una cadena para disparar.');
});

test('policy: a mild loss teaches its principle once per game, and not when the move was tiny', () => {
  const mild = an('bien', [good('ok')], { loss: 9, principle: { ...PR, id: 'costados' } });
  const out = run([{ a: mild }, { a: ok }, { a: ok }, { a: ok }, { a: ok }, { a: mild }]);
  assert.equal(out[0].principle, 'costados');
  assert.equal(out[5], null, 'already taught this game');
  assert.deepEqual(run([{ a: an('bien', [], { loss: 3, principle: PR }) }]), [null]);
});

test('policy: a principle seen before is not marked fresh', () => {
  const d = decide(newHistory(), { analysis: an('imprecision', [bad('isolated')]), focus: 'join', known: ['junta'] });
  assert.equal(d.say.fresh, false);
});

// ---------- T19 ----------
test('policy: a chain he already fired earlier in the game is never announced as his first again', () => {
  const a = an('excelente', [good('fired')], { potentialAfter: 0 });
  const d = decide(newHistory(), { analysis: a, chain: 2, firedBefore: 2 });
  assert.ok(!d.say || !/primera/.test(d.say.text), JSON.stringify(d.say));
  const first = decide(newHistory(), { analysis: a, chain: 2 });
  assert.match(first.say.text, /primera cadena de 2/);
  assert.equal(first.history.firstSaid, true);
});

test('policy: only a note about a ready chain offers the board reveal; a streak never does', () => {
  const build = { a: an('excelente', [good('keeps', 'Alargaste')], { potentialBefore: 0, potentialAfter: 2 }) };
  const [say] = run([build]);
  assert.equal(say.reveal, true);
  const calm = an('bien', []);
  const out = run([{ a: calm }, { a: calm }, { a: calm }]);
  const streak = out.find((x) => x && /buenas seguidas/.test(x.text));
  assert.ok(streak, JSON.stringify(out));
  assert.equal(streak.reveal, false);
});
