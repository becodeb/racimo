// localStorage persistence: settings, best chain, games played. Never throws.

const KEY = 'racimo:v1';
const DEFAULTS = {
  settings: { speed: 'zen', colors: 4, seed: '' },
  // versus: last choices and wins/losses per CPU level ({1: {w, l}, ...})
  vs: { level: 2, tempo: 'turns', colors: 4, stats: {} },
  bestChain: 0,
  bestScore: 0,
  games: 0,
};

export function loadData() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      ...DEFAULTS,
      ...raw,
      settings: { ...DEFAULTS.settings, ...(raw.settings || {}) },
      vs: { ...DEFAULTS.vs, ...(raw.vs || {}), stats: { ...(raw.vs && raw.vs.stats) } },
    };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export function saveData(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* private mode or quota: the game still works */
  }
}
