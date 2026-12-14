// localStorage persistence: settings, best chain, games played. Never throws.

const KEY = 'racimo:v1';
const DEFAULTS = {
  settings: { speed: 'zen', colors: 4, seed: '' },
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
