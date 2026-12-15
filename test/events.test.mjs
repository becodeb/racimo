import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  mkdirSync, rmSync, readdirSync, readFileSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WORK = join(homedir(), '.cache', 'racimo-work', `events-test-${process.pid}`);

const freePort = () => new Promise((res) => {
  const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => res(port)); });
});

async function startServer(env = {}, dataDir = null) {
  const port = await freePort();
  const dir = dataDir || join(WORK, `data-${port}`);
  mkdirSync(dir, { recursive: true });
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: dir, ADMIN_TOKEN: '', ...env }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  return {
    base, dataDir: dir, stop: () => new Promise((res) => { child.once('exit', res); child.kill('SIGTERM'); }),
  };
}

const j = async (srv, method, path, body, headers = {}) => {
  const res = await fetch(srv.base + path, {
    method,
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  let data = null;
  try { data = await res.json(); } catch { /* none */ }
  return { status: res.status, data };
};

const ev = (n, extra = {}) => ({
  id: `e${n}`, t: 1_700_000_000_000 + n * 1000, type: 'move', ...extra,
});
const newProfile = async (srv) => (await j(srv, 'POST', '/api/profile')).data.id;
const dayFiles = (srv, id) => readdirSync(join(srv.dataDir, 'events', id)).sort();
const lines = (srv, id) => dayFiles(srv, id)
  .flatMap((f) => readFileSync(join(srv.dataDir, 'events', id, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));

const servers = [];
const boot = async (env, dir) => { const s = await startServer(env, dir); servers.push(s); return s; };
after(async () => { await Promise.all(servers.map((s) => s.stop())); rmSync(WORK, { recursive: true, force: true }); });

test('events are appended as JSONL per profile and day, with the receive time', async () => {
  const srv = await boot();
  const id = await newProfile(srv);
  const r = await j(srv, 'POST', `/api/profile/${id}/events`, [ev(1), ev(2, { col: 3, nested: { a: [1, 2] } })]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { accepted: 2, duplicates: 0, rejected: 0 });
  const files = dayFiles(srv, id);
  assert.equal(files.length, 1);
  assert.match(files[0], /^\d{4}-\d{2}-\d{2}\.jsonl$/);
  const stored = lines(srv, id);
  assert.deepEqual(stored.map((e) => e.id), ['e1', 'e2']);
  assert.equal(stored[1].col, 3);
  assert.ok(Number.isFinite(stored[0].rt));
  // the plural path of the task text works too
  assert.equal((await j(srv, 'POST', `/api/profiles/${id}/events`, [ev(3)])).data.accepted, 1);
});

test('a retried batch is deduplicated by event id, also after a restart', async () => {
  const srv = await boot();
  const id = await newProfile(srv);
  await j(srv, 'POST', `/api/profile/${id}/events`, [ev(1), ev(2)]);
  const again = await j(srv, 'POST', `/api/profile/${id}/events`, [ev(2), ev(3)]);
  assert.deepEqual(again.data, { accepted: 1, duplicates: 1, rejected: 0 });
  await srv.stop();
  servers.splice(servers.indexOf(srv), 1);
  const srv2 = await boot({}, srv.dataDir);
  const third = await j(srv2, 'POST', `/api/profile/${id}/events`, [ev(1), ev(3), ev(4)]);
  assert.deepEqual(third.data, { accepted: 1, duplicates: 2, rejected: 0 });
  assert.deepEqual(lines(srv2, id).map((e) => e.id), ['e1', 'e2', 'e3', 'e4']);
});

test('malformed events are rejected one by one, the rest of the batch lands', async () => {
  const srv = await boot();
  const id = await newProfile(srv);
  const bad = [null, 7, [], { type: 'move', t: 1 }, { id: 'a b', type: 'move', t: 1 }, { id: 'x1', type: 'Bad Type', t: 1 }, { id: 'x2', type: 'move', t: 'now' }, { id: 'x3', type: 'move', t: 1, blob: 'z'.repeat(9000) }];
  const r = await j(srv, 'POST', `/api/profile/${id}/events`, [...bad, ev(1)]);
  assert.deepEqual(r.data, { accepted: 1, duplicates: 0, rejected: bad.length });
});

test('limits: unknown profile, bad ids, non-list, more than 500 events, bodies over 256 KB', async () => {
  const srv = await boot();
  const id = await newProfile(srv);
  assert.equal((await j(srv, 'POST', `/api/profile/${'A'.repeat(22)}/events`, [ev(1)])).status, 404);
  assert.equal((await j(srv, 'POST', '/api/profile/short/events', [ev(1)])).status, 400);
  assert.equal((await j(srv, 'POST', `/api/profile/${id}/events`, '{nope')).status, 400);
  assert.equal((await j(srv, 'POST', `/api/profile/${id}/events`, { id: 'x' })).status, 400);
  assert.equal((await j(srv, 'GET', `/api/profile/${id}/events`)).status, 405);
  const many = Array.from({ length: 501 }, (_, n) => ev(n));
  assert.equal((await j(srv, 'POST', `/api/profile/${id}/events`, many)).status, 413);
  assert.equal((await j(srv, 'POST', `/api/profile/${id}/events`, many.slice(0, 500))).data.accepted, 500);
  const huge = Array.from({ length: 80 }, (_, n) => ev(1000 + n, { pad: 'p'.repeat(4000) }));
  const r = await j(srv, 'POST', `/api/profile/${id}/events`, huge);
  assert.equal(r.status, 413);
  assert.ok(r.data.error);
  assert.equal(lines(srv, id).length, 500); // nothing from the refused batches
});

test('events are rate limited per profile', async () => {
  const srv = await boot({ RATE_EVENTS_MAX: '3' });
  const id = await newProfile(srv);
  const other = await newProfile(srv);
  for (let n = 0; n < 3; n++) assert.equal((await j(srv, 'POST', `/api/profile/${id}/events`, [ev(n)])).status, 200);
  assert.equal((await j(srv, 'POST', `/api/profile/${id}/events`, [ev(9)])).status, 429);
  assert.equal((await j(srv, 'POST', `/api/profile/${other}/events`, [ev(9)])).status, 200);
});

test('the per-profile size cap drops the oldest day files and keeps the newest', async () => {
  const srv = await boot({ EVENTS_MAX_BYTES: '3000' });
  const id = await newProfile(srv);
  const dir = join(srv.dataDir, 'events', id);
  mkdirSync(dir, { recursive: true });
  const old = `${JSON.stringify({ id: 'o', t: 1, type: 'move', pad: 'x'.repeat(1500) })}\n`;
  writeFileSync(join(dir, '2020-01-01.jsonl'), old);
  writeFileSync(join(dir, '2020-01-02.jsonl'), old);
  writeFileSync(join(dir, '2020-01-03.jsonl'), old);
  await j(srv, 'POST', `/api/profile/${id}/events`, [ev(1)]);
  const left = dayFiles(srv, id);
  assert.ok(!left.includes('2020-01-01.jsonl') && !left.includes('2020-01-02.jsonl'), left.join(','));
  assert.ok(left.length >= 2);
  assert.ok(left.some((f) => f !== '2020-01-03.jsonl')); // today's file is there
});

test('admin: disabled without ADMIN_TOKEN, 404 without a header, 401 with a wrong one', async () => {
  const off = await boot();
  assert.equal((await j(off, 'GET', '/api/admin/events', undefined, { Authorization: 'Bearer anything' })).status, 404);
  const srv = await boot({ ADMIN_TOKEN: 's3cret-token' });
  assert.equal((await j(srv, 'GET', '/api/admin/events')).status, 404);
  assert.equal((await j(srv, 'GET', '/api/admin/events', undefined, { Authorization: 'Bearer nope' })).status, 401);
  assert.equal((await j(srv, 'GET', '/api/admin/events', undefined, { Authorization: 's3cret-token' })).status, 401);
  assert.equal((await j(srv, 'GET', '/api/admin/events', undefined, { Authorization: 'Bearer s3cret-token-longer' })).status, 401);
  const ok = await j(srv, 'GET', '/api/admin/events', undefined, { Authorization: 'Bearer s3cret-token' });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.data, { profiles: [] });
});

test('admin: lists profiles with counts, reads a profile from a time on, honours the limit', async () => {
  const srv = await boot({ ADMIN_TOKEN: 'tok' });
  const auth = { Authorization: 'Bearer tok' };
  const a = await newProfile(srv);
  const b = await newProfile(srv);
  await j(srv, 'POST', `/api/profile/${a}/events`, [ev(5), ev(1), ev(3)]);
  await j(srv, 'POST', `/api/profile/${b}/events`, [ev(20)]);
  const list = (await j(srv, 'GET', '/api/admin/events', undefined, auth)).data.profiles;
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((p) => [p.id, p.events, p.last]), [[b, 1, ev(20).t], [a, 3, ev(5).t]]);

  const all = (await j(srv, 'GET', `/api/admin/events?profile=${a}`, undefined, auth)).data;
  assert.deepEqual(all.events.map((e) => e.id), ['e1', 'e3', 'e5']); // sorted by event time, not arrival
  assert.equal(all.more, false);
  const since = (await j(srv, 'GET', `/api/admin/events?profile=${a}&since=${ev(3).t}`, undefined, auth)).data;
  assert.deepEqual(since.events.map((e) => e.id), ['e3', 'e5']);
  const limited = (await j(srv, 'GET', `/api/admin/events?profile=${a}&limit=2`, undefined, auth)).data;
  assert.deepEqual(limited.events.map((e) => e.id), ['e1', 'e3']);
  assert.equal(limited.more, true);
  assert.equal((await j(srv, 'GET', '/api/admin/events?profile=bad', undefined, auth)).status, 400);
  assert.equal((await j(srv, 'GET', `/api/admin/events?profile=${'A'.repeat(22)}`, undefined, auth)).data.events.length, 0);
});
