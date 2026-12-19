// "Seguir jugando": extra practice games after the day's session (pure).
// One game at the speed of his current rung, on the idea of his weakest principle. It is practice, never a checkpoint try,
// and the coach is on even at speed because nothing here is a test.

import { pickFocus } from './focus.js';
import { stageById } from './stages.js';
import { LESSONS } from '../coach/lessons.js';
import { rivalInfo } from '../versus/rivals.js';

export const EXTRA_PIECES = 30; // short, self-contained: it ends with its own "Cómo jugué"

// What "Seguir jugando" offers once the day's session is done. Every one is practice: none of them can pass or fail a rung
// (their goal type is 'extra' or they are flagged `extra`, which path.js never evaluates), and each carries a `submode` that
// the usage log and tools/usage-report.mjs use to tell them apart.
export const SUBMODES = ['coach', 'rival', 'timeattack', 'preview'];
export const TIME_ATTACK_MS = 120000; // "Contrarreloj": two minutes
export const TIME_ATTACK_SPEED = 'slow'; // gravity at his pace: it is a score race, not a reflex test

/** extraStep({position, metrics, title}) -> a game step like the ones of a session plan, flagged `extra`. */
export function extraStep({ position, metrics = [], title = '' }) {
  const stage = position.endless ? 10 : position.stage.id;
  const speed = (position.phase.game && position.phase.game.speed) || 'zen';
  return {
    key: 'extra',
    kind: 'game',
    mode: 'practice',
    speed,
    colors: 4,
    maxPieces: EXTRA_PIECES,
    goal: { type: 'extra', speed },
    goalText: '',
    coach: true,
    focus: pickFocus({ stageId: stage, metrics }),
    stage,
    phase: position.phase.id,
    title,
    extra: true,
    submode: 'extra',
  };
}

/**
 * "Jugar con el coach": no clock (zen), undo and hints on, the coach explains every placement as he plays (coach/mentor.js).
 * Endless: it ends when he taps "Terminar" or the board fills. The focus is only the day's idea shown in the banner.
 */
export function coachGameStep({ position, metrics = [], title = '' }) {
  const stage = position.endless ? 10 : position.stage.id;
  return {
    key: 'extra',
    kind: 'game',
    mode: 'practice',
    speed: 'zen',
    colors: 4,
    maxPieces: 0,
    goal: { type: 'extra', speed: 'zen' },
    goalText: '',
    coach: true,
    focus: pickFocus({ stageId: stage, metrics }),
    stage,
    phase: position.phase.id,
    title,
    extra: true,
    submode: 'coach',
  };
}

/** "Contrarreloj": two minutes, best score. Timed, so the coach is silent and there is no undo (the real game has none). */
export function timeAttackStep({ position, metrics = [], title = '' }) {
  const stage = position.endless ? 10 : position.stage.id;
  return {
    key: 'extra',
    kind: 'game',
    mode: 'practice',
    speed: TIME_ATTACK_SPEED,
    colors: 4,
    maxPieces: 0,
    goal: { type: 'extra', speed: TIME_ATTACK_SPEED },
    goalText: '',
    coach: false,
    focus: pickFocus({ stageId: stage, metrics }),
    stage,
    phase: position.phase.id,
    title,
    extra: true,
    submode: 'timeattack',
    timeLimit: TIME_ATTACK_MS,
  };
}

// "Contra la máquina": the rivals of stage 7 on, one after the other. Beat one to open the next. Four rows: the four by turns
// (no clock), five more rivals with their own strategy by turns (T34), the first four in real time at Lento, then Experta by
// turns and in real time. Rung ids of row 1 are the ones already saved ('apurada'...'fuerte'), so progress from before
// (row 1 beaten) lands on the first rung of row 2, the first new rival. Opening is linear, by position in this list. The progress is a merge-safe
// set of beaten ids and a log of runs (the streak reads from it).
const FOUR = [
  { id: 'apurada', level: 1, rival: 'apurada', name: 'Apurada' },
  { id: 'paciente', level: 2, rival: 'paciente', name: 'Paciente' },
  { id: 'contragolpe', level: 2, rival: 'contragolpe', name: 'Contragolpe' },
  { id: 'fuerte', level: 3, rival: '', name: 'Fuerte' },
];
const STYLES = ['torre', 'avara', 'espejo', 'llovizna', 'caotica'].map((id) => {
  const r = rivalInfo(id);
  return { id, level: r.level, rival: id, name: r.name };
});
export const RIVAL_LADDER = [
  ...FOUR.map((r) => ({ ...r, row: 1, tempo: 'turns' })),
  ...STYLES.map((r) => ({ ...r, row: 2, tempo: 'turns' })),
  ...FOUR.map((r) => ({ ...r, id: `${r.id}-rt`, row: 3, tempo: 'realtime' })),
  {
    id: 'experta', level: 4, rival: '', name: 'Experta', row: 4, tempo: 'turns',
  },
  {
    id: 'experta-rt', level: 4, rival: '', name: 'Experta', row: 4, tempo: 'realtime',
  },
];

/** The ladder with the state of each rung: 'beaten' | 'open' (the one to play next) | 'locked'. A beaten rung can be replayed. */
export function rivalRungs(beaten = []) {
  const done = new Set(beaten);
  let nextFound = false;
  return RIVAL_LADDER.map((r) => {
    if (done.has(r.id)) return { ...r, state: 'beaten' };
    if (!nextFound) { nextFound = true; return { ...r, state: 'open' }; }
    return { ...r, state: 'locked' };
  });
}

/** Wins in a row, newest first: runs = [{won, t}] in any order. */
export function streakOf(runs = []) {
  let n = 0;
  for (const r of runs.slice().sort((a, b) => b.t - a.t)) {
    if (!r.won) break;
    n++;
  }
  return n;
}

/** The versus step of one rung of the ladder; the rung fixes the tempo. Real time plays at Lento: the pace of the rival's own slower rung. */
export function rivalStep({ position, rungId }) {
  const r = RIVAL_LADDER.find((x) => x.id === rungId) || RIVAL_LADDER[0];
  const { tempo } = r;
  const stage = position.endless ? 10 : position.stage.id;
  const speed = tempo === 'turns' ? 'zen' : 'slow';
  return {
    key: 'extra',
    kind: 'game',
    mode: 'versus',
    level: r.level,
    rival: r.rival || undefined,
    rivalName: r.name,
    tempo,
    speed,
    colors: 4,
    goal: { type: 'beatCpu', level: r.level, tempo, speed, ...(r.rival ? { rival: r.rival } : {}) },
    goalText: '',
    coach: false,
    focus: null,
    stage,
    phase: position.phase.id,
    title: '',
    extra: true,
    submode: 'rival',
    rungId: r.id,
  };
}

// "Probar lo que viene": a look at the NEXT stage's idea without leaving the stage he is on. The lesson of the next stage and
// one practice game on it (zen, coach on), flagged `extra` and `preview`: it is practice, so it can neither pass nor fail
// a rung, never counts toward a checkpoint and never marks the real lesson's cards as seen. A versus stage (7, 9) has no
// practice game, so its preview is the lesson alone.

/** The stage after the one he is on, or null when there is none to look at (stage 9 on, or the endless tail). */
export function previewStageOf(position) {
  if (position.endless || position.stage.id >= 9) return null;
  return stageById(position.stage.id + 1);
}

/** The steps of a preview run (lesson first, then the game when the next stage is played alone), or [] when there is nothing to preview. */
export function previewSteps({ position, metrics = [] }) {
  const next = previewStageOf(position);
  if (!next) return [];
  const steps = [];
  const lessonId = next.lessons[0];
  const lesson = lessonId ? LESSONS.find((l) => l.id === lessonId) : null;
  if (lesson) {
    steps.push({
      key: 'lesson',
      kind: 'lesson',
      lessonId,
      cards: 'all',
      drillIds: lesson.drills.map((d) => d.id),
      why: next.why,
      remedy: true, // never marks the cards of the real lesson as seen
      preview: true,
    });
  }
  const phase = next.phases[0];
  if (phase && phase.game.mode === 'practice') {
    steps.push({
      key: 'game',
      kind: 'game',
      mode: 'practice',
      speed: 'zen',
      colors: 4,
      maxPieces: EXTRA_PIECES,
      goal: { type: 'extra', speed: 'zen' },
      goalText: '',
      coach: true,
      focus: pickFocus({ stageId: next.id, metrics }),
      stage: next.id,
      phase: phase.id,
      title: next.title,
      extra: true,
      preview: true,
      submode: 'preview',
    });
  }
  return steps;
}
