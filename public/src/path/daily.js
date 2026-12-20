// "Prueba de hoy": one short test a day in "Seguir jugando", so he (and we) can see whether he improves and understands the
// strategies (pure, no DOM). The test is picked by the local day, so it is the same all day and the next day moves to the next.
//   speed  the same seeded start played 15 pieces at Sin reloj, Lento and Normal, coach silent; per speed: % good moves
//          (excelente or bien, graded by the coach's own analysis) and ready chains missed
//   chain  "Encontrá la cadena": 4 positions untimed, then 4 others against a time bar; accuracy and time of each part
//   idea   6 positions of the idea of his stage (the "¿Dónde va?" bank), untimed, no hints; how many right at the first try
// A result is a log entry of the path document (merge-safe, union by id) and never counts toward a rung.

import { scoreOf } from '../coach/howplayed.js';
import { FIND } from '../coach/findchain.js';
import { RUNG_LABEL } from './stages.js';
import { buildRound, bankPositions } from '../coach/speeddrill.js';
import { kindsOfStage } from '../coach/ideas.js';

export const TESTS = ['speed', 'chain', 'idea'];
export const TEST_TITLE = { speed: 'Tres velocidades', chain: 'Cadenas contra el reloj', idea: 'Tu idea de hoy' };
export const TEST_SUB = { speed: 'Misma partida, 15 piezas', chain: '4 sin reloj y 4 con reloj', idea: '6 posiciones, sin pistas' };
export const SPEED_PARTS = ['zen', 'slow', 'normal'];
export const SPEED_PIECES = 15;
export const CHAIN_EACH = 4; // positions in each part
export const IDEA_COUNT = 6;
export const LOG = 'tests';

/** The tests he can take at a stage: chain reading starts where chains are met (stage 2). */
export const availableTests = (stageId) => TESTS.filter((t) => t !== 'chain' || (stageId || 0) >= FIND.from);

/** Local calendar day as a number (days since 1970 of the Y-M-D he sees on the wall), so the day changes at his midnight. */
export const dayNumber = (d = new Date()) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Today's test: deterministic from the date alone, among the tests available at his stage. */
export function testOfDay(date = new Date(), stageId = 2) {
  const list = availableTests(stageId);
  return list[dayNumber(date) % list.length];
}

/** The seed of the speed test's game: the same for the three speeds, and for the whole day. */
export function seedOfDay(date = new Date()) {
  let h = 0x811c9dc5;
  const s = `racimo-prueba-${dayKey(date)}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0 || 1;
}

/** A game of the speed test: practice, coach silent, no hints, no undo (flagged `test`), the seed fixed by the day. */
export function testGameStep({
  position, speed, seed, title = '',
}) {
  return {
    key: 'extra',
    kind: 'game',
    mode: 'practice',
    speed,
    colors: 4,
    maxPieces: SPEED_PIECES,
    goal: { type: 'extra', speed },
    goalText: '',
    coach: false,
    focus: null,
    stage: position.endless ? 10 : position.stage.id,
    phase: position.phase.id,
    title,
    extra: true,
    submode: 'test',
    test: 'speed',
    seed,
  };
}

/** Moves where a chain was ready and he fired less (the same rule as "Cómo jugué": coach/howplayed.js momentsOf). */
export function missedReady(moves, analysis) {
  let n = 0;
  (analysis || []).forEach((a, i) => {
    const m = moves[i];
    if (!a || !m) return;
    if ((a.bestChain || 0) >= 2 && (m.chain || 0) < a.bestChain && a.grade !== 'excelente' && !a.longer) n++;
  });
  return n;
}

/** One speed of the speed test: {good, total, missed}. */
export function speedPart(moves, analysis) {
  const s = scoreOf(analysis);
  return { good: s.good, total: s.total, missed: missedReady(moves, analysis) };
}

/** Whole numbers: the share of good moves of a part. */
export const percent = (good, total) => (total ? Math.round((100 * good) / total) : 0);

/** One position of the chain test: good only when read in order without a wrong tap, fired at the first piece, and on time. */
export const chainGood = (r) => !!r && r.wrong === 0 && r.tries === 1 && !r.late && !r.gaveUp;

/** One part of the chain test: {good, n, ms} (ms = median time to fire, over the positions he fired). */
export function chainPart(results) {
  const times = results.filter((r) => r.fired && r.ms > 0).map((r) => r.ms).sort((a, b) => a - b);
  const mid = times.length ? (times[(times.length - 1) >> 1] + times[times.length >> 1]) / 2 : 0;
  return { good: results.filter(chainGood).length, n: results.length, ms: Math.round(mid) };
}

/**
 * The positions of the chain test, sorted from the easiest: every other one goes to the untimed part and the rest to the timed
 * one, so both parts hold the same mix of chain lengths and the comparison is about the clock, not the positions.
 */
export function splitChainSet(positions) {
  return { untimed: positions.filter((_, i) => i % 2 === 0), timed: positions.filter((_, i) => i % 2 === 1) };
}

/**
 * The six positions of the idea check: only the ideas of his stage (no review of earlier ones, no positions of his own games, so
 * the set is the same all day), the sparse ones first.
 */
export function ideaSet({ stage = 2, seed = 1, count = IDEA_COUNT } = {}) {
  const kinds = kindsOfStage(stage);
  return buildRound({
    own: [], bank: bankPositions().filter((p) => kinds.includes(p.kind)), count, seed, recent: [], stageId: stage,
  });
}

/** The time bar of a chain position: the adaptive time per piece of the "¿Dónde va?" drill, a share for each group to read. */
export const chainLimit = (ms, n) => Math.round(ms * (n + 1));

/** The stored entry of a finished test. `parts` are the numbers of each part (see speedPart / chainPart); idea: {good, n}. */
export function resultEntry({
  id, test, day, stage, parts,
}) {
  return {
    id, test, day, stage, parts,
  };
}

/** His previous result of the same test (the newest one before this entry, or the newest one when `exceptId` is empty). */
export function previousResult(log, test, exceptId = '') {
  return log.filter((e) => e.test === test && e.id !== exceptId).sort((a, b) => (b.t - a.t) || (a.id < b.id ? 1 : -1))[0] || null;
}

const secs = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;

/**
 * The card of a result as rows: [{label, now, detail, before}]. `now` is the number to read ("73 %", "3 de 4"), `detail` the
 * small line under it ("1 cadena perdida", "7,5 s") and `before` his previous result of the same part, one short string.
 * `chains` is false when the stage has not met chains (the missed-chain count would name them).
 */
export function cardRows(entry, prev, { chains = true } = {}) {
  const p = entry.parts;
  const q = prev ? prev.parts : null;
  const missed = (n) => `${n} ${n === 1 ? 'cadena perdida' : 'cadenas perdidas'}`;
  if (entry.test === 'speed') {
    const row = (x) => (x ? { now: `${percent(x.good, x.total)} %`, detail: chains ? missed(x.missed) : '' } : { now: '', detail: '' });
    const old = (x) => (x ? `${percent(x.good, x.total)} %${chains ? ` · ${missed(x.missed)}` : ''}` : '');
    return SPEED_PARTS.map((sp) => ({ label: RUNG_LABEL[sp], ...row(p[sp]), before: q && q[sp] ? old(q[sp]) : '' }));
  }
  if (entry.test === 'chain') {
    const row = (x) => (x ? { now: `${x.good} de ${x.n}`, detail: x.ms ? secs(x.ms) : '' } : { now: '', detail: '' });
    const old = (x) => (x ? `${x.good} de ${x.n}${x.ms ? ` · ${secs(x.ms)}` : ''}` : '');
    return [
      { label: 'Sin reloj', ...row(p.untimed), before: q && q.untimed ? old(q.untimed) : '' },
      { label: 'Con reloj', ...row(p.timed), before: q && q.timed ? old(q.timed) : '' },
    ];
  }
  return [{
    label: 'A la primera', now: `${p.idea.good} de ${p.idea.n}`, detail: '', before: q && q.idea ? `${q.idea.good} de ${q.idea.n}` : '',
  }];
}

/** The numbers the usage log carries for a result (flat, so the report reads them without knowing the shapes). */
export function logFields(entry) {
  const p = entry.parts;
  if (entry.test === 'speed') {
    return Object.fromEntries(SPEED_PARTS.flatMap((sp) => [[`${sp}_good`, p[sp].good], [`${sp}_total`, p[sp].total], [`${sp}_missed`, p[sp].missed]]));
  }
  if (entry.test === 'chain') {
    return {
      untimed_good: p.untimed.good, untimed_n: p.untimed.n, untimed_ms: p.untimed.ms, timed_good: p.timed.good, timed_n: p.timed.n, timed_ms: p.timed.ms,
    };
  }
  return { good: p.idea.good, n: p.idea.n };
}

