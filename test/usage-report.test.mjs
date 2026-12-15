import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/src/core/game.js';
import { Match } from '../public/src/versus/match.js';
import { legalPlacements } from '../public/src/core/index.js';
import { rebuild, buildReport, parseArgs } from '../tools/usage-report.mjs';
import { encodeBoard } from '../public/src/telemetry/codec.js';

const start = (over = {}) => ({
  type: 'game_start', gid: 'g1', mode: 'practice', seed: 4242, colors: 4, speed: 'zen', startIndex: 0, startBoard: null, ...over,
});

/** Play like the app does and log what the app would log. */
function play(game, n, { undoAt = -1 } = {}) {
  const evs = [];
  let t = 1000;
  for (let k = 0; k < n && !game.over; k++) {
    const opts = legalPlacements(game.board, game.pair);
    const pl = opts[(k * 7) % opts.length];
    const pair = game.pair;
    game.placeAt(pl.col, pl.rot);
    const r = game.lock();
    const e = game.moveLog[game.moveLog.length - 1];
    evs.push({
      type: 'move', gid: 'g1', t: t += 1000, i: e.index, pair: [pair.axis, pair.child], col: e.col, rot: e.rot, chain: r.chainResult.chain, T: 2,
    });
    if (k === undoAt) { game.undo(); evs.push({ type: 'undo', gid: 'g1', t: t += 10 }); }
  }
  return evs;
}

test('a game is rebuilt from its seed and moves, undo included, and the final board matches', () => {
  const live = new Game({ seed: 4242, numColors: 4, speed: 'zen' });
  const evs = play(live, 25, { undoAt: 6 });
  evs.push({
    type: 'quit', gid: 'g1', t: 99999, board: encodeBoard(live.board),
  });
  const rb = rebuild(start(), evs);
  assert.deepEqual(rb.issues, []);
  assert.equal(rb.checked, true);
  assert.equal(rb.same, true);
  assert.equal(rb.final, encodeBoard(live.board));
});

test('a wrong seed is caught: the final board differs', () => {
  const live = new Game({ seed: 4242, numColors: 4, speed: 'zen' });
  const evs = play(live, 12);
  evs.push({
    type: 'game_end', gid: 'g1', t: 99999, board: encodeBoard(live.board),
  });
  const rb = rebuild(start({ seed: 1 }), evs);
  assert.ok(rb.issues.length > 0 || !rb.same);
});

test('a versus match is rebuilt with the CPU moves in order', () => {
  const m = new Match({ seed: 77, numColors: 4, tempo: 'turns', speed: 'zen' });
  const evs = [];
  let t = 1000;
  for (let k = 0; k < 8 && !m.winner; k++) {
    for (const side of ['you', 'cpu']) {
      const g = m.sides[side];
      const pl = legalPlacements(g.board, g.pair)[(k * 5 + (side === 'cpu' ? 3 : 0)) % 8];
      const pair = g.pair;
      const idx = g.pieceIndex;
      const r = m.place(side, pl.col, pl.rot);
      evs.push(side === 'you'
        ? {
          type: 'move', gid: 'g1', t: t += 500, i: idx, pair: [pair.axis, pair.child], col: pl.col, rot: pl.rot, chain: r.chainResult.chain, T: 0,
        }
        : {
          type: 'vs_cpu', gid: 'g1', t: t += 500, i: idx, col: pl.col, rot: pl.rot,
        });
      if (m.winner) break;
    }
  }
  evs.push({
    type: 'quit', gid: 'g1', t: t + 1, board: encodeBoard(m.you.board),
  });
  const rb = rebuild(start({ mode: 'versus', seed: 77, tempo: 'turns' }), evs);
  assert.deepEqual(rb.issues, []);
  assert.equal(rb.same, true);
});

test('the report reads a small log and counts what happened', async () => {
  const live = new Game({ seed: 4242, numColors: 4, speed: 'zen' });
  const evs = [
    { type: 'app_open', t: 500, id: 'a' },
    start({ t: 900, id: 's', stage: 1, rung: 1 }),
    ...play(live, 6).map((e, k) => ({ ...e, id: `m${k}`, hint: k % 2 === 0, followed: k % 2 === 0, ms: 1200 })),
    {
      type: 'game_end', gid: 'g1', t: 20000, id: 'z', passed: false, practice: false, board: encodeBoard(live.board),
    },
  ];
  const text = await buildReport('P'.repeat(22), evs, { analysis: false });
  assert.match(text, /GAMES 1 played/);
  assert.match(text, /1\/1 final boards match/);
  assert.match(text, /3 of 6 moves had a hint/);
  assert.match(text, /followed: 3\/3/);
  assert.match(text, /etapa 1\.1 zen/);
});

test('options', () => {
  assert.equal(parseArgs(['--profile', 'x', '--since', '2026-12-15']).since, Date.parse('2026-12-15'));
  assert.throws(() => parseArgs(['--nope']));
});

test('moves logged after the game ended (gravity behind the result sheet) are ignored, so the final board matches', () => {
  const live = new Game({ seed: 4242, numColors: 4, speed: 'normal' });
  const evs = play(live, 6);
  const endBoard = encodeBoard(live.board);
  evs.push({
    type: 'game_end', gid: 'g1', t: 50000, board: endBoard,
  });
  // the piece that kept falling behind the sheet and locked on its own
  const pair = live.pair;
  live.placeAt(2, 0);
  const r = live.lock();
  evs.push({
    type: 'move', gid: 'g1', t: 60000, i: 6, pair: [pair.axis, pair.child], col: 2, rot: 0, chain: r.chainResult.chain, T: 2,
  });
  const rb = rebuild(start({ speed: 'normal' }), evs);
  assert.deepEqual(rb.issues, []);
  assert.equal(rb.late, 1);
  assert.equal(rb.moves.length, 6);
  assert.equal(rb.same, true);
});

test('the first end wins: a quit after a game_end does not move the reference board', () => {
  const live = new Game({ seed: 4242, numColors: 4, speed: 'zen' });
  const evs = play(live, 5);
  evs.push({ type: 'game_end', gid: 'g1', t: 40000, board: encodeBoard(live.board) });
  evs.push({ type: 'quit', gid: 'g1', t: 90000, board: 'x' });
  const rb = rebuild(start(), evs);
  assert.equal(rb.same, true);
});
