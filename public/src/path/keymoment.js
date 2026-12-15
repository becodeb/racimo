// "Momento clave": at most one per game, a pause on a real chance. Pure trigger logic.
// The caller asks the analysis of the CURRENT piece (with the pieces already known) and passes the chain the best
// placement would fire; if that is at least the learner's target T the game pauses and he is asked to find it.

export const KEY_MIN_PIECES = 5; // never in the first pieces: he is still getting the feel of the board

/**
 * keyMomentWanted({pieces, bestChain, target, done, lastMoment, lastGameId}) -> boolean
 *   pieces      pieces already placed in this game
 *   bestChain   chain the best placement of the current piece fires right now
 *   target      learner target T
 *   done        a moment was already offered in this game
 *   lastMoment  newest entry of the path log "moments" ({id: gameId, skipped}) or null
 *   lastGameId  id of the game played just before this one (null when unknown)
 *   allowed     Set of the concepts he has met (path/concepts.js)
 * Not in two consecutive games when he skipped the last one.
 */
export function keyMomentWanted({
  pieces, bestChain, target, done = false, lastMoment = null, lastGameId = null, allowed = null,
}) {
  if (done || pieces < KEY_MIN_PIECES) return false;
  if (allowed && !allowed.has('chain')) return false; // the moment is about a chain: it waits for the stage that teaches them
  if (!(bestChain >= 2 && bestChain >= target)) return false;
  if (lastMoment && lastMoment.skipped && lastGameId && lastMoment.id === lastGameId) return false;
  return true;
}

/**
 * Did the move he made find it? Fired a chain of T or more, or played the best placement, or any placement the coach
 * grades excelente or bien (`grade`, once known: building a longer chain is as good as firing this one).
 */
export function keyFound({
  chain, target, isBest, grade = null,
}) {
  return chain >= Math.max(2, target) || !!isBest || grade === 'excelente' || grade === 'bien';
}

export const keyTitle = (n) => `¡Pará! Acá hay una cadena de ${n}.`;
export const KEY_ASK = '¿La encontrás?';
