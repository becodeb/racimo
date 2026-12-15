// Promise client for the AI worker, with a main-thread fallback when module workers fail.
//   const ai = createAI();
//   await ai.hint({board, pairs}); await ai.vision({board}); await ai.analyzeMove({...}); await ai.rankMoves({board, pairs});
//   await ai.analyzeGame({moves}, (done, total) => ...);  await ai.cpuMove({level, board, pairs, own, opp, seed, index});  ai.cancel(promise) / ai.terminate()

import { handle } from './handlers.js';

export function createAI({ forceMainThread = false, workerUrl } = {}) {
  let worker = null;
  let nextId = 1;
  const pending = new Map(); // id -> {resolve, reject, onProgress}
  const cancelled = new Set();
  const state = { mode: 'main' };
  let allowedProvider = null; // () => concept ids he has met (see path/concepts.js): added to every request that makes coach wording
  let targetProvider = null; // () => learner target chain length (or 0): added to every analysis request

  function failAll(message) {
    for (const [id, p] of pending) { p.reject(new Error(message)); pending.delete(id); }
  }

  function startWorker() {
    try {
      const url = workerUrl || new URL('./worker.js', import.meta.url);
      worker = new Worker(url, { type: 'module' });
      worker.onmessage = (e) => {
        const m = e.data;
        if (m.kind === 'ready') return;
        const p = pending.get(m.id);
        if (!p) return;
        if (m.kind === 'progress') { if (p.onProgress) p.onProgress(m.done, m.total); return; }
        pending.delete(m.id);
        if (m.kind === 'error') p.reject(new Error(m.message));
        else p.resolve(m.result);
      };
      worker.onerror = () => {
        // Module workers unsupported or the script failed: re-run everything on the main thread.
        const redo = [...pending.entries()];
        pending.clear();
        worker = null;
        state.mode = 'main';
        for (const [, p] of redo) runMain(p.type, p.payload, p.onProgress).then(p.resolve, p.reject);
      };
      state.mode = 'worker';
    } catch {
      worker = null;
      state.mode = 'main';
    }
  }

  function runMain(type, payload, onProgress) {
    const id = nextId++;
    return handle(type, payload, {
      progress: onProgress,
      cancelled: () => cancelled.has(id),
    });
  }

  if (!forceMainThread && typeof Worker !== 'undefined') startWorker();

  function request(type, payload0, onProgress) {
    let payload = payload0;
    if (targetProvider && payload.target === undefined && payload.goal !== 'versus' && type !== 'cpuMove' && type !== 'genPuzzle') {
      payload = { ...payload, target: targetProvider() || 0 };
    }
    if (allowedProvider && payload.allowed === undefined && payload.goal !== 'versus' && ['hint', 'analyzeMove', 'rankMoves', 'analyzeGame', 'vision'].includes(type)) {
      payload = { ...payload, allowed: allowedProvider() };
    }
    if (!worker) return runMain(type, payload, onProgress);
    const id = nextId++;
    const promise = new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress, type, payload });
    });
    promise.requestId = id;
    worker.postMessage({ id, type, payload });
    return promise;
  }

  return {
    get mode() { return state.mode; },
    setTargetProvider(fn) { targetProvider = fn; },
    setAllowedProvider(fn) { allowedProvider = fn; },
    hint: (p) => request('hint', p),
    vision: (p) => request('vision', p),
    analyzeMove: (p) => request('analyzeMove', p),
    rankMoves: (p) => request('rankMoves', p),
    analyzeGame: (p, onProgress) => request('analyzeGame', p, onProgress),
    genPuzzle: (p) => request('genPuzzle', p),
    cpuMove: (p) => request('cpuMove', p),
    cancel(promise) {
      if (promise && promise.requestId !== undefined && worker) worker.postMessage({ cancel: promise.requestId });
    },
    terminate() {
      if (worker) worker.terminate();
      worker = null;
      failAll('terminated');
    },
  };
}
