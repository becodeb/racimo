// Past games live in the progress store (log "games"): light metrics for the last 300, move logs
// (boards as digit strings) + cached review analysis only for the last 10.
// In memory a record is {id, date, seed, numColors, speed, startIndex, startBoard, score, maxChain,
// pieces, moves: [{board, pairs, col, rot, chain, score, index}], analysis?: [...]}.

import { store } from '../progress/store.js';

const MAX_GAMES = 10;
const MAX_MOVES = 240;

export const encodeBoard = (b) => Array.from(b, (v) => String(v)).join('');
export const decodeBoard = (s) => Uint8Array.from(s, (c) => Number(c));

function pack(r) {
  return {
    id: r.id,
    date: r.date,
    seed: r.seed,
    numColors: r.numColors,
    speed: r.speed,
    startIndex: r.startIndex,
    startBoard: r.startBoard ? encodeBoard(r.startBoard) : null,
    score: r.score,
    maxChain: r.maxChain,
    pieces: r.pieces,
    moves: r.moves.slice(0, MAX_MOVES).map((m) => [
      encodeBoard(m.board), m.pairs[0].axis, m.pairs[0].child, m.pairs[1].axis, m.pairs[1].child,
      m.pairs[2].axis, m.pairs[2].child, m.col, m.rot, m.chain, m.score, m.index,
    ]),
    analysis: r.analysis || null,
  };
}

function unpack(p) {
  return {
    ...p,
    saved: true,
    startBoard: p.startBoard ? decodeBoard(p.startBoard) : null,
    moves: p.moves.map((a) => ({
      board: decodeBoard(a[0]),
      pairs: [{ axis: a[1], child: a[2] }, { axis: a[3], child: a[4] }, { axis: a[5], child: a[6] }],
      col: a[7], rot: a[8], chain: a[9], score: a[10], index: a[11],
    })),
  };
}

/** Newest first, only the games that still carry their move log. */
export function loadGames() {
  return store.log('games').filter((e) => e.rec).slice(0, MAX_GAMES).map((e) => unpack(e.rec));
}

/** Insert or replace by id; the store keeps metrics for 300 games and move logs for the newest 10. */
export function saveGameRecord(record) {
  store.upsert('games', {
    id: record.id,
    t: record.date,
    seed: record.seed,
    colors: record.numColors,
    speed: record.speed,
    pieces: record.pieces,
    score: record.score,
    maxChain: record.maxChain,
    rec: pack(record),
  });
}
