import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { normalizeName, validPin } from '../accounts.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WORK = join(homedir(), '.cache', 'racimo-work', `accounts-test-${process.pid}`);

const freePort = () => new Promise((res) => {
  const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => res(port)); });
});

async function startServer(env = {}) {
  const port = await freePort();
  const dataDir = join(WORK, `data-${port}`);
  mkdirSync(dataDir, { recursive: true });
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, RATE_ACCOUNT_IP_MAX: '1000', ...env }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  return { base, dataDir, stop: () => new Promise((res) => { child.once('exit', res); child.kill('SIGTERM'); }) };
}

const call = async (srv, method, path, body) => {
  const res = await fetch(srv.base + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* none */ }
  return { status: res.status, data };
};
const newProfile = async (srv) => (await call(srv, 'POST', '/api/profile')).data.id;

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); rmSync(WORK, { recursive: true, force: true }); });

test('name normalization: trim, case and accents fold, ñ stays', () => {
  assert.deepEqual(normalizeName('  María  José '), { name: 'María José', key: 'maria jose' });
  assert.equal(normalizeName('MARIA JOSE').key, 'maria jose');
  assert.equal(normalizeName('Ñandú').key, 'ñandu');
  assert.notEqual(normalizeName('Nandu').key, normalizeName('Ñandu').key);
  assert.ok(normalizeName('a_b'));
  for (const bad of ['ab', 'x'.repeat(21), 'hola!', '😀😀😀', 'a/b/c', '', null, 42]) assert.equal(normalizeName(bad), null, String(bad));
  assert.equal(validPin('0123'), true);
  for (const bad of ['123', '12345', 'abcd', '12 4', 1234, null]) assert.equal(validPin(bad), false, String(bad));
});

test('claim, then login returns the profile; the account is visible on the profile', async () => {
  const id = await newProfile(srv);
  assert.deepEqual((await call(srv, 'GET', `/api/profile/${id}/account`)).data, { name: null });
  const r = await call(srv, 'POST', '/api/account/claim', { name: 'Prueba', pin: '1234', profileId: id });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { name: 'Prueba' });
  assert.deepEqual((await call(srv, 'GET', `/api/profile/${id}/account`)).data, { name: 'Prueba' });
  const l = await call(srv, 'POST', '/api/account/login', { name: ' prueba ', pin: '1234' });
  assert.equal(l.status, 200);
  assert.deepEqual(l.data, { profileId: id, name: 'Prueba' });
});

test('claim rejects a taken name (even with other case or accents), a second account and bad input', async () => {
  const a = await newProfile(srv);
  const b = await newProfile(srv);
  assert.equal((await call(srv, 'POST', '/api/account/claim', { name: 'Rápido', pin: '1111', profileId: a })).status, 200);
  const dup = await call(srv, 'POST', '/api/account/claim', { name: 'RAPIDO', pin: '2222', profileId: b });
  assert.equal(dup.status, 409);
  assert.match(dup.data.error, /ya está en uso/);
  const again = await call(srv, 'POST', '/api/account/claim', { name: 'Otro nombre', pin: '2222', profileId: a });
  assert.equal(again.status, 409); // one account per profile
  assert.equal((await call(srv, 'POST', '/api/account/claim', { name: 'ok bien', pin: '12', profileId: b })).status, 400);
  assert.equal((await call(srv, 'POST', '/api/account/claim', { name: 'x', pin: '1234', profileId: b })).status, 400);
  assert.equal((await call(srv, 'POST', '/api/account/claim', { name: 'ok bien', pin: '1234', profileId: 'C'.repeat(22) })).status, 404);
  assert.equal((await call(srv, 'POST', '/api/account/claim', { name: 'ok bien', pin: '1234', profileId: 'nope' })).status, 400);
  assert.equal((await call(srv, 'POST', '/api/account/claim', [1])).status, 400);
});

test('wrong PIN and unknown name give the same answer', async () => {
  const id = await newProfile(srv);
  await call(srv, 'POST', '/api/account/claim', { name: 'Genérico', pin: '4321', profileId: id });
  const wrong = await call(srv, 'POST', '/api/account/login', { name: 'Genérico', pin: '0000' });
  const unknown = await call(srv, 'POST', '/api/account/login', { name: 'No existe', pin: '4321' });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.data, unknown.data);
  assert.equal(unknown.status, 401);
});

test('five wrong PINs lock the name for 15 minutes, even for the right PIN', async () => {
  const id = await newProfile(srv);
  await call(srv, 'POST', '/api/account/claim', { name: 'Bloqueo', pin: '1357', profileId: id });
  for (let i = 0; i < 5; i++) assert.equal((await call(srv, 'POST', '/api/account/login', { name: 'Bloqueo', pin: '0000' })).status, 401);
  const locked = await call(srv, 'POST', '/api/account/login', { name: 'bloqueo', pin: '1357' });
  assert.equal(locked.status, 429);
  assert.match(locked.data.error, /15 minutos/);
  // another name is not affected
  assert.equal((await call(srv, 'POST', '/api/account/login', { name: 'Prueba', pin: '1234' })).status, 200);
});

test('a good login resets the failure count', async () => {
  const id = await newProfile(srv);
  await call(srv, 'POST', '/api/account/claim', { name: 'Reinicio', pin: '2468', profileId: id });
  for (let r = 0; r < 3; r++) {
    for (let i = 0; i < 4; i++) await call(srv, 'POST', '/api/account/login', { name: 'Reinicio', pin: '0000' });
    assert.equal((await call(srv, 'POST', '/api/account/login', { name: 'Reinicio', pin: '2468' })).status, 200);
  }
});

test('changing the PIN needs the old one', async () => {
  const id = await newProfile(srv);
  await call(srv, 'POST', '/api/account/claim', { name: 'Cambio', pin: '1000', profileId: id });
  assert.equal((await call(srv, 'POST', '/api/account/pin', { name: 'Cambio', pin: '9999', newPin: '2000' })).status, 401);
  assert.equal((await call(srv, 'POST', '/api/account/pin', { name: 'Cambio', pin: '1000', newPin: 'abcd' })).status, 400);
  assert.equal((await call(srv, 'POST', '/api/account/pin', { name: 'Cambio', pin: '1000', newPin: '2000' })).status, 200);
  assert.equal((await call(srv, 'POST', '/api/account/login', { name: 'Cambio', pin: '1000' })).status, 401);
  assert.equal((await call(srv, 'POST', '/api/account/login', { name: 'Cambio', pin: '2000' })).status, 200);
});

test('the PIN is never on disk in plain text and the file is written atomically', async () => {
  const id = await newProfile(srv);
  await call(srv, 'POST', '/api/account/claim', { name: 'Disco', pin: '7391', profileId: id });
  const raw = readFileSync(join(srv.dataDir, 'accounts.json'), 'utf8');
  assert.ok(raw.includes('Disco'));
  assert.ok(!raw.includes('7391'));
  assert.match(raw, /"salt":"[0-9a-f]{32}"/);
  assert.match(raw, /"hash":"[0-9a-f]{64}"/);
  assert.deepEqual(readdirSync(srv.dataDir).filter((f) => f.includes('accounts') && f.endsWith('.tmp')), []);
});

test('accounts survive a restart', async () => {
  const s = await startServer();
  const id = await newProfile(s);
  await call(s, 'POST', '/api/account/claim', { name: 'Sigue', pin: '5555', profileId: id });
  await s.stop();
  const port = await freePort();
  const child = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: s.dataDir }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* wait */ } await new Promise((r) => setTimeout(r, 50)); }
  const l = await call({ base }, 'POST', '/api/account/login', { name: 'sigue', pin: '5555' });
  child.kill('SIGTERM');
  assert.deepEqual(l.data, { profileId: id, name: 'Sigue' });
});

test('login is rate limited per IP', async () => {
  const s = await startServer({ RATE_ACCOUNT_IP_MAX: '6' });
  let last;
  for (let i = 0; i < 8; i++) last = await call(s, 'POST', '/api/account/login', { name: `nombre ${i}`, pin: '1234' });
  await s.stop();
  assert.equal(last.status, 429);
});

test('the Dockerfile copies every server module', () => {
  const docker = readFileSync(join(ROOT, 'Dockerfile'), 'utf8');
  for (const f of readdirSync(ROOT).filter((x) => x.endsWith('.mjs'))) assert.ok(docker.includes(f), `${f} missing from the Dockerfile COPY`);
});
