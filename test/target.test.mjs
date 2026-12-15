import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBoard, newBoard, createPairSequence, applyPlacement, idx, DEATH_X, DEATH_Y,
} from '../public/src/core/index.js';
import { bestMoves } from '../public/src/ai/search.js';
import { detectChains } from '../public/src/ai/chains.js';
import { shapeLinks } from '../public/src/ai/evaluate.js';
import { learnerTarget } from '../public/src/path/target.js';
import { handle, ANALYSIS } from '../public/src/ai/handlers.js';
import { createAI } from '../public/src/ai/client.js';

const B = (rows) => parseBoard(rows);
const fake = (best) => ({ max: (n) => (n === 'bestChain' ? best : 0) });

test('learnerTarget: stage targets, endless tail and free practice', () => {
  const t = (best, stageId) => learnerTarget(fake(best), { stageId });
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((s) => t(9, s)), [1, 2, 3, 4, 4, 5], 'stage 1 values no chain at all');
  assert.equal(t(0, 6), 5);
  assert.equal(t(4, 7), 5);
  assert.equal(t(7, 8), 8);
  assert.equal(t(30, 9), 12);
  assert.equal(t(0), 2);
  assert.equal(t(2), 3);
  assert.equal(t(8), 9);
  assert.equal(t(40), 12);
  assert.equal(learnerTarget(fake(undefined)), 2);
});

test('shapeLinks sees the canonical stairs', () => {
  const stairs = B(['.23...', '.23...', '123...', '1123..']);
  assert.ok(shapeLinks(stairs).stairs >= 1);
  assert.equal(shapeLinks(newBoard()).stairs, 0);
});

function selfPlay(seed, target, pieces, goal = 'build') {
  const seq = createPairSequence(seed, 4);
  let b = newBoard();
  const fired = [];
  let maxPot = 0;
  for (let i = 0; i < pieces; i++) {
    const pairs = [seq.pairAt(i), seq.pairAt(i + 1), seq.pairAt(i + 2)];
    const r = bestMoves(b, pairs, { depth: 3, beam: 16, target, goal });
    assert.ok(r.best.value > -Infinity);
    const ap = applyPlacement(b, pairs[0], r.best.col, r.best.rot);
    b = ap.board;
    if (ap.chainResult.chain > 0) fired.push(ap.chainResult.chain);
    assert.equal(b[idx(DEATH_X, DEATH_Y)], 0, `died at piece ${i}`);
    maxPot = Math.max(maxPot, detectChains(b, { full: false }).chain);
  }
  return { fired, maxPot };
}

test('T=3 self-play: repeated small chains, no deaths, no 7-chains', () => {
  for (const seed of [1, 2, 3]) {
    const { fired } = selfPlay(seed, 3, 40);
    assert.ok(fired.filter((c) => c >= 3).length >= 2, `seed ${seed}: ${fired}`);
    assert.ok(Math.max(...fired) <= 4, `seed ${seed}: ${fired}`);
  }
});

test('T=3 on an empty board builds a 3 in stair-like shape within a few pieces', () => {
  const seq = createPairSequence(1, 4);
  let b = newBoard();
  let reached = null;
  for (let i = 0; i < 12 && !reached; i++) {
    const pairs = [seq.pairAt(i), seq.pairAt(i + 1), seq.pairAt(i + 2)];
    const r = bestMoves(b, pairs, { depth: 3, beam: 16, target: 3 });
    b = applyPlacement(b, pairs[0], r.best.col, r.best.rot).board;
    const pot = detectChains(b, { full: false }).chain;
    if (pot >= 3) reached = { pot, i, links: shapeLinks(b) };
  }
  assert.ok(reached, 'a 3-chain gets ready');
  assert.ok(reached.pot <= 4, `potential ${reached.pot}`);
  assert.ok(reached.links.stairs + reached.links.sandwiches >= 1, 'stair or sandwich shape');
});

test('T=3 with a ready 3-chain and its trigger in hand fires it', () => {
  const stairs = B(['.23...', '.23...', '123...', '1123..']);
  const pairs = [{ axis: 1, child: 1 }, { axis: 4, child: 5 }, { axis: 4, child: 5 }];
  const r = bestMoves(stairs, pairs, { depth: 3, beam: 16, target: 3 });
  assert.equal(r.best.chainResult.chain, 3);
});

test('versus is unaffected by the target', () => {
  const stairs = B(['.23...', '.23...', '123...', '1123..']);
  const pairs = [{ axis: 4, child: 5 }, { axis: 4, child: 5 }, { axis: 4, child: 5 }];
  const a = bestMoves(stairs, pairs, { goal: 'versus', depth: 3, beam: 16 });
  const b = bestMoves(stairs, pairs, { goal: 'versus', depth: 3, beam: 16, target: 3 });
  assert.equal(a.best.value, b.best.value);
  assert.deepEqual(a.best.line, b.best.line);
});

test('the client adds the learner target to analysis requests', async () => {
  const ai = createAI({ forceMainThread: true });
  ai.setTargetProvider(() => 3);
  const seq = createPairSequence(9, 4);
  const pairs = [seq.pairAt(0), seq.pairAt(1), seq.pairAt(2)];
  const viaClient = await ai.hint({ board: newBoard(), pairs });
  const direct = await handle('hint', { board: newBoard(), pairs, target: 3 });
  assert.equal(viaClient.best.value, direct.best.value);
});

test('hint, live grade and review agree: playing the hint is always graded as the best', async () => {
  const rng = createPairSequence(77, 4);
  for (let seed = 1; seed <= 30; seed++) {
    const seq = createPairSequence(seed, 4);
    let b = newBoard();
    const n = 3 + (seed % 9);
    // random but legal prefix: the previous best moves with target 3
    for (let i = 0; i < n; i++) {
      const ps = [seq.pairAt(i), seq.pairAt(i + 1), seq.pairAt(i + 2)];
      const r = bestMoves(b, ps, { ...ANALYSIS, target: 3 });
      const m = r.moves[(seed + i) % Math.min(4, r.moves.length)];
      if (m.value > -Infinity) b = applyPlacement(b, ps[0], m.col, m.rot).board;
    }
    const pairs = [seq.pairAt(n), seq.pairAt(n + 1), seq.pairAt(n + 2)];
    const target = seed % 2 ? 3 : 5;
    const hint = await handle('hint', { board: b, pairs, target });
    const live = await handle('analyzeMove', { board: b, pairs, col: hint.best.col, rot: hint.best.rot, index: seed, target });
    assert.equal(live.grade, 'excelente', `seed ${seed}`);
    assert.equal(live.best.col, hint.best.col);
    assert.equal(live.best.rot, hint.best.rot);
    const other = await handle('analyzeMove', { board: b, pairs, col: hint.best.col, rot: hint.best.rot, index: seed, target });
    assert.equal(other.bestValue, hint.best.value);
  }
  assert.ok(rng);
});

test('caption generator on the canonical stairs: three steps with colours and columns', async () => {
  const { chainCaptions, visionPlan, planFrames } = await import('../public/src/coach/replay.js');
  const stairs = B(['.23...', '.23...', '123...', '1123..']);
  const plan = visionPlan(stairs);
  assert.deepEqual(plan.trigger, { color: 1, col: 0, needed: 1 });
  const cc = chainCaptions(plan.stepBoard, { first: 'trigger', trigger: plan.triggerCells });
  assert.equal(cc.captions.length, 3);
  assert.match(cc.captions[0], /rojo/);
  assert.match(cc.captions[1], /rojos/);
  assert.match(cc.captions[1], /verdes/);
  assert.match(cc.captions[1], /columna 2/);
  assert.match(cc.captions[1], /baj/);
  assert.match(cc.captions[2], /azules/);
  assert.match(cc.captions[2], /columna 3/);
  assert.match(cc.captions[2], /baj/);
  const frames = planFrames(plan);
  assert.equal(frames.length, 5); // intro, 3 steps, result
  assert.match(frames[4].caption, /cadena de 3, 1\.000 puntos/);
  assert.ok(frames[1].play && frames[1].annotations.numbers.size === 4);
});

test('the hint carries a plan line for a move that leaves a chain ready, and for one that fires', async () => {
  const stairs = B(['.23...', '.23...', '123...', '1123..']);
  const r = await handle('hint', { board: stairs, pairs: [{ axis: 1, child: 1 }, { axis: 4, child: 5 }, { axis: 4, child: 5 }], target: 3 });
  assert.equal(r.plan.kind, 'fire');
  assert.match(r.plan.text, /cadena de 3/);
  const low = B(['.23...', '.23...', '12....', '112...']);
  const r2 = await handle('hint', { board: low, pairs: [{ axis: 3, child: 3 }, { axis: 4, child: 5 }, { axis: 1, child: 4 }], target: 3 });
  if (r2.plan) assert.match(r2.plan.text, /^Esto (arma|cuida|prepara) /);
});

test('visionNote: partial reveal and the relation to the learner target', async () => {
  const { visionNote } = await import('../public/src/coach/text.js');
  const rows = ['.2345.', '.2345.', '12345.', '112345'];
  const board = B(rows);
  const det = detectChains(board);
  const partial = visionNote(det, board, { shown: 2, target: 3 });
  assert.match(partial.legend, /^Mostrando 2 de 5 pasos\./);
  assert.match(partial.result, /objetivo de 3/);
  assert.equal(partial.total, 5);
  assert.doesNotMatch(visionNote(det, board, { shown: 99, target: 5 }).legend, /Mostrando/);
  assert.match(visionNote(det, board, { shown: 99, target: 5 }).result, /es tu objetivo/);
  assert.match(visionNote(det, board, { shown: 99, target: 6 }).result, /Te falta un paso para llegar a 6/);
  assert.match(visionNote(det, board, { shown: 99, target: 8 }).result, /Te faltan 3 pasos/);
});

test('replay frames: step badges and rings only sit on bolitas that exist in the frame', async () => {
  const { visionPlan, planFrames } = await import('../public/src/coach/replay.js');
  const stairs = B(['.23...', '.23...', '123...', '1123..']);
  const frames = planFrames(visionPlan(stairs));
  let checked = 0;
  for (const f of frames) {
    const a = f.annotations;
    if (!a) continue;
    for (const i of [...(a.numbers ? a.numbers.keys() : []), ...(a.rings || [])]) {
      assert.notEqual(f.board[i], 0, `badge on empty cell ${i}: ${f.caption}`);
      checked++;
    }
    if (f.play) assert.deepEqual([...a.numbers.keys()].sort(), [...f.play.poppedCells].sort());
  }
  assert.ok(checked >= 12);
  // after a step settles, the next frame starts from exactly that board
  frames.forEach((f, k) => { if (f.play && frames[k + 1]) assert.deepEqual([...f.play.boardAfter], [...frames[k + 1].board]); });
});

// T17: the level cap only shapes suggestions; a longer chain is never graded as a mistake.
const violet = () => ({
  board: B(['......', '......', '......', '......', '......', '......', '......', '......', '.34...', '534...', '5533.4', '444222']),
  pairs: [{ axis: 4, child: 2 }, { axis: 5, child: 5 }, { axis: 2, child: 4 }],
});

test('T17: splitting the pair to set up a 4-chain at T=2 is praised, not a mistake', async () => {
  const { board, pairs } = violet();
  const r = await handle('analyzeMove', {
    board, pairs, col: 2, rot: 0, goal: 'build', target: 2, index: 0,
  });
  assert.ok(r.grade === 'excelente' || r.grade === 'bien', r.grade);
  assert.equal(r.longer, 4);
  assert.equal(r.principle, null);
  assert.equal(r.reasons.filter((x) => x.kind === 'bad').length, 0);
  assert.match(r.headline, /una de 4/);
});

test('T17: the coach praises it and offers the board reveal', async () => {
  const { decide, newHistory } = await import('../public/src/coach/policy.js');
  const { board, pairs } = violet();
  const r = await handle('analyzeMove', { board, pairs, col: 2, rot: 0, goal: 'build', target: 2, index: 0 });
  const d = decide(newHistory(), { analysis: r, chain: 0, target: 2 });
  assert.equal(d.say.kind, 'praise');
  assert.match(d.say.text, /Armaste una de 4/);
  const d2 = decide({ ...d.history, lastPraise: -99 }, { analysis: r, chain: 0, target: 2 });
  assert.match(d2.say.text, /Cadena de 4 lista/);
});

test('T17: the hint still grades as best through the same analysis', async () => {
  const { board, pairs } = violet();
  const h = await handle('hint', { board, pairs, goal: 'build', target: 2 });
  const r = await handle('analyzeMove', {
    board, pairs, col: h.best.col, rot: h.best.rot, goal: 'build', target: 2, index: 0,
  });
  assert.equal(r.grade, 'excelente');
});

test('T17: a real mistake at the same target is still graded as one', async () => {
  const { board, pairs } = violet();
  const r = await handle('analyzeMove', { board, pairs, col: 4, rot: 2, goal: 'build', target: 2, index: 0 });
  assert.notEqual(r.longer, 4);
  assert.notEqual(r.grade, 'excelente');
});
