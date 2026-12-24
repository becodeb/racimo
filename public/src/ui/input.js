// Keyboard (with DAS auto-repeat) and controller-like pointer gestures on the whole game screen.
// The controller passes `actions`; `canAct()` says whether gameplay input is accepted.
// Gesture recognition itself lives in gestures.js (pure); this file only binds it to the DOM
// and turns "soft drop held" into repeated steps.

import { createRecognizer } from './gestures.js';
import { createFloorHold } from './floorhold.js';

const DAS = 150; // ms before auto-repeat starts
const ARR = 33; // ms between repeats for left/right
const SOFT = 40; // ms between soft drop steps (keyboard)
const SOFT_HELD = 35; // ms per row while a finger holds the soft drop
// Where a press must not start a gesture: the controls keep their own taps.
const OWN_TAPS = 'button, a, input, textarea, select, summary, .topbar, .tools, .frame-bar, .overlay, [data-nogesture]';

export function attachInput({ surface, actions, canAct, inPlay = canAct, onUse = () => {} }) {
  const held = new Map(); // key -> {next}

  const KEYMAP = {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down',
    ArrowUp: 'rotR', ' ': 'drop', Spacebar: 'drop',
    z: 'rotL', Z: 'rotL', x: 'rotR', X: 'rotR',
    Backspace: 'undo', u: 'undo', U: 'undo', p: 'pause', P: 'pause', Escape: 'pause',
    h: 'hint', H: 'hint', v: 'vision', V: 'vision',
  };

  function fire(name) {
    switch (name) {
      case 'left': return actions.move(-1);
      case 'right': return actions.move(1);
      case 'down': return actions.softStep();
      case 'drop': return actions.hardDrop();
      case 'rotL': return actions.rotate(-1);
      case 'rotR': return actions.rotate(1);
      case 'undo': return actions.undo();
      case 'pause': return actions.pause();
      case 'hint': return actions.hint();
      case 'vision': return actions.vision();
      default: return undefined;
    }
  }

  function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const name = KEYMAP[e.key];
    if (!name) return;
    // Space on a focused button presses it in menus; during play it is the drop, so the button lets go of focus.
    if (e.key === ' ' && (tag === 'BUTTON' || tag === 'SUMMARY')) {
      if (!inPlay()) return;
      e.target.blur();
    }
    e.preventDefault();
    if (e.repeat) return;
    onUse(name);
    if (name !== 'pause' && name !== 'undo' && !canAct()) {
      if (name === 'drop' || name === 'rotL' || name === 'rotR') return;
    }
    if (name === 'left' || name === 'right' || name === 'down') {
      if (held.has(e.key)) return;
      // The last side pressed wins: holding both arrows never makes the piece jitter.
      if (name !== 'down') for (const [k, h] of held) if (h.name === 'left' || h.name === 'right') held.delete(k);
      const h = { name, wait: name === 'down' ? SOFT * 2.5 : DAS, floor: createFloorHold() };
      held.set(e.key, h);
      if (canAct()) step(h, 0);
      return;
    }
    fire(name);
  }

  /** One repeat of a held key. Down is a soft-drop row; resting on the floor for the lock delay places the piece. */
  function step(h, ms) {
    if (h.name !== 'down') { fire(h.name); return; }
    if (h.floor.step(fire('down'), ms)) actions.hardDrop();
  }

  function onKeyUp(e) {
    held.delete(e.key);
  }

  // A mouse click leaves the button focused, so a later Space would press it again: let go of focus right away.
  // Keyboard presses (detail 0) keep focus, so tabbing through menus still works.
  window.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('button');
    if (b && e.detail > 0) b.blur();
  });
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', () => held.clear());

  /** Called every frame by the controller. */
  function update(dt) {
    for (const a of rec.tick(performance.now())) apply(a);
    if (soft) stepSoft(dt);
    if (!canAct()) {
      for (const h of held.values()) h.floor.reset(); // a lock animation or a sheet restarts the count
      return;
    }
    for (const h of held.values()) {
      h.wait -= dt;
      const every = h.name === 'down' ? SOFT : ARR;
      let guard = 0;
      while (h.wait <= 0 && guard++ < 6) {
        step(h, every);
        h.wait += every;
      }
    }
  }

  // ----- pointer gestures on the whole screen -----
  const rec = createRecognizer();
  let soft = null; // {acc, floor} while a finger holds the soft drop

  function stepSoft(dt) {
    if (!canAct()) { soft.floor.reset(); return; }
    soft.acc += dt;
    let guard = 0;
    while (soft.acc >= SOFT_HELD && guard++ < 6) {
      soft.acc -= SOFT_HELD;
      if (soft.floor.step(actions.softStep(), SOFT_HELD)) { // holding down at the floor places the piece, like a controller
        actions.hardDrop();
        break;
      }
    }
  }

  function apply(name) {
    onUse(name);
    switch (name) {
      case 'left': return actions.move(-1);
      case 'right': return actions.move(1);
      case 'rotate': return actions.rotate(1);
      case 'hardDrop': return actions.hardDrop();
      case 'undo': return actions.undo();
      case 'softDropStart': soft = { acc: SOFT_HELD, floor: createFloorHold() }; return undefined;
      case 'softDropEnd': soft = null; return undefined;
      default: return undefined;
    }
  }

  function sample(type, e) {
    for (const a of rec.handle({ type, x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId })) apply(a);
  }

  let pid = null;
  surface.addEventListener('pointerdown', (e) => {
    if (pid !== null) return; // one finger at a time
    // On a computer the keyboard plays; a mouse click on the board (to focus the page) must not rotate or move.
    if (e.pointerType === 'mouse') return;
    if (e.target.closest && e.target.closest(OWN_TAPS)) return;
    pid = e.pointerId;
    e.preventDefault();
    try { surface.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    sample('down', e);
  });
  surface.addEventListener('pointermove', (e) => { if (e.pointerId === pid) sample('move', e); });
  const end = (type) => (e) => {
    if (e.pointerId !== pid) return;
    pid = null;
    sample(type, e);
  };
  surface.addEventListener('pointerup', end('up'));
  surface.addEventListener('pointercancel', end('cancel'));
  surface.addEventListener('contextmenu', (e) => e.preventDefault());
  // A stuck finger (tab switch, system gesture) must not leave the soft drop running.
  const reset = () => { for (const a of rec.handle({ type: 'cancel', x: 0, y: 0, t: performance.now(), id: pid ?? 0 })) apply(a); pid = null; soft = null; };
  window.addEventListener('blur', reset);
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
  // iOS ignores touch-action in some cases: block scrolling and gesture zoom on the play area
  // (never on the buttons, whose taps would be swallowed).
  for (const ev of ['touchstart', 'touchmove']) {
    surface.addEventListener(ev, (e) => { if (!(e.target.closest && e.target.closest(OWN_TAPS))) e.preventDefault(); }, { passive: false });
  }
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  return { update, fire };
}
