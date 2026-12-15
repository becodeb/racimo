// The name + PIN sign-in: the small home line, the sheet (create / enter / change PIN / sign out)
// and the "Entraste como" lines under Más → Tu progreso. Logic lives in progress/account.js.

import { store } from '../progress/store.js';
import { createAccount, deviceHadAccount } from '../progress/account.js';

const $ = (sel) => document.querySelector(sel);
const PLAYED_KEY = 'racimo:played';
const PLAYED_EVENTS = ['game_end', 'vs_result'];

const LEAD = {
  create: 'Elegí un nombre y un PIN de 4 números. Con eso entrás desde cualquier dispositivo.',
  login: 'Entrá con tu nombre y tu PIN. Juntamos lo de este dispositivo con tu progreso.',
  pin: 'Escribí el PIN de ahora y el nuevo.',
  out: 'Este dispositivo se queda sin tu progreso. En tu cuenta sigue todo.',
};

export class AccountUI {
  constructor({ sync, telemetry }) {
    this.sync = sync;
    this.account = createAccount({ store, sync, tlog: (t, f) => telemetry.log(t, f) });
    this.mode = 'create';
    this.wiped = store.isBlank() && !store.getAccount() && deviceHadAccount();
    this.refreshed = false;
    telemetry.onEvent((e) => {
      if (!PLAYED_EVENTS.includes(e.type)) return;
      try { localStorage.setItem(PLAYED_KEY, '1'); } catch { /* private mode */ }
      this.render();
    });
    store.onChange(() => this.render());
    sync.onStatus(({ state }) => {
      if (state === 'synced' && !this.refreshed && !store.getAccount()) {
        this.refreshed = true;
        this.account.refresh().then(() => this.render());
      }
    });
    this.bind();
    this.render();
  }

  played() {
    try { if (localStorage.getItem(PLAYED_KEY)) return true; } catch { /* ignore */ }
    return store.count('games') > 0;
  }

  /** The home line and the Tu progreso lines. Cheap: runs on every store change. */
  render() {
    const name = store.getAccount();
    const line = $('#acct-line');
    line.hidden = !!name || !(this.wiped || this.played());
    $('#btn-acct-line').textContent = this.wiped ? '¿Ya tenés tu nombre? Entrá' : 'Usá tu progreso en la compu y el celu';
    const as = $('#acct-as');
    as.hidden = !name;
    as.textContent = name ? `Entraste como ${name}` : '';
    $('#btn-acct').hidden = !!name;
    $('#btn-pin').hidden = !name;
    $('#btn-signout').hidden = !name;
  }

  bind() {
    $('#btn-acct-line').addEventListener('click', () => this.open(this.wiped ? 'login' : 'create'));
    $('#btn-acct').addEventListener('click', () => this.open('create'));
    $('#btn-pin').addEventListener('click', () => this.open('pin'));
    $('#btn-signout').addEventListener('click', () => this.open('out'));
    $('#ac-tab-create').addEventListener('click', () => this.setMode('create'));
    $('#ac-tab-login').addEventListener('click', () => this.setMode('login'));
    $('#ac-close').addEventListener('click', () => this.close());
    $('#ac-out-no').addEventListener('click', () => this.close());
    $('#ac-out-yes').addEventListener('click', () => this.signOut());
    $('#ac-form').addEventListener('submit', (e) => { e.preventDefault(); this.submit(); });
    $('#ov-acct').addEventListener('keydown', (e) => { if (e.key === 'Escape') this.close(); });
    for (const id of ['#ac-pin', '#ac-new']) {
      $(id).addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4); });
    }
  }

  open(mode) {
    this.opener = document.activeElement;
    $('#ov-acct').hidden = false;
    $('#ac-name').value = '';
    $('#ac-pin').value = '';
    $('#ac-new').value = '';
    this.setMode(mode);
  }

  setMode(mode) {
    this.mode = mode;
    const tabs = mode === 'create' || mode === 'login';
    $('#ac-tabs').hidden = !tabs;
    $('#ac-tab-create').setAttribute('aria-selected', String(mode === 'create'));
    $('#ac-tab-login').setAttribute('aria-selected', String(mode === 'login'));
    $('#ac-title').textContent = mode === 'pin' ? 'Cambiar PIN' : mode === 'out' ? 'Salir de esta cuenta' : 'Tu progreso en todos tus dispositivos';
    $('#ac-lead').textContent = LEAD[mode];
    $('#ac-form').hidden = mode === 'out';
    $('#ac-out').hidden = mode !== 'out';
    $('#ac-f-name').hidden = !tabs;
    $('#ac-f-new').hidden = mode !== 'pin';
    $('#ac-pin-l').textContent = mode === 'pin' ? 'PIN de ahora' : 'PIN de 4 números';
    $('#ac-go').textContent = mode === 'create' ? 'Crear' : mode === 'login' ? 'Entrar' : 'Cambiar';
    $('#ac-go').disabled = false;
    this.say('');
    const first = tabs ? $('#ac-name') : mode === 'pin' ? $('#ac-pin') : $('#ac-out-no');
    first.focus();
  }

  say(text, kind = 'info') {
    const m = $('#ac-msg');
    m.textContent = text;
    m.dataset.kind = kind;
  }

  close() {
    $('#ov-acct').hidden = true;
    if (this.opener && this.opener.isConnected && !this.opener.hidden) this.opener.focus();
  }

  /** The action worked: show the result, drop the form. */
  done(text) {
    $('#ac-tabs').hidden = true;
    $('#ac-form').hidden = true;
    $('#ac-out').hidden = true;
    $('#ac-lead').textContent = '';
    this.say(text, 'ok');
    $('#ac-close').focus();
  }

  async submit() {
    const name = $('#ac-name').value;
    const pin = $('#ac-pin').value;
    const btn = $('#ac-go');
    btn.disabled = true;
    this.say(this.mode === 'create' ? 'Creando…' : this.mode === 'login' ? 'Entrando…' : 'Cambiando…');
    try {
      if (this.mode === 'create') {
        const r = await this.account.claim(name, pin);
        this.wiped = false;
        this.render();
        this.done(`Listo: ya sos ${r.name}. Entrá con tu nombre y tu PIN desde otro dispositivo.`);
      } else if (this.mode === 'login') {
        const r = await this.account.login(name, pin);
        this.wiped = false;
        this.render();
        this.done(r.merged ? 'Listo: juntamos lo de este dispositivo con tu progreso.' : `Listo: entraste como ${r.name}.`);
      } else {
        await this.account.changePin(pin, $('#ac-new').value);
        this.done('Listo: PIN cambiado.');
      }
    } catch (e) {
      this.say(e.message || 'No pude hacerlo. Probá de nuevo.', 'error');
      btn.disabled = false;
    }
  }

  signOut() {
    this.account.logout();
    this.render();
    this.done('Listo: saliste de la cuenta.');
  }
}
