import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBoard } from '../public/src/core/board.js';
import { rankMoves, handle } from '../public/src/ai/handlers.js';
import { samePlacement } from '../public/src/ai/util.js';
import { createStore } from '../public/src/progress/store.js';
import {
  ROUND, bankPositions, drillPositions, ownPositions, buildRound, positionInput, judgeAnswer, streaks, summarize,
} from '../public/src/coach/speeddrill.js';
import { SPEED_BANK } from '../public/src/coach/speedbank.js';

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}
function makeStore(start = 1000000) {
  const clock = { t: start };
  const store = createStore({ storage: memoryStorage(), now: () => clock.t });
  return { store, p: store.path, clock };
}

// ---------- the speed drill ----------

const VIOLET = {
  board: ['......', '......', '......', '......', '......', '......', '......', '......', '.34...', '534...', '5533.4', '444222'],
  pairs: [{ axis: 4, child: 2 }, { axis: 5, child: 5 }, { axis: 2, child: 4 }],
};

test('drill verdict is the coach grading: the violet 4-chain setup at column 3 counts as right', () => {
  const board = parseBoard(VIOLET.board);
  const ranking = rankMoves({ board, pairs: VIOLET.pairs, target: 2 });
  const setup = judgeAnswer(ranking, { col: 2, rot: 0 }, VIOLET.pairs[0]);
  assert.equal(setup.ok, true, `grade ${setup.grade}`);
  const m = ranking.moves.find((x) => x.col === 2 && x.rot === 0);
  assert.ok(m.longer >= 4, 'the same "longer chain than the cap" praise as the live coach');
  // the engine's own best is right too, and a move that throws the chain away is wrong
  assert.equal(judgeAnswer(ranking, ranking.best, VIOLET.pairs[0]).ok, true);
  assert.equal(judgeAnswer(ranking, { col: 3, rot: 1 }, VIOLET.pairs[0]).ok, false);
  assert.equal(judgeAnswer(ranking, null, VIOLET.pairs[0]).ok, false, 'time out is a miss');
  assert.equal(judgeAnswer(ranking, null, VIOLET.pairs[0]).grade, 'late');
});

test('drill verdict agrees with the live grade (analyzeMove handler) on every placement of a few positions', async () => {
  const picks = [VIOLET, positionOf(bankPositions()[0]), positionOf(bankPositions()[7]), positionOf(drillPositions()[0])];
  for (const pos of picks) {
    const board = parseBoard(pos.board);
    for (const target of [2, 4]) {
      const ranking = rankMoves({ board, pairs: pos.pairs, target });
      const some = ranking.moves.filter((_, i) => i % 5 === 0);
      for (const m of some) {
        const g = await handle('analyzeMove', {
          board, pairs: pos.pairs, col: m.col, rot: m.rot, target, index: 0,
        });
        assert.equal(g.grade, m.grade, `${m.col},${m.rot} T${target}`);
        assert.equal(m.ok, g.grade === 'excelente' || g.grade === 'bien');
      }
    }
  }
});
function positionOf(p) { return { board: p.board, pairs: p.pairs }; }

test('drill: every placement of the same-colour pair is judged once, whichever way it was turned', () => {
  const board = parseBoard(VIOLET.board);
  const pairs = [{ axis: 5, child: 5 }, VIOLET.pairs[0], VIOLET.pairs[2]];
  const ranking = rankMoves({ board, pairs, target: 2 });
  assert.equal(ranking.moves.length < 22, true, 'a same-colour pair has fewer distinct placements');
  const a = judgeAnswer(ranking, { col: 2, rot: 0 }, pairs[0]);
  const b = judgeAnswer(ranking, { col: 2, rot: 2 }, pairs[0]);
  assert.deepEqual([a.ok, a.grade], [b.ok, b.grade], 'the piece turned over is the same placement');
});

test('drill bank: well-formed fixed positions with something to get wrong', () => {
  assert.ok(SPEED_BANK.length >= 40);
  const ids = new Set();
  for (const pos of [...bankPositions(), ...drillPositions()]) {
    assert.equal(pos.board.length, 12, pos.id);
    assert.ok(pos.board.every((r) => r.length === 6));
    assert.equal(pos.pairs.length, 3);
    assert.ok(!ids.has(pos.id), `unique ${pos.id}`);
    ids.add(pos.id);
    const input = positionInput(pos);
    assert.equal(input.board[2 + 11 * 6], 0, 'a live position: the death cell is free');
  }
  // sample of the bank: at least one fine placement and at least one wrong one
  for (const pos of bankPositions().filter((_, i) => i % 12 === 0)) {
    const r = rankMoves({ ...positionInput(pos), target: 3 });
    assert.ok(r.moves.some((m) => m.ok), pos.id);
    assert.ok(r.moves.some((m) => !m.ok), pos.id);
  }
});

test('drill rounds: his own missed positions first, no repeats, reproducible from the seed, recent ones last', () => {
  const game = (id) => ({
    id,
    moves: Array.from({ length: 12 }, (_, i) => ({
      board: parseBoard(VIOLET.board), pairs: VIOLET.pairs, col: 0, rot: 0, chain: 0, index: i,
    })),
    analysis: Array.from({ length: 12 }, (_, i) => ({ grade: i === 6 ? 'error' : i === 8 ? 'imprecision' : 'bien', loss: i === 6 ? 80 : 30, bestChain: 0 })),
  });
  const own = ownPositions([game('g2'), game('g1')]);
  assert.deepEqual(own.map((o) => o.id), ['own:g2:6', 'own:g1:6', 'own:g2:8', 'own:g1:8']);
  assert.ok(own.every((o) => o.own && o.board.length === 12 && o.pairs.length === 3));
  assert.deepEqual(ownPositions([{ id: 'x', moves: [], analysis: null }]), [], 'no analysis, nothing to take');
  const round = buildRound({ own, seed: 5 });
  assert.equal(round.length, ROUND.count);
  assert.equal(new Set(round.map((r) => r.id)).size, ROUND.count);
  assert.equal(round.filter((r) => r.own).length, 4, 'at most four of his own');
  assert.deepEqual(buildRound({ own, seed: 5 }).map((r) => r.id), round.map((r) => r.id), 'same seed, same round');
  assert.notDeepEqual(buildRound({ own, seed: 6 }).map((r) => r.id), round.map((r) => r.id));
  const none = buildRound({ seed: 9 });
  assert.equal(none.length, ROUND.count);
  assert.ok(none.every((r) => !r.own));
  const last = new Set(none.map((r) => r.id));
  const again = buildRound({ seed: 10, recent: [...last] });
  assert.equal(again.filter((r) => last.has(r.id)).length, 0, 'what he just saw is left for later');
});

test('drill score: streak, dots, and the best streak is a max (merge-safe across devices)', () => {
  assert.deepEqual(streaks([true, true, false, true, true, true, false, true]), { best: 3, run: 1 });
  const s = summarize([true, false, true, true]);
  assert.deepEqual(s, { score: 3, of: 4, streak: 2, dots: ['ok', 'miss', 'ok', 'ok'] });
  const A = makeStore(7000000);
  const B = makeStore(7000500);
  A.p.raise('dondeBest', 5);
  B.p.raise('dondeBest', 7);
  A.p.upsert('speedRounds', { id: 'r1', score: 5, of: 8, streak: 5 });
  B.p.upsert('speedRounds', { id: 'r2', score: 7, of: 8, streak: 7 });
  A.store.mergeRemote(B.store.doc());
  B.store.mergeRemote(A.store.doc());
  for (const x of [A, B]) {
    assert.equal(x.p.max('dondeBest'), 7);
    assert.deepEqual(x.p.log('speedRounds').map((e) => e.id).sort(), ['r1', 'r2']);
  }
  assert.equal(A.p.raise('dondeBest', 3), false, 'a worse round never lowers the best');
});

test('the AI worker answers rankMoves for the drill', async () => {
  const board = parseBoard(VIOLET.board);
  const r = await handle('rankMoves', { board, pairs: VIOLET.pairs, target: 2, token: 9 });
  assert.equal(r.token, 9);
  assert.ok(r.moves.length >= 11);
  const g = await handle('analyzeMove', {
    board, pairs: VIOLET.pairs, col: r.best.col, rot: r.best.rot, target: 2,
  });
  assert.ok(samePlacement(VIOLET.pairs[0], r.best, g.best), 'rankMoves and the live grade agree on the best move');
});
