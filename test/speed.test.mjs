import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBoard } from '../public/src/core/board.js';
import { rankMoves, handle } from '../public/src/ai/handlers.js';
import { samePlacement } from '../public/src/ai/util.js';
import { createStore } from '../public/src/progress/store.js';
import {
  ROUND, bankPositions, ownPositions, buildRound, positionInput, judgeAnswer, streaks, summarize, adaptTime, allLate, practicePositions, PROMPT_OF_KIND, GOAL_LINE, kindsFor,
} from '../public/src/coach/speeddrill.js';
import { SPEED_BANK } from '../public/src/coach/speedbank.js';
import {
  solveIdea, cellCount, kindsOfStage, TARGET_OF_KIND, STAGE_OF_KIND,
} from '../public/src/coach/ideas.js';
import { missFrames, walkthrough } from '../public/src/coach/speedreview.js';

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
const bank = bankPositions();
const ofKind = (k) => bank.filter((p) => p.kind === k);
const wrongPlacement = (pos) => {
  for (let col = 0; col < 6; col++) {
    if (!judgeAnswer(pos, { col, rot: 0 }).ok) return { col, rot: 0 };
  }
  return { col: 0, rot: 0 };
};

test('ideas: every bank position has exactly the answers the solver finds, and they are one clear family', () => {
  assert.equal(bank.length, SPEED_BANK.length);
  for (const pos of bank) {
    const sol = solveIdea(parseBoard(pos.board), pos.pairs[0], pos.kind);
    assert.ok(sol, `${pos.id} ${pos.kind} is solvable`);
    assert.deepEqual(sol.answers, pos.answers, pos.id);
    assert.ok(pos.answers.length >= 1 && pos.answers.length <= 4, pos.id);
  }
});

test('ideas: sparse boards (6 to 20 bolitas), a live position, and every stage has enough of its own', () => {
  const ids = new Set();
  for (const pos of bank) {
    assert.equal(pos.board.length, 12);
    assert.ok(pos.board.every((r) => r.length === 6));
    assert.equal(pos.pairs.length, 3);
    assert.ok(pos.cells >= 6 && pos.cells <= 20, `${pos.id} has ${pos.cells} bolitas`);
    assert.ok(!ids.has(pos.id));
    ids.add(pos.id);
    assert.equal(positionInput(pos).board[2 + 11 * 6], 0, 'a live position: the death cell is free');
  }
  for (const stage of [1, 2, 3, 4, 5]) {
    const n = bank.filter((p) => kindsOfStage(stage).includes(p.kind)).length;
    assert.ok(n >= 10, `stage ${stage} has ${n} positions`);
  }
  assert.ok(ofKind('fire2').every((p) => STAGE_OF_KIND[p.kind] === 2));
});

test('ideas: a known position. Fire the ready 2-chain: only the placement that fires it is right', () => {
  const pos = ofKind('fire2')[0];
  const board = parseBoard(pos.board);
  const wrong = wrongPlacement(pos);
  assert.equal(judgeAnswer(pos, pos.answers[0]).ok, true);
  assert.equal(judgeAnswer(pos, wrong).ok, false);
  // the answer really fires exactly the chain of 2 and nothing else on the board does
  const fired = solveIdea(board, pos.pairs[0], 'fire2');
  assert.deepEqual(fired.answers, pos.answers);
  assert.equal(solveIdea(board, pos.pairs[0], 'join'), null, 'a position is about one idea');
});

test('drill verdict: right placement is right whichever way a same-colour pair is turned; time out is a miss', () => {
  const pos = bank.find((p) => p.pairs[0].axis === p.pairs[0].child) || bank[0];
  const a = pos.answers[0];
  assert.equal(judgeAnswer(pos, a).ok, true);
  if (pos.pairs[0].axis === pos.pairs[0].child && a.rot === 0) assert.equal(judgeAnswer(pos, { col: a.col, rot: 2 }).ok, true);
  assert.deepEqual(judgeAnswer(pos, null), { ok: false, grade: 'late' });
});

test('the idea is never a mistake for the coach: every answer is graded excelente or bien (consistency with gradedExplain)', () => {
  for (const pos of bank) {
    const r = rankMoves({ ...positionInput(pos), target: TARGET_OF_KIND[pos.kind] });
    for (const a of pos.answers) {
      const m = r.moves.find((x) => samePlacement(pos.pairs[0], x, a));
      assert.ok(m && m.ok, `${pos.id} ${pos.kind} answer ${a.col},${a.rot} graded ${m && m.grade}`);
    }
  }
});

test('drill verdict agrees with the live grade (analyzeMove handler) on a few placements of a few positions', async () => {
  for (const pos of [bank[0], bank[30], bank[60]]) {
    const board = parseBoard(pos.board);
    const ranking = rankMoves({ board, pairs: pos.pairs, target: 3 });
    for (const m of ranking.moves.filter((_, i) => i % 6 === 0)) {
      const g = await handle('analyzeMove', {
        board, pairs: pos.pairs, col: m.col, rot: m.rot, target: 3, index: 0,
      });
      assert.equal(g.grade, m.grade, `${m.col},${m.rot}`);
    }
  }
});

test('drill rounds: sparse first and denser later, the ideas of the stage with a review share, reproducible', () => {
  for (const stageId of [2, 3, 4, 5, 8]) {
    const round = buildRound({ seed: 5, stageId });
    assert.equal(round.length, ROUND.count);
    assert.equal(new Set(round.map((r) => r.id)).size, ROUND.count);
    assert.deepEqual(round.map((r) => r.cells), [...round.map((r) => r.cells)].sort((x, y) => x - y), 'a ramp: sparse first');
    const { own, before } = kindsFor(stageId);
    assert.ok(round.every((r) => own.includes(r.kind) || before.includes(r.kind)));
    assert.ok(round.filter((r) => own.includes(r.kind)).length >= ROUND.count / 2, 'mostly the idea of the stage');
    assert.deepEqual(buildRound({ seed: 5, stageId }).map((r) => r.id), round.map((r) => r.id), 'same seed, same round');
  }
  assert.notDeepEqual(buildRound({ seed: 6, stageId: 3 }).map((r) => r.id), buildRound({ seed: 5, stageId: 3 }).map((r) => r.id));
  const last = new Set(buildRound({ seed: 9, stageId: 3 }).map((r) => r.id));
  const again = buildRound({ seed: 10, stageId: 3, recent: [...last] });
  assert.equal(again.filter((r) => last.has(r.id)).length, 0, 'what he just saw is left for later');
});

test('drill rounds: his own misses come first, only when sparse (24 bolitas or fewer) and with a clear idea answer', () => {
  const pos = ofKind('fire2')[0];
  const board = parseBoard(pos.board);
  const wrong = wrongPlacement(pos);
  const move = (placed) => ({ board, pairs: pos.pairs, col: placed.col, rot: placed.rot, chain: 0 });
  const dense = parseBoard(['......', '......', '......', '112211', '221122', '112211', '221122', '112211', '221122', '112211', '221122', '112211']);
  assert.ok(cellCount(dense) > ROUND.ownCells);
  const games = [
    { id: 'g2', moves: [move(wrong), move(pos.answers[0]), { board: dense, pairs: pos.pairs, col: 0, rot: 0, chain: 0 }] },
    { id: 'g1', moves: [move(wrong)] },
  ];
  const own = ownPositions(games, 2);
  assert.deepEqual(own.map((o) => o.id), ['own:g2:0', 'own:g1:0'], 'only the misses, never the right move or the dense board');
  assert.ok(own.every((o) => o.own && o.answers.length >= 1 && o.cells <= ROUND.ownCells));
  assert.deepEqual(ownPositions([{ id: 'x', moves: [] }], 2), []);
  const round = buildRound({ own, seed: 5, stageId: 2 });
  assert.equal(round.filter((r) => r.own).length, 2);
  assert.equal(ownPositions(games, 4).length, 0, 'the same boards have no stage-4 idea');
});

test('drill timing: 6 s for a new player, a second back after a timeout, shorter only with right answers in a row', () => {
  assert.equal(ROUND.msStart, 6000);
  assert.equal(adaptTime(6000, []), 6000);
  assert.equal(adaptTime(6000, ['late']), 7000);
  assert.equal(adaptTime(8000, ['late', 'late']), 8000, 'capped at 8 s');
  assert.equal(adaptTime(6000, ['ok']), 6000, 'one right answer is not a streak');
  assert.equal(adaptTime(6000, ['ok', 'ok']), 5750);
  assert.equal(adaptTime(6000, ['miss', 'ok']), 6000, 'a wrong one before it breaks the streak');
  assert.equal(adaptTime(6000, ['ok', 'ok', 'miss']), 6000, 'a wrong answer never shrinks it');
  assert.equal(adaptTime(2500, ['ok', 'ok', 'also']), 2500, 'never below the floor');
  let ms = ROUND.msStart;
  const seen = [];
  for (const o of ['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok']) { seen.push(o); ms = adaptTime(ms, seen); }
  assert.equal(ms, 2500);
});

test('a round of nothing but timeouts offers the untimed round; one answer is enough to skip it', () => {
  assert.equal(allLate(['late', 'late', 'late']), true);
  assert.equal(allLate(['late', 'late', 'miss']), false);
  assert.equal(allLate(['late']), false, 'too early to say');
});

test('the first time he practices on the two easiest positions of the stage, without the clock', () => {
  const round = buildRound({ seed: 1, stageId: 2 });
  const pre = practicePositions(2, round);
  assert.equal(pre.length, 2);
  assert.ok(pre.every((p) => kindsFor(2).own.includes(p.kind)));
  assert.ok(pre.every((p) => !round.some((r) => r.id === p.id)));
  assert.ok(pre[0].cells <= pre[1].cells);
});

test('every prompt is a plain imperative with no jargon from the old wording', () => {
  for (const text of Object.values(PROMPT_OF_KIND)) {
    assert.ok(text.length <= 32, text);
    assert.doesNotMatch(text, /Disparala|Dejala|Alargala|plegado/);
  }
  assert.match(GOAL_LINE, /antes de que se acabe la barra/);
});

test('misses walkthrough: what he played, the right placement ghosted, then what it does, one frame per tap', () => {
  const fire = ofKind('fire2')[0];
  const frames = missFrames(fire, wrongPlacement(fire));
  assert.equal(frames[0].caption, 'Esto hiciste vos.');
  assert.equal(frames[0].marks[0].style, 'user');
  assert.equal(frames[1].marks[0].style, 'hint');
  assert.equal(frames[1].tags[0].text, 'va acá');
  assert.ok(frames.length >= 4, 'the replay of the chain follows');
  assert.ok(frames.some((f) => f.play), 'the pop steps animate');
  assert.match(frames.at(-1).caption, /cadena de/);
  const late = missFrames(ofKind('setup3')[0], null);
  assert.equal(late[0].caption, 'No llegaste a poner la pieza.');
  assert.ok(late.length >= 3);
  const join = missFrames(ofKind('join')[0], wrongPlacement(ofKind('join')[0]));
  assert.match(join.at(-1).caption, /no reventaste/);
  const walk = walkthrough([fire, ofKind('join')[0]], [false, true], [wrongPlacement(fire), null]);
  assert.deepEqual(walk.map((w) => w.index), [0], 'only the misses are walked');
  for (const pos of bank) for (const f of missFrames(pos, null)) assert.ok(!/columna/.test(f.caption.split('Paso')[0] || ''), 'ghost captions do not describe positions');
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

test('the instruction waits for a tap on a new idea and only gets a short look on the same one', async () => {
  const { askNeedsTap, ROUND } = await import('../public/src/coach/speeddrill.js');
  assert.equal(askNeedsTap(null, 'join'), true);
  assert.equal(askNeedsTap('join', 'fire2'), true);
  assert.equal(askNeedsTap('fire2', 'fire2'), false);
  assert.ok(ROUND.askMs >= 1200 && ROUND.askMs <= 2500);
});
