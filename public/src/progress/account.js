// Player name + PIN sign-in on top of the anonymous profile.
//
//   const account = createAccount({ store, sync, tlog });
//   await account.claim('Mica', '1234');   // this device's profile gets a name   -> { name }
//   await account.login('Mica', '1234');   // join that profile on this device    -> { name, merged, same }
//   await account.changePin('1234', '5678');
//   account.logout();                      // this device forgets progress and profile (a fresh one starts)
//   await account.refresh();               // learn the name of a profile that was linked by code or link
//
// The device keeps only the display name (store.getAccount()). The PIN is never stored here.
// `account` events go to the usage log with the outcome, never the name or the PIN.

import { SyncError, isProfileId } from './sync.js';

const PIN_RE = /^\d{4}$/;
const COOKIE = 'racimo_acct';

/** A cookie outlives a wiped localStorage in many browsers: it tells a blank device it had an account. */
export function markDevice(doc = globalThis.document, on = true) {
  try {
    if (doc) doc.cookie = `${COOKIE}=${on ? '1' : ''}; max-age=${on ? 31536000 : 0}; path=/; samesite=lax`;
  } catch { /* cookies blocked */ }
}

export function deviceHadAccount(doc = globalThis.document) {
  try { return !!doc && new RegExp(`(?:^|;\\s*)${COOKIE}=1`).test(doc.cookie || ''); } catch { return false; }
}

export function createAccount({ store, sync, tlog = () => {}, doc = globalThis.document }) {
  const fail = (e, action) => {
    tlog('account', { action, ok: false, status: e.status || 0, network: !!e.network });
    if (e.network) return new SyncError('Necesitás conexión para esto.', { network: true });
    return e;
  };

  const checkPin = (pin) => {
    if (!PIN_RE.test(String(pin))) throw new SyncError('El PIN tiene 4 números.');
  };

  return {
    name: () => store.getAccount(),

    async claim(name, pin) {
      checkPin(pin);
      try {
        const id = await sync.ensureProfile();
        await sync.syncNow(); // the server has this device's progress before the name points at it
        const r = await sync.request('POST', '/api/account/claim', { name, pin: String(pin), profileId: id });
        store.setAccount(r.name);
        markDevice(doc);
        tlog('account', { action: 'claim', ok: true });
        return { name: r.name };
      } catch (e) { throw fail(e, 'claim'); }
    },

    /** Join the profile behind (name, PIN), merging whatever this device has into it. */
    async login(name, pin) {
      checkPin(pin);
      try {
        const r = await sync.request('POST', '/api/account/login', { name, pin: String(pin) });
        if (!isProfileId(r.profileId)) throw new SyncError('Respuesta inválida del servidor.');
        const link = await sync.linkWithId(r.profileId);
        store.setAccount(r.name);
        markDevice(doc);
        tlog('account', { action: 'login', ok: true, merged: !!link.merged, same: !!link.same });
        return { name: r.name, merged: !!link.merged, same: !!link.same };
      } catch (e) { throw fail(e, 'login'); }
    },

    async changePin(pin, newPin) {
      checkPin(pin);
      checkPin(newPin);
      const name = store.getAccount();
      if (!name) throw new SyncError('Primero entrá con tu nombre.');
      try {
        await sync.request('POST', '/api/account/pin', { name, pin: String(pin), newPin: String(newPin) });
        tlog('account', { action: 'pin', ok: true });
        return { name };
      } catch (e) { throw fail(e, 'pin'); }
    },

    /** Disconnect this device. Progress stays in the account; here a fresh profile starts. */
    logout() {
      tlog('account', { action: 'logout', ok: true }); // logged first: it belongs to the profile being left
      sync.leaveProfile();
      markDevice(doc, false);
      sync.syncNow(); // creates the fresh anonymous profile
    },

    /** A profile joined by code or link may already have a name: show it. Returns the name or null. */
    async refresh() {
      const id = store.getProfileId();
      if (!id) return store.getAccount();
      try {
        const r = await sync.request('GET', `/api/profile/${id}/account`);
        if (r && r.name && r.name !== store.getAccount()) { store.setAccount(r.name); markDevice(doc); }
        if (r && !r.name && store.getAccount()) store.setAccount(null);
      } catch { /* offline: keep what we know */ }
      return store.getAccount();
    },
  };
}
