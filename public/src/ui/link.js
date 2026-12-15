// Menu pieces for progress sync: the tiny status line and the "Usar en otro dispositivo" sheet.
// T09 can move #sync-status into the home screen; everything here finds its elements by id.

import { store } from '../progress/store.js';
import { createSync } from '../progress/sync.js';
import { telemetry } from '../telemetry/log.js';
import { AccountUI } from './account.js';

const $ = (sel) => document.querySelector(sel);

const STATUS_TEXT = {
  local: 'Tu progreso se guarda en este dispositivo.',
  syncing: 'Sincronizando…',
  synced: 'Tu progreso está al día.',
  offline: 'Sin conexión: se guarda acá y se sube cuando vuelva internet.',
};

// Usage-log events queued before a profile switch stay with the profile they were made on.
export const sync = createSync(store, { onBeforeSwitch: (previous) => telemetry.attribute(previous) });

/** Moments after which the device should upload at once: a game or a session just ended. */
const SYNC_AFTER = ['game_end', 'vs_result', 'session_end'];

export class LinkUI {
  constructor() {
    this.sync = sync;
    this.expiryTimer = null;
    sync.onStatus(() => this.renderStatus());
    this.renderStatus();
    this.bind();
    telemetry.onEvent((e) => {
      if (SYNC_AFTER.includes(e.type)) setTimeout(() => sync.syncNow(), 800); // let the result reach the store first
    });
    this.account = new AccountUI({ sync, telemetry });
    this.boot();
  }

  async boot() {
    try {
      const r = await sync.consumeLinkFromUrl();
      if (r && !r.same) this.account.account.refresh().then(() => this.account.render());
      if (r && !r.same) this.note(r.merged ? 'Listo: juntamos lo que tenías acá con tu progreso.' : 'Listo: ya tenés tu progreso en este dispositivo.');
    } catch (e) {
      this.note(e.message || 'No pude vincular este dispositivo.');
    }
    sync.start();
  }

  renderStatus() {
    const el = $('#sync-status');
    const { state } = sync.status();
    el.dataset.state = state;
    el.textContent = STATUS_TEXT[state] || '';
  }

  note(text) {
    const el = $('#sync-note');
    el.textContent = text;
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => { el.textContent = ''; }, 12000);
  }

  bind() {
    $('#btn-link').addEventListener('click', () => this.open());
    $('#lk-close').addEventListener('click', () => this.close());
    $('#lk-new').addEventListener('click', () => this.makeCode());
    $('#lk-copy').addEventListener('click', () => this.copyLink());
    const share = $('#lk-share');
    if (navigator.share) {
      share.hidden = false;
      share.addEventListener('click', () => {
        const url = sync.shareLink();
        if (url) navigator.share({ title: 'Racimo', text: 'Mi progreso en Racimo', url }).catch(() => {});
      });
    }
    $('#lk-form').addEventListener('submit', (e) => { e.preventDefault(); this.claim(); });
    $('#ov-link').addEventListener('keydown', (e) => { if (e.key === 'Escape') this.close(); });
  }

  open() {
    $('#ov-link').hidden = false;
    $('#lk-msg').textContent = '';
    $('#lk-input').value = '';
    this.makeCode();
    $('#lk-close').focus();
  }

  close() {
    $('#ov-link').hidden = true;
    clearTimeout(this.expiryTimer);
    $('#btn-link').focus();
  }

  async makeCode() {
    const code = $('#lk-code');
    const note = $('#lk-code-note');
    clearTimeout(this.expiryTimer);
    code.textContent = '······';
    note.textContent = 'Pidiendo un código…';
    try {
      const { code: c, expiresIn } = await sync.createPairCode();
      code.textContent = c;
      const mins = Math.max(1, Math.round(expiresIn / 60));
      note.textContent = `Vale ${mins} minutos y se usa una sola vez.`;
      this.expiryTimer = setTimeout(() => {
        code.textContent = '······';
        note.textContent = 'El código venció. Pedí uno nuevo.';
      }, expiresIn * 1000);
      $('#lk-link').value = sync.shareLink() || '';
    } catch (e) {
      note.textContent = e.network ? 'Necesitás conexión para sacar un código.' : (e.message || 'No pude sacar un código.');
    }
    $('#lk-link').value = sync.shareLink() || '';
  }

  async copyLink() {
    const url = sync.shareLink();
    const msg = $('#lk-msg');
    if (!url) { msg.textContent = 'Todavía no hay enlace: hace falta conexión una vez.'; return; }
    try {
      await navigator.clipboard.writeText(url);
      msg.textContent = 'Enlace copiado.';
    } catch {
      const input = $('#lk-link');
      input.focus();
      input.select();
      msg.textContent = 'Copialo a mano: ya está seleccionado.';
    }
  }

  async claim() {
    const msg = $('#lk-msg');
    const btn = $('#lk-go');
    btn.disabled = true;
    msg.textContent = 'Vinculando…';
    try {
      const r = await sync.linkWithCode($('#lk-input').value);
      msg.textContent = r.same
        ? 'Este dispositivo ya usa ese perfil.'
        : (r.merged ? 'Listo: juntamos lo que tenías acá con el progreso del perfil.' : 'Listo: ya tenés tu progreso en este dispositivo.');
      $('#lk-input').value = '';
      this.makeCode();
    } catch (e) {
      msg.textContent = e.message || 'No pude vincular este dispositivo.';
    } finally {
      btn.disabled = false;
    }
  }
}
