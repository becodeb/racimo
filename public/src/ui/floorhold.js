// "Down held on the floor places the piece": one small timer shared by the keyboard and the finger, so both
// behave the same in every mode (zen has no gravity, so nothing else would ever lock a resting piece).
// Pure: the caller says what a soft-drop step found ('moved' = the piece went down a row, anything else = it rests
// or input is off) and how many ms the step covers; `step` answers true when the piece should be placed now.

export const FLOOR_LOCK = 500; // ms resting on the floor with down held before the piece is placed (the lock delay)

export function createFloorHold(limit = FLOOR_LOCK) {
  let rested = 0;
  return {
    step(result, ms) {
      if (result === 'moved' || result === 'idle') { rested = 0; return false; }
      rested += ms;
      if (rested < limit) return false;
      rested = 0;
      return true;
    },
    reset() { rested = 0; },
    get rested() { return rested; },
  };
}
