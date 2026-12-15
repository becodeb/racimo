import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBoard, newBoard, W } from '../public/src/core/index.js';
import { analyzeMove } from '../public/src/ai/analysis.js';
import { explain } from '../public/src/coach/explain.js';

const B = (rows) => parseBoard(rows);
const JARGON = /vecinos|feature|imprecisi|excelente|error|sueltas|disparador de|potencial/i;

function run(board, pairs, col, rot, index = 0) {
  const a = analyzeMove({ board, pairs, col, rot, depth: 2 });
  const ex = explain(board, pairs[0], { col, rot }, { col: a.best.col, rot: a.best.rot }, a, { index });
  return { a, ex };
}
const reason = (ex, code) => ex.reasons.find((r) => r.code === code);
const clean = (ex) => {
  for (const r of ex.reasons.filter((x) => x.kind === 'bad')) assert.ok(!JARGON.test(r.text), r.text);
  assert.ok(!JARGON.test(ex.headline), ex.headline);
  assert.ok(!/puyo/i.test(JSON.stringify(ex)));
};

const wasteBoard = () => B(['......', '1.....', '1.....', '1.....', '2323..']);
const wastePairs = [{ axis: 1, child: 2 }, { axis: 3, child: 2 }, { axis: 1, child: 3 }];
const chainBoard = () => B(['...1..', '...21.', '...22.', '...331', '..2312']);

test('natural: a wasted pop names the colour, the count and what it was worth', () => {
  const { ex } = run(wasteBoard(), wastePairs, 0, 0);
  const r = reason(ex, 'wasted');
  assert.ok(r, JSON.stringify(ex.reasons));
  assert.match(r.problem, /4 rojos/);
  assert.match(r.problem, /40 puntos/);
  assert.match(r.better, /cadena/);
  assert.equal(ex.headline, r.text);
  clean(ex);
});

test('natural: an isolated bolita says which colour, which column and where it would have joined', () => {
  const b = B(['......', '......', '1.....', '11.2..', '2321..']);
  const pairs = [{ axis: 1, child: 3 }, { axis: 4, child: 2 }, { axis: 5, child: 3 }];
  const { ex } = run(b, pairs, 3, 0);
  const r = reason(ex, 'isolated');
  assert.ok(r, JSON.stringify(ex.reasons));
  assert.match(r.problem, /rojo/);
  assert.match(r.problem, /columna 4/);
  assert.match(r.problem, /solo/);
  assert.match(r.better, /columna 5/);
  assert.match(r.better, /rojo/);
  assert.equal(ex.reasons[0].code, 'isolated');
  clean(ex);
});

test('natural: covering the trigger says colour, column and chain length, and the better spot', () => {
  const pairs = [{ axis: 4, child: 4 }, { axis: 2, child: 1 }, { axis: 4, child: 3 }];
  const { ex } = run(chainBoard(), pairs, 2, 0);
  const r = reason(ex, 'covered');
  assert.ok(r, JSON.stringify(ex.reasons));
  assert.match(r.problem, /el azul/);
  assert.match(r.problem, /columna 3/);
  assert.match(r.problem, /cadena de 3/);
  assert.match(r.better, /amarillos/);
  assert.match(r.better, /columna 6/);
  clean(ex);
});

test('natural: shortening a ready chain says which colour no longer joins and the new length', () => {
  const pairs = [{ axis: 1, child: 5 }, { axis: 2, child: 1 }, { axis: 4, child: 3 }];
  const { ex } = run(chainBoard(), pairs, 5, 0);
  const r = reason(ex, 'lowered');
  assert.ok(r, JSON.stringify(ex.reasons));
  assert.match(r.problem, /cadena de 3/);
  assert.match(r.problem, /columna 6/);
  assert.match(r.problem, /rojos/);
  assert.match(r.problem, /quedó de 2/);
  clean(ex);
});

test('natural: a tall column 3 warns about losing and points at another column', () => {
  const b = newBoard();
  for (let y = 0; y < 9; y++) b[y * W + 2] = 1 + ((y + (y >> 1)) % 4);
  const pairs = [{ axis: 1, child: 2 }, { axis: 3, child: 4 }, { axis: 1, child: 3 }];
  const { ex } = run(b, pairs, 2, 0);
  const r = reason(ex, 'col3');
  assert.ok(r, JSON.stringify(ex.reasons));
  assert.match(r.problem, /columna 3/);
  assert.match(r.problem, /perdés/);
  assert.match(r.better, /columna 2/);
  clean(ex);
});

test('natural: a move that kills says so in plain words', () => {
  const b = newBoard();
  for (let y = 0; y < 11; y++) b[y * W + 2] = 1 + ((y + (y >> 1)) % 4);
  const pairs = [{ axis: 1, child: 2 }, { axis: 3, child: 4 }, { axis: 1, child: 3 }];
  const { ex } = run(b, pairs, 2, 0);
  assert.equal(ex.reasons[0].code, 'death');
  assert.match(ex.headline, /columna 3/);
  assert.match(ex.headline, /perdés/);
  clean(ex);
});

test('natural: a one-column well is named with its column', () => {
  const b = B(['.2.2..', '.2.2..', '.2.2..', '.1.1..', '.1.1..']);
  const pairs = [{ axis: 4, child: 5 }, { axis: 3, child: 3 }, { axis: 1, child: 3 }];
  const { ex } = run(b, pairs, 1, 0);
  const r = reason(ex, 'bumpy');
  assert.ok(r, JSON.stringify(ex.reasons));
  assert.match(r.problem, /pozo de una sola columna en la columna 1/);
  clean(ex);
});

test('natural: the best move keeps its praise line and adds why when there is a reason', () => {
  const b = wasteBoard();
  const a = analyzeMove({ board: b, pairs: wastePairs, col: 0, rot: 0, depth: 2 });
  const ex = explain(b, wastePairs[0], { col: a.best.col, rot: a.best.rot }, { col: a.best.col, rot: a.best.rot }, a, { index: 3 });
  assert.equal(ex.grade, 'excelente');
  assert.match(ex.headline, /^¡Esa era la mejor jugada!/);
  const pairs = [{ axis: 4, child: 4 }, { axis: 2, child: 1 }, { axis: 4, child: 3 }];
  const c = analyzeMove({ board: chainBoard(), pairs, col: 5, rot: 0, depth: 2 });
  const ex2 = explain(chainBoard(), pairs[0], { col: c.best.col, rot: c.best.rot }, { col: c.best.col, rot: c.best.rot }, c);
  assert.match(ex2.headline, /^¡Esa era la mejor jugada! .*cadena de 3/);
});

test('natural: output is deterministic and wording varies with the move index', () => {
  const texts = new Set();
  for (let i = 0; i < 4; i++) {
    const a = run(wasteBoard(), wastePairs, 0, 0, i).ex;
    const b = run(wasteBoard(), wastePairs, 0, 0, i).ex;
    assert.deepEqual(a, b);
    texts.add(a.headline);
  }
  assert.ok(texts.size >= 2, 'wording should vary across moves');
});

test('natural: the live note stays short (at most two sentences, under 230 characters)', () => {
  const cases = [
    run(wasteBoard(), wastePairs, 0, 0).ex,
    run(chainBoard(), [{ axis: 4, child: 4 }, { axis: 2, child: 1 }, { axis: 4, child: 3 }], 2, 0).ex,
    run(chainBoard(), [{ axis: 1, child: 5 }, { axis: 2, child: 1 }, { axis: 4, child: 3 }], 5, 0).ex,
  ];
  for (const ex of cases) {
    assert.ok(ex.headline.length <= 230, `${ex.headline.length}: ${ex.headline}`);
    assert.ok(ex.summary.length <= ex.headline.length);
  }
});
