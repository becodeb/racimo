// Offline-first sync of the progress document with the server. Never blocks play: every call is
// fire-and-forget from the UI's point of view and failures only change the tiny status.
//
//   const sync = createSync(store);
//   sync.start();                       // creates the profile (retries later when offline), syncs now
//   sync.onStatus(({ state }) => ...);  // 'local' | 'syncing' | 'synced' | 'offline'
//   await sync.createPairCode();        // { code, expiresIn }  (to type on the other device)
//   await sync.linkWithCode('K7M2QX');  // { merged }  merged = this device had progress that was kept
//   sync.shareLink();                   // https://host/?perfil=<id>

import { forWire } from './merge.js';

const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const CODE_RE = /^[A-Z0-9]{6}$/;

export class SyncError extends Error {
  constructor(message, { status = 0, network = false } = {}) {
    super(message);
    this.status = status;
    this.network = network;
  }
}

export const isProfileId = (s) => typeof s === 'string' && ID_RE.test(s);

/** Accepts "k7m-2qx" style input and returns the canonical 6 characters, or null. */
export function cleanCode(s) {
  const c = String(s || '').toUpperCase().replace(/[\s-]/g, '');
  return CODE_RE.test(c) ? c : null;
}

export function createSync(store, opts = {}) {
  const {
    fetchFn = (...a) => globalThis.fetch(...a),
    debounceMs = 3000,
    baseDelayMs = 5000,
    maxDelayMs = 300000,
    pollMs = 60000,
    timeoutMs = 10000,
    win = globalThis,
    onBeforeSwitch = () => {}, // (previousProfileId) just before this device leaves a profile
    eventGapMs = 2000, // visibility / focus events closer than this to the last sync do not start another
  } = opts;

  const listeners = new Set();
  let state = store.getProfileId() ? 'offline' : 'local';
  let lastSync = 0;
  let failures = 0;
  let running = null;
  let dirty = false;
  let debounceTimer = null;
  let retryTimer = null;
  let pollTimer = null;
  let started = false;
  let epoch = 0; // bumped when the device leaves its profile: replies to older requests are ignored

  const setState = (s) => {
    if (s === state) return;
    state = s;
    for (const fn of [...listeners]) { try { fn({ state, lastSync }); } catch { /* ignore */ } }
  };

  async function request(method, path, body) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    let res;
    try {
      res = await fetchFn(path, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctl ? ctl.signal : undefined,
        cache: 'no-store',
      });
    } catch {
      throw new SyncError('Sin conexión.', { network: true });
    } finally {
      if (timer) clearTimeout(timer);
    }
    let data = null;
    try { data = await res.json(); } catch { /* empty or not JSON */ }
    if (!res.ok) {
      throw new SyncError((data && data.error) || `Error ${res.status}`, { status: res.status, network: res.status >= 500 });
    }
    return data;
  }

  async function createProfile() {
    const { id } = await request('POST', '/api/profile');
    store.setProfileId(id);
    return id;
  }

  /** One round trip: send the local document, merge what the server answers. Throws on failure. */
  async function exchange({ recreate = true } = {}) {
    const mine = epoch;
    let id = store.getProfileId();
    if (!id) id = await createProfile();
    if (mine !== epoch) return;
    dirty = false;
    let merged;
    try {
      merged = await request('PUT', `/api/profile/${id}`, forWire(store.doc()));
    } catch (e) {
      if (e.status !== 404 || !recreate) throw e;
      id = await createProfile(); // the server lost this profile: start a new one with what we have
      merged = await request('PUT', `/api/profile/${id}`, forWire(store.doc()));
    }
    if (mine !== epoch) return;
    store.mergeRemote(merged);
    lastSync = Date.now();
  }

  function scheduleRetry() {
    failures++;
    const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** (failures - 1));
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => { syncNow(); }, delay);
  }

  /** Sync in the background; resolves true when it worked. Concurrent calls share one run. */
  function syncNow() {
    if (running) { dirty = true; return running; }
    clearTimeout(debounceTimer);
    clearTimeout(retryTimer);
    if (win.navigator && win.navigator.onLine === false) {
      setState(store.getProfileId() ? 'offline' : 'local');
      return Promise.resolve(false);
    }
    setState('syncing');
    running = (async () => {
      try {
        await exchange();
        failures = 0;
        setState('synced');
        return true;
      } catch (e) {
        setState(store.getProfileId() ? 'offline' : 'local');
        if (e.network || e.status === 429) scheduleRetry();
        return false;
      } finally {
        running = null;
        if (dirty) scheduleSoon();
      }
    })();
    return running;
  }

  function scheduleSoon() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => { syncNow(); }, debounceMs);
  }

  /** Sync because the page came back to the front; skips it when a sync just finished. */
  function syncOnReturn() {
    if (running || Date.now() - lastSync < eventGapMs) return;
    syncNow();
  }

  const visible = () => !win.document || win.document.visibilityState !== 'hidden';

  function start() {
    if (started) return;
    started = true;
    store.onChange(({ source }) => {
      if (source !== 'local') return;
      dirty = true;
      scheduleSoon();
    });
    if (win.document) {
      win.document.addEventListener('visibilitychange', () => { if (visible()) syncOnReturn(); });
    }
    if (win.addEventListener) {
      win.addEventListener('online', () => { syncNow(); });
      win.addEventListener('focus', () => { if (visible()) syncOnReturn(); });
    }
    // Ask the browser not to evict our storage (it holds progress that has not synced yet).
    try {
      const sm = win.navigator && win.navigator.storage;
      if (sm && typeof sm.persist === 'function') Promise.resolve(sm.persist()).catch(() => {});
    } catch { /* not supported */ }
    pollTimer = setInterval(() => { if (visible()) syncNow(); }, pollMs);
    syncNow();
  }

  function stop() {
    clearTimeout(debounceTimer);
    clearTimeout(retryTimer);
    clearInterval(pollTimer);
  }

  async function ensureProfile() {
    if (!store.getProfileId()) {
      try { await createProfile(); } catch (e) { throw new SyncError('Necesitás conexión para vincular otro dispositivo.', { network: true }); }
      syncNow();
    }
    return store.getProfileId();
  }

  /** A 6-character code for the other device. Valid 10 minutes, single use. */
  async function createPairCode() {
    const id = await ensureProfile();
    try {
      await exchange(); // make sure the server has everything before the other device joins
    } catch { /* the code still works with what the server has; the next sync catches up */ }
    const data = await request('POST', `/api/profile/${id}/pair`);
    return { code: data.code, expiresIn: data.expiresIn };
  }

  /** Switch this device to profile `id`, keeping any local progress (merged into it). */
  async function linkWithId(id) {
    if (!isProfileId(id)) throw new SyncError('Ese enlace no es válido.');
    const previous = store.getProfileId();
    if (previous === id) return { merged: false, same: true };
    const hadProgress = !store.isBlank();
    try { onBeforeSwitch(previous); } catch { /* attribution is best effort */ }
    store.setProfileId(id);
    try {
      await exchange({ recreate: false });
    } catch (e) {
      store.setProfileId(previous);
      if (e.status === 404) throw new SyncError('No encontré ese perfil.', { status: 404 });
      throw e;
    }
    failures = 0;
    setState('synced');
    return { merged: hadProgress, same: false };
  }

  async function linkWithCode(raw) {
    const code = cleanCode(raw);
    if (!code) throw new SyncError('El código tiene 6 letras o números.');
    let data;
    try {
      data = await request('POST', `/api/pair/${code}`);
    } catch (e) {
      if (e.network) throw new SyncError('No hay conexión. Probá de nuevo en un rato.', { network: true });
      throw e;
    }
    return linkWithId(data.id);
  }

  /** Sign out: forget this device's progress and profile; the next sync makes a fresh anonymous one. */
  function leaveProfile() {
    try { onBeforeSwitch(store.getProfileId()); } catch { /* best effort */ }
    clearTimeout(debounceTimer);
    clearTimeout(retryTimer);
    dirty = false;
    epoch++;
    store.reset();
    failures = 0;
    setState('local');
  }

  function shareLink() {
    const id = store.getProfileId();
    if (!id) return null;
    return `${win.location.origin}/?perfil=${id}`;
  }

  /** If the page was opened with ?perfil=<id>, link to it and clean the URL. Returns the link result or null. */
  async function consumeLinkFromUrl() {
    if (!win.location) return null;
    const params = new URLSearchParams(win.location.search);
    const id = params.get('perfil');
    if (id === null) return null;
    params.delete('perfil');
    const qs = params.toString();
    try {
      win.history.replaceState(null, '', win.location.pathname + (qs ? `?${qs}` : '') + win.location.hash);
    } catch { /* ignore */ }
    return linkWithId(id);
  }

  return {
    start, stop, syncNow, leaveProfile, request, ensureProfile, createPairCode, linkWithId, linkWithCode, shareLink, consumeLinkFromUrl,
    status: () => ({ state, lastSync }),
    onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    profileId: () => store.getProfileId(),
  };
}
