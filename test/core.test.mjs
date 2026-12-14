import test from 'node:test';
import assert from 'node:assert/strict';
import {
  W, VISIBLE, GARBAGE, idx, newBoard, settle, findGroups, resolveChain, parseBoard, formatBoard,
  colHeight, chainPower, colorBonus, groupBonus, stepScore, nuisanceFrom,
  offset, dropGarbage, MAX_DROP, mulberry32, createPairSequence, createFixedSequence,
  rotatePiece, movePiece, landingPiece, spawnPiece, canPlace, enumeratePlacements, legalPlacements,
  applyPlacement, Game, createGame,
} from '../public/src/core/index.js';

// Checkerboard of colours 2/3: never forms a group.
function checker(b, x, y0, y1) {
  for (let y = y0; y <= y1; y++) b[idx(x, y)] = 2 + ((x + y) % 2);
}

test('gravity compacts columns', () => {
  const b = newBoard();
  b[idx(0, 3)] = 1;
  b[idx(0, 7)] = 2;
  b[idx(1, 5)] = 3;
  assert.equal(settle(b), true);
  assert.equal(b[idx(0, 0)], 1);
  assert.equal(b[idx(0, 1)], 2);
  assert.equal(b[idx(1, 0)], 3);
  assert.equal(settle(b), false);
});

test('findGroups finds 4+ orthogonal groups only', () => {
  const b = parseBoard(['11....', '1.1...', '1..1..']);
  // vertical 3 + corner: (0,2)... col0 has 1,1,1 plus (1,2)=1 -> group of 4
  const groups = findGroups(b);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].cells.length, 4);
  const diag = parseBoard(['.1.1..', '1.1...', '......']);
  assert.equal(findGroups(diag).length, 0);
});

test('row 13 never pops', () => {
  const b = newBoard();
  for (let x = 0; x < 4; x++) checker(b, x, 0, 11);
  for (let x = 0; x < 4; x++) b[idx(x, 12)] = 1; // four in the hidden row
  assert.equal(findGroups(b).length, 0);
  assert.equal(resolveChain(b).chain, 0);
  // 2x2 square across visible/hidden rows: only 2 visible cells count
  const c = newBoard();
  for (let x = 0; x < 2; x++) checker(c, x, 0, 10);
  for (let x = 0; x < 2; x++) { c[idx(x, 11)] = 1; c[idx(x, 12)] = 1; }
  assert.equal(findGroups(c).length, 0);
});

test('row 14 cells vanish before resolving', () => {
  const b = newBoard();
  b[idx(0, 13)] = 1;
  const r = resolveChain(b);
  assert.equal(r.board[idx(0, 13)], 0);
});

test('garbage clears when orthogonally adjacent to a pop, visible rows only', () => {
  const b = newBoard();
  for (let y = 0; y < 8; y++) b[idx(0, y)] = GARBAGE;
  for (let y = 8; y < 12; y++) b[idx(0, y)] = 1;
  b[idx(0, 12)] = GARBAGE; // hidden row above the pop: stays
  for (let y = 0; y <= 8; y++) b[idx(1, y)] = GARBAGE; // (1,8) is beside the pop: clears; the rest stay
  const r = resolveChain(b, { detail: true });
  assert.equal(r.chain, 1);
  assert.equal(r.garbageCleared, 2);
  assert.deepEqual(r.steps[0].garbageCells.sort((a, c) => a - c), [idx(0, 7), idx(1, 8)]);
  // Col 0: 7 stones remain + the hidden one fell
  assert.equal(colHeight(r.board, 0), 8);
  assert.equal(r.board[idx(1, 0)], GARBAGE);
  assert.equal(r.board[idx(1, 8)], 0);
});

const THREE_CHAIN = ['3322..', '221111', '334455'];

test('hand-built 3-chain scores exactly per Tsu', () => {
  const r = resolveChain(parseBoard(THREE_CHAIN), { detail: true });
  assert.equal(r.chain, 3);
  assert.deepEqual(r.steps.map((s) => s.score), [40, 320, 640]);
  assert.equal(r.score, 1000);
  assert.deepEqual(r.steps.map((s) => s.popped), [4, 4, 4]);
  assert.equal(r.allClear, false);
  assert.deepEqual(formatBoard(r.board, 2), ['......', '..4455']);
});

test('step results carry snapshots for animation', () => {
  const r = resolveChain(parseBoard(THREE_CHAIN), { detail: true });
  const s = r.steps[0];
  assert.equal(s.poppedCells.length, 4);
  assert.notDeepEqual([...s.before], [...s.boardPop]);
  assert.notDeepEqual([...s.boardPop], [...s.boardAfter]);
  assert.equal(s.groups[0].color, 1);
});

test('score tables', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(chainPower), [0, 8, 16, 32, 64, 96, 128, 160, 192, 224, 256, 288]);
  assert.deepEqual([1, 2, 3, 4, 5].map(colorBonus), [0, 3, 6, 12, 24]);
  assert.deepEqual([4, 5, 6, 7, 8, 9, 10, 11, 14].map(groupBonus), [0, 2, 3, 4, 5, 6, 7, 10, 10]);
  assert.equal(stepScore(1, 4, 1, 0), 40);
  assert.equal(stepScore(40, 4, 1, 0), 10 * 4 * 999);
});

test('group bonus: 5 popped in one colour', () => {
  const r = resolveChain(parseBoard(['11....', '111...', '234...'].map((s) => s)));
  // 5 ones: (0,2),(1,2),(0,1),(1,1),(2,1)
  assert.equal(r.steps[0].popped, 5);
  assert.equal(r.score, 10 * 5 * 2);
});

test('colour bonus: two colours popping together', () => {
  const r = resolveChain(parseBoard(['2222..', '1111..']));
  assert.equal(r.chain, 1);
  assert.equal(r.steps[0].colors, 2);
  assert.equal(r.score, 10 * 8 * 3);
});

test('nuisance carries the remainder', () => {
  assert.deepEqual(nuisanceFrom(1000, 0), { nuisance: 14, carry: 20 });
  assert.deepEqual(nuisanceFrom(100, 20), { nuisance: 1, carry: 50 });
  assert.deepEqual(nuisanceFrom(40, 0), { nuisance: 0, carry: 40 });
});

test('offsetting cancels pending garbage first', () => {
  assert.deepEqual(offset(10, 6), { pending: 4, send: 0 });
  assert.deepEqual(offset(5, 12), { pending: 0, send: 7 });
  assert.deepEqual(offset(0, 3), { pending: 0, send: 3 });
});

test('garbage drop: full rows then random distinct columns, max 30, deterministic', () => {
  const run = () => dropGarbage(newBoard(), 8, mulberry32(7));
  const a = run();
  assert.equal(a.dropped, 8);
  const heights = [0, 1, 2, 3, 4, 5].map((x) => colHeight(a.board, x));
  assert.equal(heights.reduce((s, h) => s + h, 0), 8);
  assert.equal(heights.filter((h) => h === 2).length, 2);
  assert.equal(heights.filter((h) => h === 1).length, 4);
  assert.deepEqual([...run().board], [...a.board]);
  const big = dropGarbage(newBoard(), 40, mulberry32(1));
  assert.equal(big.dropped, MAX_DROP);
  assert.equal(big.remaining, 10);
  for (let x = 0; x < W; x++) assert.equal(colHeight(big.board, x), 5);
});

test('seeded sequence is deterministic and follows the opening rule', () => {
  const a = createPairSequence(1234, 4);
  const b = createPairSequence(1234, 4);
  const c = createPairSequence(1235, 4);
  const pa = Array.from({ length: 60 }, (_, i) => a.pairAt(i));
  assert.deepEqual(pa, Array.from({ length: 60 }, (_, i) => b.pairAt(i)));
  assert.notDeepEqual(pa, Array.from({ length: 60 }, (_, i) => c.pairAt(i)));
  assert.equal(a.colors.length, 4);
  const used = new Set(pa.flatMap((p) => [p.axis, p.child]));
  for (const col of used) assert.ok(a.colors.includes(col));
  for (let seed = 0; seed < 40; seed++) {
    const s = createPairSequence(seed, 4);
    const open = new Set([0, 1].flatMap((i) => [s.pairAt(i).axis, s.pairAt(i).child]));
    assert.ok(open.size <= 3, `seed ${seed} opening uses ${open.size} colours`);
  }
  const three = createPairSequence(9, 3);
  assert.equal(three.colors.length, 3);
});

test('placement counts: 22 for two colours, 11 for same colour', () => {
  const b = newBoard();
  assert.equal(legalPlacements({ axis: 1, child: 2 }).length, 22);
  assert.equal(legalPlacements({ axis: 1, child: 1 }).length, 11);
  assert.equal(enumeratePlacements(b, { axis: 1, child: 2 }).length, 22);
  const same = enumeratePlacements(b, { axis: 3, child: 3 });
  assert.equal(same.length, 11);
  const keys = new Set(same.map((p) => [...p.board].join()));
  assert.equal(keys.size, 11);
});

test('applyPlacement matches a piece played through the game', () => {
  const pair = { axis: 1, child: 2 };
  const base = parseBoard(['...2..', '..13..', '.1.3.1', '3.1.12']);
  for (const { col, rot } of legalPlacements(pair)) {
    const direct = applyPlacement(base, pair, col, rot);
    const g = createGame({ sequence: createFixedSequence([pair]), board: base });
    g.piece = { x: col, y: 11, rot, a: 1, c: 2 };
    if (!canPlace(g.board, col, 11, rot)) continue;
    g.hardDrop();
    assert.deepEqual([...g.board], [...direct.board], `col ${col} rot ${rot}`);
    assert.equal(g.lastResolve.chainResult.score, direct.chainResult.score);
  }
  assert.equal(base[idx(0, 0)], 3, 'input board not mutated');
});

test('applyPlacement can trigger a chain', () => {
  const b = parseBoard(['3322..', '221111', '334455'].map((r) => r));
  // remove one of the 1s so the placement completes the chain
  b[idx(5, 1)] = 0;
  const r = applyPlacement(b, { axis: 1, child: 5 }, 5, 0);
  assert.equal(r.chainResult.chain, 3);
});

test('wall kicks, floor kick and quick turn', () => {
  const b = newBoard();
  // right wall: rotate right with child above -> axis shifts left
  let p = rotatePiece(b, { x: 5, y: 5, rot: 0, a: 1, c: 2 }, 1);
  assert.deepEqual([p.x, p.rot], [4, 1]);
  // left wall: rotate left
  p = rotatePiece(b, { x: 0, y: 5, rot: 0, a: 1, c: 2 }, -1);
  assert.deepEqual([p.x, p.rot], [1, 3]);
  // floor kick: sideways on the floor rotated to child below
  p = rotatePiece(b, { x: 2, y: 0, rot: 1, a: 1, c: 2 }, 1);
  assert.deepEqual([p.y, p.rot], [1, 2]);
  // quick turn in a one-wide well
  const w = newBoard();
  for (let y = 0; y < 8; y++) { w[idx(1, y)] = 4; w[idx(3, y)] = 4; }
  p = rotatePiece(w, { x: 2, y: 3, rot: 0, a: 1, c: 2 }, 1);
  assert.equal(p.rot, 2);
  assert.equal(p.x, 2);
  p = rotatePiece(w, { x: 2, y: 3, rot: 2, a: 1, c: 2 }, -1);
  assert.equal(p.rot, 0);
});

test('movement is blocked by the stack and walls', () => {
  const b = newBoard();
  const p = spawnPiece({ axis: 1, child: 2 });
  assert.equal(p.x, 2);
  assert.equal(movePiece(b, { ...p, x: 0 }, -1), null);
  b[idx(3, 11)] = 4;
  assert.equal(movePiece(b, p, 1), null);
});

test('death when column 3 row 12 is occupied after resolving', () => {
  const g = createGame({ seed: 5, sequence: createFixedSequence([{ axis: 1, child: 2 }]) });
  checker(g.board, 2, 0, 10); // height 11: alive
  g.piece = { x: 0, y: 11, rot: 0, a: 1, c: 2 };
  g.hardDrop();
  assert.equal(g.over, false);
  g.board[idx(2, 11)] = 3; // height 12
  g.piece = { x: 5, y: 11, rot: 0, a: 1, c: 2 };
  g.hardDrop();
  assert.equal(g.over, true);
});

test('death is checked after resolving: a pop that clears column 3 keeps the game alive', () => {
  const g = createGame({ sequence: createFixedSequence([{ axis: 1, child: 2 }]) });
  checker(g.board, 1, 0, 10);
  checker(g.board, 2, 0, 8);
  for (let y = 9; y <= 11; y++) g.board[idx(2, y)] = 1;
  g.piece = { x: 1, y: 11, rot: 0, a: 1, c: 2 };
  g.hardDrop();
  assert.equal(g.lastResolve.chainResult.chain, 1);
  assert.equal(g.over, false);
});

test('all clear sets the bonus; the next attack gets +30 nuisance', () => {
  const g = createGame({ sequence: createFixedSequence([{ axis: 1, child: 1 }]) });
  g.board[idx(0, 0)] = 1;
  g.board[idx(0, 1)] = 1;
  g.piece = { x: 0, y: 11, rot: 0, a: 1, c: 1 };
  g.hardDrop();
  assert.equal(g.lastResolve.allClear, true);
  assert.equal(g.allClearPending, true);
  g.board[idx(0, 0)] = 1;
  g.board[idx(0, 1)] = 1;
  g.board[idx(5, 0)] = 2; // not an all clear this time
  g.piece = { x: 0, y: 11, rot: 0, a: 1, c: 1 };
  g.hardDrop();
  assert.equal(g.lastResolve.attack, 31); // (40 + carry 40) / 70 = 1, plus the 30 all-clear bonus
  assert.equal(g.allClearPending, false);
});

test('pending garbage drops after a move with no chain, and offsets against a chain', () => {
  const pair = { axis: 1, child: 2 };
  const g = createGame({ seed: 3, sequence: createFixedSequence([pair]) });
  g.receiveGarbage(8);
  g.piece = { x: 0, y: 11, rot: 0, a: 1, c: 2 };
  const r = g.hardDrop();
  assert.equal(r.garbageDrop.dropped, 8);
  assert.equal(g.pendingGarbage, 0);
  const stones = [...g.board].filter((v) => v === GARBAGE).length;
  assert.equal(stones, 8);

  const g2 = createGame({ sequence: createFixedSequence([{ axis: 1, child: 1 }]) });
  g2.board[idx(0, 0)] = 1;
  g2.board[idx(0, 1)] = 1;
  g2.receiveGarbage(1);
  g2.carry = 60; // 40 + 60 = 100 -> 1 nuisance, cancels the pending stone
  g2.piece = { x: 0, y: 11, rot: 0, a: 1, c: 1 };
  const r2 = g2.hardDrop();
  assert.equal(r2.garbageDrop, null);
  assert.equal(g2.pendingGarbage, 0);
  assert.equal(r2.attack, 0);
});

test('soft drop scores one point per row; hard drop scores none', () => {
  const g = createGame({ seed: 1 });
  g.softDrop();
  g.softDrop();
  g.softDrop();
  const r = g.hardDrop();
  assert.equal(r.softDropScore, 3);
  assert.equal(g.score, 3);
  const g2 = createGame({ seed: 1 });
  g2.hardDrop();
  assert.equal(g2.score, 0);
});

test('gravity: zen never falls, slow falls and locks after the lock delay', () => {
  const zen = createGame({ seed: 1, speed: 'zen' });
  assert.equal(zen.tick(100000), null);
  assert.equal(zen.piece.y, 11);
  const g = createGame({ seed: 1, speed: 'normal' });
  g.tick(400);
  assert.equal(g.piece.y, 10);
  let res = null;
  for (let i = 0; i < 400 && !res; i++) res = g.tick(100);
  assert.ok(res, 'locked eventually');
  assert.equal(g.pieces, 1);
});

test('undo is unlimited and restores state exactly; move log records placements', () => {
  const g = createGame({ seed: 99 });
  const start = [...g.board];
  const firstPair = g.pair;
  for (let i = 0; i < 6; i++) {
    g.moveTo(i % W);
    g.rotate(1);
    g.hardDrop();
  }
  assert.equal(g.moveLog.length, 6);
  const m = g.moveLog[0];
  assert.deepEqual(Object.keys(m).sort(), ['attack', 'boardBefore', 'chain', 'col', 'index', 'pair', 'popped', 'rot', 'score']);
  assert.deepEqual([...m.boardBefore], start);
  assert.deepEqual(m.pair, firstPair);
  for (let i = 0; i < 6; i++) assert.equal(g.undo(), true);
  assert.equal(g.undo(), false);
  assert.deepEqual([...g.board], start);
  assert.equal(g.pieceIndex, 0);
  assert.equal(g.moveLog.length, 0);
  assert.equal(g.score, 0);
});

test('same seed and same moves give the same game', () => {
  const play = () => {
    const g = createGame({ seed: 2024, speed: 'zen' });
    const rng = mulberry32(5);
    for (let i = 0; i < 20 && !g.over; i++) {
      g.moveTo(rng.int(6));
      g.rotate(rng.int(2) ? 1 : -1);
      g.hardDrop();
    }
    return g;
  };
  const a = play();
  const b = play();
  assert.deepEqual([...a.board], [...b.board]);
  assert.equal(a.score, b.score);
  assert.deepEqual(a.moveLog.map((m) => [m.col, m.rot]), b.moveLog.map((m) => [m.col, m.rot]));
});

test('a stacked column of identical pairs eventually ends the game', () => {
  const g = createGame({ seed: 4 });
  let n = 0;
  while (!g.over && n < 100) {
    g.moveTo(5);
    g.hardDrop();
    n++;
  }
  // Column 6 fills up first but only column 3 matters; use column 3 explicitly.
  const h = createGame({ seed: 4, sequence: createFixedSequence([{ axis: 2, child: 3 }, { axis: 3, child: 2 }]) });
  n = 0;
  while (!h.over && n < 100) {
    h.moveTo(2);
    h.hardDrop();
    n++;
  }
  assert.equal(h.over, true);
  assert.ok(n <= 7, `died after ${n} pieces`);
});
