// One focus per session ("Hoy mirá esto: guardá el disparador"). Pure.
// The focus is the single thing the live coach talks about in today's game (see coach/policy.js). It is picked
// from the stage (what the stage teaches) and from his weakest recent metric, so the coach centres on what he
// actually needs and never on everything at once.

import { FOCUS_IDS } from '../coach/policy.js';
import { lonePer30 } from './goals.js';

/** What each stage is about when no metric says otherwise. */
export const STAGE_FOCUS = {
  1: 'lone', 2: 'join', 3: 'stairs', 4: 'stairs', 5: 'trigger', 6: 'trigger', 7: 'trigger', 8: 'stairs', 9: 'trigger', 10: 'stairs',
};

/** Foci that make sense for a stage (the trigger and the stairs come after the first chain). */
export function allowedFoci(stageId) {
  if (stageId <= 1) return ['lone', 'join'];
  if (stageId === 2) return ['lone', 'join', 'trigger'];
  return [...FOCUS_IDS];
}

const avg = (xs, f) => (xs.length ? xs.reduce((s, x) => s + f(x), 0) / xs.length : 0);

/** How far over its threshold each weak metric is over the last 5 games (> 1 means weak). */
export function weakness(metrics) {
  const recent = metrics.slice(0, 5);
  if (recent.length < 2) return {}; // one game is not a pattern
  return {
    lone: avg(recent, lonePer30) / 3,
    trigger: avg(recent, (m) => m.covered || 0) / 2,
    join: avg(recent, (m) => (m.isolated || 0) / Math.max(1, m.pieces)) / 0.25,
  };
}

/** pickFocus({stageId, metrics}) -> a FOCI id. The weakest metric the stage allows wins; else the stage default. */
export function pickFocus({ stageId, metrics = [] }) {
  const ok = new Set(allowedFoci(stageId));
  const w = weakness(metrics);
  let best = null;
  for (const [id, v] of Object.entries(w)) {
    if (ok.has(id) && v > 1 && (!best || v > w[best])) best = id;
  }
  if (best) return best;
  const dflt = STAGE_FOCUS[stageId] || 'stairs';
  return ok.has(dflt) ? dflt : 'lone';
}
