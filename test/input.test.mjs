import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/src/core/game.js';
import { createFloorHold, FLOOR_LOCK } from '../public/src/ui/floorhold.js';

test('a piece in the air is not resting; once it reaches the floor it is, in every speed', () => {
  for (const speed of ['zen', 'slow', 'normal']) {
    const g = new Game({ seed: 3, speed });
    assert.equal(g.resting, false);
    let guard = 0;
    while (!g.resting && guard++ < 40) g.softDrop();
    assert.equal(g.resting, true, speed);
  }
});

test('zen soft drop alone never places the piece: only the floor timer does', () => {
  const g = new Game({ seed: 3, speed: 'zen' });
  let guard = 0;
  while (!g.resting && guard++ < 40) g.softDrop();
  assert.deepEqual(g.softDrop(), { moved: false, result: null });
  assert.equal(g.pieces, 0);
});

test('floor hold counts only resting steps and fires once at the lock delay', () => {
  const f = createFloorHold();
  assert.equal(f.step('moved', 40), false);
  for (let ms = 40; ms < FLOOR_LOCK; ms += 40) assert.equal(f.step('floor', 40), false, `${ms} ms`);
  assert.equal(f.step('floor', 40), true); // 520
  assert.equal(f.step('floor', 40), false); // starts over
});

test('moving again (or input going off) restarts the floor count', () => {
  const f = createFloorHold();
  for (let i = 0; i < 10; i++) f.step('floor', 40);
  f.step('moved', 40);
  assert.equal(f.rested, 0);
  for (let i = 0; i < 10; i++) f.step('floor', 40);
  f.step('idle', 40);
  assert.equal(f.rested, 0);
});

// ---- the DOM binding: fake window and surface, real actions on a real game ----

function fakeEnv() {
  const win = new EventTarget();
  const doc = new EventTarget();
  doc.hidden = false;
  globalThis.window = win;
  globalThis.document = doc;
  const surface = new EventTarget();
  const key = (type, k) => win.dispatchEvent(Object.assign(new Event(type), { key: k, repeat: false }));
  return { surface, key };
}

async function bind(speed) {
  const { attachInput } = await import('../public/src/ui/input.js');
  const env = fakeEnv();
  const game = new Game({ seed: 3, speed });
  let busy = false;
  const placed = [];
  const actions = {
    move: () => {}, rotate: () => {}, undo: () => {}, pause: () => {}, hint: () => {}, vision: () => {},
    softStep: () => {
      if (busy) return 'idle';
      if (game.resting) return 'floor';
      game.softDrop();
      return 'moved';
    },
    hardDrop: () => { placed.push(game.pieces); game.hardDrop(); },
  };
  const input = attachInput({ surface: env.surface, actions, canAct: () => !busy });
  const run = (ms) => { for (let t = 0; t < ms; t += 16) input.update(16); };
  return { game, env, run, placed, setBusy: (v) => { busy = v; } };
}

for (const speed of ['zen', 'slow', 'normal']) {
  test(`${speed}: holding ArrowDown on the floor places the piece after the lock delay`, async () => {
    const t = await bind(speed);
    t.env.key('keydown', 'ArrowDown');
    t.run(1500); // reaches the floor, then rests
    t.env.key('keyup', 'ArrowDown');
    assert.ok(t.game.pieces >= 1, 'a piece was placed');
    assert.equal(t.placed[0], 0);
  });

  test(`${speed}: a fresh ArrowDown press on the floor also places it after the delay, but a quick tap does not`, async () => {
    const t = await bind(speed);
    while (!t.game.resting) t.game.softDrop();
    t.env.key('keydown', 'ArrowDown');
    t.run(200);
    t.env.key('keyup', 'ArrowDown');
    assert.equal(t.game.pieces, 0, 'a tap does not place');
    t.env.key('keydown', 'ArrowDown');
    t.run(FLOOR_LOCK + 100);
    t.env.key('keyup', 'ArrowDown');
    assert.equal(t.game.pieces, 1);
  });
}

test('a lock animation or sheet (input off) restarts the count', async () => {
  const t = await bind('zen');
  while (!t.game.resting) t.game.softDrop();
  t.env.key('keydown', 'ArrowDown');
  t.run(400);
  t.setBusy(true);
  t.run(300);
  t.setBusy(false);
  t.run(200);
  assert.equal(t.game.pieces, 0);
  t.env.key('keyup', 'ArrowDown');
});

// ---- desktop: focus, mouse clicks and both arrows held ----

async function bindDesktop({ inPlay = true } = {}) {
  const { attachInput } = await import('../public/src/ui/input.js');
  const env = fakeEnv();
  const calls = [];
  const actions = {
    move: (d) => calls.push(d < 0 ? 'left' : 'right'), softStep: () => 'moved', hardDrop: () => calls.push('drop'),
    rotate: () => calls.push('rot'), undo() {}, pause() {}, hint() {}, vision() {},
  };
  const input = attachInput({ surface: env.surface, actions, canAct: () => true, inPlay: () => inPlay });
  return { env, calls, input };
}

test('Space on a focused button drops the piece during play and lets go of the button', async () => {
  const { calls } = await bindDesktop();
  let blurred = false;
  const btn = { tagName: 'BUTTON', blur() { blurred = true; } };
  const ev = Object.assign(new Event('keydown', { cancelable: true }), { key: ' ', repeat: false });
  Object.defineProperty(ev, 'target', { value: btn });
  window.dispatchEvent(ev);
  assert.deepEqual(calls, ['drop']);
  assert.equal(blurred, true);
  assert.equal(ev.defaultPrevented, true);
});

test('Space on a focused button outside play still presses the button', async () => {
  const { calls } = await bindDesktop({ inPlay: false });
  const ev = Object.assign(new Event('keydown', { cancelable: true }), { key: ' ', repeat: false });
  Object.defineProperty(ev, 'target', { value: { tagName: 'BUTTON', blur() {} } });
  window.dispatchEvent(ev);
  assert.deepEqual(calls, []);
  assert.equal(ev.defaultPrevented, false);
});

test('a mouse click on the board does not rotate the piece', async () => {
  const { env, calls, input } = await bindDesktop();
  const down = Object.assign(new Event('pointerdown', { cancelable: true }), { pointerType: 'mouse', button: 0, pointerId: 1, clientX: 100, clientY: 100 });
  Object.defineProperty(down, 'target', { value: {} });
  env.surface.dispatchEvent(down);
  env.surface.dispatchEvent(Object.assign(new Event('pointerup'), { pointerType: 'mouse', pointerId: 1, clientX: 100, clientY: 100 }));
  input.update(300);
  assert.equal(calls.includes('rot'), false);
});

test('holding both arrows: the last one pressed wins, no jitter', async () => {
  const { env, calls, input } = await bindDesktop();
  env.key('keydown', 'ArrowLeft');
  env.key('keydown', 'ArrowRight');
  calls.length = 0;
  input.update(400);
  assert.ok(calls.length > 0);
  assert.ok(calls.every((c) => c === 'right'), calls.join(','));
});

test('a mouse click on a button lets go of its focus; a keyboard press keeps it', async () => {
  await bindDesktop();
  let blurred = 0;
  const btn = { blur() { blurred++; } };
  const target = { closest: () => btn };
  const click = (detail) => { const ev = Object.assign(new Event('click'), { detail }); Object.defineProperty(ev, 'target', { value: target }); window.dispatchEvent(ev); };
  click(1);
  assert.equal(blurred, 1);
  click(0);
  assert.equal(blurred, 1);
});
