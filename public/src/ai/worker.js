// Module Web Worker entry. Messages in: {id, type, payload} | {cancel: id}.
// Messages out: {id, kind: 'result' | 'progress' | 'error', ...}.

import { handle } from './handlers.js';

const cancelled = new Set();

self.onmessage = async (e) => {
  const m = e.data;
  if (m.cancel !== undefined) { cancelled.add(m.cancel); return; }
  const { id, type, payload } = m;
  try {
    const result = await handle(type, payload, {
      progress: (done, total) => self.postMessage({ id, kind: 'progress', done, total }),
      cancelled: () => cancelled.has(id),
    });
    self.postMessage({ id, kind: 'result', result });
  } catch (err) {
    self.postMessage({ id, kind: 'error', message: String(err && err.message || err) });
  } finally {
    cancelled.delete(id);
  }
};
self.postMessage({ kind: 'ready' });
