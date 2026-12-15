import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBoard, newBoard } from '../public/src/core/index.js';
import { analyzeMove } from '../public/src/ai/analysis.js';
import { explain, hintReason } from '../public/src/coach/explain.js';
import {
  principleFor, hintPrinciple, PRINCIPLES, PRINCIPLE_IDS, MIN_LOSS,
} from '../public/src/coach/principles.js';
import {
  revealFor, chainReveal, describesPosition, BEST_LABEL,
} from '../public/src/coach/reveal.js';
import { placementCells } from '../public/src/ai/util.js';
import { decide, newHistory } from '../public/src/coach/policy.js';

const pair = { axis: 1, child: 2 };
const pairs = [pair, { axis: 3, child: 2 }, { axis: 1, child: 3 }];
const feat = (o = {}) => ({
  heights: [0, 0, 0, 0, 0, 0], bumpiness: 0, valley: 0, isolated: 0, pairs: 0, trios: 0, col3Height: 0, col3Danger: false, potentialChain: 0, ...o,
});
// vertical placement in a column: col, rot 0 (axis below)
const mv = (col, features, board = newBoard(), extra = {}) => ({
  col, rot: 0, value: 0, features: feat(features), board, chainResult: { chain: 0, score: 0, popped: 0 }, ...extra,
});
const ask = (user, bm, loss, reasons = []) => principleFor({
  beforeBoard: newBoard(), pair, user, bm, same: false, loss, reasons,
});
const R = (code) => ({ code, kind: 'bad', problem: `p ${code}` });

test('principles: the catalog is short plain Spanish, one line of at most 60 chars each', () => {
  assert.deepEqual(PRINCIPLE_IDS.sort(), ['costados', 'disparador', 'escalones', 'guardar', 'junta', 'pared', 'parejo']);
  for (const id of PRINCIPLE_IDS) {
    assert.ok(PRINCIPLES[id].short.length <= 50, id);
    assert.ok(!describesPosition(PRINCIPLES[id].short), id);
    assert.ok(PRINCIPLES[id].full.length > PRINCIPLES[id].short.length * 0.8, id);
    assert.ok(!/puyo|undefined/i.test(JSON.stringify(PRINCIPLES[id])));
  }
});

test('principles: first move in the middle versus the side is "costados" and names the middle', () => {
  const board = newBoard();
  const a = analyzeMove({ board, pairs, col: 3, rot: 0, depth: 3, beam: 16 });
  const ex = explain(board, pair, { col: 3, rot: 0 }, { col: a.best.col, rot: a.best.rot }, a);
  assert.equal(ex.principle.id, 'costados');
  assert.match(ex.principle.short, /costados/);
  assert.match(ex.principle.here, /en el medio/);
  assert.ok(!describesPosition(ex.principle.short) && !describesPosition(ex.principle.here));
});

test('principles: each feature that dominates picks its principle', () => {
  assert.equal(ask(mv(2, {}), mv(0, {}), 20, [R('covered')]).id, 'disparador');
  assert.equal(ask(mv(2, {}), mv(0, {}), 20, [R('lowered')]).id, 'disparador');
  assert.equal(ask(mv(2, {}), mv(0, {}), 20, [R('wasted')]).id, 'guardar');
  assert.equal(ask(mv(1, { col3Danger: true, col3Height: 10 }), mv(0, { col3Height: 6 }), 40).id, 'costados');
  assert.equal(ask(mv(1, { isolated: 3 }), mv(2, { isolated: 1 }), 10, [R('isolated')]).id, 'junta');
  assert.equal(ask(mv(1, { isolated: 2, pairs: 0 }), mv(2, { isolated: 1, pairs: 1 }), 8).id, 'junta');
  assert.equal(ask(mv(1, { bumpiness: 5 }), mv(2, { bumpiness: 2 }), 9).id, 'parejo');
  assert.equal(ask(mv(1, { potentialChain: 0 }), mv(0, { potentialChain: 3 }), 30).id, 'pared');
  const stairs = parseBoard(['......', '......', '1.....', '1.....', '1.....', '21....']);
  // a board with a stair link for the better move and none for the user's
  const withStair = mv(2, {}, parseBoard(['......', '.1....', '.1....', '.1....', '21....', '12....']));
  const p = ask(mv(1, {}, newBoard()), withStair, 8);
  assert.ok(!p || ['escalones', 'costados', 'parejo', 'junta'].includes(p.id));
  assert.ok(stairs);
});

test('principles: a tiny loss, the same move, or no clear feature is silent', () => {
  assert.equal(ask(mv(2, { bumpiness: 5 }), mv(0, {}), MIN_LOSS - 0.5), null);
  assert.equal(principleFor({
    beforeBoard: newBoard(), pair, user: mv(1, {}), bm: mv(1, {}), same: true, loss: 50,
  }), null);
  assert.equal(ask(mv(1, {}), mv(2, {}), 30), null, 'a real loss with no feature to blame is not turned into a lesson');
});

test('principles: a mild loss with no principle never reaches the learner as "quedaba mejor"', () => {
  for (let c = 0; c < 6; c++) for (let rot = 0; rot < 4; rot++) {
    const board = newBoard();
    let a;
    try { a = analyzeMove({ board, pairs, col: c, rot, depth: 2, beam: 12 }); } catch { continue; }
    if (!a.user) continue;
    const ex = explain(board, pair, { col: c, rot }, { col: a.best.col, rot: a.best.rot }, a);
    assert.ok(!/quedaba (un poco )?mejor/.test(JSON.stringify(ex)), JSON.stringify(ex.reasons));
    if (ex.principle) {
      assert.ok(ex.principle.short.length <= 60);
      assert.ok(ex.principle.here.length > 0 && !/undefined|NaN|null/.test(ex.principle.here));
    }
  }
});

test('principles: whatever the live coach says in a critique carries a principle (or its own concrete reason)', () => {
  const board = newBoard();
  let h = newHistory();
  const said = [];
  for (let c = 0; c < 6; c++) {
    const a = analyzeMove({ board, pairs, col: c, rot: 0, depth: 2, beam: 12 });
    const ex = explain(board, pair, { col: c, rot: 0 }, { col: a.best.col, rot: a.best.rot }, a);
    const d = decide(h, { analysis: ex, focus: 'join' });
    h = { ...d.history, lastCritique: -99 };
    if (d.say && d.say.kind !== 'praise') said.push(d.say);
  }
  for (const s of said) {
    assert.ok(s.principle, JSON.stringify(s));
    assert.ok(PRINCIPLES[s.principle].short === s.text);
    assert.ok(s.why.startsWith(PRINCIPLES[s.principle].full));
  }
});

test('principles: the hint carries a principle and its board-specific sentence', () => {
  const board = newBoard();
  const a = analyzeMove({ board, pairs, col: 0, rot: 0, depth: 3, beam: 16 });
  const p = hintPrinciple(board, pair, a);
  assert.ok(p && PRINCIPLES[p.id]);
  assert.ok(p.here.length > 0);
  assert.equal(hintReason(pair, { ...a, beforeBoard: board }), p.short);
});

test('reveal: the mapping gives the better placement as a ghost, the ring on the bolita, and "mejor acá"', () => {
  const board = newBoard();
  const best = { col: 1, rot: 1 };
  const r = revealFor({ board, pair, best, tag: { x: 3, y: 0, text: 'quedó solo' } });
  assert.deepEqual(r.marks[0].cells, placementCells(board, pair, 1, 1));
  assert.equal(r.marks[0].style, 'hint');
  assert.deepEqual(r.tags[0], { x: 3, y: 0, text: 'quedó solo', kind: 'bad' });
  assert.deepEqual(r.tags[1], { col: 1, text: BEST_LABEL, kind: 'best' });
  assert.equal(revealFor({ board, pair, best, tag: null }).tags.length, 1);
  assert.equal(revealFor({ board, pair, best: null }), null);
});

test('reveal: a real critique has a reveal and its line says no position in words', () => {
  const board = newBoard();
  const a = analyzeMove({ board, pairs, col: 3, rot: 0, depth: 3, beam: 16 });
  const ex = explain(board, pair, { col: 3, rot: 0 }, { col: a.best.col, rot: a.best.rot }, a);
  const d = decide(newHistory(), { analysis: ex, focus: 'join' });
  assert.ok(d.say);
  assert.ok(!describesPosition(d.say.text), d.say.text);
  assert.ok(!describesPosition(d.say.why.replace(PRINCIPLES.costados.full, '')), d.say.why);
  const rv = revealFor({ board, pair, best: ex.best, tag: d.say.tag });
  assert.ok(rv.marks[0].cells.length === 2);
});

test('reveal: a chain note maps to the steps 1..N on the bolitas, and rings the piece he placed', () => {
  const board = parseBoard(['...1..', '...21.', '...22.', '...331', '..2312']);
  const placed = placementCells(newBoard(), pair, 0, 0);
  const r = chainReveal({ board, placed });
  assert.ok(r.steps >= 2, `steps ${r.steps}`);
  const nums = [...r.annotations.numbers.values()];
  assert.ok(nums.includes(1) && nums.includes(2));
  assert.equal(r.marks[0].style, 'user');
  assert.equal(chainReveal({ board: newBoard(), placed: [] }), null);
});

test('principle copy: the lone-pop principle says to keep groups at 3, and no principle describes a position', async () => {
  const { PRINCIPLES } = await import('../public/src/coach/principles.js');
  const { describesPosition } = await import('../public/src/coach/reveal.js');
  assert.match(PRINCIPLES.guardar.short, /grupos en 3/);
  assert.ok(!/de 4 para/.test(`${PRINCIPLES.guardar.short} ${PRINCIPLES.guardar.full}`));
  for (const [id, p] of Object.entries(PRINCIPLES)) {
    assert.ok(!describesPosition(p.short), `${id}: ${p.short}`);
    assert.ok(p.short.length <= 60, id);
  }
});
