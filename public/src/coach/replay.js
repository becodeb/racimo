// "Mirá cómo explotaría": the plan behind a hint and the step-by-step replay of a chain.
// Pure (runs in the worker and in Node). Frames are {board, annotations, marks, caption, play?}; the UI draws
// them and animates `play` (one step of the chain: its pop, then the fall).

import {
  W, resolveChain, colHeight,
} from '../core/board.js';
import { applyPlacement } from '../core/piece.js';
import { detectChains } from '../ai/chains.js';
import { placementCells } from '../ai/util.js';
import { colorName, COLOR_NAMES } from '../ai/names.js';
import {
  art, arts, plu, cap1,
} from './natural.js';

const fmt = (n) => new Intl.NumberFormat('es-AR').format(n);
const MASC = new Set(Object.values(COLOR_NAMES));
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);

/** What the player has to add to fire the chain: "un rojo" / "2 rojos, uno sobre otro". */
function addText(color, needed) {
  if (needed === 1) return `${MASC.has(colorName(color)) ? 'un' : 'una'} ${colorName(color)}`;
  return `${needed} ${plu(color)}`;
}

/**
 * One caption per step of the chain, from the tracked resolve data of `board` (all pieces already in place).
 * opts.first: 'trigger' (the step-1 group is completed by the cells the player still adds) | 'piece' (by the
 * placed piece) | 'plain'. opts.trigger: cell indexes of the added trigger bolitas.
 * Returns {captions, steps, chain, score}.
 */
export function chainCaptions(board, opts = {}) {
  const res = resolveChain(board, { detail: true });
  const trig = new Set(opts.trigger || []);
  const captions = res.steps.map((step, k) => {
    const clauses = step.groups.map((g) => {
      const c = g.color;
      const n = g.cells.length;
      if (k === 0) {
        if (opts.first === 'trigger' && g.cells.some((i) => trig.has(i))) {
          const added = g.cells.filter((i) => trig.has(i)).length;
          return `con ${added === 1 ? art(c) : `${added} ${plu(c)}`} que agregás se juntan ${n} ${plu(c)}`;
        }
        if (opts.first === 'piece') return `tu pieza completa un grupo de ${n} ${plu(c)}`;
        return `se juntan ${n} ${plu(c)}`;
      }
      const prev = res.steps[k - 1];
      // everything at or above the lowest hole of its column dropped when the previous step cleared
      const hole = new Map();
      for (const i of [...prev.poppedCells, ...prev.garbageCells]) {
        const x = i % W;
        hole.set(x, Math.min(hole.get(x) ?? 99, (i / W) | 0));
      }
      const moved = g.cells.filter((i) => (hole.get(i % W) ?? 99) <= ((i / W) | 0));
      const away = list([...new Set(prev.groups.map((p) => p.color))].map((v) => arts(v)));
      if (moved.length === 0) return `se juntan ${n} ${plu(c)}`;
      const cols = [...new Set(moved.map((i) => (i % W) + 1))].sort((a, b) => a - b);
      const where = cols.length === 1 ? `de la columna ${cols[0]}` : `de las columnas ${list(cols.map(String))}`;
      const mv = moved.length === 1 ? `${art(c)} ${where} baja` : `${moved.length} ${plu(c)} ${where} bajan`;
      const rest = n - moved.length;
      const restCols = [...new Set(g.cells.filter((i) => !moved.includes(i)).map((i) => (i % W) + 1))].sort((a, b) => a - b);
      const sameCols = restCols.every((x) => cols.includes(x));
      const restWhere = sameCols ? '' : ` ${restCols.length === 1 ? `de la columna ${restCols[0]}` : `de las columnas ${list(restCols.map(String))}`}`;
      const m = MASC.has(colorName(c));
      const restWho = rest === 1 ? `${m ? 'al otro' : 'a la otra'} ${colorName(c)}` : `a ${m ? 'los' : 'las'} otr${m ? 'os' : 'as'} ${rest} ${plu(c)}`;
      const tail = rest > 0 ? ` y ${moved.length === 1 ? 'toca' : 'tocan'} ${restWho}${restWhere}` : ' y se juntan';
      return `al irse ${away}, ${mv}${tail}`.replace(' a el ', ' al ');
    });
    const verb = step.groups.length > 1 ? 'explotan a la vez' : 'explotan';
    return `Paso ${k + 1}: ${clauses.join('; ')}: ${verb}.`;
  });
  return {
    captions, steps: res.steps, chain: res.chain, score: res.score, board: res.board,
  };
}

/** Frames: [intro?] + one per chain step (with its animation) + the result. */
export function replayFrames({
  board, intro = null, first = 'plain', trigger = [],
}) {
  const cc = chainCaptions(board, { first, trigger });
  const frames = [];
  if (intro) frames.push(intro);
  cc.steps.forEach((step, k) => {
    frames.push({
      board: step.before,
      annotations: { numbers: new Map(step.poppedCells.map((i) => [i, k + 1])), rings: step.poppedCells.slice() },
      marks: null,
      caption: cc.captions[k],
      play: step,
    });
  });
  if (cc.chain > 0) {
    frames.push({
      board: cc.board, annotations: null, marks: null, caption: `Listo: cadena de ${cc.chain}, ${fmt(cc.score)} puntos.`,
    });
  }
  return frames;
}

const ghostCells = (cells) => cells.filter((c) => c.y < 12).map((c) => ({ x: c.x, y: c.y, v: c.v }));

/**
 * planFor({board, pairs, best, before}) -> plan | null. `best` is the search's best move (bestMoves entry),
 * `before` the detectChains of the board. The plan says in words which chain the move builds toward and carries
 * what the replay needs (JSON/structured-clone friendly).
 *   kind: 'fire' (this move fires) | 'ready' (leaves a chain ready) | 'later' (the next known pieces make it ready)
 */
export function planFor({
  board, pairs, best, before,
}) {
  const own = placementCells(board, pairs[0], best.col, best.rot);
  const placed = ghostCells(own);
  if (best.chainResult.chain >= 2) {
    const dropped = board.slice();
    for (const c of own) if (c.y < 14) dropped[c.y * W + c.x] = c.v;
    return {
      kind: 'fire', chain: best.chainResult.chain, text: `Esto la dispara: cadena de ${best.chainResult.chain}.`, board: dropped, placed, future: [], trigger: null,
    };
  }
  let b = best.board;
  const future = [];
  let det = detectChains(b);
  if (!(det.best && det.best.chain >= 2)) {
    // look ahead along the searched line, as long as nothing fires on the way
    for (let k = 1; k < best.line.length && k < pairs.length; k++) {
      const pl = best.line[k];
      const cells = placementCells(b, pairs[k], pl.col, pl.rot);
      const ap = applyPlacement(b, pairs[k], pl.col, pl.rot);
      if (ap.chainResult.chain > 0) return null;
      future.push(...cells.map((c) => ({ x: c.x, y: c.y, v: c.v })));
      b = ap.board;
      det = detectChains(b);
      if (det.best && det.best.chain >= 2) break;
    }
    if (!(det.best && det.best.chain >= 2)) return null;
  }
  const t = det.best;
  const how = `después la disparás con ${addText(t.color, t.needed)} en la columna ${t.col + 1}`;
  let text;
  if (future.length) text = `Esto prepara una cadena de ${t.chain}: con las próximas piezas queda lista y ${how}.`;
  else if (before.chain >= 2 && t.chain <= before.chain) text = `Esto cuida tu cadena de ${t.chain}: ${how}.`;
  else text = `Esto arma tu cadena de ${t.chain}: ${how}.`;
  return {
    kind: future.length ? 'later' : 'ready',
    chain: t.chain,
    text,
    board: best.board,
    placed,
    future: ghostCells(future),
    trigger: { color: t.color, col: t.col, needed: t.needed },
    stepBoard: det.boardWithTrigger,
    triggerCells: t.added,
    triggerAnnotation: { color: t.color, cells: t.added.map((i) => ({ x: i % W, y: (i / W) | 0 })) },
  };
}

/** Frames for a plan from planFor (or from visionPlan). */
export function planFrames(plan) {
  if (plan.kind === 'fire') {
    const intro = {
      board: plan.board,
      annotations: null,
      marks: plan.placed.length ? [{ cells: plan.placed, style: 'hint' }] : null,
      caption: 'Así queda al soltar la pieza: ya se completa un grupo. Tocá Siguiente y mirá cómo sigue.',
    };
    return replayFrames({ board: plan.board, intro, first: 'piece' });
  }
  const marks = [];
  if (plan.placed && plan.placed.length) marks.push({ cells: plan.placed, style: 'hint' });
  if (plan.future && plan.future.length) marks.push({ cells: plan.future, style: 'future' });
  const caption = plan.future && plan.future.length
    ? 'Así queda con tu jugada. Lo punteado todavía no está: son las piezas que vienen. Las bolitas con + son las que faltan para disparar.'
    : plan.placed && plan.placed.length
      ? 'Así queda con tu jugada. Las bolitas con + todavía no están: son las que agregás para disparar.'
      : 'Así está tu tablero. Las bolitas con + todavía no están: son las que agregás para disparar.';
  const intro = {
    board: plan.board,
    annotations: { trigger: plan.triggerAnnotation },
    marks: marks.length ? marks : null,
    caption,
  };
  return replayFrames({
    board: plan.stepBoard, intro, first: 'trigger', trigger: plan.triggerCells,
  });
}

/** Plan for the chain a board already has ready (Visión). */
export function visionPlan(board) {
  const det = detectChains(board);
  const t = det.best;
  if (!t || t.chain < 2) return null;
  return {
    kind: 'ready',
    chain: t.chain,
    text: '',
    board,
    placed: [],
    future: [],
    trigger: { color: t.color, col: t.col, needed: t.needed },
    stepBoard: det.boardWithTrigger,
    triggerCells: t.added,
    triggerAnnotation: { color: t.color, cells: t.added.map((i) => ({ x: i % W, y: (i / W) | 0 })) },
  };
}

export { colHeight, cap1 };
