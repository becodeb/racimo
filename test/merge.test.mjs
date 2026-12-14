import test from 'node:test';
import assert from 'node:assert/strict';
import {
  merge, emptyDoc, normalize, counterTotal, forWire, isBlank, LOGS,
} from '../public/src/progress/merge.js';
import { createStore } from '../public/src/progress/store.js';

function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const clock = (start = 1000) => { let t = start; return () => ++t; };

// small deterministic PRNG for the random documents
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

function randomDoc(r) {
  const d = emptyDoc();
  const pick = (a) => a[Math.floor(r() * a.length)];
  d.sets = { drills: {} };
  for (let i = 0; i < 8; i++) if (r() < 0.5) d.sets.drills[`d${i}`] = Math.floor(r() * 1000);
  d.maxes = { bestChain: Math.floor(r() * 12), bestScore: Math.floor(r() * 9000) };
  d.counters = { games: { A: Math.floor(r() * 9), B: Math.floor(r() * 9) }, 'vsWins.1': { A: Math.floor(r() * 5) } };
  d.logs = { games: [], drills: [] };
  for (let i = 0; i < 12; i++) {
    if (r() < 0.5) d.logs.games.push({ id: `g${i}`, t: 1000 + i * 10, score: Math.floor(r() * 100), ...(r() < 0.5 ? { u: Math.floor(r() * 50) } : {}) });
    if (r() < 0.4) d.logs.drills.push({ id: `x${i}`, t: 2000 + i, won: r() < 0.5 });
  }
  d.fields = { speed: { v: pick(['zen', 'slow', 'normal']), t: Math.floor(r() * 5) } };
  d.path.sets.stages = { s1: Math.floor(r() * 10) };
  d.path.maxes = { streak: Math.floor(r() * 4) };
  return normalize(d);
}

test('merge is commutative, idempotent and associative on random documents', () => {
  const r = rng(7);
  for (let i = 0; i < 60; i++) {
    const a = randomDoc(r);
    const b = randomDoc(r);
    const c = randomDoc(r);
    assert.deepEqual(merge(a, b), merge(b, a));
    assert.deepEqual(merge(a, a), a);
    assert.deepEqual(merge(merge(a, b), b), merge(a, b));
    assert.deepEqual(merge(merge(a, b), c), merge(a, merge(b, c)));
  }
});

test('merge does not mutate its inputs and tolerates garbage', () => {
  const a = randomDoc(rng(1));
  const copy = structuredClone(a);
  merge(a, randomDoc(rng(2)));
  assert.deepEqual(a, copy);
  assert.deepEqual(merge(null, undefined), emptyDoc());
  assert.deepEqual(merge(a, 'nope'), a);
  const dirty = merge(a, { sets: { drills: { '../evil': 1, ok: 5, bad: 'x' } }, maxes: { m: NaN }, __proto__: { x: 1 } });
  assert.equal(dirty.sets.drills['../evil'], undefined);
  assert.equal(dirty.sets.drills.ok, 5);
  assert.equal(dirty.maxes.m, undefined);
});

test('two devices progressing offline lose nothing', () => {
  const sa = createStore({ storage: memStorage(), now: clock(1000) });
  const sb = createStore({ storage: memStorage(), now: clock(5000) });
  assert.notEqual(sa.deviceId, sb.deviceId);

  sa.add('drills', 'l1-d1');
  sa.add('drills', 'l1-d2');
  sa.raise('bestChain', 4);
  sa.inc('games', 3);
  sa.inc('vsWins.1');
  sa.upsert('games', { id: 'ga', t: 1100, pieces: 30 });
  sa.set('speed', 'slow');

  sb.add('drills', 'l1-d2');
  sb.add('drills', 'l2-d1');
  sb.raise('bestChain', 6);
  sb.inc('games', 2);
  sb.inc('vsWins.1', 2);
  sb.inc('vsLosses.1');
  sb.upsert('games', { id: 'gb', t: 5100, pieces: 50 });
  sb.set('speed', 'normal'); // written later: wins

  const merged = merge(sa.doc(), sb.doc());
  assert.deepEqual(Object.keys(merged.sets.drills).sort(), ['l1-d1', 'l1-d2', 'l2-d1']);
  assert.equal(merged.maxes.bestChain, 6);
  assert.equal(counterTotal(merged, 'games'), 5); // 3 + 2, never max(3, 2)
  assert.equal(counterTotal(merged, 'vsWins.1'), 3);
  assert.equal(counterTotal(merged, 'vsLosses.1'), 1);
  assert.deepEqual(merged.logs.games.map((e) => e.id), ['gb', 'ga']); // newest first, both kept
  assert.equal(merged.fields.speed.v, 'normal');

  // syncing through a server and back converges both devices to the same document
  assert.equal(sa.mergeRemote(merged), true);
  assert.equal(sb.mergeRemote(merged), true);
  assert.deepEqual(sa.doc(), sb.doc());
  assert.equal(sa.mergeRemote(merged), false); // already merged: no change event
  // a device keeps counting on top of the merged total
  sa.inc('games');
  assert.equal(sa.count('games'), 6);
});

test('counters add up across repeated merges (no double counting)', () => {
  const a = emptyDoc();
  a.counters.games = { A: 4 };
  const b = emptyDoc();
  b.counters.games = { B: 3 };
  let m = merge(a, b);
  for (let i = 0; i < 5; i++) m = merge(m, merge(a, b));
  assert.equal(counterTotal(m, 'games'), 7);
});

test('logs are capped; move logs only survive on the newest 10 games', () => {
  const a = emptyDoc();
  a.logs.games = [];
  for (let i = 0; i < 320; i++) a.logs.games.push({ id: `g${i}`, t: i, rec: { moves: ['x'] } });
  const m = merge(a, emptyDoc());
  assert.equal(m.logs.games.length, LOGS.games.cap);
  assert.equal(m.logs.games[0].id, 'g319'); // newest kept, oldest 20 dropped
  assert.equal(m.logs.games.filter((e) => e.rec).length, LOGS.games.heavyKeep);
  assert.ok(m.logs.games[10].rec === undefined && m.logs.games[10].id === 'g309');
});

test('same log id on both sides keeps the newer update and never drops the move log', () => {
  const a = emptyDoc();
  a.logs.games = [{ id: 'g1', t: 10, u: 20, rec: { moves: [1], analysis: null } }];
  const b = emptyDoc();
  b.logs.games = [{ id: 'g1', t: 10, u: 30, pieces: 9 }]; // newer but lightweight
  const m = merge(a, b);
  assert.equal(m.logs.games.length, 1);
  assert.equal(m.logs.games[0].u, 30);
  assert.deepEqual(m.logs.games[0].rec, { moves: [1], analysis: null });
  assert.deepEqual(merge(b, a), m);
});

test('fields: last write wins, ties are deterministic', () => {
  const a = emptyDoc();
  a.fields.x = { v: 'a', t: 5 };
  const b = emptyDoc();
  b.fields.x = { v: 'b', t: 5 };
  assert.deepEqual(merge(a, b), merge(b, a));
  b.fields.x.t = 6;
  assert.equal(merge(a, b).fields.x.v, 'b');
});

test('forWire trims move logs from the oldest games to fit, keeping metrics', () => {
  const d = emptyDoc();
  d.logs.games = Array.from({ length: 10 }, (_, i) => ({ id: `g${i}`, t: 100 - i, score: i, rec: { blob: 'x'.repeat(30000) } }));
  const w = forWire(d, 120000);
  assert.ok(JSON.stringify(w).length <= 120000);
  assert.equal(w.logs.games.length, 10);
  assert.ok(w.logs.games[0].rec); // newest keeps its moves
  assert.equal(w.logs.games[9].rec, undefined);
  assert.equal(w.logs.games[9].score, 9);
  assert.ok(d.logs.games[9].rec); // original untouched
  // the receiver's merge restores the payload from the side that still has it
  assert.ok(merge(d, w).logs.games[9].rec); // receiver that still has it keeps the payload
});

test('store: migrates the pre-sync localStorage keys once and keeps them readable', () => {
  const legacy = {
    'racimo:v1': JSON.stringify({
      settings: { speed: 'slow', colors: 3, seed: 'abc' },
      vs: { level: 3, tempo: 'realtime', colors: 4, stats: { 1: { w: 2, l: 1 } } },
      bestChain: 5, bestScore: 1200, games: 7,
    }),
    'racimo:lessons:v1': JSON.stringify({ done: { 'l1-d1': true, 'l1-d2': true }, pattern: { level: 2, streak: 1, best: 4, solved: 9 } }),
    'racimo:games:v1': JSON.stringify([{ id: 'old1', date: 5000, seed: 's', numColors: 4, speed: 'zen', pieces: 12, score: 100, maxChain: 2, moves: [] }]),
  };
  const storage = memStorage(legacy);
  const s = createStore({ storage, now: clock() });
  assert.equal(s.field('speed'), 'slow');
  assert.equal(s.field('vsLevel'), 3);
  assert.equal(s.count('games'), 7);
  assert.equal(s.count('vsWins.1'), 2);
  assert.equal(s.count('vsLosses.1'), 1);
  assert.equal(s.max('bestChain'), 5);
  assert.deepEqual(s.setIds('drills').sort(), ['l1-d1', 'l1-d2']);
  assert.equal(s.field('patternLevel'), 2);
  assert.equal(s.max('patternBest'), 4);
  assert.equal(s.count('patternSolved'), 9);
  assert.equal(s.log('games')[0].id, 'old1');
  assert.ok(storage.getItem('racimo:v1')); // legacy key still there

  // a second boot reads the new document and does not migrate (or double count) again
  const s2 = createStore({ storage, now: clock() });
  assert.equal(s2.count('games'), 7);
  assert.deepEqual(s2.doc(), s.doc());
});

test('store: change events distinguish local and remote, blank detection', () => {
  const s = createStore({ storage: memStorage(), now: clock() });
  assert.equal(s.isBlank(), true);
  const seen = [];
  s.onChange((e) => seen.push(e.source));
  s.add('drills', 'a');
  s.add('drills', 'a'); // no-op: no event
  s.mergeRemote({ sets: { drills: { b: 1 } } });
  assert.deepEqual(seen, ['local', 'remote']);
  assert.equal(s.isBlank(), false);
  assert.equal(isBlank(emptyDoc()), true);
  // path section starts empty with a version and is independent
  assert.deepEqual(Object.keys(s.doc().path).sort(), ['counters', 'fields', 'logs', 'maxes', 'sets', 'v']);
  s.path.add('stages', 's1');
  assert.equal(s.path.has('stages', 's1'), true);
  assert.equal(s.has('stages', 's1'), false);
});
