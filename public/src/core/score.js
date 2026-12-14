// Tsu scoring: chain power, colour bonus, group bonus, nuisance.

export const MAX_MULTIPLIER = 999;
export const ALL_CLEAR_BONUS = 30;
export const NUISANCE_DIVISOR = 70;

const CHAIN_POWER = [0, 8, 16, 32, 64, 96, 128, 160, 192, 224, 256];
const COLOR_BONUS = [0, 0, 3, 6, 12, 24];

export function chainPower(chain) {
  if (chain < 1) return 0;
  if (chain <= CHAIN_POWER.length) return CHAIN_POWER[chain - 1];
  return CHAIN_POWER[CHAIN_POWER.length - 1] + 32 * (chain - CHAIN_POWER.length);
}

export function colorBonus(colors) {
  return COLOR_BONUS[Math.min(colors, 5)] || 0;
}

export function groupBonus(size) {
  if (size < 4) return 0;
  if (size >= 11) return 10;
  return [0, 2, 3, 4, 5, 6, 7][size - 4];
}

/** Score of one chain step. */
export function stepScore(chain, popped, colors, groupBonusSum) {
  const mult = chainPower(chain) + colorBonus(colors) + groupBonusSum;
  return 10 * popped * Math.min(MAX_MULTIPLIER, Math.max(1, mult));
}

/** Nuisance produced by a score, with the remainder carried to the next one. */
export function nuisanceFrom(score, carry = 0) {
  const total = score + carry;
  return { nuisance: Math.floor(total / NUISANCE_DIVISOR), carry: total % NUISANCE_DIVISOR };
}
