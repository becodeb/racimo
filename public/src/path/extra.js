// "Seguir jugando": extra practice games after the day's session (pure).
// One game at the speed of his current rung, on the idea of his weakest principle. It is practice, never a checkpoint try,
// and the coach is on even at speed because nothing here is a test.

import { pickFocus } from './focus.js';
import { stageById } from './stages.js';
import { LESSONS } from '../coach/lessons.js';

export const EXTRA_PIECES = 30; // short, self-contained: it ends with its own "Cómo jugué"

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
    });
  }
  return steps;
}
