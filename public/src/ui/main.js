import { App } from './app.js';
import { showUpdateChip } from './guards.js';
import { telemetry, tlog, buildOf } from '../telemetry/log.js';

const app = new App();
window.racimo = app;
window.__racimoReady = true;

// Usage log: what he does is saved to improve the trainer (see telemetry/log.js).
const mq = (q) => !!(window.matchMedia && window.matchMedia(q).matches);
tlog('app_open', {
  build: buildOf(),
  vw: window.innerWidth,
  vh: window.innerHeight,
  dpr: window.devicePixelRatio || 1,
  touch: mq('(pointer: coarse)'),
  standalone: mq('(display-mode: standalone)'),
  screen: app.screen,
});
telemetry.start();
let errors = 0;
window.addEventListener('error', (e) => {
  if (errors++ < 5) tlog('js_error', { msg: String(e.message || '').slice(0, 200), src: String(e.filename || '').split('/').pop(), line: e.lineno || 0 });
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

const chip = document.getElementById('update-chip');
chip.addEventListener('click', () => location.reload());
setInterval(() => {
  chip.hidden = !showUpdateChip({
    pending: window.__racimoUpdate,
    screen: app.screen,
    sheetOpen: !document.getElementById('ov-path').hidden || !document.getElementById('ov-drill').hidden,
    running: !!app.path.run,
  });
}, 1000);
