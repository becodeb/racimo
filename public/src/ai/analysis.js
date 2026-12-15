// Move analysis: rank every placement for a position and locate the player's choice.

import { bestMoves } from './search.js';
import { detectChains } from './chains.js';
import { evaluate } from './evaluate.js';
import { samePlacement } from './util.js';

/**
 * analyzeMove({board, pairs, col, rot, depth?, beam?, goal?}) ->
 *   {moves, best, user, before: detectChains(board), beforeFeatures, depth, ms}
 * pairs = [thePairPlayed, next1, next2...]; (col, rot) is the player's placement.
 */
export function analyzeMove({
  board, pairs, col, rot, depth = 2, beam = 16, goal = 'build', budgetMs, target = 0,
}) {
  const res = bestMoves(board, pairs, {
    depth, beam, goal, budgetMs, target,
  });
  const user = res.moves.find((m) => samePlacement(pairs[0], m, { col, rot })) || null;
  const before = detectChains(board, { full: false });
  const beforeFeatures = evaluate(board, { goal, target }).features;
  return {
    moves: res.moves, best: res.best, user, before, beforeFeatures, depth: res.depth, ms: res.ms,
  };
}
