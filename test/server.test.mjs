import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { counterTotal } from '../public/src/progress/merge.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WORK = join(homedir(), '.cache', 'racimo-work', `server-test-${process.pid}`);

function freePort() {
  return new Promise((res) => {
    const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => res(port)); });
  });
}

async function startServer(env = {}) {
  const port = await freePort();
  const dataDir = join(WORK, `data-${port}`);
  mkdirSync(dataDir, { recursive: true });
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, ...env }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  return {
    base, dataDir, child,
    stop: () => new Promise((res) => { child.once('exit', res); child.kill('SIGTERM'); }),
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
  return { status: res.status, data, headers: res.headers };
};

const docA = () => ({
  v: 1,
  sets: { drills: { 'l1-d1': 100 } },
  maxes: { bestChain: 4 },
  counters: { games: { devA: 3 } },
  logs: { games: [{ id: 'gA1', t: 1000, pieces: 20 }] },
  fields: { speed: { v: 'slow', t: 10 } },
});
const docB = () => ({
  v: 1,
  sets: { drills: { 'l2-d1': 200 } },
  maxes: { bestChain: 7 },
  counters: { games: { devB: 2 } },
  logs: { games: [{ id: 'gB1', t: 2000, pieces: 30 }] },
  fields: { speed: { v: 'zen', t: 20 } },
});

let srv;
before(async () => { rmSync(WORK, { recursive: true, force: true }); srv = await startServer({ PAIR_TTL_MS: '700', RATE_CREATE_MAX: '500', RATE_PAIR_MAKE_MAX: '500', RATE_PAIR_CLAIM_MAX: '500' }); });
after(async () => { if (srv) await srv.stop(); rmSync(WORK, { recursive: true, force: true }); });

test('create, get, put-merge: device B does not erase device A', async () => {
  const c = await j(srv, 'POST', '/api/profile');
  assert.equal(c.status, 201);
  assert.match(c.data.id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(c.headers.get('cache-control'), 'no-store');
  const id = c.data.id;

  const g0 = await j(srv, 'GET', `/api/profile/${id}`);
  assert.equal(g0.status, 200);
  assert.deepEqual(g0.data.sets, {});

  const a = await j(srv, 'PUT', `/api/profile/${id}`, docA());
  assert.equal(a.status, 200);
  const b = await j(srv, 'PUT', `/api/profile/${id}`, docB()); // B never saw A's data
  assert.equal(b.status, 200);
  assert.deepEqual(Object.keys(b.data.sets.drills).sort(), ['l1-d1', 'l2-d1']);
  assert.equal(b.data.maxes.bestChain, 7);
  assert.equal(counterTotal(b.data, 'games'), 5);
  assert.deepEqual(b.data.logs.games.map((e) => e.id), ['gB1', 'gA1']);
  assert.equal(b.data.fields.speed.v, 'zen');

  const a2 = await j(srv, 'PUT', `/api/profile/${id}`, docA()); // A syncs again: idempotent, B's data stays
  assert.deepEqual(a2.data, b.data);
  const g1 = await j(srv, 'GET', `/api/profile/${id}`);
  assert.deepEqual(g1.data, b.data);
});

test('concurrent PUTs from two devices both land', async () => {
  const { data: { id } } = await j(srv, 'POST', '/api/profile');
  const puts = [];
  for (let i = 0; i < 12; i++) {
    puts.push(j(srv, 'PUT', `/api/profile/${id}`, { sets: { drills: { [`d${i}`]: i + 1 } }, counters: { games: { [`dev${i}`]: 1 } } }));
  }
  await Promise.all(puts);
  const g = await j(srv, 'GET', `/api/profile/${id}`);
  assert.equal(Object.keys(g.data.sets.drills).length, 12);
  assert.equal(counterTotal(g.data, 'games'), 12);
});

test('writes are atomic files under DATA_DIR/profiles and leave no temp files', async () => {
  const files = readdirSync(join(srv.dataDir, 'profiles'));
  assert.ok(files.length >= 2);
  assert.ok(files.every((f) => /^[A-Za-z0-9_-]{22}\.json$/.test(f)), files.join(','));
});

test('invalid ids, unknown profiles and bad bodies get clear JSON errors', async () => {
  for (const bad of ['short', 'x'.repeat(23), '..%2F..%2Fetc%2Fpasswd', 'a'.repeat(21) + '!']) {
    const r = await j(srv, 'GET', `/api/profile/${bad}`);
    assert.equal(r.status, 400, bad);
    assert.ok(r.data.error);
  }
  const unknown = await j(srv, 'GET', `/api/profile/${'A'.repeat(22)}`);
  assert.equal(unknown.status, 404);
  const putUnknown = await j(srv, 'PUT', `/api/profile/${'A'.repeat(22)}`, docA());
  assert.equal(putUnknown.status, 404);
  assert.ok(!existsSync(join(srv.dataDir, 'profiles', `${'A'.repeat(22)}.json`))); // PUT never creates
  const { data: { id } } = await j(srv, 'POST', '/api/profile');
  assert.equal((await j(srv, 'PUT', `/api/profile/${id}`, '{nope')).status, 400);
  assert.equal((await j(srv, 'PUT', `/api/profile/${id}`, '[1,2]')).status, 400);
  assert.equal((await j(srv, 'DELETE', `/api/profile/${id}`)).status, 405);
  assert.equal((await j(srv, 'GET', '/api/nothing')).status, 404);
  assert.equal((await j(srv, 'GET', '/api/profile')).status, 405); // profiles are never listed
});

test('garbage in the document is sanitized, not stored', async () => {
  const { data: { id } } = await j(srv, 'POST', '/api/profile');
  const r = await j(srv, 'PUT', `/api/profile/${id}`, {
    sets: { drills: { '../../x': 1, good: 3 } }, maxes: { a: 'x', b: 2 }, evil: 'drop me',
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.sets.drills, { good: 3 });
  assert.deepEqual(r.data.maxes, { b: 2 });
  assert.equal(r.data.evil, undefined);
});

test('body over 512 KB is refused with 413', async () => {
  const { data: { id } } = await j(srv, 'POST', '/api/profile');
  const big = JSON.stringify({ fields: { x: { v: 'y'.repeat(600 * 1024), t: 1 } } });
  const r = await j(srv, 'PUT', `/api/profile/${id}`, big);
  assert.equal(r.status, 413);
  assert.ok(r.data.error);
  const ok = await j(srv, 'GET', '/health'.replace('/health', `/api/profile/${id}`));
  assert.equal(ok.status, 200); // server still fine
});

test('pairing: code works once, case-insensitive, then it is gone', async () => {
  const { data: { id } } = await j(srv, 'POST', '/api/profile');
  const p = await j(srv, 'POST', `/api/profile/${id}/pair`);
  assert.equal(p.status, 201);
  assert.match(p.data.code, /^[A-HJKMNP-Z2-9]{6}$/);
  assert.ok(p.data.expiresIn > 0);
  const claim = await j(srv, 'POST', `/api/pair/${p.data.code.toLowerCase()}`);
  assert.equal(claim.status, 200);
  assert.equal(claim.data.id, id);
  const again = await j(srv, 'POST', `/api/pair/${p.data.code}`);
  assert.equal(again.status, 404); // single use
});

test('pairing: invalid format, unknown and expired codes', async () => {
  assert.equal((await j(srv, 'POST', '/api/pair/ABC')).status, 400);
  assert.equal((await j(srv, 'POST', '/api/pair/OOOOO0')).status, 400); // ambiguous characters are not in the alphabet
  assert.equal((await j(srv, 'POST', '/api/pair/ZZZZZZ')).status, 404);
  const { data: { id } } = await j(srv, 'POST', '/api/profile');
  const p = await j(srv, 'POST', `/api/profile/${id}/pair`);
  await new Promise((r) => setTimeout(r, 900)); // PAIR_TTL_MS=700 in this server
  const late = await j(srv, 'POST', `/api/pair/${p.data.code}`);
  assert.equal(late.status, 404);
  assert.match(late.data.error, /venci/);
  assert.equal((await j(srv, 'POST', `/api/profile/${'B'.repeat(22)}/pair`)).status, 404);
});

test('a new code replaces the previous live one for the same profile', async () => {
  const { data: { id } } = await j(srv, 'POST', '/api/profile');
  const p1 = await j(srv, 'POST', `/api/profile/${id}/pair`);
  const p2 = await j(srv, 'POST', `/api/profile/${id}/pair`);
  assert.equal((await j(srv, 'POST', `/api/pair/${p1.data.code}`)).status, 404);
  assert.equal((await j(srv, 'POST', `/api/pair/${p2.data.code}`)).status, 200);
});

test('static files still served, /api never falls through to them', async () => {
  const idx = await fetch(`${srv.base}/`);
  assert.equal(idx.status, 200);
  assert.equal((await fetch(`${srv.base}/api/../server.mjs`)).status === 200, false);
});

test('rate limits: profile creation and pairing attempts', async () => {
  const s2 = await startServer({ RATE_CREATE_MAX: '3', RATE_PAIR_CLAIM_MAX: '4', RATE_PAIR_MAKE_MAX: '2' });
  try {
    const out = [];
    for (let i = 0; i < 5; i++) out.push((await j(s2, 'POST', '/api/profile')).status);
    assert.deepEqual(out, [201, 201, 201, 429, 429]);
    const claims = [];
    for (let i = 0; i < 6; i++) claims.push((await j(s2, 'POST', '/api/pair/ZZZZZZ')).status);
    assert.deepEqual(claims, [404, 404, 404, 404, 429, 429]);
    const r = await j(s2, 'POST', '/api/pair/ZZZZZZ', undefined, { 'X-Forwarded-For': '9.9.9.9' }); // other client
    assert.equal(r.status, 404);
  } finally {
    await s2.stop();
  }
});

test('profiles survive a server restart', async () => {
  const s3 = await startServer();
  let id;
  try {
    id = (await j(s3, 'POST', '/api/profile')).data.id;
    await j(s3, 'PUT', `/api/profile/${id}`, docA());
  } finally {
    await s3.stop();
  }
  const port = await freePort();
  const again = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: s3.dataDir }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break; } catch { /* wait */ }
      await new Promise((r) => setTimeout(r, 50));
    }
    const g = await j({ base: `http://127.0.0.1:${port}` }, 'GET', `/api/profile/${id}`);
    assert.equal(g.data.maxes.bestChain, 4);
  } finally {
    await new Promise((res) => { again.once('exit', res); again.kill('SIGTERM'); });
  }
});

// ---------- static assets: versioned, immutable, preloaded ----------
const getText = async (path, headers = {}) => {
  const res = await fetch(srv.base + path, { headers });
  return { res, text: await res.text() };
};
const buildOf = async () => {
  const { text } = await getText('/');
  return /\/v\/([0-9a-f]{10})\/styles\.css/.exec(text)[1];
};

test('index.html: no placeholders, versioned css/entry, modulepreload for the whole import graph', async () => {
  const { res, text } = await getText('/');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  assert.ok(!text.includes('__BUILD__') && !text.includes('MODULEPRELOAD'));
  const b = await buildOf();
  assert.ok(text.includes(`<script type="module" src="/v/${b}/src/ui/main.js"`));
  for (const m of ['src/ui/app.js', 'src/ui/main.js', 'src/core/game.js', 'src/core/board.js', 'src/ai/client.js', 'src/ai/handlers.js', 'src/progress/store.js']) {
    assert.ok(text.includes(`<link rel="modulepreload" href="/v/${b}/${m}">`), `modulepreload ${m}`);
  }
  // every preload resolves
  for (const [, href] of text.matchAll(/rel="modulepreload" href="([^"]+)"/g)) {
    assert.equal((await fetch(srv.base + href)).status, 200, href);
  }
});

test('current-build asset is immutable; another build is served no-store; unversioned works no-store', async () => {
  const b = await buildOf();
  const cur = await getText(`/v/${b}/src/core/game.js`);
  assert.equal(cur.res.status, 200);
  assert.equal(cur.res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.match(cur.res.headers.get('content-type'), /javascript/);
  const other = await getText('/v/0000000000/src/core/game.js');
  assert.equal(other.res.status, 200);
  assert.equal(other.res.headers.get('cache-control'), 'no-store');
  assert.equal(other.text, cur.text);
  const old = await getText('/src/core/game.js');
  assert.equal(old.res.status, 200);
  assert.equal(old.res.headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(`${srv.base}/v/${b}/nope.js`)).status, 404);
  assert.equal((await fetch(`${srv.base}/v/${b}/../../api.mjs`)).status, 404);
});

test('gzip is honoured for text assets, not for png', async () => {
  const b = await buildOf();
  const gz = await fetch(`${srv.base}/v/${b}/styles.css`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(gz.headers.get('content-encoding'), 'gzip');
  const plain = await (await fetch(`${srv.base}/v/${b}/styles.css`, { headers: { 'Accept-Encoding': 'identity' } })).text();
  assert.equal(await gz.text(), plain); // fetch decodes gzip itself
  const raw = await fetch(`${srv.base}/v/${b}/styles.css`, { headers: { 'Accept-Encoding': 'identity' } });
  assert.equal(raw.headers.get('content-encoding'), null);
  const png = await fetch(`${srv.base}/icons/icon-192.png`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(png.headers.get('content-encoding'), null);
});

test('sw.js carries the build and a generated precache list; stays no-store', async () => {
  const b = await buildOf();
  const { res, text } = await getText('/sw.js');
  assert.equal(res.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');
  assert.ok(text.includes(`const BUILD = '${b}'`));
  assert.ok(!text.includes('__BUILD__') && !text.includes('__PRECACHE__'));
  const list = JSON.parse(/const PRECACHE = (\[.*\]);/.exec(text)[1]);
  assert.ok(list.includes('/') && list.includes('/manifest.webmanifest') && list.includes('/icons/icon.svg'));
  assert.ok(list.includes(`/v/${b}/src/ui/app.js`) && list.includes(`/v/${b}/src/ai/worker.js`) && list.includes(`/v/${b}/styles.css`));
  assert.ok(!list.some((u) => u.endsWith('index.html')));
  assert.ok(!list.some((u) => u.endsWith('sw.js')));
  for (const u of list) assert.equal((await fetch(srv.base + u)).status, 200, u);
});
