// T29a: smooth motion is drawing-only. Frames are cached, reduced motion drops the travel, particles are deterministic and bounded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, createFixedSequence } from '../public/src/core/index.js';
import { buildFrames, frameView } from '../public/src/ui/anim.js';
import { Fx } from '../public/src/ui/fx.js';

const lockOne = () => {
  const g = createGame({ seed: 4, sequence: createFixedSequence([{ axis: 2, child: 3 }]) });
  g.placeAt(5, 2);
  return { g, r: g.lock() };
};

test('anim: the drop frame carries its own piece and starts where the glide left it', () => {
  const { r } = lockOne();
  const frames = buildFrames(r, false, 0.4);
  const drop = frames.find((f) => f.type === 'drop');
  assert.ok(drop);
  assert.ok(Math.abs(drop.from - (r.pieceFrom.y - 0.4)) < 1e-9);
  assert.notEqual(drop.piece, r.pieceFrom);
});

test('anim: reduced motion has no drop or fall frames', () => {
  const { r } = lockOne();
  const frames = buildFrames(r, true);
  assert.equal(frames.filter((f) => f.type === 'drop' || f.type === 'fall').length, 0);
});

test('anim: frameView reuses the same objects frame after frame', () => {
  const { r } = lockOne();
  const frames = buildFrames(r, false);
  const anim = { r, frames, i: 0, t: 10 };
  const view = {};
  const a = frameView(anim, 1, view).piece;
  anim.t = 60;
  const b = frameView(anim, 1, view).piece;
  assert.equal(a, b);
  assert.ok(b.y <= r.pieceFrom.y && b.y >= r.pieceTo.y);
});

test('anim: drawing a result never changes the game state or its log', () => {
  const { g, r } = lockOne();
  const before = JSON.stringify([g.board, g.moveLog, g.score]);
  const frames = buildFrames(r, false, 0.5);
  const view = {};
  frames.forEach((_, i) => {
    for (const t of [0, 50, 500]) frameView({ r, frames, i, t }, 1, view);
  });
  assert.equal(JSON.stringify([g.board, g.moveLog, g.score]), before);
});

test('fx: bursts are deterministic, bounded by the pool and expire', () => {
  const run = () => {
    const fx = new Fx(8);
    fx.burst(10, 10, 1, 40, 0, 20); // asks for more than the pool holds
    assert.equal(fx.alive, 8);
    fx.update(100);
    return Array.from(fx.x).join(',');
  };
  assert.equal(run(), run());
  const fx = new Fx(8);
  fx.burst(0, 0, 1, 40, 50, 3);
  fx.update(10);
  assert.equal(fx.alive, 3); // still waiting for its delay
  for (let i = 0; i < 100; i++) fx.update(20);
  assert.equal(fx.alive, 0);
  fx.burst(0, 0, 1, 40);
  fx.clear();
  assert.equal(fx.alive, 0);
});
