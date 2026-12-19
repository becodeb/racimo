// T29c: "Seguir jugando" after the day's session: the coach game, the rivals' ladder, Contrarreloj, and the coach's live voice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../public/src/progress/store.js';
import { position } from '../public/src/path/progress.js';
import {
  coachGameStep, timeAttackStep, rivalStep, rivalRungs, streakOf, previewSteps, SUBMODES, RIVAL_LADDER, TIME_ATTACK_MS,
} from '../public/src/path/extra.js';
import { supportAt } from '../public/src/path/speedrules.js';
import { mentorSay } from '../public/src/coach/mentor.js';
import { plainWhere, putPlain, putPhrase } from '../public/src/coach/text.js';
import { whyOf } from '../public/src/path/fixes.js';
import { allowedAtStage } from '../public/src/path/concepts.js';
import { evaluateGoal } from '../public/src/path/goals.js';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}
const makeStore = () => createStore({ storage: memoryStorage(), now: () => 5000000 });
const pos = () => position(makeStore().path);

// ---------- the steps ----------
test('coach game: zen, coach on, endless, practice that can never pass a rung', () => {
  const step = coachGameStep({ position: pos(), metrics: [], title: 't' });
  assert.equal(step.submode, 'coach');
  assert.equal(step.speed, 'zen');
  assert.equal(step.coach, true);
  assert.equal(step.extra, true);
  assert.ok(!step.maxPieces, 'no piece limit: it ends with Terminar or a full board');
  assert.equal(step.goal.type, 'extra');
  // zen is the only speed where undo, hints and the coach are all allowed
  const s = supportAt(step.speed);
  assert.equal(s.undo && s.hints && s.coach, true);
});

test('Contrarreloj: two minutes at his pace, coach off, still never a rung', () => {
  const step = timeAttackStep({ position: pos(), metrics: [], title: 't' });
  assert.equal(step.submode, 'timeattack');
  assert.equal(step.timeLimit, TIME_ATTACK_MS);
  assert.equal(TIME_ATTACK_MS, 120000);
  assert.equal(step.coach, false);
  assert.equal(step.extra, true);
  assert.equal(supportAt(step.speed).undo, false, 'the real game has no undo');
});

test('every extra kind is flagged extra with its own submode (the usage log tells them apart)', () => {
  const p = pos();
  const steps = [coachGameStep({ position: p }), timeAttackStep({ position: p }), rivalStep({ position: p, rungId: 'apurada' })];
  assert.deepEqual(steps.map((s) => s.submode).sort(), ['coach', 'rival', 'timeattack']);
  assert.ok(steps.every((s) => s.extra === true));
  assert.ok(SUBMODES.includes('preview'));
  assert.ok(previewSteps({ position: p }).filter((s) => s.kind === 'game').every((s) => s.submode === 'preview' && s.extra));
});

test('a rival game never counts: path.js only evaluates the goal of steps that are not extra', () => {
  // the contract path.js relies on: `extra` games skip evaluateGoal entirely; and if one slipped through, a rival win only
  // counts as a try for the same level/tempo, which an extra step never records (recordTry is gated by `!ev.unverified`).
  const step = rivalStep({ position: pos(), rungId: 'apurada', tempo: 'turns' });
  assert.equal(step.extra, true);
  assert.equal(step.goal.type, 'beatCpu');
  assert.equal(evaluateGoal({ type: 'extra', speed: 'zen' }, { kind: 'practice', moves: [], analysis: null, speed: 'zen' }).passed, false);
});

// ---------- the ladder ----------
const ROW1 = ['apurada', 'paciente', 'contragolpe', 'fuerte'];
const NEW = ['torre', 'avara', 'espejo', 'llovizna', 'caotica'];
const RT = ROW1.map((id) => `${id}-rt`);

test('rival ladder: four rows (turns, new styles by turns, real time, Experta); beating one opens the next', () => {
  assert.deepEqual(RIVAL_LADDER.map((r) => r.id), [...ROW1, ...NEW, ...RT, 'experta', 'experta-rt']);
  assert.deepEqual(RIVAL_LADDER.map((r) => r.row), [...Array(4).fill(1), ...Array(5).fill(2), ...Array(4).fill(3), 4, 4]);
  assert.ok(RIVAL_LADDER.filter((r) => r.row === 2).every((r) => r.tempo === 'turns'));
  const state = (beaten) => rivalRungs(beaten).map((r) => r.state[0]).join('');
  const rest = (n) => 'l'.repeat(15 - n);
  assert.equal(state([]), `o${rest(1)}`);
  assert.equal(state(['apurada']), `bo${rest(2)}`);
  assert.equal(state(ROW1.slice(0, 3)), `bbbo${rest(4)}`);
  // a set in any order (two devices) gives the same ladder
  assert.equal(state(['paciente', 'apurada']), `bbo${rest(3)}`);
  // beating a rival never opens a later one by itself: a stray id further down leaves the open rung where it was
  assert.equal(rivalRungs(['apurada', 'espejo']).find((r) => r.state === 'open').id, 'paciente');
  assert.equal(rivalRungs([...ROW1, ...NEW]).find((r) => r.state === 'open').id, 'apurada-rt');
  assert.equal(rivalRungs([...ROW1, ...NEW, ...RT]).find((r) => r.state === 'open').id, 'experta');
  assert.equal(rivalRungs([...ROW1, ...NEW, ...RT, 'experta']).find((r) => r.state === 'open').id, 'experta-rt');
  assert.equal(rivalRungs([...ROW1, ...NEW, ...RT, 'experta', 'experta-rt']).find((r) => r.state === 'open'), undefined);
});

test('rival steps: rows 1 and 2 and the first Experta are by turns, row 3 and the last Experta real time at Lento', () => {
  const p = pos();
  const turns = rivalStep({ position: p, rungId: 'paciente' });
  assert.equal(turns.tempo, 'turns');
  assert.equal(turns.speed, 'zen');
  assert.equal(turns.rival, 'paciente');
  const rt = rivalStep({ position: p, rungId: 'contragolpe-rt' });
  assert.equal(rt.tempo, 'realtime');
  assert.equal(rt.speed, 'slow');
  assert.equal(rt.rival, 'contragolpe');
  assert.equal(rt.rungId, 'contragolpe-rt');
  const strong = rivalStep({ position: p, rungId: 'fuerte' });
  assert.equal(strong.level, 3);
  assert.equal(strong.rival, undefined);
  const strongRt = rivalStep({ position: p, rungId: 'fuerte-rt' });
  assert.equal(strongRt.level, 3);
  assert.equal(strongRt.tempo, 'realtime');
  const expert = rivalStep({ position: p, rungId: 'experta' });
  assert.equal(expert.level, 4);
  assert.equal(expert.rivalName, 'Experta');
  assert.equal(expert.tempo, 'turns');
  assert.equal(rivalStep({ position: p, rungId: 'experta-rt' }).tempo, 'realtime');
});

test('his saved state (row 1 beaten, nothing else) opens the first new rival and nothing past it', () => {
  // saved on 2026-12-18: the four rivals by turns beaten; the old ladder had apurada-rt open
  const store = makeStore();
  for (const id of ROW1) store.path.add('rivalsBeaten', id);
  const rungs = rivalRungs(store.path.setIds('rivalsBeaten'));
  assert.deepEqual(rungs.filter((r) => r.row === 1).map((r) => r.state), ['beaten', 'beaten', 'beaten', 'beaten']);
  assert.deepEqual(rungs.filter((r) => r.row === 2).map((r) => `${r.id}:${r.state}`), ['torre:open', 'avara:locked', 'espejo:locked', 'llovizna:locked', 'caotica:locked']);
  assert.ok(rungs.filter((r) => r.row > 2).every((r) => r.state === 'locked'));
  // the new row plays as a rival step with its own style, by turns
  const step = rivalStep({ position: pos(), rungId: 'torre' });
  assert.equal(step.rival, 'torre');
  assert.equal(step.tempo, 'turns');
  assert.equal(step.rivalName, 'Torre');
  // winning it (merge-safe set) opens the next one, and a second device that only knows row 1 merges cleanly
  const other = makeStore();
  store.path.add('rivalsBeaten', 'torre');
  other.path.add('rivalsBeaten', 'apurada');
  other.mergeRemote(store.doc());
  assert.equal(rivalRungs(other.path.setIds('rivalsBeaten')).find((r) => r.state === 'open').id, 'avara');
});

test('the streak is the wins in a row, newest first', () => {
  const runs = [{ won: 1, t: 1 }, { won: 0, t: 2 }, { won: 1, t: 3 }, { won: 1, t: 4 }];
  assert.equal(streakOf(runs), 2);
  assert.equal(streakOf([{ won: 0, t: 9 }, { won: 1, t: 1 }]), 0);
  assert.equal(streakOf([]), 0);
});

test('the ladder and the record are merge-safe containers: a set, a log and a max', () => {
  const a = makeStore();
  const b = makeStore();
  a.path.add('rivalsBeaten', 'apurada');
  b.path.add('rivalsBeaten', 'paciente');
  a.path.add('rivalsBeaten', 'apurada-rt');
  b.path.add('rivalsBeaten', 'experta');
  a.path.upsert('rivalRuns', { id: 'g1', rival: 'apurada', won: 1 });
  a.path.raise('timeAttackBest', 900);
  b.path.raise('timeAttackBest', 1200);
  a.mergeRemote(b.doc());
  assert.deepEqual(a.path.setIds('rivalsBeaten').sort(), ['apurada', 'apurada-rt', 'experta', 'paciente']);
  assert.equal(a.path.max('timeAttackBest'), 1200, 'the record only goes up');
  assert.equal(a.path.log('rivalRuns').length, 1);
});

// ---------- the coach's live voice ----------
const PR = {
  id: 'junta', short: 'Juntá cada color con su color.', full: 'Dos pegadas ya son medio camino.', here: 'La marcada quedó sola.',
};
const analysis = (grade, extra = {}) => ({
  grade,
  loss: grade === 'excelente' ? 0 : 30,
  reasons: grade === 'imprecision' ? [{ kind: 'bad', code: 'isolated', problem: 'El azul quedó solo, en la columna 3.', text: 'El azul quedó solo.', tiny: 'El azul quedó solo.' }] : [{ kind: 'good', code: 'joined3', text: 'Juntaste 3 del mismo color.' }],
  principle: grade === 'excelente' ? null : PR,
  best: { col: 4, rot: 0 },
  bestCol: 4,
  tag: null,
  ...extra,
});
const pair = { axis: 3, child: 1 };

test('mentor: every move gets an answer, good ones praised and weak ones explained with what was better', () => {
  const best = mentorSay({ analysis: analysis('excelente'), pair });
  assert.equal(best.kind, 'praise');
  assert.match(best.text, /mejor/);
  const weak = mentorSay({ analysis: analysis('imprecision'), pair });
  assert.equal(weak.kind, 'big');
  assert.equal(weak.text, PR.short);
  assert.match(weak.why, /quedó solo/, 'what happened');
  assert.match(weak.why, /medio camino/, 'the idea');
  assert.match(weak.why, /Era mejor poner el azul abajo y el rojo arriba/, 'what was better, in colours');
  const mild = mentorSay({ analysis: analysis('bien'), pair });
  assert.equal(mild.kind, 'focus');
  assert.ok(mild.why.length > 0);
  const ok = mentorSay({ analysis: { ...analysis('bien'), principle: null }, pair });
  assert.equal(ok.kind, 'praise');
});

test('mentor: no position words in the sentences (the board shows where), colour words only', () => {
  for (const grade of ['excelente', 'bien', 'imprecision', 'error']) {
    const s = mentorSay({ analysis: analysis(grade), pair });
    assert.doesNotMatch(`${s.text} ${s.why}`, /en la columna \d|en las columnas/, grade);
  }
  const horizontal = mentorSay({ analysis: { ...analysis('imprecision'), best: { col: 2, rot: 1 } }, pair });
  assert.match(horizontal.why, /lado a lado/);
});

test('mentor: a chain he fired is named only when he has met chains', () => {
  const a = analysis('excelente');
  assert.match(mentorSay({ analysis: a, chain: 3, pair }).text, /Cadena de 3/);
  assert.doesNotMatch(mentorSay({ analysis: a, chain: 3, pair, allowed: allowedAtStage(1) }).text, /Cadena/);
});

test('mentor: a longer chain left ready is praised as such', () => {
  const s = mentorSay({ analysis: analysis('bien', { longer: 4 }), chain: 0, pair });
  assert.match(s.text, /Armaste una de 4/);
  assert.equal(s.kind, 'praise');
});

// ---------- copy: no "en la columna N" where the board already shows the move ----------
test('plainWhere drops "en la columna N" and keeps the idea', () => {
  const cases = [
    ['Pusiste el verde en la columna 4, lejos de otro verde, y quedó solo.', 'Pusiste el verde, lejos de otro verde, y quedó solo.'],
    ['Tapaste el lugar donde iba el rojo, en la columna 2.', 'Tapaste el lugar donde iba el rojo.'],
    ['Poné el verde en la columna 2 y el azul en la columna 3.', 'Poné el verde y el azul.'],
    ['Dos bolitas rojas en las columnas 2 y 3.', 'Dos bolitas rojas.'],
    ['El rojo de la columna 5 quedó solo.', 'El rojo quedó solo.'],
  ];
  for (const [from, to] of cases) assert.equal(plainWhere(from), to);
  // "la columna 3" as the place where you lose is not a placement
  assert.equal(plainWhere('Con esa pieza la columna 3 llega hasta arriba.'), 'Con esa pieza la columna 3 llega hasta arriba.');
});

test('the "Cómo jugué" card says the idea without the column', () => {
  const a = { reasons: [{ kind: 'bad', code: 'isolated', problem: 'Pusiste el rojo en la columna 6, lejos de otro rojo.' }], bestChain: 0 };
  assert.equal(whyOf(a, 0, null), 'Pusiste el rojo, lejos de otro rojo.');
});

test('putPlain tells a placement by colours only', () => {
  assert.equal(putPlain({ axis: 1, child: 3 }, 0), 'el rojo abajo y el azul arriba');
  assert.equal(putPlain({ axis: 1, child: 3 }, 2), 'el azul abajo y el rojo arriba');
  assert.match(putPlain({ axis: 1, child: 3 }, 1), /lado a lado/);
  assert.doesNotMatch(putPlain({ axis: 1, child: 3 }, 0), /columna/);
  assert.match(putPhrase({ axis: 1, child: 3 }, 0, 0), /columna/, 'the older phrase keeps its column for the places that need it');
});
