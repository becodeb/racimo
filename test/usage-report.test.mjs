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

test('the report counts the weak moves shown, retried and solved, and the instruction cards of the speed drill', async () => {
  const evs = [
    { type: 'app_open', t: 500, id: 'a' },
    { type: 'fix', state: 'shown', src: 'game', id: 'f1', t: 1000 },
    { type: 'fix', state: 'shown', src: 'game', id: 'f2', t: 1001 },
    { type: 'fix', state: 'retried', src: 'game', id: 'f1', t: 1002 },
    { type: 'fix', state: 'attempt', src: 'game', id: 'f1', good: false, attempt: 1, t: 1003 },
    { type: 'fix', state: 'solved', src: 'game', id: 'f1', attempts: 2, ms: 9000, t: 1004 },
    { type: 'fix', state: 'skipped', src: 'game', id: 'f2', t: 1005 },
    { type: 'fix', state: 'redo_start', n: 1, t: 2000 },
    { type: 'fix', state: 'shown', src: 'redo', id: 'f2', t: 2001 },
    { type: 'fix', state: 'solved', src: 'redo', id: 'f2', attempts: 1, ms: 4000, t: 2002 },
    { type: 'speed_ask', pos: 0, idea: 'fire2', tapped: true, wait: true, ms: 3200, t: 3000 },
    { type: 'speed_ask', pos: 1, idea: 'fire2', tapped: false, wait: false, ms: 1500, t: 3001 },
  ];
  const text = await buildReport('P'.repeat(22), evs, { analysis: false });
  assert.match(text, /after a game: shown 2 {2}retried 1 {2}skipped 1 {2}solved 1 \(1 positions\)/);
  assert.match(text, /next-session warm-up: started 1 {2}shown 1 {2}solved 1/);
  assert.match(text, /instruction card before the clock: 2x, tapped Listo 1, auto 1/);
});

test('the report tells the "Seguir jugando" games apart by submode and never files them under a rung', async () => {
  const mk = (gid, submode, extra = {}) => ({
    type: 'game_start', gid, t: 1000, mode: 'practice', source: 'extra', submode, seed: 11, colors: 4, speed: 'zen', stage: 2, rung: 3, guided: true, startIndex: 0, startBoard: null, ...extra,
  });
  const live = new Game({ seed: 11, numColors: 4, speed: 'zen' });
  const moves = [];
  let t = 2000;
  for (let k = 0; k < 6; k++) {
    const pl = legalPlacements(live.board, live.pair)[k % 4];
    const pair = live.pair;
    live.placeAt(pl.col, pl.rot);
    const r = live.lock();
    const e = live.moveLog[live.moveLog.length - 1];
    moves.push({
      type: 'move', gid: 'c1', t: t += 500, mode: 'practice', i: e.index, pair: [pair.axis, pair.child], col: e.col, rot: e.rot, chain: r.chainResult.chain, hint: k === 2,
    });
  }
  live.undo(); // the undo event below takes the last piece back
  const evs = [
    mk('c1', 'coach'),
    ...moves,
    { type: 'undo', gid: 'c1', t: 9000, mode: 'practice' },
    { type: 'game_end', gid: 'c1', t: 9500, extra: true, submode: 'coach', board: encodeBoard(live.board) },
    mk('t1', 'timeattack', { speed: 'slow' }),
    { type: 'game_end', gid: 't1', t: 9900, extra: true, submode: 'timeattack', score: 840, board: '0'.repeat(78) },
  ];
  const text = await buildReport('P'.repeat(22), evs, { analysis: false });
  assert.match(text, /GAMES by stage and speed\n\s+seguir coach zen\s+1 games/);
  assert.match(text, /seguir timeattack slow\s+1 games/);
  assert.doesNotMatch(text, /etapa 2\.3/);
  assert.match(text, /SEGUIR JUGANDO[^\n]*\n\s+coach\s+1 games\s+5 pieces\s+1 finished/);
  assert.match(text, /hints 1 {2}undos 1/);
  assert.match(text, /timeattack\s+1 games[^\n]*best score 840/);
});

test('the report has a section for "Encontrá la cadena": order and piece per position, by source and chain length', async () => {
  const f = (state, extra = {}) => ({ type: 'findchain', state, t: 1000 + Math.random(), ...extra });
  const evs = [
    f('start', { src: 'session' }),
    f('shown', { pos: 'cb1', n: 2, src: 'session' }), f('order_right', { step: 1 }), f('order_right', { step: 2 }), f('fired', { pos: 'cb1', n: 2, tries: 1, ms: 12000, hinted: false }),
    f('shown', { pos: 'cb2', n: 3, src: 'session' }), f('order_right', { step: 1 }), f('order_wrong', { step: 3, expected: 2, tries: 1 }), f('order_right', { step: 2 }), f('order_right', { step: 3 }),
    f('place_wrong', { tries: 1 }), f('fired', { pos: 'cb2', n: 3, tries: 2, ms: 30000, hinted: true }),
    f('shown', { pos: 'cb3', n: 3, src: 'seguir' }), f('order_wrong', { step: 2, tries: 1 }), f('order_wrong', { step: 3, tries: 2 }), f('order_wrong', { step: 2, tries: 3 }), f('gave_up', { pos: 'cb3', n: 3, at: 'order', tries: 3 }),
    f('place_wrong', { tries: 1 }), f('place_wrong', { tries: 2 }), f('place_wrong', { tries: 3 }), f('gave_up', { pos: 'cb3', n: 3, at: 'place', tries: 3 }),
    f('end', { src: 'session' }),
  ].map((e, i) => ({ ...e, t: 1000 + i, id: `ev${i}` }));
  const text = await buildReport('P'.repeat(22), evs, { analysis: false });
  assert.match(text, /FIND THE CHAIN/);
  assert.match(text, /session\s+2 shown\s+order right at the first try\s+50%\s+fired\s+100% \(first piece 50%\)\s+gave up 0/);
  assert.match(text, /seguir\s+1 shown\s+order right at the first try\s+0%\s+fired\s+0% \(first piece 0%\)\s+gave up 1/);
  assert.match(text, /chain 3\s+2 shown/);
  assert.match(text, /taps: 5 right, 4 wrong \(fall shown\)\s+wrong pieces 4\s+gave up at the order 1, at the piece 1/);
  assert.match(text, /median time to fire 21\.0s, hinted 1 of 2/);
});

test('the notes section counts whys shown inline apart from notes opened, per kind', async () => {
  const shown = (note, kind, t, over = {}) => ({
    type: 'note_shown', gid: 'g1', t, note, kind, i: note, text: 'x', ...over,
  });
  const evs = [
    { type: 'app_open', t: 500, id: 'a' },
    shown(1, 'praise', 1000, { inline: true }),
    shown(2, 'praise', 2000, { inline: true }),
    shown(3, 'praise', 3000),
    { type: 'note_hold', gid: 'g1', note: 3, t: 3500, ms: 600 },
    shown(4, 'weak', 5000, { inline: true }),
    shown(5, 'weak', 6000),
    shown(6, 'weak', 7000),
    { type: 'porque_open', gid: 'g1', note: 6, t: 7500 },
    // an old event without the flag is a note that needed a tap, and was not opened
    shown(7, 'hint', 9000),
  ];
  const text = await buildReport('P'.repeat(22), evs, { analysis: false });
  const lines = text.split('\n');
  const row = (kind) => lines.find((l) => l.trim().startsWith(kind) && l.includes('inline'));
  assert.match(row('praise'), /shown\s+3\s+inline\s+2\s+opened\s+1\/1\s+100%/);
  assert.match(row('weak'), /shown\s+3\s+inline\s+1\s+opened\s+1\/2\s+50%/);
  assert.match(row('hint'), /shown\s+1\s+inline\s+0\s+opened\s+0\/1\s+0%/);
});
