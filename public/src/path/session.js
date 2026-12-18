// Daily session composer. Pure: the same inputs always give the same plan, and the plan is plain JSON so it can
// be stored in the progress document and resumed on the other device.
//
// A plan is a list of steps with unique keys:
//   {key:'warmup',  kind:'warmup', level, count}                      "Encontrá la cadena" puzzles
//   {key:'redo',    kind:'redo',   ids}                                positions he missed last time, untimed (path/fixes.js)
//   {key:'findchain', kind:'findchain', count, stage}              "Encontrá la cadena": read a ready chain, then fire it (untimed, from stage 2)
//   {key:'quick',   kind:'quick',  count}                             "¿Dónde va?" speed drill (the warm-up from stage 2)
//   {key:'lesson',  kind:'lesson', lessonId, cards, drillIds, why}    new material of the stage
//   {key:'remedy1', kind:'lesson', lessonId, cards, drillIds, why}    extra work on a weak metric (before the game)
//   {key:'game',    kind:'game',   ...phase.game, goal, goalText, coach, stage, phase}
//   (old plans may still carry {key:'review', kind:'review'}: the runner turns it into the occasional recap)
// `cards` is 'all', a list of card indexes, or [] (cards already seen). Completed steps live in the path log "steps"
// as one entry per step id `${sessionId}.${key}`: a log of facts, never a mutable cursor.

import { LESSONS } from '../coach/lessons.js';
import { resolveGoal, goalText as phaseGoalText } from './stages.js';
import { lonePer30 } from './goals.js';
import { pickFocus } from './focus.js';
import { REDO_MAX } from './fixes.js';
import { FIND } from '../coach/findchain.js';

export const STEP_LABEL = {
  warmup: 'Calentamiento', redo: 'Para repasar', findchain: 'Encontrá la cadena', quick: 'Reflejos', lesson: 'Paso nuevo', remedy: 'Refuerzo', game: 'Partida', review: 'Repaso', preview: 'Lo que viene',
};
export const WARMUP_COUNT = 2; // "Encontrá la cadena" puzzles: shortened now that the speed drill opens the session
export const WARMUP_FROM_STAGE = 3; // before that he has not met chains yet, so "find the chain" would be a riddle
export const FINDCHAIN_FROM_STAGE = FIND.from; // the first chain is met in stage 2, so reading one starts there
export const QUICK_FROM_STAGE = 2; // the speed drill needs a first chain to look for (stage 1 only joins groups)
export const QUICK_COUNT = 8;
export const SESSION_TTL_MS = 8 * 3600 * 1000;

const lessonOf = (id) => LESSONS.find((l) => l.id === id);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/** Level of today's warm-up: up when 80% or more of the recent puzzles were found at the first try, down at 40% or less. */
export function warmupLevel(patterns) {
  const base = clamp(patterns[0] ? patterns[0].lv || 1 : 1, 1, 3);
  const win = patterns.slice(0, 6);
  if (win.length < 3) return base;
  const rate = win.filter((e) => e.first).length / win.length;
  if (rate >= 0.8) return clamp(base + 1, 1, 3);
  if (rate <= 0.4) return clamp(base - 1, 1, 3);
  return base;
}

const avg = (xs, f) => (xs.length ? xs.reduce((s, x) => s + f(x), 0) / xs.length : 0);

/** Extra work for weak metrics over the last 5 games: [{lessonId, cards, drillIds, why}] (at most 2). */
export function remedies(metrics, reached, skipLesson) {
  const recent = metrics.slice(0, 5);
  if (recent.length < 2) return []; // one game is not a pattern
  const byLesson = new Map();
  const add = (lessonId, cards, drillIds, why) => {
    if (lessonId === skipLesson || !reached.has(lessonId)) return;
    const cur = byLesson.get(lessonId) || { lessonId, cards: [], drillIds: [], why };
    for (const c of cards) if (!cur.cards.includes(c)) cur.cards.push(c);
    for (const d of drillIds) if (!cur.drillIds.includes(d)) cur.drillIds.push(d);
    byLesson.set(lessonId, cur);
  };
  const drillIds = (lessonId, n) => lessonOf(lessonId).drills.slice(0, n).map((d) => d.id);
  if (avg(recent, lonePer30) > 3) add('juntar', [], drillIds('juntar', 2), 'Venís reventando muchos grupos sueltos: dos ejercicios para juntar sin reventar.');
  if (avg(recent, (m) => m.covered) >= 2) add('disparador', [], drillIds('disparador', 1), 'Seguido tapás el disparador: un ejercicio para cuidarlo.');
  if (avg(recent, (m) => m.isolated / Math.max(1, m.pieces)) >= 0.25) add('juntar', [1], [], 'Quedan bolitas sueltas en tu tablero: una tarjeta para recordar cómo apoyarlas.');
  return [...byLesson.values()].slice(0, 2);
}

/**
 * compose({id, position, drillsDone, cardsSeen, patterns, metrics, needsWelcome}) -> plan
 *   position: {stage, phase, endless} from progress.position()
 *   drillsDone / cardsSeen: Sets of ids; patterns: log "patterns" newest first; metrics: path log "metrics" newest first
 */
export function compose({
  id, position, drillsDone, cardsSeen, patterns = [], metrics = [], needsWelcome = false, fixes = [],
}) {
  const { stage, phase } = position;
  const steps = [];

  // The positions he missed in his last timed games open the session (at most REDO_MAX, until he gets them right).
  if (fixes.length) steps.push({ key: 'redo', kind: 'redo', ids: fixes.slice(0, REDO_MAX).map((f) => f.id) });

  // Read a ready chain and fire it, untimed, right after what he missed and before the speed drill.
  if (stage.id >= FINDCHAIN_FROM_STAGE) steps.push({ key: 'findchain', kind: 'findchain', count: FIND.count, stage: stage.id });
  if (stage.id >= QUICK_FROM_STAGE) steps.push({ key: 'quick', kind: 'quick', count: QUICK_COUNT, stage: stage.id });
  // The old pattern warm-up only runs where "Encontrá la cadena" does not, so a session never has two chain-reading steps.
  if (stage.id >= WARMUP_FROM_STAGE && stage.id < FINDCHAIN_FROM_STAGE) {
    steps.push({
      key: 'warmup', kind: 'warmup', level: warmupLevel(patterns), count: WARMUP_COUNT,
    });
  }

  // The next lesson of this stage that still has unseen cards or open drills (one per session).
  let lessonStepId = null;
  for (const lid of stage.lessons) {
    const l = lessonOf(lid);
    const open = l.drills.filter((d) => !drillsDone.has(d.id)).map((d) => d.id);
    const seen = cardsSeen.has(lid) || open.length < l.drills.length; // doing any drill implies the cards were read
    if (!lessonStepId && (open.length || !seen)) {
      lessonStepId = lid;
      steps.push({
        key: 'lesson',
        kind: 'lesson',
        lessonId: lid,
        cards: seen ? [] : 'all',
        drillIds: open,
        why: seen ? 'Terminemos los ejercicios que te faltan.' : stage.why,
      });
    }
  }

  // Only lessons he has already been taught (cards seen or a drill done) can be revisited as remedies.
  const lessonsUpTo = new Set();
  for (const lid of LESSONS.map((l) => l.id)) {
    const l = lessonOf(lid);
    if (l.drills.some((d) => drillsDone.has(d.id)) || cardsSeen.has(lid)) lessonsUpTo.add(lid);
  }
  remedies(metrics, lessonsUpTo, lessonStepId).forEach((r, i) => {
    steps.push({
      key: `remedy${i + 1}`, kind: 'lesson', lessonId: r.lessonId, cards: r.cards, drillIds: r.drillIds, why: r.why, remedy: true,
    });
  });

  const recentMaxChain = metrics.slice(0, 3).reduce((m, x) => Math.max(m, x.chain || 0), 0);
  const goal = resolveGoal(phase, { recentMaxChain });
  steps.push({
    key: 'game',
    kind: 'game',
    ...phase.game,
    colors: 4,
    goal,
    goalText: phaseGoalText(phase, goal),
    coach: !!stage.coach,
    focus: pickFocus({ stageId: stage.id, metrics }),
    stage: stage.id,
    phase: phase.id,
    title: stage.title,
  });

  return {
    id, stage: stage.id, phase: phase.id, welcome: needsWelcome, steps,
  };
}

/** Rough minutes for the home screen ("unos 12 minutos"), rounded to 5. */
export function minutesOf(plan) {
  const m = plan.steps.reduce((s, st) => s + ({
    warmup: 2, redo: 1, findchain: 2, quick: 1, lesson: 4, game: st.mode === 'versus' ? 6 : 5, review: 2,
  }[st.kind] || 0), 0);
  return Math.max(5, Math.round(m / 5) * 5);
}

export const labelOf = (step) => (step.preview && step.kind === 'lesson' ? STEP_LABEL.preview : step.remedy ? STEP_LABEL.remedy : STEP_LABEL[step.kind]);

/** Steps of a plan with their state: [{step, done}] and the index of the next one (or -1). */
export function progressOf(plan, doneKeys) {
  const items = plan.steps.map((step) => ({ step, done: doneKeys.has(step.key) }));
  return { items, next: items.findIndex((x) => !x.done), done: items.filter((x) => x.done).length };
}

/** One line about the next session, for the end sheet ("Mañana: ..."). */
export function previewText(plan) {
  const lesson = plan.steps.find((s) => s.kind === 'lesson' && !s.remedy);
  const game = plan.steps.find((s) => s.kind === 'game');
  if (lesson) {
    const l = lessonOf(lesson.lessonId);
    return `Un paso nuevo (${l.title}) y una partida: ${game.goalText.charAt(0).toLowerCase()}${game.goalText.slice(1)}`;
  }
  return `Una partida con este objetivo: ${game.goalText.charAt(0).toLowerCase()}${game.goalText.slice(1)}`;
}
