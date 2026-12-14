// Last 10 games in localStorage: move logs (boards as digit strings) + cached review analysis.
// In memory a record is {id, date, seed, numColors, speed, startIndex, startBoard, score, maxChain,
// pieces, moves: [{board, pairs, col, rot, chain, score, index}], analysis?: [...]}.

const KEY = 'racimo:games:v1';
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

function readRaw() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeRaw(list) {
  let l = list;
  for (;;) {
    try {
      localStorage.setItem(KEY, JSON.stringify(l));
      return;
    } catch {
      if (l.length <= 1) return; // storage unavailable: the game still works
      l = l.slice(0, Math.max(1, Math.floor(l.length / 2)));
    }
  }
}

/** Newest first. */
export function loadGames() {
  return readRaw().map(unpack);
}

/** Insert or replace by id, keep the newest MAX_GAMES. */
export function saveGameRecord(record) {
  const list = readRaw().filter((g) => g.id !== record.id);
  list.unshift(pack(record));
  writeRaw(list.slice(0, MAX_GAMES));
}
