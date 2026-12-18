// "Encontrá la cadena": untimed positions with a chain ready and a piece that fires it (pure, no DOM).
//
// Two steps per position, both on the board, with almost no words:
//   1. "¿En qué orden explotan?": he taps the groups in the order they pop; a right tap numbers the group, a wrong one plays the
//      fall step by step and he tries again (readChain / judgeTap / fallFrames).
//   2. "Poné la pieza que la dispara": he places the given pair; every placement that fires the whole chain counts, judged by the
//      engine itself (firesAll), not by a list.
// The positions come from a fixed bank (coach/chainbank.js, built by tools/gen-chain-bank.mjs), filtered to his stage.
//
// Position shape: {id, n, board: 12 text rows (top first), pairs: [{axis, child} x3], answers: [{col, rot}], cells}

import { parseBoard, formatBoard } from '../core/index.js';
import { W, resolveChain } from '../core/board.js';
import { applyPlacement } from '../core/piece.js';
import { detectChains } from '../ai/chains.js';
import { resolveTracked } from '../ai/tracked.js';
import { CHAIN_BANK } from './chainbank.js';
import { replayFrames } from './replay.js';
import { cellCount } from './ideas.js';

export const FIND = {
  count: 3, // positions in the daily warm-up
  extraCount: 5, // positions of the "Seguir jugando" entry
  triesBeforeShow: 3, // wrong tries (order or piece) before the answer is shown
  from: 2, // the first stage with it: chains are met in stage 2
};

/** Longest chain he is asked to read at a stage: 2 and 3 first, 4 once the stairs and sandwiches are known. */
export const maxChainAt = (stage) => (!stage || stage >= 4 ? 4 : 3);

const pairOf = ([axis, child]) => ({ axis, child });

/** The fixed bank as positions. */
export function chainPositions(bank = CHAIN_BANK) {
  return bank.map((e, i) => ({
    id: `cb${i}`,
    n: e.n,
    board: e.b,
    pairs: e.p.map(pairOf),
    answers: e.a.map(([col, rot]) => ({ col, rot })),
    cells: cellCount(parseBoard(e.b)),
  }));
}

/** Does the placement fire a chain at least as long as the one that was ready? Graded by the engine. */
export function firesAll(position, placement) {
  if (!placement) return false;
  const r = applyPlacement(parseBoard(position.board), position.pairs[0], placement.col, placement.rot);
  return !!r && r.chainResult.chain >= position.n;
}

/**
 * What step 1 needs, from the board alone: the trigger the chain is ready for and the pop order of the cells.
 * {n, board, withTrigger, trigger: {color, cells: [{x, y}]}, added: [cell idx], stepOf: Int8Array, groups: [[cell idx] per step]}.
 * Returns null unless every step of the chain pops one single group (so the numbers are 1, 2, 3 without ties).
 */
export function readChain(board) {
  const det = detectChains(board, { full: false, top: 1 });
  const t = det.best;
  if (!t || t.chain < 2) return null;
  const detail = resolveChain(det.boardWithTrigger, { detail: true });
  if (detail.steps.some((s) => s.groups.length !== 1)) return null;
  const tr = resolveTracked(det.boardWithTrigger);
  const groups = tr.steps.map((s) => s.cells.slice().sort((a, b) => a - b));
  return {
    n: tr.chain,
    board,
    withTrigger: det.boardWithTrigger,
    trigger: { color: t.color, cells: t.added.map((i) => ({ x: i % W, y: (i / W) | 0 })) },
    added: t.added.slice(),
    stepOf: tr.stepOf,
    groups,
  };
}

/**
 * A tap on cell `idx` while `done` groups are numbered: {kind: 'none'} (empty, a ball that never pops, a group already
 * numbered), {kind: 'right', step} (the next one to pop) or {kind: 'wrong', step} (one that pops later).
 */
export function judgeTap(read, done, idx) {
  const s = idx >= 0 && idx < read.stepOf.length ? read.stepOf[idx] : 0;
  if (!s || s <= done) return { kind: 'none' };
  return { kind: s === done + 1 ? 'right' : 'wrong', step: s };
}

/** The numbered groups and glow marks of the first `done` steps: {numbers: Map(idx -> step), marks}. */
export function numbered(read, done) {
  const numbers = new Map();
  const cells = [];
  for (let k = 0; k < done; k++) {
    for (const i of read.groups[k]) {
      numbers.set(i, k + 1);
      cells.push({ x: i % W, y: (i / W) | 0, v: read.withTrigger[i] });
    }
  }
  return { numbers, marks: cells.length ? [{ cells, style: 'glow' }] : null };
}

/** The step-1 frame for `done` numbered groups (the trigger is drawn as the "+" ghost, the groups as they will be). */
export function orderFrame(read, done, caption) {
  const { numbers, marks } = numbered(read, done);
  return {
    board: read.board,
    annotations: { trigger: { color: read.trigger.color, cells: read.trigger.cells }, numbers },
    marks,
    tags: null,
    caption,
  };
}

/** The fall, step by step, as self-advancing replay frames (the same ones the coach uses), captions cut to a word or two. */
export function fallFrames(read) {
  const frames = replayFrames({ board: read.withTrigger, first: 'trigger', trigger: read.added });
  return frames.map((f, k) => ({
    ...f,
    caption: k < read.n ? `Paso ${k + 1}` : `Cadena de ${read.n}`,
    ...(k === frames.length - 1 ? {} : { auto: k === 0 ? 900 : 1100 }),
  }));
}

/** Concept gate: the positions of a stage (chains up to maxChainAt). */
export const allowedPositions = (stage, bank = chainPositions()) => bank.filter((p) => p.n <= maxChainAt(stage));

/** Deterministic shuffle (a tiny LCG), so a set is reproducible from its seed. */
function shuffle(list, seed) {
  const a = list.slice();
  let s = (seed >>> 0) || 1;
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * buildSet({stage, count, seed, recent, bank}) -> positions: the ones he has not seen lately first, the shortest chains first
 * (a 2 before a 3), never the same position twice. `recent` are ids shown in earlier sessions.
 */
export function buildSet({
  stage = 2, count = FIND.count, seed = 1, recent = [], bank = chainPositions(),
} = {}) {
  const old = new Set(recent);
  const pool = shuffle(allowedPositions(stage, bank), seed);
  const fresh = [...pool.filter((p) => !old.has(p.id)), ...pool.filter((p) => old.has(p.id))];
  const picked = [];
  // a mix of lengths when the stage allows several: the first is the shortest one, the rest follow the shuffle
  const shortest = Math.min(...fresh.map((p) => p.n));
  const first = fresh.find((p) => p.n === shortest);
  if (first) picked.push(first);
  for (const p of fresh) if (picked.length < count && !picked.includes(p)) picked.push(p);
  return picked.sort((a, b) => a.n - b.n || a.cells - b.cells);
}

/** The text rows of a board (for the generator and the tests). */
export const rowsOf = (board) => formatBoard(board, 12);
