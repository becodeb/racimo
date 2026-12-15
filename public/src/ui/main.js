import { App } from './app.js';
import { showUpdateChip } from './guards.js';

const app = new App();
window.racimo = app;
window.__racimoReady = true;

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
