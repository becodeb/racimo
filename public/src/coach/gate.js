// Concept gate for coach wording (pure; runs in the worker and in the UI). The curriculum teaches one idea per stage
// (path/concepts.js), so what the coach says about a move is filtered by the concepts he has met: a reason, a principle
// or a hint that needs an idea from a later stage is dropped or put in plainer words, never shown.
// `allowed` is a Set of concept ids, or null/undefined for "everything" (free play, review, the endless tail).

import { allows, reasonAllowed, PRINCIPLE_CONCEPT } from '../path/concepts.js';

const has = (allowed, c) => !allowed || allowed.has(c);

/** The group-only wording of "don't pop a lone group", for a learner who has not met chains yet. */
const GROUPS_ONLY = {
  guardar: {
    short: 'No revientes grupos sueltos.',
    full: 'Un grupo que explota solo suma muy poco y te gasta las bolitas. Dejalo en 3 y seguí juntando.',
    here: 'Esas bolitas explotaron solas.',
  },
};

/** A principle ({id, short, full, here}) as this learner may read it, or null when it needs a later idea. */
export function principleView(pr, allowed) {
  if (!pr || !allowed) return pr;
  const concept = PRINCIPLE_CONCEPT[pr.id];
  let out = pr;
  if (concept && !allowed.has(concept)) {
    if (!GROUPS_ONLY[pr.id]) return null;
    out = { ...pr, ...GROUPS_ONLY[pr.id] };
  }
  return allows(`${out.short} ${out.full} ${out.here || ''}`, allowed) ? out : null;
}

const WASTED_PLAIN = { problem: 'Reventaste un grupo suelto.', better: 'Convenía seguir juntando.' };

/**
 * An explain() result with every reason, tag and principle that needs a concept he has not met removed.
 * The grade never changes. When nothing speakable is left the first reason is a plain "other".
 */
export function gateExplain(ex, allowed) {
  if (!allowed || !ex) return ex;
  const plain = [];
  for (const r of ex.reasons) {
    if (!reasonAllowed(r.code, allowed)) continue;
    if (r.code === 'wasted' && !has(allowed, 'chain')) {
      plain.push({
        ...r, ...WASTED_PLAIN, text: `${WASTED_PLAIN.problem} ${WASTED_PLAIN.better}`, short: WASTED_PLAIN.problem, tiny: WASTED_PLAIN.problem,
      });
    } else if (allows(r.text, allowed) && allows(r.tiny || '', allowed)) plain.push(r);
  }
  const reasons = plain.length ? plain : [{
    code: 'other', kind: ex.grade === 'excelente' || ex.grade === 'bien' ? 'good' : 'bad', problem: 'Había una jugada mejor.', better: '', text: 'Había una jugada mejor.', short: 'Había una jugada mejor.',
  }];
  const lead = reasons[0];
  const headline = allows(ex.headline, allowed) ? ex.headline : lead.text;
  const summary = allows(ex.summary, allowed) ? ex.summary : lead.problem;
  const tag = ex.tag && allows(ex.tag.text, allowed) ? ex.tag : null;
  return {
    ...ex, reasons, headline, summary, tag, principle: principleView(ex.principle, allowed),
  };
}

/** The one-sentence hint reason (hintReason in explain.js) in words that need no later idea. */
export function gateHintReason(text, allowed) {
  if (allows(text, allowed)) return text;
  return 'Deja el tablero parejo y sin bolitas sueltas.';
}
