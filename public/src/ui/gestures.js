// Controller-like gesture recognizer. Pure: no DOM, no timers of its own.
//
// Feed it pointer samples {type: 'down' | 'move' | 'up' | 'cancel', x, y, t, id?} (CSS px, ms) and call
// tick(t) every frame; every call returns the list of actions it produced:
//   'left' | 'right'            one column; repeats while a horizontal drag keeps travelling
//   'rotate'                    a tap, anywhere
//   'hardDrop'                  a quick downward flick
//   'softDropStart' / 'softDropEnd'  a downward swipe that is held: fast drop until the finger lifts
//   'undo'                      a quick upward swipe
// One pointer at a time; samples of any other `id` are ignored while a gesture is in progress.

export const GESTURE = {
  LOCK_PX: 12, // travel before the direction is decided
  STEP_PX: 34, // horizontal travel per extra column once the drag is under way
  DROP_PX: 35, // downward travel that counts as a drop
  UNDO_PX: 35, // upward travel that counts as an undo
  HOLD_MS: 150, // still down this long after crossing DROP_PX: soft drop instead of hard drop
  TAP_PX: 10, // a tap moves less than this...
  TAP_MS: 250, // ...and lifts within this
  UNDO_MS: 700, // an undo swipe is quick
};

export function createRecognizer(cfg = {}) {
  const C = { ...GESTURE, ...cfg };
  let g = null; // the gesture in progress

  function start(s) {
    g = {
      id: s.id ?? 0, x0: s.x, y0: s.y, t0: s.t, mode: null, maxTravel: 0, maxUp: 0,
      anchor: 0, tCross: null, soft: false,
    };
  }

  function lock(s, out) {
    const dx = s.x - g.x0;
    const dy = s.y - g.y0;
    if (Math.abs(dx) > Math.abs(dy)) {
      g.mode = 'h';
      const dir = dx > 0 ? 1 : -1;
      out.push(dir > 0 ? 'right' : 'left'); // the first column answers immediately
      g.anchor = g.x0 + dir * C.LOCK_PX; // further columns count from here
    } else {
      g.mode = dy > 0 ? 'down' : 'up';
    }
  }

  function follow(s, out) {
    if (g.mode === 'h') {
      let d = s.x - g.anchor;
      while (d >= C.STEP_PX) { out.push('right'); g.anchor += C.STEP_PX; d -= C.STEP_PX; }
      while (d <= -C.STEP_PX) { out.push('left'); g.anchor -= C.STEP_PX; d += C.STEP_PX; }
    } else if (g.mode === 'down') {
      if (g.tCross === null && s.y - g.y0 >= C.DROP_PX) g.tCross = s.t;
    } else if (g.mode === 'up') {
      g.maxUp = Math.max(g.maxUp, g.y0 - s.y);
    }
  }

  function handle(s) {
    const out = [];
    if (s.type === 'down') {
      if (g) return out; // a second finger: ignored
      start(s);
      return out;
    }
    if (!g || (s.id ?? 0) !== g.id) return out;
    if (s.type === 'move') {
      g.maxTravel = Math.max(g.maxTravel, Math.hypot(s.x - g.x0, s.y - g.y0));
      if (!g.mode && g.maxTravel >= C.LOCK_PX) lock(s, out);
      if (g.mode) follow(s, out);
      return out;
    }
    if (s.type === 'cancel') {
      if (g.soft) out.push('softDropEnd');
      g = null;
      return out;
    }
    if (s.type === 'up') {
      g.maxTravel = Math.max(g.maxTravel, Math.hypot(s.x - g.x0, s.y - g.y0));
      if (!g.mode && g.maxTravel >= C.LOCK_PX) lock(s, out);
      if (g.mode) follow(s, out);
      if (!g.mode) {
        if (g.maxTravel < C.TAP_PX && s.t - g.t0 < C.TAP_MS) out.push('rotate');
      } else if (g.mode === 'down') {
        if (g.soft) out.push('softDropEnd');
        else if (g.tCross !== null) {
          if (s.t - g.tCross <= C.HOLD_MS) out.push('hardDrop');
          else out.push('softDropStart', 'softDropEnd'); // lifted late, between two ticks
        }
      } else if (g.mode === 'up') {
        if (g.maxUp >= C.UNDO_PX && s.t - g.t0 <= C.UNDO_MS) out.push('undo');
      }
      g = null;
    }
    return out;
  }

  /** Call every frame: turns "still down after crossing the threshold" into a soft drop. */
  function tick(t) {
    const out = [];
    if (g && g.mode === 'down' && !g.soft && g.tCross !== null && t - g.tCross > C.HOLD_MS) {
      g.soft = true;
      out.push('softDropStart');
    }
    return out;
  }

  return { handle, tick, get active() { return !!g; }, get soft() { return !!g && g.soft; } };
}
