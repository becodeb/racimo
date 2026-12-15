import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBoard, resolveChain, Game, createFixedSequence, idx, DEATH_X, DEATH_Y, W, H, applyPlacement,
  stepScore,
} from '../public/src/core/index.js';
import { detectChains } from '../public/src/ai/chains.js';
import { resolveTracked } from '../public/src/ai/tracked.js';
import { annotationsFor } from '../public/src/ai/preview.js';
import {
  newRun, stepRun, judge, solveDrill, solveFrom, countGroups, drillBoard, winningFirstMoves,
} from '../public/src/coach/drills.js';
import {
  LESSONS, allDrills, GTR_BOARD, chainScore, stonesFor, chainOf, VALUE_FACTS,
} from '../public/src/coach/lessons.js';
import {
  generatePuzzle, puzzleDrill, verifyPuzzle, LEVELS,
} from '../public/src/coach/pattern.js';

function assertLegalBoard(b, label) {
  for (let x = 0; x < W; x++) {
    let gap = false;
    for (let y = 0; y < H; y++) {
      const v = b[y * W + x];
      if (v === 0) gap = true;
      else assert.ok(!gap, `${label}: floating cell at column ${x + 1}, row ${y + 1}`);
    }
  }
  assert.equal(b[idx(DEATH_X, DEATH_Y)], 0, `${label}: death cell must be empty`);
  assert.equal(resolveChain(b).chain, 0, `${label}: board already has a group of 4 or more`);
}

const drills = allDrills();

test('curriculum: 9 lessons, 2 to 4 cards and 2 to 4 drills each, Spanish copy without the series name', () => {
  assert.equal(LESSONS.length, 9);
  for (const l of LESSONS) {
    assert.ok(l.cards.length >= 2 && l.cards.length <= 4, `${l.id} cards`);
    assert.ok(l.drills.length >= 2 && l.drills.length <= 4, `${l.id} drills`);
    const copy = JSON.stringify(l);
    assert.ok(!/puyo/i.test(copy), `${l.id} mentions the commercial name`);
    for (const c of l.cards) {
      const sentences = c.text.split(/(?<=[.!?])\s+/).filter(Boolean);
      assert.ok(sentences.length <= 3, `${l.id}: card text longer than 3 sentences: ${c.text}`);
    }
  }
  const ids = drills.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length, 'drill ids are unique');
});

test('every authored drill is legal, not trivially satisfied, and solvable', () => {
  for (const d of drills) {
    assert.ok(d.pairs.length >= 1 && d.pairs.length <= 4, `${d.id}: pairs`);
    for (const row of d.board) assert.equal(row.length, 6, `${d.id}: row width`);
    const board = drillBoard(d);
    assertLegalBoard(board, d.id);
    assert.ok(d.goalText && d.learned, `${d.id}: copy`);

    const run = newRun(d);
    assert.equal(judge(d, run).status, 'playing', `${d.id}: initial state is not decided`);
    if (d.goal.type === 'noPopAndGroupsOf3' && d.goal.k > 0) {
      assert.ok(countGroups(board, 3) < d.goal.k, `${d.id}: goal already met on the board`);
    }
    if (d.goal.type === 'keepChainAndFire') {
      assert.ok(detectChains(board, { full: false }).chain >= d.goal.n, `${d.id}: chain is ready from the start`);
    }

    const solution = solveDrill(d);
    assert.ok(solution, `${d.id}: no solution`);
    let r = newRun(d);
    solution.forEach((p, i) => {
      assert.equal(judge(d, r).status, 'playing', `${d.id}: decided before pair ${i + 1}`);
      r = stepRun(d, r, p.col, p.rot);
    });
    assert.equal(judge(d, r).status, 'won', `${d.id}: solution does not win`);
  }
});

test('lazy play (everything in column 1) never wins a drill, and some first moves lose', () => {
  for (const d of drills) {
    let r = newRun(d);
    let status = 'playing';
    for (let i = 0; i < d.pairs.length && status === 'playing'; i++) {
      r = stepRun(d, r, 0, 0);
      status = judge(d, r).status;
    }
    assert.notEqual(status, 'won', `${d.id}: dropping everything in column 1 wins`);
    const w = winningFirstMoves(d);
    assert.ok(w.winning >= 1, `${d.id}: no winning first move`);
    assert.ok(w.winning < w.total || d.pairs.length > 1 || d.goal.type === 'noPopAndGroupsOf3', `${d.id}: every first move wins`);
  }
});

test('solutions play out the same way in the real Game state machine', () => {
  for (const d of drills) {
    const solution = solveDrill(d);
    const game = new Game({ seed: 1, speed: 'zen', board: drillBoard(d), sequence: createFixedSequence(d.pairs) });
    let r = newRun(d);
    solution.forEach((p) => {
      game.piece = { ...game.piece, x: p.col, rot: p.rot };
      const lock = game.hardDrop();
      r = stepRun(d, r, p.col, p.rot);
      assert.deepEqual(Array.from(game.board), Array.from(r.board), `${d.id}: board differs from the Game after a placement`);
      assert.equal(lock.chainResult.chain, r.results[r.results.length - 1].chain, `${d.id}: chain differs`);
    });
    assert.equal(judge(d, r).status, 'won');
  }
});

test('hints can be recomputed from a mid-drill position', () => {
  const d = drills.find((x) => x.id === 'gtr-2');
  const first = solveDrill(d)[0];
  const afterFirst = stepRun(d, newRun(d), first.col, first.rot);
  const rest = solveFrom(d, afterFirst);
  assert.equal(rest.length, 2);
  // a bad first placement leaves no way to win
  let bad = null;
  for (let c = 0; c < W && !bad; c++) {
    const r = stepRun(d, newRun(d), c, 0);
    if (!solveFrom(d, r) && judge(d, r).status === 'playing') bad = r;
  }
  assert.ok(bad, 'some first placement dead-ends');
});

test('every lesson card diagram is a legal board and its annotation does what the text says', () => {
  for (const l of LESSONS) {
    l.cards.forEach((c, i) => {
      const label = `${l.id} card ${i + 1}`;
      if (c.table) {
        assert.ok(c.table.length >= 2, `${label}: table`);
        return;
      }
      for (const row of c.board) assert.equal(row.length, 6, `${label}: row width`);
      const board = parseBoard(c.board);
      assertLegalBoard(board, label);
      if (c.show === 'vision') {
        const det = detectChains(board);
        if (c.noChain) assert.ok(!annotationsFor(det), `${label}: should have no chain`);
        else assert.ok(annotationsFor(det), `${label}: vision shows no chain`);
      }
      if (c.show === 'fire') {
        const [axis, child] = c.fire.pair;
        const res = applyPlacement(board, { axis, child }, c.fire.col, c.fire.rot);
        assert.ok(res.chainResult.chain >= 1, `${label}: fire does not pop`);
      }
    });
  }
});

test('GTR opener: the engine proves the template folds into a 2-chain', () => {
  const board = parseBoard(GTR_BOARD);
  assert.equal(resolveChain(board).chain, 0, 'the template is stable until triggered');
  const det = detectChains(board);
  assert.equal(det.best.chain, 2);
  assert.equal(det.best.col, 0, 'trigger goes on column 1');
  assert.equal(det.best.needed, 1);
  const trigger = det.best.color;
  const res = applyPlacement(board, { axis: trigger, child: 3 }, 0, 0, { detail: true });
  assert.equal(res.chainResult.chain, 2);
  // the fold: the grana on top of column 2 falls and is part of the second group
  const tracked = resolveTracked(det.boardWithTrigger);
  const foldCell = idx(1, 2);
  assert.equal(board[foldCell], 1);
  assert.equal(tracked.stepOf[foldCell], 2, 'the cell above pops in step 2');
  assert.ok(res.chainResult.steps[1].groupSizes.every((n) => n >= 4));
  // and the first group is the trigger colour (3 in place + the trigger)
  assert.equal(res.chainResult.steps[0].colors, 1);
});

test('stones table comes from the core scoring', () => {
  assert.equal(chainScore(1), stepScore(1, 4, 1, 0));
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(stonesFor), [0, 5, 14, 32, 69, 124, 197]);
});

test('pattern drill generator: puzzles are legal and their stated chain is reachable', () => {
  for (const seed of [11, 202, 3003, 40004, 505005]) {
    const p = generatePuzzle({ level: 1, seed, budgetMs: 8000 });
    assert.ok(p, `no puzzle for seed ${seed}`);
    assert.ok(p.n >= 3 && p.n <= 4, `level 1 chain ${p.n}`);
    assert.ok(p.pairs.length >= 1 && p.pairs.length <= 2);
    const d = puzzleDrill(p);
    assertLegalBoard(drillBoard(d), `pattern ${seed}`);
    assert.equal(judge(d, newRun(d)).status, 'playing');
    const sol = verifyPuzzle(p);
    assert.ok(sol, `puzzle for seed ${seed} is not solvable`);
    let r = newRun(d);
    sol.forEach((s) => { r = stepRun(d, r, s.col, s.rot); });
    assert.ok(r.fired >= p.n);
  }
});

test('pattern drill generator covers the harder levels', () => {
  for (const level of [2, 3]) {
    const lv = LEVELS.find((l) => l.id === level);
    const p = generatePuzzle({ level, seed: 777, budgetMs: 15000 });
    assert.ok(p, `no puzzle for level ${level}`);
    assert.ok(p.n >= lv.min && p.n <= lv.max);
    assert.ok(verifyPuzzle(p));
  }
});

test('solution walk-through frames: one marked placement per pair, then the chain step by step', async () => {
  const { placementFrames } = await import('../public/src/ui/lessons.js');
  const d = drills.find((x) => x.id === 'gtr-1');
  const frames = placementFrames(d, solveDrill(d));
  assert.ok(frames.length >= 3);
  assert.ok(frames[0].marks && frames[0].marks[0].cells.length === 2);
  assert.match(frames[0].caption, /^Pieza 1 de 1\.$/);
  assert.equal(frames[0].tags[0].text, 'acá');
  assert.ok(!/columna|arriba|abajo/.test(frames[0].caption));
  assert.ok(frames.some((f) => f.annotations && f.annotations.numbers && f.annotations.numbers.size > 0));
  assert.match(frames[frames.length - 1].caption, /^Cadena de 2/);
  const p = generatePuzzle({ level: 1, seed: 11, budgetMs: 8000 });
  const pd = puzzleDrill(p);
  const withIntro = placementFrames(pd, verifyPuzzle(p), { intro: true });
  assert.ok(withIntro[0].annotations && withIntro[0].annotations.ring !== undefined, 'the reveal starts with the vision of the hidden chain');
});

test('Escalera lesson uses the textbook staircases, verified by the engine', () => {
  const three = ['.23...', '.23...', '123...', '1123..'];
  const four = ['.234..', '.234..', '1234..', '11234.'];
  for (const [rows, n] of [[three, 3], [four, 4]]) {
    const board = parseBoard(rows);
    assert.equal(resolveChain(board).chain, 0, 'stable until triggered');
    const det = detectChains(board);
    assert.equal(det.best.chain, n);
    assert.equal(det.best.col, 0, 'the trigger goes on column 1');
    assert.equal(det.best.color, 1, 'the trigger is colour 1 (grana)');
    // each column: one bolita of the previous colour at the bottom, three of the next on top
    for (let x = 1; x <= n - 1; x++) {
      assert.equal(board[idx(x, 0)], x, `column ${x + 1} starts with the previous colour`);
      for (let y = 1; y <= 3; y++) assert.equal(board[idx(x, y)], x + 1, `column ${x + 1} is topped by the next colour`);
    }
    const res = applyPlacement(board, { axis: 1, child: 5 }, 0, 0);
    assert.equal(res.chainResult.chain, n);
  }
  const lesson = LESSONS.find((l) => l.id === 'escalera');
  assert.deepEqual(lesson.cards[0].board, three);
  assert.deepEqual(lesson.cards[2].board, four);
  assert.deepEqual(lesson.drills.find((d) => d.id === 'escalera-2').board, four);
  assert.ok(/abajo una bolita del color anterior y arriba tres del color siguiente/.test(lesson.cards[1].text));
});

test('Escalera drill 4: the player builds the last step and then fires', () => {
  const d = drills.find((x) => x.id === 'escalera-4');
  const board = drillBoard(d);
  assert.equal(detectChains(board).best.chain, 2, 'only 2 steps until the last one is built');
  const sol = solveDrill(d);
  assert.equal(sol.length, 2);
  const first = stepRun(d, newRun(d), sol[0].col, sol[0].rot);
  assert.equal(first.results[0].chain, 0, 'building the step does not pop anything');
  assert.equal(first.board[idx(3, 0)], 3, 'the mar bolita sits on the floor of column 4');
  assert.equal(detectChains(first.board).best.chain, 3, 'now the staircase is a 3-chain');
  // firing first (without the last step) is not enough
  const early = stepRun(d, newRun(d), 0, 2);
  assert.ok(early.results[0].chain < 3);
});

test('"¿Qué vale más?": every number comes from the core and matches real boards', () => {
  const lesson = LESSONS.find((l) => l.id === 'valor');
  assert.equal(LESSONS[LESSONS.findIndex((l) => l.id === 'cadena') + 1].id, 'valor', 'right after Tu primera cadena');
  assert.ok(lesson.cards.length <= 3);
  const stones = (steps) => Math.floor(chainOf(steps) / 70);
  const F = VALUE_FACTS;
  assert.deepEqual([F.lone, F.chain3, F.chain5].map((x) => [chainOf(x), stones(x)]), [[40, 0], [1000, 14], [4840, 69]]);
  assert.equal(stones(F.threeAtOnce), 10);
  assert.deepEqual([F.fiveFirst, F.fiveLast].map(stones), [15, 18]);
  assert.deepEqual([F.chain4, F.chain4Double, F.chain5].map(stones), [32, 54, 69]);
  assert.ok(stones(F.chain5) > stones(F.chain4Double) && stones(F.chain3) > stones(F.threeAtOnce));
  // the scoring helper agrees with the real resolver on actual boards
  const lone = resolveChain(parseBoard(['1.....', '1.....', '1.....', '.1....'].map((r, i) => (i === 3 ? '1.....' : r))));
  assert.equal(lone.chain, 1);
  const stairs = parseBoard(['.23...', '.23...', '123...', '1123..']);
  const res = applyPlacement(stairs, { axis: 4, child: 1 }, 0, 2).chainResult;
  assert.equal(res.chain, 3);
  assert.equal(res.score, chainOf(F.chain3));
  const card = lesson.cards.map((c) => JSON.stringify(c.table)).join('');
  assert.ok(card.includes('1.000 puntos') && card.includes('69 piedras') && card.includes('Armá la cadena más larga que puedas, sin romperla.') === false);
  assert.ok(lesson.cards[2].text.endsWith('Armá la cadena más larga que puedas, sin romperla.'));
});

test('"¿Qué vale más?" drills: the long chain is the answer, popping more at once loses', () => {
  const lesson = LESSONS.find((l) => l.id === 'valor');
  for (const d of lesson.drills) {
    const w = winningFirstMoves(d);
    assert.ok(w.winning >= 1 && w.winning < w.total / 2, `${d.id}: solvable but not trivial`);
    const all = [];
    for (let col = 0; col < W; col++) for (const rot of [0, 1, 2, 3]) {
      try { all.push({ col, rot, r: stepRun(d, newRun(d), col, rot) }); } catch { /* illegal */ }
    }
    // a big pop on the first piece exists, and it does not win
    const tempting = all.filter((m) => m.r.results[0].popped >= 6 && judge(d, m.r).status !== 'won');
    assert.ok(tempting.length >= 1, `${d.id}: a tempting pop-more option exists`);
    if (d.pairs.length === 1) assert.ok(tempting.every((m) => judge(d, m.r).status === 'lost'));
  }
});

test('drill titles match what they ask: the groups drill says three groups of 3', async () => {
  const { LESSONS } = await import('../public/src/coach/lessons.js');
  const d = LESSONS.flatMap((l) => l.drills).find((x) => x.id === 'juntar-1');
  assert.equal(d.title, 'Tres grupos de 3');
  assert.match(d.goalText, /3 grupos de 3/);
});

test('reveal of a lone pop shows the board as it was: popped group ringed, better placement ghosted', async () => {
  const { revealFor } = await import('../public/src/coach/reveal.js');
  const { parseBoard, idx } = await import('../public/src/core/index.js');
  const board = parseBoard(['......', '1.....', '1.....', '1.....', '2323..']);
  const rv = revealFor({
    board,
    pair: { axis: 1, child: 2 },
    best: { col: 4, rot: 0 },
    tag: { x: 0, y: 4, text: 'explotó solo' },
    user: { col: 0, rot: 0 },
    popped: true,
  });
  assert.ok(rv.board, 'carries the board before the pop');
  assert.equal(rv.marks[0].style, 'user');
  assert.ok(rv.marks[0].cells.length >= 4, 'the group that went off is ringed');
  assert.equal(rv.marks[1].style, 'hint');
  assert.ok(rv.tags.some((t) => t.text === 'mejor acá'));
  assert.equal(rv.board[idx(0, 4)], 1);
});
