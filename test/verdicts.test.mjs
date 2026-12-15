import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBoard } from '../public/src/core/board.js';
import { handle } from '../public/src/ai/handlers.js';
import { judgeAnswer, needsGrade } from '../public/src/coach/speeddrill.js';
import { keyFound } from '../public/src/path/keymoment.js';
import { alternativeFrame, isGood } from '../public/src/coach/howplayed.js';

// The "violet" position: splitting the pair builds a chain of 4, which the capped coach used to call a mistake.
const ROWS = ['......', '......', '......', '......', '......', '......', '......', '......', '.34...', '534...', '5533.4', '444222'];
const PAIRS = [{ axis: 4, child: 2 }, { axis: 5, child: 5 }, { axis: 2, child: 4 }];
const board = parseBoard(ROWS);
const mine = { col: 2, rot: 0 };

for (const target of [0, 2, 3]) {
  test(`violet col 2 rot 0 grades good at any level cap (T=${target})`, async () => {
    const r = await handle('analyzeMove', { board, pairs: PAIRS, ...mine, target });
    assert.ok(isGood(r.grade), r.grade);
  });
}

test('a recap or key-moment answer that is not the coach\'s move is found when it grades good', async () => {
  const r = await handle('analyzeMove', { board, pairs: PAIRS, ...mine });
  assert.equal(keyFound({ chain: 0, target: 2, isBest: false }), false);
  assert.equal(keyFound({ chain: 0, target: 2, isBest: false, grade: r.grade }), true);
  assert.equal(keyFound({ chain: 0, target: 2, isBest: false, grade: 'error' }), false);
});

test('the speed drill never marks a good placement wrong', async () => {
  const pos = { pairs: PAIRS, answers: [{ col: 4, rot: 0 }] };
  assert.equal(needsGrade(pos, mine), true);
  assert.equal(needsGrade(pos, { col: 4, rot: 0 }), false);
  assert.equal(judgeAnswer(pos, mine).ok, false); // without the grading it is outside the list
  const graded = await handle('analyzeMove', { board, pairs: PAIRS, ...mine });
  assert.deepEqual(judgeAnswer(pos, mine, graded), { ok: true, grade: 'also' });
  assert.equal(judgeAnswer(pos, mine, { grade: 'error' }).ok, false);
  assert.equal(judgeAnswer(pos, null, graded).ok, false); // a timeout is never right
});

test('"la otra" frame ghosts both placements on the position as it was', () => {
  const f = alternativeFrame({ board, pairs: PAIRS, mine, best: { col: 4, rot: 0 } });
  assert.equal(f.board, board);
  assert.equal(f.marks.length, 2);
  assert.deepEqual(f.tags.map((t) => t.text), ['vos', 'la otra']);
});
