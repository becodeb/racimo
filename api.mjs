// Progress sync API (zero dependencies). The profile id is a 128-bit random secret: knowing it is
// the only credential, so profiles are never listed and ids are never accepted from the client
// on creation.
//
//   POST /api/profile              -> 201 { id }
//   GET  /api/profile/:id          -> 200 doc
//   PUT  /api/profile/:id          -> 200 merged doc   (body: client doc)
//   POST /api/profile/:id/pair     -> 201 { code, expiresIn }   (seconds)
//   POST /api/pair/:code           -> 200 { id }                (single use)
//   POST /api/profile/:id/events   -> 200 { accepted, duplicates, rejected }   (usage log batch)
//   POST /api/account/claim        -> 200 { name }              (body: name, pin, profileId)
//   POST /api/account/login        -> 200 { profileId, name }   (body: name, pin; 5 failures/15 min per name)
//   POST /api/account/pin          -> 200 { name }              (body: name, pin, newPin)
//   GET  /api/profile/:id/account  -> 200 { name | null }
//   GET  /api/admin/events         -> 200 events or profile list (Bearer ADMIN_TOKEN; 404 when unset)

import {
  createHash, randomBytes, randomInt, timingSafeEqual,
} from 'node:crypto';
import {
  mkdir, readFile, rename, writeFile, readdir, unlink,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { emptyDoc, merge, normalize } from './public/src/progress/merge.js';
import { createEventStore } from './events.mjs';
import { AccountError, createAccountStore } from './accounts.mjs';

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

const DATA_DIR = resolve(process.env.DATA_DIR || './data');
const PROFILES = join(DATA_DIR, 'profiles');
const MAX_BODY = 512 * 1024;
const MAX_EVENTS_BODY = 256 * 1024;
const MAX_EVENTS_BATCH = 500;
const EVENTS_PER_PROFILE_MAX_BYTES = num(process.env.EVENTS_MAX_BYTES, 50 * 1024 * 1024);
const events = createEventStore({ dir: join(DATA_DIR, 'events'), maxBytesPerProfile: EVENTS_PER_PROFILE_MAX_BYTES });
const accounts = createAccountStore({ file: join(DATA_DIR, 'accounts.json') });
const MAX_ACCOUNT_BODY = 4 * 1024;
const PAIR_TTL_MS = num(process.env.PAIR_TTL_MS, 10 * 60 * 1000);
const MAX_CODES = 2000;
const MAX_PROFILES = num(process.env.MAX_PROFILES, 20000);
const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0, 1
const CODE_RE = /^[A-HJKMNP-Z2-9]{6}$/;

// Rate limits (per client IP, in memory): [max attempts, window ms].
const LIMITS = {
  create: [num(process.env.RATE_CREATE_MAX, 20), 60 * 60 * 1000],
  pairMake: [num(process.env.RATE_PAIR_MAKE_MAX, 30), 10 * 60 * 1000],
  pairClaim: [num(process.env.RATE_PAIR_CLAIM_MAX, 20), 10 * 60 * 1000],
  eventsProfile: [num(process.env.RATE_EVENTS_MAX, 120), 10 * 60 * 1000],
  eventsIp: [num(process.env.RATE_EVENTS_IP_MAX, 600), 10 * 60 * 1000],
  accountIp: [num(process.env.RATE_ACCOUNT_IP_MAX, 40), 15 * 60 * 1000],
  accountClaim: [num(process.env.RATE_ACCOUNT_CLAIM_MAX, 20), 60 * 60 * 1000],
  admin: [num(process.env.RATE_ADMIN_MAX, 60), 10 * 60 * 1000],
};

const hits = new Map(); // `${kind}|${ip}` -> timestamps
const codes = new Map(); // code -> { id, exp }
const locks = new Map(); // id -> promise chain (serializes read-merge-write per profile)
let profileCount = null;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function clientIp(req) {
  // Behind Cloudflare the proxy's last X-Forwarded-For hop is a Cloudflare edge shared by many users, so prefer the
  // client address Cloudflare reports. It can be forged by a request that skips Cloudflare, which only weakens the
  // per-IP limits; the per-name PIN lockout does not depend on it.
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf) return cf.trim();
  // Otherwise the last X-Forwarded-For entry is the one the reverse proxy appended.
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff) return xff.split(',').pop().trim();
  return req.socket.remoteAddress || 'unknown';
}

function rateLimit(kind, ip) {
  const [max, windowMs] = LIMITS[kind];
  const now = Date.now();
  const key = `${kind}|${ip}`;
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    hits.set(key, list);
    throw new HttpError(429, 'Demasiados intentos. Probá de nuevo en un rato.');
  }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > 3600000) hits.delete(k);
}

function sweepCodes() {
  const now = Date.now();
  for (const [c, v] of codes) if (v.exp <= now) codes.delete(c);
}

function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 6; i++) c += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    if (!codes.has(c)) return c;
  }
}

const digest = (s) => createHash('sha256').update(String(s)).digest();

/** Admin endpoints exist only when ADMIN_TOKEN is set; no header at all looks like no endpoint (404). */
function checkAdmin(req) {
  const token = process.env.ADMIN_TOKEN;
  if (!token) throw new HttpError(404, 'No existe esa ruta.');
  const auth = req.headers.authorization;
  if (typeof auth !== 'string') throw new HttpError(404, 'No existe esa ruta.');
  const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!timingSafeEqual(digest(given), digest(token))) throw new HttpError(401, 'Token inválido.');
}

const fileFor = (id) => join(PROFILES, `${id}.json`);

async function readProfile(id) {
  try {
    return JSON.parse(await readFile(fileFor(id), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

async function writeProfile(id, doc) {
  const tmp = `${fileFor(id)}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(doc));
  await rename(tmp, fileFor(id));
}

function withLock(id, fn) {
  const prev = locks.get(id) || Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.catch(() => {});
  locks.set(id, tail);
  tail.then(() => { if (locks.get(id) === tail) locks.delete(id); });
  return next;
}

async function countProfiles() {
  if (profileCount === null) {
    await mkdir(PROFILES, { recursive: true });
    const files = await readdir(PROFILES);
    // Leftovers of an interrupted write are harmless; clean them while we are here.
    await Promise.all(files.filter((f) => f.endsWith('.tmp')).map((f) => unlink(join(PROFILES, f)).catch(() => {})));
    profileCount = files.filter((f) => f.endsWith('.json')).length;
  }
  return profileCount;
}

function readBody(req, max = MAX_BODY, tooBigMessage = 'El perfil es demasiado grande (máximo 512 KB).') {
  return new Promise((resolveBody, reject) => {
    const declared = Number(req.headers['content-length']);
    if (declared > max) { reject(new HttpError(413, tooBigMessage)); req.resume(); return; }
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c) => {
      size += c.length;
      if (tooBig) return;
      if (size > max) { tooBig = true; chunks.length = 0; reject(new HttpError(413, tooBigMessage)); return; }
      chunks.push(c);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => reject(new HttpError(400, 'No pude leer el pedido.')));
  });
}

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function checkId(id) {
  if (!ID_RE.test(id)) throw new HttpError(400, 'El identificador del perfil no es válido.');
}

async function route(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const m = req.method;
  const ip = clientIp(req);

  if (parts[1] === 'profile' && parts.length === 2) {
    if (m !== 'POST') throw new HttpError(405, 'Método no permitido.');
    rateLimit('create', ip);
    if ((await countProfiles()) >= MAX_PROFILES) throw new HttpError(503, 'El servidor no puede crear más perfiles ahora.');
    const id = randomBytes(16).toString('base64url');
    await writeProfile(id, emptyDoc());
    profileCount++;
    return send(res, 201, { id });
  }

  if (parts[1] === 'profile' && parts.length === 3) {
    const id = parts[2];
    checkId(id);
    if (m === 'GET') {
      const doc = await readProfile(id);
      if (!doc) throw new HttpError(404, 'No encontré ese perfil.');
      return send(res, 200, doc);
    }
    if (m === 'PUT') {
      const text = await readBody(req);
      let body;
      try { body = JSON.parse(text); } catch { throw new HttpError(400, 'El cuerpo no es un JSON válido.'); }
      const incoming = normalize(body);
      if (!incoming) throw new HttpError(400, 'El perfil tiene que ser un objeto JSON.');
      const merged = await withLock(id, async () => {
        const stored = await readProfile(id);
        if (!stored) throw new HttpError(404, 'No encontré ese perfil.');
        const out = merge(stored, incoming);
        await writeProfile(id, out);
        return out;
      });
      return send(res, 200, merged);
    }
    throw new HttpError(405, 'Método no permitido.');
  }

  if (parts[1] === 'profile' && parts.length === 4 && parts[3] === 'pair') {
    const id = parts[2];
    checkId(id);
    if (m !== 'POST') throw new HttpError(405, 'Método no permitido.');
    rateLimit('pairMake', ip);
    if (!(await readProfile(id))) throw new HttpError(404, 'No encontré ese perfil.');
    sweepCodes();
    for (const [c, v] of codes) if (v.id === id) codes.delete(c); // one live code per profile
    if (codes.size >= MAX_CODES) throw new HttpError(503, 'Hay demasiados códigos activos. Probá en unos minutos.');
    const code = newCode();
    codes.set(code, { id, exp: Date.now() + PAIR_TTL_MS });
    return send(res, 201, { code, expiresIn: Math.round(PAIR_TTL_MS / 1000) });
  }

  if (parts[1] === 'profile' && parts.length === 4 && parts[3] === 'account') {
    const id = parts[2];
    checkId(id);
    if (m !== 'GET') throw new HttpError(405, 'Método no permitido.');
    rateLimit('accountIp', ip);
    if (!(await readProfile(id))) throw new HttpError(404, 'No encontré ese perfil.');
    return send(res, 200, { name: await accounts.nameOf(id) });
  }

  if (parts[1] === 'account' && parts.length === 3 && ['claim', 'login', 'pin'].includes(parts[2])) {
    if (m !== 'POST') throw new HttpError(405, 'Método no permitido.');
    const action = parts[2];
    rateLimit('accountIp', ip);
    if (action === 'claim') rateLimit('accountClaim', ip);
    const text = await readBody(req, MAX_ACCOUNT_BODY, 'El pedido es demasiado grande.');
    let body;
    try { body = JSON.parse(text); } catch { throw new HttpError(400, 'El cuerpo no es un JSON válido.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Faltan datos.');
    try {
      if (action === 'claim') {
        const { profileId } = body;
        if (typeof profileId !== 'string') throw new HttpError(400, 'Faltan datos.');
        checkId(profileId);
        if (!(await readProfile(profileId))) throw new HttpError(404, 'No encontré ese perfil.');
        return send(res, 200, await accounts.claim(body.name, body.pin, profileId));
      }
      if (action === 'login') return send(res, 200, await accounts.login(body.name, body.pin));
      return send(res, 200, await accounts.changePin(body.name, body.pin, body.newPin));
    } catch (e) {
      if (e instanceof AccountError) throw new HttpError(e.status, e.message);
      throw e;
    }
  }

  if (parts[1] === 'pair' && parts.length === 3) {
    if (m !== 'POST') throw new HttpError(405, 'Método no permitido.');
    rateLimit('pairClaim', ip);
    const code = parts[2].toUpperCase();
    if (!CODE_RE.test(code)) throw new HttpError(400, 'El código tiene 6 letras o números.');
    sweepCodes();
    const hit = codes.get(code);
    if (!hit) throw new HttpError(404, 'Ese código no existe o ya venció.');
    codes.delete(code); // single use
    return send(res, 200, { id: hit.id });
  }

  if ((parts[1] === 'profile' || parts[1] === 'profiles') && parts.length === 4 && parts[3] === 'events') {
    const id = parts[2];
    checkId(id);
    if (m !== 'POST') throw new HttpError(405, 'Método no permitido.');
    rateLimit('eventsIp', ip);
    rateLimit('eventsProfile', id);
    const text = await readBody(req, MAX_EVENTS_BODY, 'El lote es demasiado grande (máximo 256 KB).');
    if (!(await readProfile(id))) throw new HttpError(404, 'No encontré ese perfil.');
    let body;
    try { body = JSON.parse(text); } catch { throw new HttpError(400, 'El cuerpo no es un JSON válido.'); }
    if (!Array.isArray(body)) throw new HttpError(400, 'Esperaba una lista de eventos.');
    if (body.length > MAX_EVENTS_BATCH) throw new HttpError(413, `Demasiados eventos (máximo ${MAX_EVENTS_BATCH}).`);
    return send(res, 200, await events.append(id, body));
  }

  if (parts[1] === 'admin' && parts[2] === 'events' && parts.length === 3) {
    checkAdmin(req);
    rateLimit('admin', ip);
    if (m !== 'GET') throw new HttpError(405, 'Método no permitido.');
    const profile = url.searchParams.get('profile');
    if (!profile) return send(res, 200, { profiles: await events.listProfiles() });
    checkId(profile);
    const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
    const limit = Math.min(20000, Math.max(1, Math.floor(Number(url.searchParams.get('limit'))) || 5000));
    return send(res, 200, await events.read(profile, { since, limit }));
  }

  throw new HttpError(404, 'No existe esa ruta.');
}

function drainRequest(req, timeoutMs = 5000) {
  return new Promise((done) => {
    if (req.readableEnded) { done(true); return; }
    const timer = setTimeout(() => done(false), timeoutMs);
    req.on('end', () => { clearTimeout(timer); done(true); });
    req.on('error', () => { clearTimeout(timer); done(false); });
    req.resume();
  });
}

export async function handleApi(req, res, url) {
  try {
    await route(req, res, url);
  } catch (e) {
    if (res.headersSent) { res.end(); return; }
    if (e instanceof HttpError) {
      // Let the client finish writing before answering: closing mid-upload makes it fail with EPIPE
      // instead of reading the 413. Give up after a few seconds so an endless upload cannot hold us.
      if (e.status === 413 && !(await drainRequest(req))) res.setHeader('Connection', 'close');
      send(res, e.status, { error: e.message });
    } else {
      console.error('api error', e);
      send(res, 500, { error: 'Error del servidor.' });
    }
  }
}
