import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resultView, outcomeOf, checkpointDots, oneLine, goalShort, dotsLabelOf,
} from '../public/src/path/result.js';
import { countsAsTry } from '../public/src/path/goals.js';

// ---------- result sheet ----------
test('result: the checkpoint is three dots, oldest first, pending at the end', () => {
  assert.deepEqual(checkpointDots({ last: [true], of: 3, need: 2 }), ['pass', 'pending', 'pending']);
  assert.deepEqual(checkpointDots({ last: [false, true], of: 3, need: 2 }), ['pass', 'fail', 'pending']);
  assert.deepEqual(checkpointDots({ last: [true, false, true], of: 3, need: 2 }), ['pass', 'fail', 'pass']);
  assert.equal(checkpointDots(null), null);
});

test('result: stage 1 win shows lone pops against the limit, chain and pieces, with what is still missing as a small label', () => {
  const moves = Array.from({ length: 20 }, (_, i) => ({ chain: i === 7 ? 1 : i === 12 ? 2 : 0 }));
  const goal = { type: 'lonePopsAtMost', pieces: 20, max: 1 };
  const v = resultView({
    goal, passed: true, moves, goalPieces: 20, status: { last: [true], of: 3, need: 2 }, focus: 'lone', cur: { pieces: 20, lone: 1, chain: 2, covered: 0, isolated: 0, pot: 2, grade: 200 }, prev: null, prevBestChain: 2,
  });
  assert.equal(v.outcome, 'win');
  assert.equal(v.word, '¡Lo lograste!');
  const lone = v.tiles.find((t) => t.id === 'lone');
  assert.equal(lone.big, '1/1');
  assert.equal(lone.limit, 1);
  assert.deepEqual(lone.dots, [{ on: true, over: false }]);
  const ch = v.tiles.find((t) => t.id === 'chain');
  assert.equal(ch.big, 'x2');
  const pcs = v.tiles.find((t) => t.id === 'pieces');
  assert.equal(pcs.big, '20');
  assert.equal(pcs.frac, 1);
  assert.deepEqual(v.dots, ['pass', 'pending', 'pending']);
  assert.equal(v.dotsLabel, 'Te falta 1 aprobado para pasar');
  assert.ok(v.tiles.length <= 3);
  assert.ok(v.line === null || v.line.length < 70, 'at most one short sentence');
});

test('result: over the limit shows the extra pops as over, and a near miss says Casi', () => {
  const moves = Array.from({ length: 20 }, (_, i) => ({ chain: i < 3 ? 1 : 0 }));
  const goal = { type: 'lonePopsAtMost', pieces: 20, max: 1 };
  const v = resultView({
    goal, passed: false, moves, goalPieces: 20, status: { last: [false], of: 3, need: 2 }, focus: null, cur: null, prev: null,
  });
  assert.equal(v.word, 'Casi');
  assert.deepEqual(v.tiles[0].dots.map((d) => d.over), [false, true, true]);
  assert.equal(v.tiles[0].ok, false);
  assert.equal(v.tiles.some((t) => t.id === 'chain'), false, 'no chain to show');
});

test('result: a far miss says Otra vez; the game ending early too', () => {
  const goal = { type: 'lonePopsAtMost', pieces: 20, max: 1 };
  assert.equal(outcomeOf({ goal, passed: false, moves: Array.from({ length: 20 }, () => ({ chain: 1 })) }), 'retry');
  assert.equal(outcomeOf({ goal, passed: false, moves: Array.from({ length: 9 }, () => ({ chain: 0 })) }), 'retry');
  const fire = { type: 'fireChainAtLeast', n: 3 };
  assert.equal(outcomeOf({ goal: fire, passed: false, moves: [{ chain: 2 }] }), 'near');
  assert.equal(outcomeOf({ goal: fire, passed: false, moves: [{ chain: 0 }, { chain: 1 }] }), 'retry');
  assert.equal(outcomeOf({ goal: fire, passed: false, unverified: true, moves: [] }), 'done');
  assert.equal(outcomeOf({ goal: { type: 'beatCpu', level: 1, tempo: 'turns' }, passed: true, moves: [] }), 'won');
});

test('result: a chain goal draws the chain against its target; completing the stage says so', () => {
  const goal = { type: 'fireChainAtLeast', n: 3 };
  const v = resultView({
    goal, passed: true, stageDone: true, stageId: 3, moves: [{ chain: 0 }, { chain: 3 }], goalPieces: 40, status: { last: [true, true], of: 3, need: 2 }, cur: null, prev: null,
  });
  assert.equal(v.word, '¡Etapa 3 lista!');
  assert.deepEqual(v.tiles.map((t) => t.id), ['chain', 'pieces']);
  assert.equal(v.tiles[0].big, 'x3');
  assert.equal(v.tiles[0].target, 3);
  assert.equal(v.tiles[1].frac, 2 / 40);
});

test('result: the one sentence relates to the focus, else celebrates the first chain, else stays out of the way', () => {
  const cur = { pieces: 10, covered: 1, isolated: 0, lone: 0, chain: 0, pot: 0 };
  assert.equal(oneLine({ focus: 'trigger', cur, prev: null, prevBestChain: 3 }), 'Guardaste el disparador en 9 de 10 piezas.');
  assert.equal(oneLine({ focus: 'trigger', cur: { ...cur, covered: 0 }, prev: null, prevBestChain: 3 }), 'Guardaste el disparador en todas las piezas.');
  assert.match(oneLine({ focus: 'trigger', cur: { ...cur, covered: 6 }, prev: null, prevBestChain: 3 }), /Tapaste el disparador 6 veces/);
  assert.equal(oneLine({ focus: 'join', cur: { ...cur, isolated: 1 }, prevBestChain: 3 }), 'Juntaste bien 9 de 10 piezas.');
  assert.equal(oneLine({ focus: 'lone', cur, prevBestChain: 3 }), 'Ningún grupo suelto reventado.');
  assert.equal(oneLine({ focus: 'stairs', cur: { ...cur, pot: 3 }, prevBestChain: 3 }), 'Llegaste a tener lista una cadena de 3.');
  assert.equal(oneLine({ focus: 'trigger', cur: { ...cur, chain: 3 }, prev: null, prevBestChain: 0 }), 'Tu primera cadena de 3 armada por vos.');
  assert.equal(oneLine({ focus: 'stairs', cur, prev: null, prevBestChain: 3 }), null);
  assert.equal(oneLine({ focus: 'lone', cur: null }), null);
  assert.equal(goalShort({ type: 'lonePopsAtMost', pieces: 20, max: 1 }), '20 piezas, hasta 1 suelto');
  assert.equal(goalShort({ type: 'fireChainAtLeast', n: 3 }), 'Disparar una cadena de 3');
});

test('result: the checkpoint label says what is missing, never "2 de 3"', () => {
  assert.equal(dotsLabelOf({ last: [], of: 3, need: 2 }), 'Te faltan 2 aprobados para pasar');
  assert.equal(dotsLabelOf({ last: [true], of: 3, need: 2 }), 'Te falta 1 aprobado para pasar');
  assert.equal(dotsLabelOf({ last: [true, false, true], of: 3, need: 2 }), 'Aprobado');
  assert.equal(dotsLabelOf(null), '');
});

test('result: a hinted game is practice: no dots, one short line, never a win', () => {
  const moves = Array.from({ length: 20 }, () => ({ chain: 0 }));
  const goal = { type: 'lonePopsAtMost', pieces: 20, max: 1 };
  const v = resultView({
    goal, passed: true, practice: true, moves, status: { last: [true], of: 3, need: 2 },
  });
  assert.equal(v.dots, null);
  assert.equal(v.line, 'Con pistas cuenta como práctica.');
  assert.equal(v.outcome, 'done');
  assert.equal(countsAsTry(3), true);
  assert.equal(countsAsTry(4), false);
});

test('result: the "first chain" line is not said twice in a game', () => {
  const cur = { pieces: 20, lone: 0, chain: 2, covered: 0, isolated: 0, pot: 2, grade: 200 };
  assert.match(oneLine({ cur, prevBestChain: 0 }), /primera cadena de 2/);
  assert.ok(!/primera/.test(oneLine({ cur, prevBestChain: 0, announced: true }) || ''));
});
