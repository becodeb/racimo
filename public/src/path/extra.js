// "Seguir jugando": extra practice games after the day's session (pure).
// One game at the speed of his current rung, on the idea of his weakest principle. It is practice, never a checkpoint try,
// and the coach is on even at speed because nothing here is a test.

import { pickFocus } from './focus.js';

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
