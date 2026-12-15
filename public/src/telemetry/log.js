// Usage log. Every event is {id, t, type, ...fields}; they queue locally and go to the server in
// batches (POST /api/profile/:id/events). It never throws, never waits for the network and keeps
// working offline: the queue lives in localStorage (capped), and anything that cannot be sent now
// is sent later. Event ids are unique, so a retried batch is deduplicated by the server.
//
//   telemetry.log('move', { i: 3, col: 2 });   // or the shortcut tlog(type, fields)
//   telemetry.start();                         // timers and page-lifecycle flushes
//   telemetry.flush();                         // e.g. when a game ends
//
// Sends happen: at a flush call (game end), every ~30 s while events are pending, when the page is
// hidden (sendBeacon / keepalive), when it comes back online, and on boot for what was left over.
// With no profile id yet the events just wait.
//
// Attribution: each event is tagged with the profile id the device used when it happened (`p`), and a
// batch always goes to that profile, so switching profiles (signing in with a name + PIN) never moves
// old events to the new profile. Events logged before any profile existed get tagged with the profile
// the device is leaving (attribute(), called right before a switch).

import { store } from '../progress/store.js';

const KEY = 'racimo:events:v1';
const BEACON_MAX = 60000; // chars; browsers cap keepalive/beacon bodies at 64 KB
const BODY_MAX = 200000; // chars per normal batch, under the server's 256 KB limit

/** setTimeout that never keeps a Node process (tests, tools) alive. */
function later(fn, ms) {
  const t = setTimeout(fn, ms);
  if (t && typeof t.unref === 'function') t.unref();
  return t;
}

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

function defaultStorage() {
  try {
    const s = globalThis.localStorage;
    if (s) { s.getItem(KEY); return s; }
  } catch { /* blocked storage */ }
  return memoryStorage();
}

export function createTelemetry({
  storage = defaultStorage(),
  fetchFn = (...a) => globalThis.fetch(...a),
  getProfileId = () => null,
  now = () => Date.now(),
  win = globalThis,
  cap = 5000,
  batchSize = 200,
  flushMs = 30000,
  persistMs = 2000,
  baseDelayMs = 30000,
  maxDelayMs = 300000,
  timeoutMs = 15000,
  flushOn = ['game_end', 'vs_result', 'session_end'], // a game or session just ended: send soon, with the events that follow it
} = {}) {
  let queue = [];
  try {
    const raw = JSON.parse(storage.getItem(KEY) || '[]');
    if (Array.isArray(raw)) queue = raw.filter((e) => e && typeof e.id === 'string');
  } catch { /* a damaged queue is not worth keeping */ }

  const salt = Math.random().toString(36).slice(2, 6);
  let seq = 0;
  let persistTimer = null;
  let flushTimer = null;
  let inflight = null;
  let failures = 0;
  let notBefore = 0;
  let started = false;
  const beaconed = new Set();
  const listeners = new Set();
  const targetOf = (e) => e.p || getProfileId();

  function persistNow() {
    clearTimeout(persistTimer);
    persistTimer = null;
    try {
      storage.setItem(KEY, JSON.stringify(queue));
    } catch {
      // Quota: keep the newest half and try once more; a log that cannot be kept is not worth breaking the game.
      queue = queue.slice(Math.floor(queue.length / 2));
      try { storage.setItem(KEY, JSON.stringify(queue)); } catch { /* give up */ }
    }
  }

  function persistSoon() {
    if (persistTimer) return;
    persistTimer = later(persistNow, persistMs);
  }

  function schedule(ms = flushMs) {
    if (flushTimer || !queue.length) return;
    flushTimer = later(() => { flushTimer = null; flush(); }, Math.max(ms, notBefore - now(), 1000));
  }

  function log(type, fields) {
    try {
      const t = now();
      const e = { ...fields, id: `${t.toString(36)}${salt}${(seq++).toString(36)}`, t, type };
      const pid = getProfileId();
      if (pid) e.p = pid;
      queue.push(e);
      if (queue.length > cap) queue.splice(0, queue.length - cap);
      persistSoon();
      schedule();
      if (flushOn.includes(type)) later(() => flush(), 500);
      for (const fn of [...listeners]) { try { fn(e); } catch { /* a listener must not break logging */ } }
      return e;
    } catch {
      return null;
    }
  }

  const urlFor = (id) => `/api/profile/${id}/events`;

  async function post(id, events) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
      return await fetchFn(urlFor(id), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(events),
        signal: ctl ? ctl.signal : undefined,
        cache: 'no-store',
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const drop = (events) => {
    const gone = new Set(events.map((e) => e.id));
    queue = queue.filter((e) => !gone.has(e.id));
    for (const id of gone) beaconed.delete(id);
  };

  async function run() {
    if (!queue.length) return false;
    if (win.navigator && win.navigator.onLine === false) return false;
    let size = batchSize;
    let sent = false;
    for (let round = 0; round < 12 && queue.length; round++) {
      const head = queue.find((e) => targetOf(e));
      if (!head) break; // nobody to send to yet
      const id = targetOf(head);
      let batch = queue.filter((e) => targetOf(e) === id).slice(0, size);
      while (batch.length > 1 && JSON.stringify(batch).length > BODY_MAX) batch = batch.slice(0, Math.ceil(batch.length / 2));
      let res;
      try {
        res = await post(id, batch);
      } catch {
        failures++;
        notBefore = now() + Math.min(maxDelayMs, baseDelayMs * 2 ** (failures - 1));
        break;
      }
      if (res.ok) {
        drop(batch);
        failures = 0;
        notBefore = 0;
        sent = true;
      } else if (res.status === 413) {
        if (batch.length === 1) drop(batch); // one event the server will never take
        size = Math.max(1, Math.floor(batch.length / 2));
      } else if (res.status === 400) {
        drop(batch); // the server cannot read this batch: retrying will not change that
      } else if (res.status === 404 && id !== getProfileId()) {
        drop(batch); // a profile this device left and the server no longer has: nothing to send them to
      } else {
        // 404: the profile is not on the server (yet); 429 / 5xx: busy. Wait and try again.
        failures++;
        notBefore = now() + Math.min(maxDelayMs, baseDelayMs * 2 ** (failures - 1));
        break;
      }
    }
    persistNow();
    return sent;
  }

  /** Send what is queued, now. Concurrent calls share one run; a call during a run asks for one more. */
  function flush() {
    if (inflight) return inflight;
    inflight = run().catch(() => false).finally(() => {
      inflight = null;
      schedule();
    });
    return inflight;
  }

  /** The page is going away: hand a small batch to the browser (it survives the unload). The queue keeps the events. */
  function flushBeacon() {
    persistNow();
    const id = getProfileId();
    if (!id) return false;
    let batch = queue.filter((e) => !beaconed.has(e.id) && targetOf(e) === id).slice(0, 300);
    let body = JSON.stringify(batch);
    while (batch.length > 1 && body.length > BEACON_MAX) {
      batch = batch.slice(0, Math.ceil(batch.length / 2));
      body = JSON.stringify(batch);
    }
    if (!batch.length || body.length > BEACON_MAX) return false;
    try {
      const nav = win.navigator;
      let ok = false;
      if (nav && typeof nav.sendBeacon === 'function' && typeof Blob === 'function') {
        ok = nav.sendBeacon(urlFor(id), new Blob([body], { type: 'application/json' }));
      }
      if (!ok) {
        Promise.resolve(fetchFn(urlFor(id), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true,
        })).catch(() => {});
      }
      for (const e of batch) beaconed.add(e.id);
      return true;
    } catch {
      return false;
    }
  }

  function start() {
    if (started) return;
    started = true;
    const doc = win.document;
    if (doc) {
      doc.addEventListener('visibilitychange', () => {
        if (doc.visibilityState === 'hidden') flushBeacon();
        else flush();
      });
    }
    if (win.addEventListener) {
      win.addEventListener('pagehide', () => { flushBeacon(); });
      win.addEventListener('online', () => { flush(); });
    }
    if (queue.length) later(() => flush(), 3000); // leftovers of the last visit, once the game has booted
  }

  /** Tag the events that have no profile yet with `id` (the profile this device is about to leave). */
  function attribute(id) {
    if (!id) return;
    for (const e of queue) if (!e.p) e.p = id;
    persistNow();
  }

  return {
    log, attribute, flush, flushBeacon, start, persistNow,
    pending: () => queue.length,
    onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    peek: () => queue.slice(),
  };
}

export const telemetry = createTelemetry({
  getProfileId: () => store.getProfileId(),
});

export const tlog = (type, fields) => telemetry.log(type, fields);

/** The build hash this page was served with (the module URL is /v/<build>/src/...). */
export function buildOf(url = import.meta.url) {
  const m = /\/v\/([^/]+)\//.exec(url);
  return m ? m[1] : '';
}
