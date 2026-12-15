// What the coach does at game speed (pure, so it can be tested and the app only reads it).
//
// The ladder teaches an idea slowly (zen: coach, hints, key moment pause) and then asks for it under time pressure.
// Under time pressure the coach is silent: the game is the test. Everything he could have been told comes after.

export const isTimed = (speed) => !!speed && speed !== 'zen';

/** Column 3 height (rows) from which the death-risk cue starts to pulse (the evaluator's penalty starts at 8). */
export const DANGER_FROM = 9;

/**
 * supportAt(speed) -> what is allowed while a guided game runs:
 *   coach             live chips and notes while playing
 *   hints             the "Pista" button
 *   keyMomentPauses   the key moment may stop the game (never at speed: it is offered after the game instead)
 *   keyMomentAfter    the key moment is offered after the game, from the analysis
 *   dangerCue         a visual-only warning when column 3 is close to the top
 *   undo              taking a move back (never at speed: the real game has no undo)
 */
export function supportAt(speed) {
  const timed = isTimed(speed);
  return {
    coach: !timed, hints: !timed, keyMomentPauses: !timed, keyMomentAfter: timed, dangerCue: timed, undo: !timed,
  };
}
