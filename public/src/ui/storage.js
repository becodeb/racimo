// Settings, bests and counters for the menu screens, as a thin view over the progress store
// (src/progress/store.js, the single source of persisted progress). Never throws.

import { store } from '../progress/store.js';
import { RIVAL_IDS } from '../versus/rivals.js';

const DEFAULTS = {
  settings: { speed: 'zen', colors: 4, seed: '' },
  // versus: last choices and wins/losses per CPU level or rival ({1: {w, l}, apurada: {w, l}, ...})
  vs: { level: 2, rival: '', tempo: 'turns', colors: 4, stats: {} },
  bestChain: 0,
  bestScore: 0,
  games: 0,
};
const VS_LEVELS = [1, 2, 3, 4, ...RIVAL_IDS];

export function loadData() {
  const stats = {};
  for (const lvl of VS_LEVELS) {
    const w = store.count(`vsWins.${lvl}`);
    const l = store.count(`vsLosses.${lvl}`);
    if (w || l) stats[lvl] = { w, l };
  }
  return {
    settings: {
      speed: store.field('speed', DEFAULTS.settings.speed),
      colors: store.field('colors', DEFAULTS.settings.colors),
      seed: store.field('seed', DEFAULTS.settings.seed),
    },
    vs: {
      level: store.field('vsLevel', DEFAULTS.vs.level),
      rival: store.field('vsRival', DEFAULTS.vs.rival),
      tempo: store.field('vsTempo', DEFAULTS.vs.tempo),
      colors: store.field('vsColors', DEFAULTS.vs.colors),
      stats,
    },
    bestChain: store.max('bestChain'),
    bestScore: store.max('bestScore'),
    games: store.count('games'),
  };
}

/** Write the in-memory view back: fields overwrite, bests only rise, counters only grow. */
export function saveData(data) {
  store.set('speed', data.settings.speed);
  store.set('colors', data.settings.colors);
  store.set('seed', data.settings.seed);
  store.set('vsLevel', data.vs.level);
  store.set('vsRival', data.vs.rival || '');
  store.set('vsTempo', data.vs.tempo);
  store.set('vsColors', data.vs.colors);
  store.raise('bestChain', data.bestChain);
  store.raise('bestScore', data.bestScore);
  store.countAtLeast('games', data.games);
  for (const [lvl, st] of Object.entries(data.vs.stats)) {
    store.countAtLeast(`vsWins.${lvl}`, st.w);
    store.countAtLeast(`vsLosses.${lvl}`, st.l);
  }
}
