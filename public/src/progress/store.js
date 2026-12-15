// The single source for everything that is persisted: lessons, pattern trainer, versus record,
// practice bests, past games, settings. One document (see merge.js for the schema and merge rules)
// kept in localStorage; sync.js ships it to the server and merges what comes back.
//
// UI code reads and writes through the helpers below, never through localStorage directly.
// `store.path` is the same API over the guided-path section of the document (reserved for T09).
//
// Change notifications: store.onChange(fn) calls fn({ source: 'local' | 'remote', rev }).
// 'remote' means a sync brought in changes from another device: the UI should re-render.

import {
  emptyDoc, normalize, merge, finishLog, counterTotal, isBlank,
} from './merge.js';

const DOC_KEY = 'racimo:progress:v2';
const DEVICE_KEY = 'racimo:device';
const PROFILE_KEY = 'racimo:profile';
const ACCOUNT_KEY = 'racimo:account';
const MIGRATED_KEY = 'racimo:progress:migrated';

// Legacy keys (kept readable for one version, then ignored; never deleted here).
const LEGACY = { data: 'racimo:v1', lessons: 'racimo:lessons:v1', games: 'racimo:games:v1' };

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

function randomId(bytes = 8) {
  const a = new Uint8Array(bytes);
  (globalThis.crypto || { getRandomValues: (x) => x.map(() => Math.floor(Math.random() * 256)) }).getRandomValues(a);
  return Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, bytes * 2);
}

export function createStore({ storage = globalThis.localStorage || memoryStorage(), now = () => Date.now() } = {}) {
  const listeners = new Set();
  let rev = 0;

  const read = (k) => { try { return storage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { storage.setItem(k, v); } catch { /* private mode or quota: stays in memory */ } };

  let deviceId = read(DEVICE_KEY);
  if (!deviceId) { deviceId = randomId(6); write(DEVICE_KEY, deviceId); }

  let doc = emptyDoc();
  try { doc = normalize(JSON.parse(read(DOC_KEY) || 'null')) || emptyDoc(); } catch { doc = emptyDoc(); }

  const persist = () => write(DOC_KEY, JSON.stringify(doc));
  const emit = (source) => { rev++; for (const fn of [...listeners]) { try { fn({ source, rev }); } catch { /* a bad listener must not break saving */ } } };
  const touch = () => { persist(); emit('local'); };

  /** The helper set for one bag of the document. */
  function api(getBag) {
    return {
      // sets: completed things (union)
      has: (name, id) => !!(getBag().sets[name] && getBag().sets[name][id] !== undefined),
      setIds: (name) => Object.keys(getBag().sets[name] || {}),
      add(name, id) {
        const set = getBag().sets[name] || (getBag().sets[name] = {});
        if (set[id] !== undefined) return false;
        set[id] = now();
        touch();
        return true;
      },
      // maxes: bests
      max: (name) => getBag().maxes[name] || 0,
      raise(name, n) {
        if (!(n > (getBag().maxes[name] || 0))) return false;
        getBag().maxes[name] = n;
        touch();
        return true;
      },
      // counters: per device, summed
      count: (name) => counterTotal(getBag(), name),
      inc(name, by = 1) {
        if (!(by > 0)) return;
        const per = getBag().counters[name] || (getBag().counters[name] = {});
        per[deviceId] = (per[deviceId] || 0) + Math.floor(by);
        touch();
      },
      /** Raise this device's share so the total reaches `total` (used by the legacy facade). */
      countAtLeast(name, total) {
        const diff = total - counterTotal(getBag(), name);
        if (diff > 0) this.inc(name, diff);
      },
      // logs: events with a unique id, newest first
      log: (name) => getBag().logs[name] || [],
      /** Insert or replace by id. Fills `t` (now) and `u` (now) when missing. */
      upsert(name, entry) {
        const e = { ...entry, t: entry.t ?? now(), u: now() };
        const list = (getBag().logs[name] || []).filter((x) => x.id !== e.id);
        list.push(e);
        getBag().logs[name] = finishLog(name, list);
        touch();
        return e;
      },
      newId: () => `${now().toString(36)}${randomId(3)}`,
      // fields: last write wins
      field(name, dflt) {
        const f = getBag().fields[name];
        return f ? f.v : dflt;
      },
      set(name, v) {
        const f = getBag().fields[name];
        if (f && JSON.stringify(f.v) === JSON.stringify(v)) return false;
        getBag().fields[name] = { v, t: Math.max(now(), f ? f.t + 1 : 0) };
        touch();
        return true;
      },
    };
  }

  const root = api(() => doc);
  const path = api(() => doc.path);

  // ---------- one-time migration from the pre-sync keys ----------
  function migrate() {
    if (read(MIGRATED_KEY)) return;
    write(MIGRATED_KEY, '1');
    if (read(DOC_KEY)) return;
    const parse = (k) => { try { return JSON.parse(read(k) || 'null'); } catch { return null; } };
    const t0 = now();
    const data = parse(LEGACY.data);
    if (data && typeof data === 'object') {
      const s = data.settings || {};
      if (s.speed) root.set('speed', s.speed);
      if (s.colors) root.set('colors', s.colors);
      if (typeof s.seed === 'string') root.set('seed', s.seed);
      const v = data.vs || {};
      if (v.level) root.set('vsLevel', v.level);
      if (v.tempo) root.set('vsTempo', v.tempo);
      if (v.colors) root.set('vsColors', v.colors);
      for (const [lvl, st] of Object.entries(v.stats || {})) {
        if (/^\d+$/.test(lvl)) {
          root.countAtLeast(`vsWins.${lvl}`, Number(st.w) || 0);
          root.countAtLeast(`vsLosses.${lvl}`, Number(st.l) || 0);
        }
      }
      root.raise('bestChain', Number(data.bestChain) || 0);
      root.raise('bestScore', Number(data.bestScore) || 0);
      root.countAtLeast('games', Number(data.games) || 0);
    }
    const lessons = parse(LEGACY.lessons);
    if (lessons && typeof lessons === 'object') {
      for (const id of Object.keys(lessons.done || {})) if (lessons.done[id]) root.add('drills', id);
      const p = lessons.pattern || {};
      if (p.level) root.set('patternLevel', p.level);
      if (p.streak) root.set('patternStreak', p.streak);
      root.raise('patternBest', Number(p.best) || 0);
      root.countAtLeast('patternSolved', Number(p.solved) || 0);
    }
    const games = parse(LEGACY.games);
    if (Array.isArray(games)) {
      for (const g of games) {
        if (!g || typeof g.id !== 'string') continue;
        root.upsert('games', {
          id: g.id, t: Number(g.date) || t0, seed: g.seed, colors: g.numColors, speed: g.speed,
          pieces: g.pieces, score: g.score, maxChain: g.maxChain, rec: g,
        });
      }
    }
    persist();
  }
  migrate();

  return {
    ...root,
    path,
    deviceId,
    rev: () => rev,
    doc: () => doc,
    isBlank: () => isBlank(doc),
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Merge a document that came from the server (or a pairing). Returns true when anything changed. */
    mergeRemote(remote) {
      const merged = merge(doc, remote);
      if (JSON.stringify(merged) === JSON.stringify(doc)) return false;
      doc = merged;
      persist();
      emit('remote');
      return true;
    },
    /** Name of the account this device is signed in to (display form), or null. */
    getAccount: () => read(ACCOUNT_KEY) || null,
    setAccount(name) { if (name) write(ACCOUNT_KEY, name); else { try { storage.removeItem(ACCOUNT_KEY); } catch { /* ignore */ } } },
    /** Forget everything on this device: progress, profile and account (signing out). The device id stays. */
    reset() {
      doc = emptyDoc();
      persist();
      this.setProfileId(null);
      this.setAccount(null);
      emit('remote');
    },
    getProfileId: () => read(PROFILE_KEY) || null,
    setProfileId(id) { if (id) write(PROFILE_KEY, id); else { try { storage.removeItem(PROFILE_KEY); } catch { /* ignore */ } } },
  };
}

export const store = createStore();
