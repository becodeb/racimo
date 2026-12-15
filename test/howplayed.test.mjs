import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/src/core/game.js';
import { legalPlacements } from '../public/src/core/index.js';
import { handle } from '../public/src/ai/handlers.js';
import {
  scoreOf, compareScore, momentsOf, momentFrames, walk, MOMENTS_MAX,
} from '../public/src/coach/howplayed.js';
import { createStore } from '../public/src/progress/store.js';

const a = (grade, extra = {}) => ({ grade, loss: 0, bestChain: 0, best: { col: 0, rot: 0 }, ...extra });

test('score: excelente and bien are good moves, out of all the analysed ones', () => {
  assert.deepEqual(scoreOf([a('excelente'), a('bien'), a('imprecision'), a('error'), null]), { good: 2, total: 4 });
  assert.deepEqual(scoreOf(null), { good: 0, total: 0 });
});

test('compare with the last game by share, so games of different length compare; under 3 points is the same', () => {
  assert.equal(compareScore(null, { good: 5, total: 10 }), null);
  assert.deepEqual(compareScore({ good: 14, total: 20 }, { good: 8, total: 10 }), { dir: 'up', delta: 10 });
  assert.deepEqual(compareScore({ good: 16, total: 20 }, { good: 12, total: 20 }), { dir: 'down', delta: -20 });
  assert.equal(compareScore({ good: 10, total: 20 }, { good: 10, total: 20 }).dir, 'same');
});

test('key moments: the biggest losses and the missed chains, at most 3, in game order', () => {
  const moves = Array.from({ length: 8 }, () => ({ chain: 0 }));
  const analysis = [
    a('excelente'), a('error', { loss: 50 }), a('imprecision', { loss: 20 }), a('bien'),
    a('error', { loss: 90 }), a('bien', { bestChain: 3 }), a('imprecision', { loss: 10 }), a('imprecision', { loss: 30 }),
  ];
  const m = momentsOf(moves, analysis);
  assert.equal(m.length, MOMENTS_MAX);
  assert.deepEqual(m.map((x) => x.index), [1, 4, 7], 'the three biggest losses (50, 90, 30), in game order');
  assert.ok(m.every((x, i, l) => i === 0 || l[i - 1].index < x.index));
});

test('a longer chain set up is never a key moment; a chain left unfired is', () => {
  const moves = [{ chain: 0 }, { chain: 0 }];
  const m = momentsOf(moves, [a('bien', { bestChain: 4, longer: 4 }), a('bien', { bestChain: 4, loss: 12 })]);
  assert.deepEqual(m.map((x) => [x.index, x.kind]), [[1, 'chain']]);
  assert.deepEqual(momentsOf([{ chain: 0 }], [a('excelente')]), []);
});

test('the frames of a moment: both pieces ghosted with their tags, then the steps of the better move', async () => {
  const g = new Game({ seed: 11, numColors: 4, speed: 'slow' });
  const pl = legalPlacements(g.board, g.pair);
  const board = g.board.slice();
  const pairs = [g.pair, ...g.nextPairs(2)];
  const hint = await handle('hint', { board, pairs });
  const frames = momentFrames({ board, pairs, col: pl[0].col, rot: pl[0].rot }, hint.best, hint.plan, '');
  assert.equal(frames[0].marks.length, 2);
  assert.deepEqual(frames[0].tags.map((t) => t.text), ['vos', 'mejor acá']);
  const all = walk([frames, frames]);
  assert.match(all[0].caption, /^1 de 2/);
  assert.match(all[frames.length].caption, /^2 de 2/);
});

test('the score of each game is kept in progress, merge-safe: the same game id from two devices is one entry', () => {
  const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const one = createStore({ storage: mem() });
  const two = createStore({ storage: mem() });
  one.path.upsert('played', { id: 'g1', rung: '1.2', good: 12, total: 20 });
  two.path.upsert('played', { id: 'g1', rung: '1.2', good: 12, total: 20 });
  two.path.upsert('played', { id: 'g2', rung: '1.2', good: 15, total: 20 });
  one.mergeRemote(two.doc());
  assert.deepEqual(one.path.log('played').map((e) => e.id).sort(), ['g1', 'g2']);
  two.mergeRemote(one.doc());
  assert.equal(two.path.log('played').length, 2);
});
