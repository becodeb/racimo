// Keyboard (with DAS auto-repeat), pointer/touch gestures on the board and the button bar.
// The controller passes `actions`; `canAct()` says whether gameplay input is accepted.

const DAS = 170; // ms before auto-repeat starts
const ARR = 48; // ms between repeats for left/right
const SOFT = 40; // ms between soft drop steps

export function attachInput({ canvas, bar, actions, canAct, getCol }) {
  const held = new Map(); // key -> {next}

  const KEYMAP = {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down',
    ArrowUp: 'drop', ' ': 'drop', Spacebar: 'drop',
    z: 'rotL', Z: 'rotL', x: 'rotR', X: 'rotR',
    Backspace: 'undo', u: 'undo', U: 'undo', p: 'pause', P: 'pause', Escape: 'pause',
    h: 'hint', H: 'hint', v: 'vision', V: 'vision',
  };

  function fire(name) {
    switch (name) {
      case 'left': return actions.move(-1);
      case 'right': return actions.move(1);
      case 'down': return actions.softDrop();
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
    // Space on a focused button should still press it.
    if (e.key === ' ' && tag === 'BUTTON') return;
    e.preventDefault();
    if (e.repeat) return;
    if (name !== 'pause' && name !== 'undo' && !canAct()) {
      if (name === 'drop' || name === 'rotL' || name === 'rotR') return;
    }
    if (name === 'left' || name === 'right' || name === 'down') {
      if (held.has(e.key)) return;
      held.set(e.key, { name, wait: name === 'down' ? SOFT * 2.5 : DAS });
      if (canAct()) fire(name);
      return;
    }
    fire(name);
  }

  function onKeyUp(e) {
    held.delete(e.key);
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', () => held.clear());

  /** Called every frame by the controller. */
  function update(dt) {
    if (!canAct()) return;
    for (const h of held.values()) {
      h.wait -= dt;
      const step = h.name === 'down' ? SOFT : ARR;
      let guard = 0;
      while (h.wait <= 0 && guard++ < 6) {
        fire(h.name);
        h.wait += step;
      }
    }
  }

  // ----- pointer gestures on the board -----
  let st = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    st = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(), dragging: false, lastCol: -1 };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!st || e.pointerId !== st.id || !canAct()) return;
    const dx = e.clientX - st.x0;
    const dy = e.clientY - st.y0;
    if (!st.dragging && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) st.dragging = true;
    if (st.dragging) {
      const col = getCol(e.clientX);
      if (col !== st.lastCol) {
        st.lastCol = col;
        actions.moveTo(col);
      }
    }
  });
  const end = (e) => {
    if (!st || e.pointerId !== st.id) return;
    const s = st;
    st = null;
    if (e.type === 'pointercancel' || !canAct()) return;
    const dx = e.clientX - s.x0;
    const dy = e.clientY - s.y0;
    const dt = performance.now() - s.t0;
    if (dy > 50 && dy > Math.abs(dx) * 1.5 && dt < 350) {
      actions.hardDrop();
    } else if (!s.dragging && Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 400) {
      const rect = canvas.getBoundingClientRect();
      actions.rotate(e.clientX < rect.left + rect.width / 2 ? -1 : 1);
    }
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // iOS ignores touch-action in some cases: block gesture zoom/scroll on the play area.
  for (const ev of ['touchstart', 'touchmove']) {
    canvas.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
  }
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  // ----- button bar -----
  bar.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (e.detail > 0) btn.blur(); // keep Space for "drop" after a mouse/touch press
    if (act === 'undo') return actions.undo();
    if (!canAct()) return undefined;
    if (act === 'rotL') return actions.rotate(-1);
    if (act === 'rotR') return actions.rotate(1);
    if (act === 'drop') return actions.hardDrop();
    return undefined;
  });

  return { update, fire };
}
