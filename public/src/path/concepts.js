// The curriculum as a list of concepts, one new idea per stage (pure, no DOM; used by the worker and the UI).
//
// Nothing the learner reads or hears may name or teach an idea before the stage whose lesson introduces it, so every
// coach line, key moment, recap, hint and copy is filtered by `allowedAtStage(stage)`, the concepts met so far.
//   1 groups   2 chain   3 stairs   4 sandwich   5 trigger   6 fold   7 stones + fire-or-build   8 speed   9 real time

export const CONCEPT_STAGE = {
  groups: 1, chain: 2, stairs: 3, sandwich: 4, trigger: 5, fold: 6, stones: 7, fireorbuild: 7, speed: 8, realtime: 9,
};
export const CONCEPTS = Object.keys(CONCEPT_STAGE);

/** Cumulative: the concepts of every stage up to `stage`. No stage (free play, review, the endless tail) allows all. */
export function allowedAtStage(stage) {
  if (!stage || stage > 9) return new Set(CONCEPTS);
  return new Set(CONCEPTS.filter((c) => CONCEPT_STAGE[c] <= stage));
}

/** The Set, from an array sent to the worker (undefined = everything is allowed). */
export const allowedFrom = (list) => (Array.isArray(list) ? new Set(list) : new Set(CONCEPTS));

/** The words that name a concept. Verbs like "disparar" are plain Spanish and do not count: the NOUN is what is taught. */
export const NAMING = {
  chain: /cadena|encaden/i,
  stairs: /escalera|escal[óo]n/i,
  sandwich: /s[áa]ndwich/i,
  trigger: /disparador/i,
  fold: /plegado|\bgtr\b/i,
  stones: /piedra/i,
  fireorbuild: /disparar o (seguir )?armar|cu[áa]ndo disparar/i,
};

/** Concepts a text names (ids of NAMING). */
export function named(text) {
  const s = String(text || '');
  return Object.keys(NAMING).filter((c) => NAMING[c].test(s));
}

/** True when `text` only names concepts in `allowed` (a Set; null = everything). */
export function allows(text, allowed) {
  if (!allowed) return true;
  return named(text).every((c) => allowed.has(c));
}

/** First text of `texts` that is allowed, else `fallback`. */
export function firstAllowed(texts, allowed, fallback = '') {
  return texts.find((t) => t && allows(t, allowed)) || fallback;
}

/** The concept behind each explain.js reason code and each principle id (what the learner must know to read it). */
export const CODE_CONCEPT = {
  covered: 'trigger', lowered: 'trigger', bestfire: 'chain', bestlong: 'chain', early: 'chain',
};
export const PRINCIPLE_CONCEPT = {
  disparador: 'trigger', escalones: 'stairs', pared: 'chain', guardar: 'chain',
};

/** Reason codes that make no sense yet at this level of the curriculum. */
export const reasonAllowed = (code, allowed) => !allowed || !CODE_CONCEPT[code] || allowed.has(CODE_CONCEPT[code]);

/** Lesson (by id) -> the concept it teaches. A lesson is offered only from the stage that teaches its concept. */
export const LESSON_CONCEPT = {
  juntar: 'groups', cadena: 'chain', escalera: 'stairs', sandwich: 'sandwich', disparador: 'trigger', gtr: 'fold',
  piedras: 'stones', valor: 'fireorbuild', disparar: 'fireorbuild',
};
