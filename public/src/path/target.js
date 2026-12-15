// The chain length the learner can read right now ("target chain length" T). The coach values potential
// chains only up to T, so hints, grades and Vision never ask for a chain he cannot follow yet.
//   guided path: stage 1 -> 1 (no chain is valued yet: groups only), 2 -> 2, 3 -> 3, 4-5 -> 4, 6 -> 5, 7+ -> max(5, best fired + 1)
//   everywhere else (free practice, review): clamp(best fired + 1, 2, 12)

export const MAX_TARGET = 12;
const STAGE_TARGET = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 4, 6: 5 };

/**
 * learnerTarget(store, {stageId}) -> integer. `store` only needs max(name) (the progress store);
 * stageId is the guided stage being played (omit or null outside the path).
 */
export function learnerTarget(store, { stageId = null } = {}) {
  const best = Math.max(0, Math.floor(Number(store.max('bestChain')) || 0));
  if (stageId && STAGE_TARGET[stageId]) return STAGE_TARGET[stageId];
  if (stageId) return Math.min(MAX_TARGET, Math.max(5, best + 1));
  return Math.min(MAX_TARGET, Math.max(2, best + 1));
}
