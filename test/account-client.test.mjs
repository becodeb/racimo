import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../public/src/progress/store.js';
import { createSync, isProfileId } from '../public/src/progress/sync.js';
import { createAccount, deviceHadAccount, markDevice } from '../public/src/progress/account.js';
import { createTelemetry } from '../public/src/telemetry/log.js';
import { merge, emptyDoc } from '../public/src/progress/merge.js';
import { normalizeName } from '../accounts.mjs';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const win = { navigator: { onLine: true }, location: { origin: 'https://x.test', search: '', pathname: '/', hash: '' } };

/** In-memory server: profiles with the real merge, accounts with a fixed rule set (no hashing here). */
function fakeServer() {
  const profiles = new Map();
  const accounts = new Map(); // key -> { name, pin, profileId }
  const calls = [];
  let n = 0;
  const fetchFn = async (path, init) => {
    calls.push(`${init.method} ${path}`);
    const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
    const body = init.body ? JSON.parse(init.body) : null;
    let m;
    if (init.method === 'POST' && path === '/api/profile') {
      const id = String(++n).padStart(22, 'P');
      profiles.set(id, emptyDoc());
      return reply(201, { id });
    }
    if ((m = path.match(/^\/api\/profile\/([\w-]{22})$/)) && init.method === 'PUT') {
      if (!profiles.has(m[1])) return reply(404, { error: 'No encontré ese perfil.' });
      const out = merge(profiles.get(m[1]), body);
      profiles.set(m[1], out);
      return reply(200, out);
    }
    if ((m = path.match(/^\/api\/profile\/([\w-]{22})\/account$/))) {
      const acc = [...accounts.values()].find((a) => a.profileId === m[1]);
      return reply(200, { name: acc ? acc.name : null });
    }
    if (path === '/api/account/claim') {
      const norm = normalizeName(body.name);
      if (!norm) return reply(400, { error: 'El nombre no sirve.' });
      if (accounts.has(norm.key)) return reply(409, { error: 'Ese nombre ya está en uso. Probá con otro.' });
      accounts.set(norm.key, { name: norm.name, pin: body.pin, profileId: body.profileId });
      return reply(200, { name: norm.name });
    }
    if (path === '/api/account/login') {
      const norm = normalizeName(body.name);
      const acc = norm && accounts.get(norm.key);
      if (!acc || acc.pin !== body.pin) return reply(401, { error: 'Ese nombre o ese PIN no es correcto.' });
      return reply(200, { profileId: acc.profileId, name: acc.name });
    }
    if (path === '/api/account/pin') {
      const acc = accounts.get(normalizeName(body.name).key);
      if (!acc || acc.pin !== body.pin) return reply(401, { error: 'Ese nombre o ese PIN no es correcto.' });
      acc.pin = body.newPin;
      return reply(200, { name: acc.name });
    }
    return reply(404, { error: 'x' });
  };
  return { fetchFn, profiles, accounts, calls };
}

/** One device: its own storage, store, sync, telemetry and account logic, all on the same fake server. */
function device(srv, { storage = mem() } = {}) {
  const store = createStore({ storage });
  const tstore = mem();
  const sent = [];
  const tel = createTelemetry({
    storage: tstore,
    fetchFn: async (url, opts) => { sent.push({ url, events: JSON.parse(opts.body) }); return { ok: true, status: 200 }; },
    getProfileId: () => store.getProfileId(),
    win,
  });
  const sync = createSync(store, {
    fetchFn: srv.fetchFn, win, pollMs: 1e9, debounceMs: 5, onBeforeSwitch: (p) => tel.attribute(p),
  });
  const account = createAccount({ store, sync, tlog: (t, f) => tel.log(t, f), doc: null });
  return { store, sync, tel, account, sent };
}

test('claim names the current profile after pushing its progress', async () => {
  const srv = fakeServer();
  const a = device(srv);
  a.store.add('drills', 'x');
  assert.deepEqual(await a.account.claim('Prueba', '1234'), { name: 'Prueba' });
  assert.equal(a.account.name(), 'Prueba');
  const id = a.store.getProfileId();
  assert.ok(isProfileId(id));
  assert.equal(srv.accounts.get('prueba').profileId, id);
  assert.deepEqual(Object.keys(srv.profiles.get(id).sets.drills), ['x']);
});

test('claim: bad PIN is caught here, a taken name comes back as the server message', async () => {
  const srv = fakeServer();
  const a = device(srv);
  await assert.rejects(a.account.claim('Prueba', '12'), /4 números/);
  await a.account.claim('Prueba', '1234');
  const b = device(srv);
  await assert.rejects(b.account.claim('PRUEBA', '1111'), /ya está en uso/);
  assert.equal(b.account.name(), null);
});

test('login merges this device into the account profile, both ways after a sync', async () => {
  const srv = fakeServer();
  const a = device(srv);
  a.store.add('drills', 'from-a');
  a.store.inc('games', 3);
  await a.account.claim('Prueba', '1234');

  const b = device(srv);
  b.store.add('drills', 'from-b');
  b.store.inc('games', 2);
  await b.sync.syncNow(); // b already has its own anonymous profile
  const bOld = b.store.getProfileId();
  const r = await b.account.login(' prueba ', '1234');
  assert.deepEqual(r, { name: 'Prueba', merged: true, same: false });
  assert.equal(b.store.getProfileId(), a.store.getProfileId());
  assert.notEqual(bOld, a.store.getProfileId());
  assert.deepEqual(b.store.setIds('drills').sort(), ['from-a', 'from-b']);
  assert.equal(b.store.count('games'), 5);
  assert.equal(b.account.name(), 'Prueba');

  await a.sync.syncNow();
  assert.deepEqual(a.store.setIds('drills').sort(), ['from-a', 'from-b']);
  assert.equal(a.store.count('games'), 5);
});

test('login on a blank device reports no merge; wrong PIN changes nothing', async () => {
  const srv = fakeServer();
  const a = device(srv);
  await a.account.claim('Prueba', '1234');
  const b = device(srv);
  await assert.rejects(b.account.login('Prueba', '9999'), /no es correcto/);
  assert.equal(b.store.getProfileId(), null);
  assert.equal(b.account.name(), null);
  assert.equal((await b.account.login('Prueba', '1234')).merged, false);
  assert.equal((await b.account.login('Prueba', '1234')).same, true);
});

test('lockout message from the server reaches the caller', async () => {
  const srv = fakeServer();
  const real = srv.fetchFn;
  srv.fetchFn = async (path, init) => (path === '/api/account/login'
    ? { ok: false, status: 429, json: async () => ({ error: 'Demasiados intentos con ese nombre. Probá de nuevo en 15 minutos.' }) }
    : real(path, init));
  const b = device(srv);
  await assert.rejects(b.account.login('Prueba', '1234'), /15 minutos/);
});

test('change PIN needs the signed-in name and the old PIN', async () => {
  const srv = fakeServer();
  const a = device(srv);
  await assert.rejects(a.account.changePin('1234', '5678'), /entrá/);
  await a.account.claim('Prueba', '1234');
  await assert.rejects(a.account.changePin('0000', '5678'), /no es correcto/);
  await a.account.changePin('1234', '5678');
  const b = device(srv);
  await assert.rejects(b.account.login('Prueba', '1234'), /no es correcto/);
  assert.equal((await b.account.login('Prueba', '5678')).name, 'Prueba');
});

test('logout forgets progress and profile, then a fresh profile starts; the account keeps everything', async () => {
  const srv = fakeServer();
  const a = device(srv);
  a.store.add('drills', 'x');
  await a.account.claim('Prueba', '1234');
  const accountProfile = a.store.getProfileId();
  a.account.logout();
  assert.equal(a.account.name(), null);
  assert.equal(a.store.isBlank(), true);
  await a.sync.syncNow();
  const fresh = a.store.getProfileId();
  assert.ok(fresh && fresh !== accountProfile);
  assert.deepEqual(Object.keys(srv.profiles.get(accountProfile).sets.drills), ['x']);
  assert.equal(a.store.has('drills', 'x'), false);
});

test('wiped storage: login on the same device gets the progress back', async () => {
  const srv = fakeServer();
  const a = device(srv);
  a.store.add('drills', 'x');
  await a.account.claim('Prueba', '1234');
  const wiped = device(srv); // new storage, same person
  assert.equal(wiped.store.isBlank(), true);
  await wiped.account.login('Prueba', '1234');
  assert.deepEqual(wiped.store.setIds('drills'), ['x']);
});

test('refresh learns the account name of a profile joined by id', async () => {
  const srv = fakeServer();
  const a = device(srv);
  await a.account.claim('Prueba', '1234');
  const b = device(srv);
  await b.sync.linkWithId(a.store.getProfileId());
  assert.equal(b.account.name(), null);
  assert.equal(await b.account.refresh(), 'Prueba');
  assert.equal(b.store.getAccount(), 'Prueba');
});

test('usage log: events queued before a switch stay with the old profile', async () => {
  const srv = fakeServer();
  const a = device(srv);
  await a.account.claim('Prueba', '1234');

  const b = device(srv);
  b.tel.log('move', { i: 1 }); // before any profile exists on b
  await b.sync.syncNow();
  const bOld = b.store.getProfileId();
  b.tel.log('move', { i: 2 });
  await b.account.login('Prueba', '1234');
  b.tel.log('move', { i: 3 });
  await b.tel.flush();
  const byProfile = {};
  for (const call of b.sent) {
    const id = call.url.split('/')[3];
    (byProfile[id] ||= []).push(...call.events);
  }
  assert.deepEqual(byProfile[bOld].filter((e) => e.type === 'move').map((e) => e.i).sort(), [1, 2]);
  const accountEvents = byProfile[a.store.getProfileId()];
  assert.deepEqual(accountEvents.filter((e) => e.type === 'move').map((e) => e.i), [3]);
  assert.ok(accountEvents.some((e) => e.type === 'account' && e.action === 'login' && e.ok === true));
  // no event is sent twice or lost
  assert.equal(b.tel.pending(), 0);
});

test('usage log: account events record outcomes but never the name or the PIN', async () => {
  const srv = fakeServer();
  const a = device(srv);
  await assert.rejects(a.account.login('Prueba', '1234'));
  await a.account.claim('Prueba', '1234');
  a.account.logout();
  const evs = a.tel.peek().filter((e) => e.type === 'account');
  assert.deepEqual(evs.map((e) => `${e.action}:${e.ok}`), ['login:false', 'claim:true', 'logout:true']);
  assert.ok(!JSON.stringify(evs).includes('Prueba') && !JSON.stringify(evs).includes('1234'));
  // the logout event belongs to the profile that was left
  assert.ok(evs[2].p);
});

test('events of a profile the server forgot are dropped, not retried forever', async () => {
  const sent = [];
  let current = 'N'.repeat(22);
  const tel = createTelemetry({
    storage: mem(),
    fetchFn: async (url, opts) => { sent.push(url); return url.includes('O'.repeat(22)) ? { ok: false, status: 404 } : { ok: true, status: 200 }; },
    getProfileId: () => current,
    win,
  });
  current = 'O'.repeat(22);
  tel.log('a', {});
  current = 'N'.repeat(22);
  tel.log('b', {});
  await tel.flush();
  assert.equal(tel.pending(), 0);
});

test('sync runs again when the page returns to the front, with a short gap guard, and asks for persistent storage once', async () => {
  const srv = fakeServer();
  const listeners = {};
  let persisted = 0;
  const w = {
    navigator: { onLine: true, storage: { persist: async () => { persisted++; return true; } } },
    document: { visibilityState: 'visible', addEventListener: (t, fn) => { listeners[`doc:${t}`] = fn; } },
    addEventListener: (t, fn) => { listeners[`win:${t}`] = fn; },
  };
  const store = createStore({ storage: mem() });
  const sync = createSync(store, { fetchFn: srv.fetchFn, win: w, pollMs: 1e9, eventGapMs: 0 });
  sync.start();
  await sync.syncNow();
  const before = srv.calls.length;
  listeners['win:focus']();
  await sync.syncNow();
  assert.ok(srv.calls.length > before, 'focus triggers a sync');
  const mid = srv.calls.length;
  listeners['doc:visibilitychange']();
  await sync.syncNow();
  assert.ok(srv.calls.length > mid, 'becoming visible triggers a sync');
  assert.equal(persisted, 1);
  sync.stop();
});

test('device cookie marker round-trips', () => {
  const doc = { cookie: '' };
  assert.equal(deviceHadAccount(doc), false);
  doc.cookie = 'a=1; racimo_acct=1';
  assert.equal(deviceHadAccount(doc), true);
  markDevice({ get cookie() { return ''; }, set cookie(v) { doc.last = v; } }, false);
  assert.match(doc.last, /max-age=0/);
});
