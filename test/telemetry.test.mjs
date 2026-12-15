import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelemetry, buildOf } from '../public/src/telemetry/log.js';
import { PieceTracker } from '../public/src/telemetry/piece.js';
import {
  encodeBoard, decodeBoard, encodePairs, decodePairs,
} from '../public/src/telemetry/codec.js';

function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    m,
  };
}

/** A fake server: records each POST and answers with the next scripted status (default 200). */
function fakeNet(script = []) {
  const calls = [];
  const fetchFn = async (url, opts) => {
    const status = script.length ? script.shift() : 200;
    if (status === 'throw') throw new Error('offline');
    calls.push({ url, events: JSON.parse(opts.body), keepalive: !!opts.keepalive });
    return { ok: status >= 200 && status < 300, status };
  };
  return { calls, fetchFn };
}

const make = (over = {}) => {
  const net = fakeNet(over.script);
  let clock = 1_000_000;
  const profile = { id: over.noProfile ? null : 'P'.repeat(22) };
  const tel = createTelemetry({
    storage: over.storage || memStorage(),
    fetchFn: net.fetchFn,
    getProfileId: () => profile.id,
    now: () => clock,
    win: over.win || { navigator: { onLine: true } },
    ...over.opts,
  });
  return {
    tel, net, profile, tick: (ms) => { clock += ms; },
  };
};

test('events carry unique ids, a time and their fields; the queue is kept in storage', () => {
  const storage = memStorage();
  const { tel } = make({ storage });
  const a = tel.log('move', { i: 0, col: 2 });
  const b = tel.log('move', { i: 1, col: 3 });
  assert.notEqual(a.id, b.id);
  assert.match(a.id, /^[A-Za-z0-9_-]{1,40}$/);
  assert.equal(a.type, 'move');
  assert.equal(a.t, 1_000_000);
  assert.equal(a.col, 2);
  tel.persistNow();
  const saved = JSON.parse(storage.getItem('racimo:events:v1'));
  assert.deepEqual(saved.map((e) => e.id), [a.id, b.id]);
  // a new page load picks the leftovers up
  const again = make({ storage });
  assert.equal(again.tel.pending(), 2);
});

test('with no profile yet nothing is sent; once there is one the queue goes out', async () => {
  const { tel, net, profile } = make({ noProfile: true });
  tel.log('app_open', {});
  tel.log('screen', { name: 'menu' });
  assert.equal(await tel.flush(), false);
  assert.equal(net.calls.length, 0);
  assert.equal(tel.pending(), 2);
  profile.id = 'Q'.repeat(22);
  assert.equal(await tel.flush(), true);
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].url, `/api/profile/${'Q'.repeat(22)}/events`);
  assert.equal(net.calls[0].events.length, 2);
  assert.equal(tel.pending(), 0);
});

test('a failed send keeps the events and backs off; the retry sends the same ids', async () => {
  const { tel, net, tick } = make({ script: [500, 'throw'] });
  const e = tel.log('move', { i: 0 });
  assert.equal(await tel.flush(), false); // 500
  assert.equal(tel.pending(), 1);
  assert.equal(await tel.flush(), false); // network error
  assert.equal(tel.pending(), 1);
  tick(10 * 60 * 1000);
  assert.equal(await tel.flush(), true);
  assert.equal(net.calls.length, 2); // the thrown one never reached the server
  assert.equal(net.calls[1].events[0].id, e.id);
  assert.equal(tel.pending(), 0);
});

test('large queues go out in batches; 413 halves the batch; 400 drops what the server cannot read', async () => {
  const big = make({ opts: { batchSize: 4 } });
  for (let n = 0; n < 10; n++) big.tel.log('move', { n });
  assert.equal(await big.tel.flush(), true);
  assert.deepEqual(big.net.calls.map((c) => c.events.length), [4, 4, 2]);

  const half = make({ script: [413, 200, 200], opts: { batchSize: 4 } });
  for (let n = 0; n < 4; n++) half.tel.log('move', { n });
  await half.tel.flush();
  assert.deepEqual(half.net.calls.map((c) => c.events.length), [4, 2, 2]); // the refused 4, then two halves
  assert.equal(half.tel.pending(), 0);

  const bad = make({ script: [400] });
  bad.tel.log('move', {});
  await bad.tel.flush();
  assert.equal(bad.tel.pending(), 0);
});

test('the queue is capped: the oldest events go first', () => {
  const { tel } = make({ opts: { cap: 5 } });
  for (let n = 0; n < 9; n++) tel.log('move', { n });
  assert.equal(tel.pending(), 5);
  assert.deepEqual(tel.peek().map((e) => e.n), [4, 5, 6, 7, 8]);
});

test('a full storage never breaks logging', () => {
  const storage = memStorage();
  let full = true;
  storage.setItem = (k, v) => { if (full) throw new Error('quota'); storage.m.set(k, v); };
  const { tel } = make({ storage });
  for (let n = 0; n < 6; n++) tel.log('move', { n });
  assert.doesNotThrow(() => tel.persistNow());
  full = false;
  assert.ok(tel.pending() > 0);
});

test('page hidden: a beacon carries the pending events and the queue keeps them', async () => {
  const sent = [];
  const win = {
    navigator: { onLine: true, sendBeacon: (url, blob) => { sent.push({ url, blob }); return true; } },
  };
  const { tel } = make({ win });
  tel.log('move', { n: 1 });
  assert.equal(tel.flushBeacon(), true);
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /\/events$/);
  assert.equal(JSON.parse(await sent[0].blob.text()).length, 1);
  assert.equal(tel.pending(), 1); // only a normal flush that the server acknowledged empties the queue
  assert.equal(tel.flushBeacon(), false); // the same events are not handed over twice
});

test('without sendBeacon the page-hide send falls back to fetch keepalive', async () => {
  const { tel, net } = make();
  tel.log('move', { n: 1 });
  assert.equal(tel.flushBeacon(), true);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].keepalive, true);
});

test('logging never throws, whatever the fields', () => {
  const { tel } = make();
  const cyc = {};
  cyc.self = cyc;
  assert.doesNotThrow(() => tel.log('move', cyc));
  assert.doesNotThrow(() => tel.log('move', null));
});

test('PieceTracker counts gestures and leaves frozen time out of the thinking time', () => {
  let t = 0;
  const p = new PieceTracker(() => t);
  t = 100; p.count('mv'); p.count('mv'); p.count('rot');
  t = 300; p.freeze('paused', true);
  t = 5300; p.freeze('paused', false);
  t = 5700; p.count('drop');
  const out = p.take();
  assert.deepEqual(out.g, {
    mv: 2, rot: 1, soft: 0, drop: 1, undo: 0,
  });
  assert.equal(out.ms, 700); // 5700 - 5000 frozen
  p.undo();
  t = 6000; p.ready();
  t = 6400;
  const next = p.take();
  assert.equal(next.g.undo, 1);
  assert.equal(next.ms, 400);
  assert.equal(p.take().g.undo, 0);
});

test('PieceTracker: a freeze still open at the lock does not count', () => {
  let t = 0;
  const p = new PieceTracker(() => t);
  t = 1000; p.freeze('hold', true);
  t = 4000;
  assert.equal(p.take().ms, 1000);
});

test('board and pair codecs round-trip', () => {
  const b = Uint8Array.from([0, 1, 2, 6, 5, 4]);
  assert.equal(encodeBoard(b), '012654');
  assert.deepEqual(Array.from(decodeBoard('012654')), Array.from(b));
  assert.equal(encodeBoard(null), null);
  const pairs = [{ axis: 1, child: 3 }, { axis: 2, child: 2 }];
  assert.deepEqual(decodePairs(encodePairs(pairs)), pairs);
});

test('the build hash comes from the module URL', () => {
  assert.equal(buildOf('https://x.test/v/abc123/src/telemetry/log.js'), 'abc123');
  assert.equal(buildOf('file:///a/b.js'), '');
});
