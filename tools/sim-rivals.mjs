// Headless CPU-vs-CPU simulation of the rivals. Usage: node tools/sim-rivals.mjs [seeds=24] [pieces=80]
//   env RIVALS=torre,avara limits the rivals; PART=style|win runs one of the two tables (so rivals can run in parallel).
//   1. style table: each rival (at its hardest rung) against a fixed foe (level 2): average fired chain,
//      fires per 100 pieces, and how often it fires within N pieces of receiving stones.
//   2. beatability: a stand-in player (level 2 search, with extra random mistakes) against each rival at each rung.
import { Match, playMatch, cpuController } from '../public/src/versus/match.js';
import { chooseMove, decisionRng } from '../public/src/versus/cpu.js';
import { RIVALS as ALL } from '../public/src/versus/rivals.js';
import { colHeight, W } from '../public/src/core/board.js';

const ONLY = process.env.RIVALS ? process.env.RIVALS.split(',') : null;
const PART = process.env.PART || 'both';
const RIVALS = ALL.filter((r) => !ONLY || ONLY.includes(r.id));

const SEEDS = Number(process.argv[2]) || 24;
const PIECES = Number(process.argv[3]) || 80;
const WITHIN = 2;

/** Stand-in player: the level-2 search that blunders `slip` of the time (picks among its top moves at random). */
function standIn(seed, slip) {
  return (view) => {
    const rng = decisionRng(seed, view.index, 1);
    const forced = rng.next() < slip ? { next: () => 0, int: (n) => rng.int(n) } : rng;
    return chooseMove({
      level: 2, board: view.board, pairs: view.pairs, own: view.own, opp: view.opp, rng: forced,
    });
  };
}

function styleOf(rival, seed) {
  const foe = cpuController(2, seed);
  const base = cpuController(1, seed, undefined, { rival: rival.id, rung: 'normal' });
  const sp = { n: 0, spread: 0, lean: 0 };
  const me = (view) => {
    const h = Array.from({ length: W }, (_, x) => colHeight(view.board, x));
    sp.n++;
    sp.spread += Math.max(...h) - Math.min(...h);
    sp.lean += Math.abs(h[0] + h[1] - (h[W - 1] + h[W - 2]));
    return base(view);
  };
  const r = playMatch({ seed, a: foe, b: me, maxPieces: PIECES });
  const log = r.match.log;
  let pieces = 0; let fires = 0; let sum = 0; let received = 0; let answered = 0; let gap = 0;
  log.forEach((e, i) => {
    if (e.side === 'cpu') {
      pieces++;
      if (e.chain >= 2) { fires++; sum += e.chain; }
    } else if (e.attack > 0) {
      received++;
      const next = log.slice(i + 1).filter((x) => x.side === 'cpu').slice(0, WITHIN);
      const hit = next.find((x) => x.chain >= 2);
      if (hit) { answered++; gap += Math.abs(hit.chain - e.chain); }
    }
  });
  return {
    pieces, fires, sum, received, answered, gap, n: sp.n, spread: sp.spread, lean: sp.lean,
  };
}

if (PART !== 'win') {
console.log(`seeds=${SEEDS} pieces<=${PIECES} foe=level 2, rival at its hardest rung`);
console.log('rival        avg fired chain  fires/100 pieces  fires <=%d pieces after stones  col spread  side lean  chain gap'.replace('%d', WITHIN));
for (const rival of RIVALS) {
  const t = { pieces: 0, fires: 0, sum: 0, received: 0, answered: 0, gap: 0, n: 0, spread: 0, lean: 0 };
  for (let s = 1; s <= SEEDS; s++) for (const [k, v] of Object.entries(styleOf(rival, s))) t[k] += v;
  const avg = t.fires ? (t.sum / t.fires).toFixed(2) : '-';
  const per100 = ((100 * t.fires) / t.pieces).toFixed(1);
  const resp = t.received ? `${((100 * t.answered) / t.received).toFixed(0)}% (${t.answered}/${t.received})` : '-';
  console.log(`${rival.name.padEnd(12)} ${avg.padStart(14)}  ${per100.padStart(16)}  ${resp.padStart(24)}  ${(t.spread / t.n).toFixed(2).padStart(10)}  ${(t.lean / t.n).toFixed(2).padStart(9)}  ${t.answered ? (t.gap / t.answered).toFixed(2) : '-'}`.padStart(1));
}
}

if (PART !== 'style') {
console.log('\nBeatability: stand-in player wins / matches (decided = a board topped out, otherwise most stones sent)');
for (const slip of [0.2]) {
  console.log(`stand-in: level 2 search, ${Math.round(slip * 100)}% extra random moves`);
  for (const rival of RIVALS) {
    const row = [];
    for (const rung of ['zen', 'slow', 'normal']) {
      let won = 0; let decided = 0; let draws = 0;
      for (let s = 1; s <= SEEDS; s++) {
        const r = playMatch({
          seed: s, a: standIn(s, slip), b: cpuController(1, s, undefined, { rival: rival.id, rung }), maxPieces: PIECES,
        });
        if (r.winner === 'you') won++;
        if (r.winner === 'draw') draws++;
        if (r.decided) decided++;
      }
      row.push(`${rung} ${won}/${SEEDS} (decided ${decided}, draws ${draws})`);
    }
    console.log(`  ${rival.name.padEnd(12)} ${row.join(' | ')}`);
  }
}
}
