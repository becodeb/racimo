// Pure guards: nothing the learner should read may disappear on its own.
export const TAP_GUARD_MS = 400;

/** A sheet button ignores taps for a moment after the sheet opens (click-through from the previous tap). */
export function tapReady(openedAt, now, ms = TAP_GUARD_MS) {
  return now - openedAt >= ms;
}

/** The "new version" chip shows only when an update waits and the learner is idle on the home. */
export function showUpdateChip({ pending, screen, sheetOpen, running }) {
  return !!pending && screen === 'menu' && !sheetOpen && !running;
}

/** The home may refresh itself from remote progress only when nothing is open over it. */
export function canRefreshHome({ screen, sheetOpen, running }) {
  return screen === 'menu' && !sheetOpen && !running;
}
