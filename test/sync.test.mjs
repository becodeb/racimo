import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../public/src/progress/store.js';
import { createSync, cleanCode, isProfileId } from '../public/src/progress/sync.js';
import { merge, emptyDoc } from '../public/src/progress/merge.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const ID = 'A'.repeat(22);

/** In-memory stand-in for the server API, using the same merge. */
function fakeServer() {
  const profiles = new Map([[ID, emptyDoc()]]);
  let down = false;
  const calls = [];
  const fetchFn = async (path, init) => {
    calls.push(`${init.method} ${path}`);
    if (down) throw new TypeError('network');
    const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
    let m = path.match(/^\/api\/profile\/([\w-]{22})$/);
    if (init.method === 'POST' && path === '/api/profile') { const id = 'B'.repeat(22); profiles.set(id, emptyDoc()); return reply(201, { id }); }
    if (m && init.method === 'PUT') {
      if (!profiles.has(m[1])) return reply(404, { error: 'No encontré ese perfil.' });
      const out = merge(profiles.get(m[1]), JSON.parse(init.body));
      profiles.set(m[1], out);
      return reply(200, out);
    }
    m = path.match(/^\/api\/pair\/(\w+)$/);
    if (m) return m[1] === 'K7M2QX' ? reply(200, { id: ID }) : reply(404, { error: 'Ese código no existe o ya venció.' });
    return reply(404, { error: 'x' });
  };
  return { fetchFn, profiles, calls, setDown: (v) => { down = v; } };
}

const win = { navigator: { onLine: true }, location: { origin: 'https://x.test', search: '', pathname: '/', hash: '' } };

test('code and id helpers', () => {
  assert.equal(cleanCode(' k7m-2qx '), 'K7M2QX');
  assert.equal(cleanCode('abc'), null);
  assert.equal(isProfileId(ID), true);
  assert.equal(isProfileId('short'), false);
});

test('sync creates a profile, pushes local progress and survives going offline', async () => {
  const srv = fakeServer();
  const store = createStore({ storage: mem() });
  const sync = createSync(store, { fetchFn: srv.fetchFn, win, baseDelayMs: 10, debounceMs: 10, pollMs: 1e9 });
  store.add('drills', 'a');
  assert.equal(sync.status().state, 'local');
  assert.equal(await sync.syncNow(), true);
  assert.equal(sync.status().state, 'synced');
  const id = store.getProfileId();
  assert.ok(isProfileId(id));
  assert.deepEqual(Object.keys(srv.profiles.get(id).sets.drills), ['a']);

  srv.setDown(true);
  store.add('drills', 'b');
  assert.equal(await sync.syncNow(), false);
  assert.equal(sync.status().state, 'offline');
  assert.equal(store.has('drills', 'b'), true); // play is never blocked

  srv.setDown(false);
  assert.equal(await sync.syncNow(), true);
  assert.deepEqual(Object.keys(srv.profiles.get(id).sets.drills).sort(), ['a', 'b']);
  sync.stop();
});

test('navigator offline: no request is made', async () => {
  const srv = fakeServer();
  const store = createStore({ storage: mem() });
  const sync = createSync(store, { fetchFn: srv.fetchFn, win: { ...win, navigator: { onLine: false } } });
  assert.equal(await sync.syncNow(), false);
  assert.equal(srv.calls.length, 0);
});

test('linking keeps local progress (merged into the profile) and reports it', async () => {
  const srv = fakeServer();
  srv.profiles.set(ID, merge(emptyDoc(), { sets: { drills: { remote: 1 } }, counters: { games: { other: 4 } } }));
  const store = createStore({ storage: mem() });
  store.add('drills', 'local');
  store.inc('games', 2);
  const sync = createSync(store, { fetchFn: srv.fetchFn, win });
  const r = await sync.linkWithCode('k7m-2qx');
  assert.deepEqual(r, { merged: true, same: false });
  assert.equal(store.getProfileId(), ID);
  assert.deepEqual(store.setIds('drills').sort(), ['local', 'remote']);
  assert.equal(store.count('games'), 6);
  assert.deepEqual(Object.keys(srv.profiles.get(ID).sets.drills).sort(), ['local', 'remote']);
  assert.equal((await sync.linkWithId(ID)).same, true);
});

test('linking to an unknown profile or bad code fails and keeps the old profile', async () => {
  const srv = fakeServer();
  const store = createStore({ storage: mem() });
  store.setProfileId('C'.repeat(22));
  const sync = createSync(store, { fetchFn: srv.fetchFn, win });
  await assert.rejects(sync.linkWithId('D'.repeat(22)), /No encontré/);
  assert.equal(store.getProfileId(), 'C'.repeat(22));
  await assert.rejects(sync.linkWithCode('ZZZZZZ'), /código/);
  await assert.rejects(sync.linkWithCode('x'), /6 letras/);
  await assert.rejects(sync.linkWithId('nope'), /enlace/);
});
