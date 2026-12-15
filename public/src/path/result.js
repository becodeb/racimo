// View model of the end-of-game result sheet. Pure: numbers in, a small description of what to draw out.
// The sheet is visual: one big outcome word, a row of 2-3 stat tiles, the checkpoint as dots and at most one short
// sentence. Everything it needs is computed here so it can be tested without a DOM.

import { lonePer30 } from './goals.js';
import { allows } from './concepts.js';

export const OUTCOME_WORD = {
  win: '¡Lo lograste!', near: 'Casi', retry: 'Otra vez', done: 'Partida lista', won: '¡Ganaste!',
};

const bestChainOf = (moves) => moves.reduce((m, x) => Math.max(m, x.chain || 0), 0);
const lonesOf = (moves, limit = Infinity) => moves.slice(0, limit).filter((m) => m.chain === 1).length;

/** 'win' | 'near' | 'retry' | 'done' (not verifiable). "Casi" is a miss that was within reach, "Otra vez" is not. */
export function outcomeOf({
  goal, passed, unverified = false, moves, won = false,
}) {
  if (unverified) return 'done';
  if (passed) return goal.type === 'beatCpu' ? 'won' : 'win';
  const best = bestChainOf(moves);
  if (goal.type === 'lonePopsAtMost') {
    const lone = lonesOf(moves, goal.pieces);
    return moves.length >= goal.pieces && lone <= goal.max + 2 ? 'near' : 'retry';
  }
  if (goal.type === 'fireChainAtLeast') return best >= Math.max(2, goal.n - 1) ? 'near' : 'retry';
  return won ? 'won' : 'retry';
}

export const PRACTICE_LINE = 'Con pistas cuenta como práctica.';
export const FASTER_LINE = 'Ahora más rápido';

/** What the dots mean, in terms of what is missing: never "2 de 3", which reads like he has 2 of 3. */
export function dotsLabelOf(status) {
  if (!status) return '';
  const passes = status.passes ?? status.last.filter(Boolean).length;
  const left = Math.max(0, status.need - passes);
  if (left === 0) return 'Aprobado';
  return left === 1 ? 'Te falta 1 aprobado para pasar' : `Te faltan ${left} aprobados para pasar`;
}

/** Dots of the checkpoint, oldest first, padded with pending ones: ['pass','fail','pending']. */
export function checkpointDots(status) {
  if (!status) return null;
  const done = status.last.slice().reverse().map((p) => (p ? 'pass' : 'fail'));
  while (done.length < status.of) done.push('pending');
  return done.slice(0, status.of);
}

/** One sentence (or null): the single most useful thing. Focus first when it applies, then progress. */
export function oneLine({
  focus, cur, prev, prevBestChain = 0, announced = false, allowed = null,
}) {
  const line = oneLineRaw({
    focus, cur, prev, prevBestChain, announced,
  });
  return line && allows(line, allowed) ? line : null; // a line that needs an idea from a later stage is never said
}

function oneLineRaw({
  focus, cur, prev, prevBestChain, announced,
}) {
  if (!cur) return null;
  if (cur.chain >= 2 && prevBestChain < 2 && !announced) return `Tu primera cadena de ${cur.chain} armada por vos.`;
  const n = cur.pieces;
  if (focus === 'trigger' && n >= 5) {
    if (cur.covered === 0) return 'Guardaste el disparador en todas las piezas.';
    if (cur.covered / n <= 0.3) return `Guardaste el disparador en ${n - cur.covered} de ${n} piezas.`;
    return `Tapaste el disparador ${cur.covered} ${cur.covered === 1 ? 'vez' : 'veces'}.`;
  }
  if (focus === 'join' && n >= 5) {
    if (cur.isolated / n <= 0.15) return `Juntaste bien ${n - cur.isolated} de ${n} piezas.`;
    return `Quedaron ${cur.isolated} bolitas solas.`;
  }
  if (focus === 'lone' && n >= 5 && cur.lone === 0) return 'Ningún grupo suelto reventado.';
  if (focus === 'stairs' && cur.pot >= 2) return `Llegaste a tener lista una cadena de ${cur.pot}.`;
  if (cur.chain >= 3 && cur.chain > prevBestChain) return `Tu cadena más larga hasta ahora: ${cur.chain}.`;
  if (prev && lonePer30(cur) < lonePer30(prev) - 0.4) return 'Reventaste menos sueltos que la vez pasada.';
  return null;
}

/**
 * resultView({goal, passed, unverified, stageDone, stageId, moves, goalPieces, status, won, focus, cur, prev, prevBestChain,
 *             ladder, playedId, phaseDone})
 *   -> {outcome, word, tiles: [{id, big, label, ...}], dots, dotsLabel, line, ladder, playedId}
 * `ladder` is path/progress.js ladderState() after the try was recorded and `playedId` the rung this game was played
 * at: the sheet shows the rungs with the one he played highlighted. After a rung pass (the stage is not done) the one
 * sentence is "Ahora más rápido".
 * Tiles: 'lone' dots against the limit, 'chain' chained bolitas against the target, 'pieces' a small bar.
 */
export function resultView(inp) {
  const {
    goal, moves, stageDone = false, stageId = 0, won = false, practice = false, ladder = [], playedId = 0, phaseDone = false,
  } = inp;
  const status = practice ? null : (inp.status || null);
  const outcome = practice ? 'done' : outcomeOf(inp);
  const word = stageDone ? `¡Etapa ${stageId} lista!` : OUTCOME_WORD[outcome];
  const best = bestChainOf(moves);
  const placed = moves.length;
  const tiles = [];
  if (goal.type === 'lonePopsAtMost') {
    const lone = lonesOf(moves, goal.pieces);
    const shown = Math.max(goal.max, lone);
    tiles.push({
      id: 'lone',
      big: `${lone}/${goal.max}`,
      label: 'sueltos',
      limit: goal.max,
      dots: Array.from({ length: shown }, (_, i) => ({ on: i < lone, over: i >= goal.max })),
      ok: lone <= goal.max,
    });
  }
  const target = goal.type === 'fireChainAtLeast' ? goal.n : 0;
  if ((goal.type !== 'lonePopsAtMost' || best >= 2) && (!inp.allowed || inp.allowed.has('chain'))) {
    tiles.push({
      id: 'chain',
      big: best >= 2 ? `x${best}` : '-',
      label: 'cadena',
      chain: best >= 2 ? best : 0,
      target,
      ok: target ? best >= target : best >= 2,
    });
  }
  const of = inp.goalPieces || goal.pieces || placed || 1;
  tiles.push({
    id: 'pieces', big: String(placed), label: 'piezas', frac: Math.min(1, placed / of), of: inp.goalPieces || goal.pieces || 0,
  });
  return {
    outcome,
    word,
    tiles,
    // The ladder already says "passed" for a rung that needs a single pass: no dots to repeat it.
    dots: status && ladder.length && status.need === 1 && status.done ? null : checkpointDots(status),
    dotsLabel: status && ladder.length && status.need === 1 && status.done ? '' : dotsLabelOf(status),
    line: practice ? PRACTICE_LINE : (phaseDone && !stageDone && ladder.length ? FASTER_LINE : oneLine(inp)),
    won: outcome === 'won' || won,
    ladder,
    playedId,
  };
}

/** The goal in a few words, for the card shown before the game. */
export function goalShort(goal) {
  if (goal.type === 'lonePopsAtMost') return `${goal.pieces} piezas, hasta ${goal.max} ${goal.max === 1 ? 'suelto' : 'sueltos'}`;
  if (goal.type === 'fireChainAtLeast') return `Disparar una cadena de ${goal.n}`;
  if (goal.type === 'beatCpu') return 'Ganarle a la máquina';
  return '';
}
