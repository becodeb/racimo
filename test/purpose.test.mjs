import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBoard } from '../public/src/core/index.js';
import { handle } from '../public/src/ai/handlers.js';
import { analyzeMove } from '../public/src/ai/analysis.js';
import { explain } from '../public/src/coach/explain.js';
import { allowedAtStage, named } from '../public/src/path/concepts.js';
import { whyLayout, SHORT_MAX } from '../public/src/coach/purpose.js';
import { mentorSay } from '../public/src/coach/mentor.js';
import { samplePositions } from '../tools/why-table.mjs';

const TAUTOLOGY = /entrenador|era la mejor|es la mejor|la mejor jugada|jugada mejor que/i;
const POSITION = /columna|izquierda|derecha|arriba|abajo|encima|debajo|lado a lado|\bla \d\b/i;
const STOP = new Set(['de', 'la', 'el', 'los', 'las', 'un', 'una', 'que', 'y', 'con', 'no', 'en', 'se', 'tu', 'te', 'a', 'del', 'al', 'lo', 'por', 'para']);
const words = (s) => new Set(s.toLowerCase().replace(/[.,:;¡!¿?]/g, '').split(/\s+/).filter((w) => w && !STOP.has(w)));
const sentences = (t) => t.split(/(?<=[.!?])\s+/).filter(Boolean);

function nearDuplicate(a, b) {
  const x = words(a);
  const y = words(b);
  const inter = [...x].filter((w) => y.has(w)).length;
  return inter / Math.max(1, Math.min(x.size, y.size)) >= 0.8;
}

function checkText(text, allowed, label) {
  assert.ok(text && text.length > 8, `${label}: empty`);
  assert.ok(!TAUTOLOGY.test(text), `${label}: tautology: ${text}`);
  assert.ok(!POSITION.test(text), `${label}: position words: ${text}`);
  assert.ok(named(text).every((c) => allowed.has(c)), `${label}: names a concept he has not met: ${text}`);
  const ss = sentences(text);
  assert.ok(ss.length <= 2, `${label}: more than two sentences: ${text}`);
  if (ss.length === 2) assert.ok(!nearDuplicate(ss[0], ss[1]), `${label}: says the same twice: ${text}`);
}

const SETS = [[2, 7], [5, 11], [9, 3]];
const samples = [];
for (const [stage, seed] of SETS) samples.push({ stage, rows: await samplePositions({ stage, n: 16, seed }) });
const all = samples.flatMap((s) => s.rows.map((r) => ({ ...r, stage: s.stage })));

test('purpose: every why of good and weak moves is purposeful, plain and gated by his stage', () => {
  const grades = new Set();
  for (const r of all) {
    const p = r.a.purpose;
    assert.ok(p, `no purpose for ${r.a.grade}`);
    const allowed = allowedAtStage(r.stage);
    grades.add(r.a.grade);
    checkText(p.text, allowed, `stage ${r.stage} ${r.a.grade}`);
    if (p.better) checkText(p.better.text, allowed, `stage ${r.stage} better`);
    if (r.stage < 2) assert.equal(p.plan, null);
  }
  assert.ok(grades.has('excelente') && (grades.has('imprecision') || grades.has('error')), [...grades].join());
});

test('purpose: a near-best move says what the best move had that his did not', () => {
  const gap = all.filter((r) => (r.a.grade === 'bien' || r.a.grade === 'excelente') && r.a.purpose.better);
  assert.ok(gap.length >= 2, `only ${gap.length} near-best positions in the sample`);
  for (const r of gap) {
    assert.match(r.a.purpose.text, /^La mejor además /, r.a.purpose.text);
    assert.ok(r.a.purpose.better.board.length === 84 && r.a.purpose.better.placed.length >= 1);
    const say = mentorSay({ analysis: r.a, pair: r.pair, allowed: allowedAtStage(r.stage) });
    assert.equal(say.why, r.a.purpose.text);
  }
});

test('purpose: a weak move names what went wrong and what the better move builds', () => {
  const weak = all.filter((r) => r.a.grade === 'imprecision' || r.a.grade === 'error');
  assert.ok(weak.length >= 2);
  for (const r of weak) {
    assert.ok(r.a.purpose.better, 'weak moves carry the better move');
    assert.ok(sentences(r.a.purpose.text).length === 2, r.a.purpose.text);
    assert.match(r.a.purpose.text, /Otra jugada /);
    assert.ok(r.a.purpose.better.marks.some((m) => m.style === 'hint'));
  }
});

const B = (rows) => parseBoard(rows);
// explain() on a depth-2 analysis, as the explain-natural tests do (those positions grade as clear mistakes there)
const run = (board, pairs, col, rot, stage = 5) => {
  const a = analyzeMove({ board, pairs, col, rot, depth: 2 });
  const ex = explain(board, pairs[0], { col, rot }, { col: a.best.col, rot: a.best.rot }, a, { index: 0, allowed: allowedAtStage(stage) });
  return ex;
};

test('purpose: covering the start of a ready chain says so, points at the covering ball and ghosts the spot on the better board', () => {
  const chainBoard = B(['...1..', '...21.', '...22.', '...331', '..2312']);
  const pairs = [{ axis: 4, child: 4 }, { axis: 2, child: 1 }, { axis: 4, child: 3 }];
  const ex = run(chainBoard, pairs, 2, 0);
  const p = ex.purpose;
  assert.match(p.text, /^Tapaste el lugar donde iba el azul/);
  assert.match(p.text, /cadena de 3/);
  assert.ok(p.marks[0].cells.length >= 1);
  assert.ok(p.better.ghost && p.better.ghost.cells.length >= 1, 'the better move leaves the spot free');
  assert.ok(p.better.plan, 'and has a chain to preview');
  checkText(p.text, allowedAtStage(5), 'covered');
});

test('purpose: a lone pop is named by colour and count, and the chain stage is not named before its lesson', () => {
  const waste = B(['......', '1.....', '1.....', '1.....', '2323..']);
  const pairs = [{ axis: 1, child: 2 }, { axis: 3, child: 2 }, { axis: 1, child: 3 }];
  const a = run(waste, pairs, 0, 0, 5);
  assert.match(a.purpose.text, /^Reventaste 4 rojos solos/);
  const one = run(waste, pairs, 0, 0, 1);
  assert.ok(!/cadena/i.test(one.purpose.text), one.purpose.text);
  assert.equal(one.purpose.plan, null);
});

test('purpose: a short why shows right in the note, a long one waits behind "por qué"', () => {
  const short = { text: 'x'.repeat(SHORT_MAX) };
  assert.deepEqual(whyLayout(short), { inline: true, hasMore: false });
  assert.deepEqual(whyLayout({ text: 'x'.repeat(SHORT_MAX + 1) }), { inline: false, hasMore: true });
  // something to open (the chain preview, the better move) keeps the button even when the why is short
  assert.deepEqual(whyLayout({ ...short, plan: {} }), { inline: true, hasMore: true });
  assert.deepEqual(whyLayout({ ...short, better: {} }), { inline: true, hasMore: true });
  assert.deepEqual(whyLayout(null), { inline: false, hasMore: false });
  // a real praise is short enough to read at a glance; a real weak move is not
  const praise = all.find((r) => r.a.grade === 'excelente' && r.a.purpose.text.length <= SHORT_MAX);
  assert.ok(praise, 'some good move has an inline why');
  assert.ok(all.some((r) => r.a.purpose.text.length > SHORT_MAX), 'some why is long');
});
