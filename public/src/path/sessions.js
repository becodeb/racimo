// Sessions in the progress document (path bag): which session is open and which of its steps are done.
//   log sessions {id, stage, phase, plan: [steps]}   one entry when a session starts (the plan is stored so the
//                                                    other device resumes the same steps)
//   log steps    {id: `${sid}.${key}`, sid, key, ...} one entry per completed step; key 'end' closes the session
// Only facts are written, never a cursor, so merging two devices cannot lose or reorder anything.

import { SESSION_TTL_MS } from './session.js';

const byNewest = (a, b) => (b.t - a.t) || (a.id < b.id ? 1 : -1);

export function openSession(p, plan) {
  return p.upsert('sessions', {
    id: plan.id, stage: plan.stage, phase: plan.phase, plan: plan.steps,
  });
}

export function stepEntries(p, sid) {
  return p.log('steps').filter((e) => e.sid === sid);
}

export function doneKeys(p, sid) {
  return new Set(stepEntries(p, sid).map((e) => e.key));
}

export function stepEntry(p, sid, key) {
  return stepEntries(p, sid).find((e) => e.key === key) || null;
}

export function markStep(p, sid, key, extra = {}) {
  return p.upsert('steps', { ...extra, id: `${sid}.${key}`, sid, key });
}

/** The newest session that is not closed and not stale: {id, stage, phase, steps, done: Set, t} or null. */
export function activeSession(p, now, ttl = SESSION_TTL_MS) {
  const last = p.log('sessions').slice().sort(byNewest)[0];
  if (!last || now - last.t > ttl) return null;
  const done = doneKeys(p, last.id);
  if (done.has('end')) return null;
  return {
    id: last.id, stage: last.stage, phase: last.phase, steps: last.plan, done, t: last.t,
  };
}

/** True when a session was closed during the same local day as `now`. */
export function didSessionToday(p, now) {
  const day = (t) => new Date(t).toDateString();
  return p.log('steps').some((e) => e.key === 'end' && day(e.t) === day(now));
}
