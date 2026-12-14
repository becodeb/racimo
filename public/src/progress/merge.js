// Progress document: schema, sanitizing and the pure merge shared by client and server.
//
// A document is a "bag" plus a nested `path` bag (reserved for the guided path):
//   { v, sets, maxes, counters, logs, fields, path: { v, sets, maxes, counters, logs, fields } }
//
//   sets      { name: { id: firstSeenMs } }        merge = union of ids, earliest time wins
//   maxes     { name: number }                      merge = max
//   counters  { name: { deviceId: n } }             merge = max per device; total = sum over devices
//                                                   (a device only ever raises its own entry)
//   logs      { name: [ { id, t, u?, ... } ] }      merge = union by id, newest first, capped (see LOGS)
//   fields    { name: { v, t } }                    merge = last write wins (ties broken by value)
//
// merge(a, b) is commutative, associative and idempotent, and never loses an event while the
// caps are not hit. It never mutates its inputs.

export const VERSION = 1;

/** Per-log rules. `heavy` is a bulky property kept only on the newest `heavyKeep` entries. */
export const LOGS = {
  games: { cap: 300, heavy: 'rec', heavyKeep: 10 }, // light metrics for 300 games, move logs for 10
  drills: { cap: 500 },
  patterns: { cap: 300 },
};
export const DEFAULT_LOG = { cap: 300 };

const NAME_RE = /^[A-Za-z0-9_.:-]{1,48}$/;
const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const MAX_NAMES = 200; // per container, so a client cannot bloat the document
const MAX_SET = 5000;
const MAX_FIELD_JSON = 2000;
const MAX_ENTRY_JSON = 200000; // one log entry, move log included

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const logRule = (name) => LOGS[name] || DEFAULT_LOG;

export function emptyBag() {
  return { v: VERSION, sets: {}, maxes: {}, counters: {}, logs: {}, fields: {} };
}

export function emptyDoc() {
  return { ...emptyBag(), path: emptyBag() };
}

/** Deterministic JSON (sorted keys) so tie-breaks do not depend on key order. */
function stable(x) {
  if (Array.isArray(x)) return `[${x.map(stable).join(',')}]`;
  if (isObj(x)) return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${stable(x[k])}`).join(',')}}`;
  return JSON.stringify(x) ?? 'null';
}

function cleanJson(x, depth = 0) {
  if (depth > 12) return null;
  if (x === null || typeof x === 'string' || typeof x === 'boolean') return x;
  if (num(x)) return x;
  if (Array.isArray(x)) return x.map((y) => cleanJson(y, depth + 1));
  if (isObj(x)) {
    const o = {};
    for (const k of Object.keys(x)) {
      if (k === '__proto__') continue;
      const y = cleanJson(x[k], depth + 1);
      if (y !== undefined) o[k] = y;
    }
    return o;
  }
  return null;
}

function normSets(src) {
  const out = {};
  if (!isObj(src)) return out;
  for (const name of Object.keys(src).slice(0, MAX_NAMES)) {
    if (!NAME_RE.test(name) || !isObj(src[name])) continue;
    const set = {};
    for (const id of Object.keys(src[name]).slice(0, MAX_SET)) {
      if (ID_RE.test(id) && num(src[name][id])) set[id] = src[name][id];
    }
    out[name] = set;
  }
  return out;
}

function normMaxes(src) {
  const out = {};
  if (!isObj(src)) return out;
  for (const name of Object.keys(src).slice(0, MAX_NAMES)) {
    if (NAME_RE.test(name) && num(src[name])) out[name] = src[name];
  }
  return out;
}

function normCounters(src) {
  const out = {};
  if (!isObj(src)) return out;
  for (const name of Object.keys(src).slice(0, MAX_NAMES)) {
    if (!NAME_RE.test(name) || !isObj(src[name])) continue;
    const per = {};
    for (const dev of Object.keys(src[name]).slice(0, 100)) {
      const n = src[name][dev];
      if (ID_RE.test(dev) && num(n) && n >= 0) per[dev] = Math.floor(n);
    }
    out[name] = per;
  }
  return out;
}

function normEntry(e) {
  if (!isObj(e) || typeof e.id !== 'string' || !ID_RE.test(e.id) || !num(e.t)) return null;
  const c = cleanJson(e);
  if (stable(c).length > MAX_ENTRY_JSON) return null;
  return c;
}

function normLogs(src) {
  const out = {};
  if (!isObj(src)) return out;
  for (const name of Object.keys(src).slice(0, MAX_NAMES)) {
    if (!NAME_RE.test(name) || !Array.isArray(src[name])) continue;
    const byId = new Map();
    for (const raw of src[name].slice(0, 2000)) {
      const e = normEntry(raw);
      if (e) byId.set(e.id, byId.has(e.id) ? pickEntry(byId.get(e.id), e, logRule(name)) : e);
    }
    out[name] = finishLog(name, [...byId.values()]);
  }
  return out;
}

function normFields(src) {
  const out = {};
  if (!isObj(src)) return out;
  for (const name of Object.keys(src).slice(0, MAX_NAMES)) {
    const f = src[name];
    if (!NAME_RE.test(name) || !isObj(f) || !num(f.t) || f.v === undefined) continue;
    const v = cleanJson(f.v);
    if (stable(v).length <= MAX_FIELD_JSON) out[name] = { v, t: f.t };
  }
  return out;
}

function normBag(src) {
  const s = isObj(src) ? src : {};
  return {
    v: num(s.v) ? Math.max(1, Math.floor(s.v)) : VERSION,
    sets: normSets(s.sets),
    maxes: normMaxes(s.maxes),
    counters: normCounters(s.counters),
    logs: normLogs(s.logs),
    fields: normFields(s.fields),
  };
}

/** Coerce anything into a valid document. Returns null when `x` is not an object at all. */
export function normalize(x) {
  if (!isObj(x)) return null;
  return { ...normBag(x), path: normBag(x.path) };
}

/** Same id on both sides: keep the more recently updated entry; never drop the heavy payload. */
function pickEntry(a, b, rule) {
  const ua = num(a.u) ? a.u : a.t;
  const ub = num(b.u) ? b.u : b.t;
  let win;
  let lose;
  if (ua !== ub) [win, lose] = ua > ub ? [a, b] : [b, a];
  else [win, lose] = stable(a) >= stable(b) ? [a, b] : [b, a];
  if (rule.heavy && win[rule.heavy] === undefined && lose[rule.heavy] !== undefined) {
    return { ...win, [rule.heavy]: lose[rule.heavy] };
  }
  return win;
}

/** Sort newest first, apply the cap and drop heavy payloads beyond the keep window. */
export function finishLog(name, entries) {
  const rule = logRule(name);
  entries.sort((a, b) => (b.t - a.t) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const kept = entries.slice(0, rule.cap);
  if (rule.heavy) {
    for (let i = rule.heavyKeep; i < kept.length; i++) {
      if (kept[i][rule.heavy] !== undefined) {
        const { [rule.heavy]: _drop, ...light } = kept[i];
        kept[i] = light;
      }
    }
  }
  return kept;
}

function mergeBag(a, b) {
  const out = emptyBag();
  out.v = Math.max(a.v, b.v);

  for (const src of [a.sets, b.sets]) {
    for (const name of Object.keys(src)) {
      const dst = out.sets[name] || (out.sets[name] = {});
      for (const id of Object.keys(src[name])) {
        const t = src[name][id];
        dst[id] = own(dst, id) ? Math.min(dst[id], t) : t;
      }
    }
  }
  for (const src of [a.maxes, b.maxes]) {
    for (const name of Object.keys(src)) {
      out.maxes[name] = own(out.maxes, name) ? Math.max(out.maxes[name], src[name]) : src[name];
    }
  }
  for (const src of [a.counters, b.counters]) {
    for (const name of Object.keys(src)) {
      const dst = out.counters[name] || (out.counters[name] = {});
      for (const dev of Object.keys(src[name])) {
        dst[dev] = own(dst, dev) ? Math.max(dst[dev], src[name][dev]) : src[name][dev];
      }
    }
  }
  for (const name of new Set([...Object.keys(a.logs), ...Object.keys(b.logs)])) {
    const rule = logRule(name);
    const byId = new Map();
    for (const e of [...(a.logs[name] || []), ...(b.logs[name] || [])]) {
      byId.set(e.id, byId.has(e.id) ? pickEntry(byId.get(e.id), e, rule) : e);
    }
    out.logs[name] = finishLog(name, [...byId.values()]);
  }
  for (const src of [a.fields, b.fields]) {
    for (const name of Object.keys(src)) {
      const cur = out.fields[name];
      const f = src[name];
      if (!cur || f.t > cur.t || (f.t === cur.t && stable(f.v) > stable(cur.v))) out.fields[name] = f;
    }
  }
  return out;
}

/** Pure merge of two documents (either may be partial/dirty). Always returns a valid document. */
export function merge(a, b) {
  const na = normalize(a) || emptyDoc();
  const nb = normalize(b) || emptyDoc();
  return { ...mergeBag(na, nb), path: mergeBag(na.path, nb.path) };
}

// ---------- read helpers (work on any normalized bag) ----------

export const counterTotal = (bag, name) => Object.values(bag.counters[name] || {}).reduce((s, n) => s + n, 0);

/** True when the document holds nothing worth merging (a fresh install). */
export function isBlank(doc) {
  const d = normalize(doc) || emptyDoc();
  return [d, d.path].every((b) => Object.values(b.sets).every((s) => !Object.keys(s).length)
    && !Object.keys(b.maxes).length
    && Object.values(b.counters).every((c) => !Object.keys(c).length)
    && Object.values(b.logs).every((l) => !l.length)
    && !Object.keys(b.fields).length);
}

/**
 * Trim a document to a byte budget for the wire: drop heavy payloads from the oldest entries
 * until it fits. The receiver's merge keeps the heavy payload of whichever side still has it.
 */
export function forWire(doc, maxBytes = 400000) {
  const d = structuredClone(doc);
  let size = JSON.stringify(d).length;
  for (const [name, rule] of Object.entries(LOGS)) {
    if (!rule.heavy) continue;
    const list = d.logs[name] || [];
    for (let i = list.length - 1; i >= 0 && size > maxBytes; i--) {
      if (list[i][rule.heavy] !== undefined) {
        size -= JSON.stringify(list[i][rule.heavy]).length;
        delete list[i][rule.heavy];
      }
    }
  }
  return d;
}
