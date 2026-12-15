// Usage log storage (zero dependencies): one JSONL file per profile and UTC day under DATA_DIR/events.
// The HTTP side lives in api.mjs; this file only knows about events and the disk.
//
//   store.append(profileId, events) -> { accepted, duplicates, rejected }
//   store.read(profileId, { since, limit }) -> { events, more }
//   store.listProfiles() -> [{ id, events, last }]

import {
  appendFile, mkdir, readdir, readFile, stat, unlink,
} from 'node:fs/promises';
import { join } from 'node:path';

const EVENT_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const TYPE_RE = /^[a-z][a-z0-9_]{0,39}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}\.jsonl$/;
const MAX_EVENT_BYTES = 8 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The event as it is stored, or null when it is not a well-formed event. */
export function cleanEvent(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
  if (typeof e.id !== 'string' || !EVENT_ID_RE.test(e.id)) return null;
  if (typeof e.type !== 'string' || !TYPE_RE.test(e.type)) return null;
  if (!Number.isFinite(e.t) || e.t < 0) return null;
  if (JSON.stringify(e).length > MAX_EVENT_BYTES) return null;
  return e;
}

export function createEventStore({
  dir, maxBytesPerProfile = 50 * 1024 * 1024, maxIds = 5000, maxCachedProfiles = 500, now = () => Date.now(),
}) {
  const recent = new Map(); // profile id -> { set, order }
  const chains = new Map(); // profile id -> promise (serializes appends per profile)

  const profileDir = (id) => join(dir, id);

  async function dayFiles(id) {
    try {
      return (await readdir(profileDir(id))).filter((f) => DAY_RE.test(f)).sort();
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
  }

  function parseLines(text) {
    const out = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      try { out.push(JSON.parse(line)); } catch { /* a torn line from a crash: skip it */ }
    }
    return out;
  }

  /** The recent ids of a profile; after a restart they come back from the newest day file. */
  async function idsFor(id) {
    let r = recent.get(id);
    if (r) return r;
    r = { set: new Set(), order: [] };
    const files = await dayFiles(id);
    for (const f of files.slice(-2)) {
      try {
        for (const ev of parseLines(await readFile(join(profileDir(id), f), 'utf8'))) {
          if (ev && typeof ev.id === 'string' && !r.set.has(ev.id)) { r.set.add(ev.id); r.order.push(ev.id); }
        }
      } catch { /* unreadable day: dedupe is best effort */ }
    }
    while (r.order.length > maxIds) r.set.delete(r.order.shift());
    if (recent.size >= maxCachedProfiles) recent.delete(recent.keys().next().value);
    recent.set(id, r);
    return r;
  }

  /** Over the cap: the oldest day files go first, the newest one always stays. */
  async function trim(id) {
    const files = await dayFiles(id);
    if (files.length < 2) return;
    const sizes = [];
    let total = 0;
    for (const f of files) {
      let size = 0;
      try { size = (await stat(join(profileDir(id), f))).size; } catch { /* gone already */ }
      sizes.push(size);
      total += size;
    }
    for (let i = 0; i < files.length - 1 && total > maxBytesPerProfile; i++) {
      await unlink(join(profileDir(id), files[i])).catch(() => {});
      total -= sizes[i];
    }
  }

  async function appendNow(id, events) {
    const r = await idsFor(id);
    const lines = [];
    let duplicates = 0;
    let rejected = 0;
    const rt = now();
    for (const raw of events) {
      const e = cleanEvent(raw);
      if (!e) { rejected++; continue; }
      if (r.set.has(e.id)) { duplicates++; continue; }
      r.set.add(e.id);
      r.order.push(e.id);
      lines.push(`${JSON.stringify({ ...e, rt })}\n`);
    }
    while (r.order.length > maxIds) r.set.delete(r.order.shift());
    if (lines.length) {
      await mkdir(profileDir(id), { recursive: true });
      await appendFile(join(profileDir(id), `${dayOf(rt)}.jsonl`), lines.join(''));
      await trim(id);
    }
    return { accepted: lines.length, duplicates, rejected };
  }

  function append(id, events) {
    const prev = chains.get(id) || Promise.resolve();
    const next = prev.then(() => appendNow(id, events), () => appendNow(id, events));
    const tail = next.catch(() => {});
    chains.set(id, tail);
    tail.then(() => { if (chains.get(id) === tail) chains.delete(id); });
    return next;
  }

  /** Events with t >= since, oldest first. `more` says the limit cut the list. */
  async function read(id, { since = 0, limit = 5000 } = {}) {
    const files = await dayFiles(id);
    // A file is named after the day the server received its events, never before the event's own day.
    const from = since > 0 ? `${dayOf(since - DAY_MS)}.jsonl` : '';
    const all = [];
    for (const f of files) {
      if (f < from) continue;
      try {
        for (const ev of parseLines(await readFile(join(profileDir(id), f), 'utf8'))) if (ev && ev.t >= since) all.push(ev);
      } catch { /* skip an unreadable day */ }
    }
    all.sort((a, b) => a.t - b.t);
    return { events: all.slice(0, limit), more: all.length > limit };
  }

  async function listProfiles() {
    let ids;
    try { ids = await readdir(dir); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    const out = [];
    for (const id of ids) {
      const files = await dayFiles(id);
      if (!files.length) continue;
      let events = 0;
      let last = 0;
      for (const f of files) {
        const parsed = parseLines(await readFile(join(profileDir(id), f), 'utf8').catch(() => ''));
        events += parsed.length;
        for (const ev of parsed) if (ev.t > last) last = ev.t;
      }
      out.push({ id, events, last });
    }
    return out.sort((a, b) => b.last - a.last);
  }

  return {
    append, read, listProfiles, cleanEvent,
  };
}
