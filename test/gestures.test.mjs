import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecognizer } from '../public/src/ui/gestures.js';

/** Run a finger path through a fresh recognizer. steps: [dt, x, y]; the first is the touch-down. */
function play(steps, { ticks = 0, id = 0 } = {}) {
  const r = createRecognizer();
  const out = [];
  let t = 0;
  steps.forEach(([dt, x, y], i) => {
    const t0 = t;
    t += dt;
    // frame ticks between samples, like the app loop
    if (ticks && i > 0) for (let k = t0 + ticks; k < t; k += ticks) out.push(...r.tick(k));
    const type = i === 0 ? 'down' : i === steps.length - 1 ? 'up' : 'move';
    out.push(...r.handle({ type, x, y, t, id }));
    if (ticks && type !== 'up') out.push(...r.tick(t));
  });
  return out;
}

const count = (arr, v) => arr.filter((a) => a === v).length;

test('a short flick left moves exactly one column', () => {
  const out = play([[0, 200, 400], [16, 190, 401], [16, 175, 402], [16, 160, 402], [16, 160, 402]]);
  assert.deepEqual(out, ['left']);
});

test('a short flick right moves exactly one column', () => {
  assert.deepEqual(play([[0, 100, 400], [20, 115, 400], [20, 135, 401], [10, 140, 401]]), ['right']);
});

test('a long drag keeps stepping like a held d-pad: 100 px right = 3 columns', () => {
  const steps = [[0, 50, 500]];
  for (let x = 55; x <= 150; x += 5) steps.push([16, x, 500]);
  const out = play(steps);
  assert.deepEqual(out, ['right', 'right', 'right']);
});

test('one big jump of 100 px counts the same as the slow drag', () => {
  assert.deepEqual(play([[0, 50, 500], [30, 150, 500], [10, 150, 500]]), ['right', 'right', 'right']);
});

test('dragging back reverses the direction', () => {
  const out = play([[0, 200, 400], [16, 220, 400], [16, 260, 400], [16, 220, 400], [16, 180, 400], [16, 180, 400]]);
  assert.deepEqual(out, ['right', 'right', 'left']);
});

test('a gesture that starts horizontal never drops, however far it later goes down', () => {
  const out = play([[0, 100, 100], [16, 120, 104], [16, 130, 200], [16, 135, 400], [300, 135, 450]], { ticks: 16 });
  assert.equal(count(out, 'hardDrop'), 0);
  assert.equal(count(out, 'softDropStart'), 0);
  assert.deepEqual(out.filter((a) => a !== 'right'), []);
});

test('a gesture that starts vertical never moves sideways', () => {
  const out = play([[0, 100, 100], [16, 102, 120], [16, 160, 160], [16, 260, 170], [16, 260, 170]]);
  assert.deepEqual(out, ['hardDrop']);
});

test('a tap rotates once', () => {
  assert.deepEqual(play([[0, 50, 50], [90, 52, 51]]), ['rotate']);
});

test('a flick down is a hard drop and nothing else', () => {
  const out = play([[0, 200, 200], [16, 201, 220], [16, 203, 245], [16, 203, 280], [30, 203, 290]], { ticks: 16 });
  assert.deepEqual(out, ['hardDrop']);
});

test('down and hold: soft drop starts, ends on lift, never a hard drop', () => {
  const out = play([[0, 200, 200], [16, 200, 230], [16, 200, 250], [400, 200, 252], [400, 200, 252]], { ticks: 16 });
  assert.deepEqual(out, ['softDropStart', 'softDropEnd']);
});

test('a late lift between two ticks still ends as a soft drop, not a hard drop', () => {
  const out = play([[0, 200, 200], [16, 200, 240], [500, 200, 245]]);
  assert.deepEqual(out, ['softDropStart', 'softDropEnd']);
});

test('swiping down slowly and lifting before the threshold does nothing', () => {
  assert.deepEqual(play([[0, 200, 200], [100, 200, 215], [100, 200, 225], [100, 200, 225]], { ticks: 16 }), []);
});

test('a quick swipe up is undo', () => {
  assert.deepEqual(play([[0, 200, 400], [16, 200, 380], [16, 200, 350], [20, 200, 340]]), ['undo']);
});

test('a slow, lazy upward drag is not an undo', () => {
  assert.deepEqual(play([[0, 200, 400], [300, 200, 380], [500, 200, 350]]), []);
});

test('holding still with a little jitter is not a tap once 250 ms have passed', () => {
  assert.deepEqual(play([[0, 100, 100], [100, 102, 101], [100, 101, 103], [100, 103, 102]], { ticks: 16 }), []);
});

test('jitter below the lock distance never turns into a move', () => {
  assert.deepEqual(play([[0, 100, 100], [20, 106, 104], [20, 94, 98], [20, 100, 100]]), ['rotate']);
});

test('a second pointer is ignored, and it cannot end or steer the first', () => {
  const r = createRecognizer();
  const out = [];
  out.push(...r.handle({ type: 'down', x: 100, y: 100, t: 0, id: 1 }));
  out.push(...r.handle({ type: 'down', x: 300, y: 300, t: 10, id: 2 }));
  out.push(...r.handle({ type: 'move', x: 400, y: 300, t: 20, id: 2 }));
  out.push(...r.handle({ type: 'up', x: 400, y: 300, t: 30, id: 2 }));
  assert.deepEqual(out, []);
  out.push(...r.handle({ type: 'up', x: 101, y: 100, t: 80, id: 1 }));
  assert.deepEqual(out, ['rotate']);
  assert.equal(r.active, false);
});

test('cancel during a soft drop ends it; cancel otherwise is silent', () => {
  const r = createRecognizer();
  r.handle({ type: 'down', x: 0, y: 0, t: 0 });
  r.handle({ type: 'move', x: 0, y: 50, t: 20 });
  assert.deepEqual(r.tick(400), ['softDropStart']);
  assert.deepEqual(r.handle({ type: 'cancel', x: 0, y: 50, t: 410 }), ['softDropEnd']);
  r.handle({ type: 'down', x: 0, y: 0, t: 500 });
  assert.deepEqual(r.handle({ type: 'cancel', x: 0, y: 0, t: 510 }), []);
});

test('a new gesture works after the previous one ended', () => {
  const r = createRecognizer();
  const run = (t0) => [
    ...r.handle({ type: 'down', x: 10, y: 10, t: t0 }),
    ...r.handle({ type: 'up', x: 10, y: 10, t: t0 + 50 }),
  ];
  assert.deepEqual(run(0), ['rotate']);
  assert.deepEqual(run(100), ['rotate']);
});
