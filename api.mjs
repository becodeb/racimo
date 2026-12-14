// Progress sync API (zero dependencies). The profile id is a 128-bit random secret: knowing it is
// the only credential, so profiles are never listed and ids are never accepted from the client
// on creation.
//
//   POST /api/profile              -> 201 { id }
//   GET  /api/profile/:id          -> 200 doc
//   PUT  /api/profile/:id          -> 200 merged doc   (body: client doc)
//   POST /api/profile/:id/pair     -> 201 { code, expiresIn }   (seconds)
//   POST /api/pair/:code           -> 200 { id }                (single use)

import { randomBytes, randomInt } from 'node:crypto';
import {
  mkdir, readFile, rename, writeFile, readdir, unlink,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { emptyDoc, merge, normalize } from './public/src/progress/merge.js';

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

const DATA_DIR = resolve(process.env.DATA_DIR || './data');
const PROFILES = join(DATA_DIR, 'profiles');
const MAX_BODY = 512 * 1024;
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
};

const hits = new Map(); // `${kind}|${ip}` -> timestamps
const codes = new Map(); // code -> { id, exp }
const locks = new Map(); // id -> promise chain (serializes read-merge-write per profile)
let profileCount = null;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function clientIp(req) {
  // Behind a reverse proxy the last X-Forwarded-For entry is the one the proxy appended.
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

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const declared = Number(req.headers['content-length']);
    if (declared > MAX_BODY) { reject(new HttpError(413, 'El perfil es demasiado grande (máximo 512 KB).')); req.resume(); return; }
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c) => {
      size += c.length;
      if (tooBig) return;
      if (size > MAX_BODY) { tooBig = true; chunks.length = 0; reject(new HttpError(413, 'El perfil es demasiado grande (máximo 512 KB).')); return; }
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
