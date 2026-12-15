import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBoard, newBoard, createPairSequence, Game, applyPlacement, W, idx,
} from '../public/src/core/index.js';
import { analyzeMove } from '../public/src/ai/analysis.js';
import { handle } from '../public/src/ai/handlers.js';
import { createAI } from '../public/src/ai/client.js';
import { explain, gradeFor, hintReason } from '../public/src/coach/explain.js';
import { describePlacement, visionCaption, placementAction, bestMoveLine, chainPayoff } from '../public/src/coach/text.js';
import { detectChains } from '../public/src/ai/chains.js';
import { movesFromGame, summarize, potentialText } from '../public/src/coach/review.js';

const B = (rows) => parseBoard(rows);
const wasteBoard = () => B(['......', '1.....', '1.....', '1.....', '2323..']);
const wastePairs = [{ axis: 1, child: 2 }, { axis: 3, child: 2 }, { axis: 1, child: 3 }];

test('explain: popping a lone group of four with no chain is flagged as a wasted pop', () => {
  const b = wasteBoard();
  const a = analyzeMove({ board: b, pairs: wastePairs, col: 0, rot: 0, depth: 2 });
  const pop = a.moves.find((m) => m.chainResult.chain === 1);
  const ex = explain(b, wastePairs[0], { col: pop.col, rot: pop.rot }, { col: a.best.col, rot: a.best.rot }, { ...a, user: pop });
  assert.ok(['imprecision', 'error'].includes(ex.grade), ex.grade);
  const wasted = ex.reasons.find((r) => r.code === 'wasted');
  assert.ok(wasted, JSON.stringify(ex.reasons));
  assert.match(wasted.text, /4 rojos/);
  assert.ok(!/^Imprecisión|^Error/.test(ex.headline), ex.headline);
  assert.ok(!/puyo/i.test(JSON.stringify(ex)));
});

test('explain: user == best is excelente with a positive reason', () => {
  const b = wasteBoard();
  const a = analyzeMove({ board: b, pairs: wastePairs, col: 0, rot: 0, depth: 2 });
  const ex = explain(b, wastePairs[0], { col: a.best.col, rot: a.best.rot }, { col: a.best.col, rot: a.best.rot }, a);
  assert.equal(ex.grade, 'excelente');
  assert.equal(ex.loss, 0);
  assert.ok(ex.reasons.length >= 1 && ex.reasons.every((r) => r.kind === 'good' || r.code === 'col3'));
  assert.match(ex.headline, /^¡Esa era la mejor jugada!/);
});

test('explain: covering the trigger is called out with column and colour', () => {
  const b = B(['...1..', '...21.', '...22.', '...331', '..2312']); // ready 3-chain, trigger colour 3 on column 3 (index 2)
  const pairs = [{ axis: 4, child: 4 }, { axis: 2, child: 1 }, { axis: 4, child: 3 }];
  const a = analyzeMove({ board: b, pairs, col: 2, rot: 0, depth: 2 });
  assert.equal(a.before.chain, 3);
  const ex = explain(b, pairs[0], { col: 2, rot: 0 }, { col: a.best.col, rot: a.best.rot }, a);
  const cov = ex.reasons.find((r) => r.code === 'covered');
  assert.ok(cov, JSON.stringify(ex));
  assert.match(cov.text, /Tapaste el lugar donde iba el azul.*columna 3/);
  assert.ok(['imprecision', 'error'].includes(ex.grade));
});

test('explain: a move that kills is an error and says why', () => {
  const b = newBoard();
  for (let y = 0; y < 11; y++) b[y * W + 2] = 1 + ((y + (y >> 1)) % 4);
  const pairs = [{ axis: 1, child: 2 }, { axis: 3, child: 4 }, { axis: 1, child: 3 }];
  const a = analyzeMove({ board: b, pairs, col: 2, rot: 0, depth: 2 });
  const ex = explain(b, pairs[0], { col: 2, rot: 0 }, { col: a.best.col, rot: a.best.rot }, a);
  assert.equal(ex.grade, 'error');
  assert.equal(ex.reasons[0].code, 'death');
});

test('explain: firing a good chain is praised', () => {
  const b = B(['...1..', '...21.', '...22.', '...331', '..2312']);
  const pairs = [{ axis: 3, child: 1 }, { axis: 2, child: 4 }, { axis: 4, child: 4 }];
  const a = analyzeMove({ board: b, pairs, col: 0, rot: 0, depth: 3 });
  assert.equal(a.best.chainResult.chain, 3);
  const ex = explain(b, pairs[0], { col: a.best.col, rot: a.best.rot }, { col: a.best.col, rot: a.best.rot }, a);
  assert.equal(ex.grade, 'excelente');
  assert.ok(ex.reasons.some((r) => r.code === 'fired'));
});

test('grade thresholds are monotonic', () => {
  assert.deepEqual([0, 3, 10, 30, 80].map(gradeFor), ['excelente', 'excelente', 'bien', 'imprecision', 'error']);
});

test('copy: colour names and column numbers match the UI, never "puyo"', () => {
  assert.equal(describePlacement({ axis: 2, child: 3 }, 3, 0), 'verde abajo y azul arriba en la columna 4');
  assert.equal(describePlacement({ axis: 2, child: 3 }, 3, 3), 'azul en la columna 3 y verde en la columna 4');
  const b = B(['...1..', '...21.', '...22.', '...331', '..2312']);
  const cap = visionCaption(detectChains(b), b);
  assert.equal(cap, 'Cadena de 3 lista: poné una bolita azul en la columna 3.');
  const quiet = B(['1.....', '1.....', '2.....']);
  assert.match(visionCaption(detectChains(quiet), quiet), /^Sin cadena todavía/);
  const a = analyzeMove({ board: b, pairs: [{ axis: 4, child: 4 }, { axis: 1, child: 1 }], col: 0, rot: 0, depth: 2 });
  assert.ok(hintReason({ axis: 4, child: 4 }, a).length > 10);
});

test('handlers + client (main thread): hint, vision, analyzeMove, analyzeGame with progress', async () => {
  const b = B(['...1..', '...21.', '...22.', '...331', '..2312']);
  const pairs = [{ axis: 3, child: 1 }, { axis: 2, child: 4 }, { axis: 4, child: 4 }];
  const ai = createAI({ forceMainThread: true });
  const hint = await ai.hint({ board: b, pairs });
  assert.equal(hint.best.chain, 3);
  assert.ok(hint.reason && hint.best.text);
  const vision = await ai.vision({ board: b });
  assert.equal(vision.det.chain, 3);
  const am = await ai.analyzeMove({ board: b, pairs, col: 5, rot: 0 });
  assert.ok(am.grade && am.headline && am.reasons.length);

  const game = new Game({ seed: 3, numColors: 4 });
  for (let i = 0; i < 6; i++) { game.moveTo(i % 6); game.hardDrop(); }
  const moves = movesFromGame(game);
  const seen = [];
  const out = await ai.analyzeGame({ moves }, (d, t) => seen.push([d, t]));
  assert.equal(out.results.length, 6);
  assert.deepEqual(seen.at(-1), [6, 6]);
  const sum = summarize(moves, out.results);
  assert.equal(sum.pieces, 6);
  assert.equal(Object.values(sum.counts).reduce((s, v) => s + v, 0), 6);
  assert.ok(typeof sum.tip === 'string' && sum.tip.length > 20);
  assert.ok(potentialText(sum).length > 10);
  await assert.rejects(handle('nope', {}));
});

test('summary: tip comes from the most frequent mistake', () => {
  const moves = [{ chain: 0 }, { chain: 1 }, { chain: 0 }];
  const mk = (code, grade, loss) => ({ grade, loss, potentialAfter: 0, reasons: [{ code, kind: 'bad' }] });
  const s = summarize(moves, [mk('wasted', 'error', 60), mk('wasted', 'imprecision', 20), mk('isolated', 'imprecision', 25)]);
  assert.equal(s.mistakeCode, 'wasted');
  assert.match(s.tip, /^Tu error más repetido: reventar grupos sueltos\./);
  assert.deepEqual(s.worst, [0, 2, 1]);
});

test('copy: hint note sentence and best-move line never truncate', () => {
  assert.equal(placementAction({ axis: 2, child: 5 }, 5, 0), 'Poné el verde abajo y el violeta arriba, en la columna 6.');
  assert.equal(placementAction({ axis: 3, child: 2 }, 0, 2), 'Poné el verde abajo y el azul arriba, en la columna 1.');
  assert.equal(placementAction({ axis: 2, child: 3 }, 3, 3), 'Poné el azul en la columna 3 y el verde en la columna 4.');
  assert.equal(placementAction({ axis: 4, child: 4 }, 2, 0), 'Poné las dos bolitas amarillas juntas, en la columna 3.');
  assert.equal(bestMoveLine('excelente', 0), '¡Esa era la mejor jugada!');
  assert.equal(bestMoveLine('excelente', 1.5), 'Excelente: casi igual que la mejor.');
  assert.equal(bestMoveLine('bien', 0), '');
  for (const s of [placementAction({ axis: 1, child: 2 }, 1, 1), visionCaption(detectChains(B(['1.....'])), B(['1.....']))]) assert.ok(!s.includes('…'));
});

test('chain payoff line: points and stones from the core, "le mandás" in versus', () => {
  assert.equal(chainPayoff(1000), '1.000 puntos · 14 piedras');
  assert.equal(chainPayoff(40), '40 puntos · 0 piedras');
  assert.equal(chainPayoff(70), '70 puntos · 1 piedra');
  assert.equal(chainPayoff(1000, 9), '1.000 puntos · le mandás 9');
  assert.equal(chainPayoff(1000, 0), '1.000 puntos · frenó las piedras');
});
