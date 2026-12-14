import test from 'node:test';
import assert from 'node:assert/strict';
import { splitStones } from '../public/src/ui/pending.js';

test('pending indicator units: 1 small, 6 big, 30 rock, 180 mountain', () => {
  const sum = (n) => splitStones(n).reduce((a, u) => a + u.value, 0);
  assert.deepEqual(splitStones(14).map((u) => u.value), [6, 6, 1, 1]);
  assert.deepEqual(splitStones(30).map((u) => u.kind), ['rock']);
  assert.deepEqual(splitStones(0), []);
  assert.deepEqual(splitStones(215).map((u) => u.kind), ['mountain', 'rock', 'small', 'small', 'small', 'small', 'small']);
  for (const n of [1, 5, 6, 29, 31, 97, 180, 400]) assert.equal(sum(n), n);
});
