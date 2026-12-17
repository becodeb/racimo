// Prints a table of real positions: grade, the older por qué wording and the new purposeful one (coach/purpose.js).
// usage: node tools/why-table.mjs [stage=2] [rows=10] [seed=7]
import { mulberry32 } from '../public/src/core/index.js';
import { applyPlacement, enumeratePlacements } from '../public/src/core/piece.js';
import { handle } from '../public/src/ai/handlers.js';
import { mentorSay } from '../public/src/coach/mentor.js';
import { allowedAtStage } from '../public/src/path/concepts.js';
import { newBoard } from '../public/src/core/board.js';

export async function samplePositions({ stage = 2, n = 10, seed = 7, colors = 4 } = {}) {
  const r0 = mulberry32(seed);
  const rng = () => r0.next();
  const pairOf = () => ({ axis: 1 + Math.floor(rng() * colors), child: 1 + Math.floor(rng() * colors) });
  let board = newBoard();
  const allowed = [...allowedAtStage(stage)];
  const out = [];
  let guard = 0;
  while (out.length < n && guard++ < 400) {
    const pairs = [pairOf(), pairOf(), pairOf()];
    const places = enumeratePlacements(board, pairs[0]);
    if (!places.length) { board = newBoard(); continue; }
    const r = rng();
    const probe = await handle('analyzeMove', { board, pairs, col: 0, rot: 0, index: guard, allowed, goal: 'build', target: 2 });
    let pick;
    if (r < 0.4) pick = probe.best;
    else if (r < 0.7) pick = probe.top[Math.min(probe.top.length - 1, 1 + Math.floor(rng() * 2))];
    else pick = places[Math.floor(rng() * places.length)];
    const a = await handle('analyzeMove', { board, pairs, col: pick.col, rot: pick.rot, index: guard, allowed, goal: 'build', target: 2 });
    if (guard > 12) out.push({ board, pair: pairs[0], a, allowed });
    const ap = applyPlacement(board, pairs[0], pick.col, pick.rot);
    board = ap.board;
    if (a.grade === 'error' && rng() < 0.3) board = newBoard();
  }
  return out;
}

if (process.argv[1] && process.argv[1].endsWith('why-table.mjs')) {
  const stage = Number(process.argv[2] || 2);
  const n = Number(process.argv[3] || 10);
  const seed = Number(process.argv[4] || 7);
  const rows = await samplePositions({ stage, n: n * 3, seed });
  const seen = new Set();
  const pick = [];
  for (const r of rows) { // a spread of grades
    const k = `${r.a.grade}:${(r.a.purpose && r.a.purpose.text) || ''}`;
    if (seen.has(k) || !r.a.purpose) continue;
    seen.add(k); pick.push(r);
  }
  const al = new Set(allowedAtStage(stage));
  for (const r of pick.slice(0, n)) {
    const old = mentorSay({ analysis: { ...r.a, purpose: null }, pair: r.pair, allowed: al });
    const neu = mentorSay({ analysis: r.a, pair: r.pair, allowed: al });
    console.log(`[${r.a.grade}] OLD: ${old.why || '(vacío)'}\n          NEW: ${neu.why}   <${neu.why.length}${neu.why.length <= 70 ? ' inline' : ' por qué'}>\n`);
  }
}
