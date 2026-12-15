// Accounts: a player name + 4-digit PIN that points at a profile id, so a second device can join a
// profile without typing the pairing code. The PIN is stored as scrypt(salt, pin) and compared in
// constant time; names are unique after folding case and accents. Persisted atomically to
// DATA_DIR/accounts.json (temp file + rename, like the profile files).
//
// Brute force: a 4-digit PIN has only 10,000 values, so failures are limited per normalized name
// (5 per 15 minutes) on top of the per-IP limit in api.mjs. The lock holds even for the right PIN.

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export class AccountError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const NAME_RE = /^[\p{Script=Latin}0-9 _]{3,20}$/u;
const PIN_RE = /^\d{4}$/;
export const LOCK_MAX_FAILS = 5;
export const LOCK_WINDOW_MS = 15 * 60 * 1000;
const KEY_LEN = 32;

/** { name, key } for a valid player name, else null. `name` is what we show, `key` decides uniqueness. */
export function normalizeName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!NAME_RE.test(name)) return null;
  // Fold accents but keep the ñ: "Ñandú" and "Nandu" are different names.
  const key = name.toLowerCase().replace(/ñ/g, '\u0001').normalize('NFD')
    .replace(/[̀-ͯ]/g, '').replace(/\u0001/g, 'ñ');
  return { name, key };
}

export const validPin = (pin) => typeof pin === 'string' && PIN_RE.test(pin);

const hashPin = (pin, salt) => new Promise((ok, fail) => {
  scrypt(pin, salt, KEY_LEN, (err, key) => (err ? fail(err) : ok(key)));
});

export function createAccountStore({ file, now = () => Date.now() }) {
  let data = null; // { accounts: { [key]: { name, salt, hash, profileId, created } } }
  let chain = Promise.resolve(); // serializes every read-modify-write
  const fails = new Map(); // key -> timestamps of recent failures
  const DUMMY_SALT = randomBytes(16);

  async function load() {
    if (data) return data;
    try {
      data = JSON.parse(await readFile(file, 'utf8'));
      if (!data || typeof data.accounts !== 'object') data = { accounts: {} };
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      data = { accounts: {} };
    }
    return data;
  }

  async function save() {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
    await rename(tmp, file);
  }

  const exclusive = (fn) => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => {});
    return next;
  };

  function recentFails(key) {
    const t = now();
    const list = (fails.get(key) || []).filter((x) => t - x < LOCK_WINDOW_MS);
    fails.set(key, list);
    return list;
  }

  function assertNotLocked(key) {
    if (recentFails(key).length >= LOCK_MAX_FAILS) {
      throw new AccountError(429, 'Demasiados intentos con ese nombre. Probá de nuevo en 15 minutos.');
    }
  }

  function noteFailure(key) {
    recentFails(key).push(now());
    if (fails.size > 5000) for (const [k, v] of fails) if (!v.length || now() - v[v.length - 1] > LOCK_WINDOW_MS) fails.delete(k);
  }

  /** Check name + PIN. Unknown name and wrong PIN look the same (and cost the same time). */
  async function verify(rawName, pin) {
    const norm = normalizeName(rawName);
    const key = norm ? norm.key : `?${String(rawName).slice(0, 40)}`;
    assertNotLocked(key);
    await load();
    const acc = norm ? data.accounts[norm.key] : null;
    const salt = acc ? Buffer.from(acc.salt, 'hex') : DUMMY_SALT;
    const given = await hashPin(validPin(pin) ? pin : '0000', salt);
    const same = acc && validPin(pin) && timingSafeEqual(given, Buffer.from(acc.hash, 'hex'));
    if (!same) {
      noteFailure(key);
      throw new AccountError(401, 'Ese nombre o ese PIN no es correcto.');
    }
    fails.delete(key);
    return acc;
  }

  return {
    /** Attach a new name + PIN to a profile. Caller has already checked that the profile exists. */
    claim: (rawName, pin, profileId) => exclusive(async () => {
      const norm = normalizeName(rawName);
      if (!norm) throw new AccountError(400, 'El nombre tiene de 3 a 20 letras, números, espacios o guion bajo.');
      if (!validPin(pin)) throw new AccountError(400, 'El PIN tiene 4 números.');
      await load();
      if (Object.values(data.accounts).some((a) => a.profileId === profileId)) {
        throw new AccountError(409, 'Este perfil ya tiene un nombre.');
      }
      if (data.accounts[norm.key]) throw new AccountError(409, 'Ese nombre ya está en uso. Probá con otro.');
      const salt = randomBytes(16);
      const hash = await hashPin(pin, salt);
      data.accounts[norm.key] = {
        name: norm.name, salt: salt.toString('hex'), hash: hash.toString('hex'), profileId, created: now(),
      };
      await save();
      return { name: norm.name };
    }),

    login: (rawName, pin) => exclusive(async () => {
      const acc = await verify(rawName, pin);
      return { profileId: acc.profileId, name: acc.name };
    }),

    changePin: (rawName, pin, newPin) => exclusive(async () => {
      if (!validPin(newPin)) throw new AccountError(400, 'El PIN nuevo tiene 4 números.');
      const acc = await verify(rawName, pin);
      const salt = randomBytes(16);
      acc.salt = salt.toString('hex');
      acc.hash = (await hashPin(newPin, salt)).toString('hex');
      await save();
      return { name: acc.name };
    }),

    nameOf: (profileId) => exclusive(async () => {
      await load();
      const acc = Object.values(data.accounts).find((a) => a.profileId === profileId);
      return acc ? acc.name : null;
    }),
  };
}
