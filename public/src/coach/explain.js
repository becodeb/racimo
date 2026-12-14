// Reason generator: compares what the player did with the engine's best placement and says why,
// in plain Spanish. Pure; runs in Node and in the worker.

import { W, VISIBLE, colHeight } from '../core/board.js';
import { samePlacement, placementCells } from '../ai/util.js';
import { colorName } from '../ai/names.js';
import {
  GRADE_LABEL, cap, balls, describePlacement,
} from './text.js';

/** Value-loss thresholds (evaluator units, see ai/evaluate.js) for each grade. */
export const GRADE_THRESHOLDS = { excelente: 3, bien: 14, imprecision: 40 };

export function gradeFor(loss) {
  if (loss <= GRADE_THRESHOLDS.excelente) return 'excelente';
  if (loss <= GRADE_THRESHOLDS.bien) return 'bien';
  if (loss <= GRADE_THRESHOLDS.imprecision) return 'imprecision';
  return 'error';
}

function groupSizeAt(b, i) {
  const c = b[i];
  if (!c) return 0;
  const seen = new Set([i]);
  const st = [i];
  while (st.length) {
    const j = st.pop();
    const x = j % W;
    const y = (j / W) | 0;
    const ns = [];
    if (x > 0) ns.push(j - 1);
    if (x < W - 1) ns.push(j + 1);
    if (y > 0) ns.push(j - W);
    if (y < VISIBLE - 1) ns.push(j + W);
    for (const n of ns) if (!seen.has(n) && b[n] === c) { seen.add(n); st.push(n); }
  }
  return seen.size;
}

const R = (code, kind, text, short) => ({ code, kind, text, short });

/**
 * explain(beforeBoard, pair, userPlacement, bestPlacement, analysis) ->
 *   {grade, headline, reasons: [{code, kind: 'bad'|'good', text, short}], loss, best: {col, rot}, bestText}
 * analysis comes from ai/analysis.js analyzeMove (moves ranked, best, user, before, beforeFeatures).
 */
export function explain(beforeBoard, pair, userPlacement, bestPlacement, analysis) {
  const bestMove = analysis.moves.find((m) => samePlacement(pair, m, bestPlacement)) || analysis.best;
  const user = analysis.moves.find((m) => samePlacement(pair, m, userPlacement)) || analysis.user;
  const same = samePlacement(pair, userPlacement, bestPlacement);
  const uF = user.features;
  const bF = bestMove.features;
  const before = analysis.before;
  const P0 = before.chain;
  const P1 = uF.potentialChain || 0;
  const PB = bF.potentialChain || 0;
  const uc = user.chainResult;
  const bc = bestMove.chainResult;
  let loss = 0;
  if (!same) {
    if (user.value === -Infinity) loss = bestMove.value === -Infinity ? 0 : Infinity;
    else loss = Math.max(0, bestMove.value - user.value);
  }
  const grade = same ? 'excelente' : gradeFor(loss);
  const bestText = describePlacement(pair, bestMove.col, bestMove.rot);

  const bad = [];
  const good = [];
  if (user.value === -Infinity && !same) {
    bad.push(R('death', 'bad', 'Con esa jugada se tapa la columna 3 y perdés la partida.', 'se tapa la columna 3 y perdés'));
  }
  if (uc.chain === 1 && bc.chain !== 1) {
    const n = uc.popped;
    bad.push(R('wasted', 'bad',
      `Reventaste ${balls(n)} sin hacer cadena: gastás material que podía servir para armar una más grande.`,
      'reventaste sin cadena'));
  }
  if (uc.chain >= 2 && !same && PB > uc.chain && bc.chain < uc.chain) {
    bad.push(R('early', 'bad',
      `Disparaste una cadena de ${uc.chain}, pero podías seguir armando hasta ${PB}.`,
      `disparaste una cadena de ${uc.chain} cuando podías llegar a ${PB}`));
  }
  if (P0 >= 2 && P1 < P0 && uc.chain === 0) {
    const cells = placementCells(beforeBoard, pair, user.col, user.rot);
    const trig = before.best;
    const covered = trig && cells.some((c) => c.x === trig.col && c.y >= colHeight(beforeBoard, trig.col));
    if (covered) {
      bad.push(R('covered', 'bad',
        `Tapaste el disparador de ${colorName(trig.color)} (columna ${trig.col + 1}): la cadena de ${P0} que tenías lista bajó a ${P1}.`,
        `tapaste el disparador de ${colorName(trig.color)} (col. ${trig.col + 1})`));
    } else {
      bad.push(R('lowered', 'bad', `Bajaste la cadena que tenías lista de ${P0} a ${P1}.`, `bajaste la cadena de ${P0} a ${P1}`));
    }
  } else if (P0 >= 2 && P1 < P0 && uc.chain >= 1 && !same && uc.chain < P0 && !bad.some((r) => r.code === 'wasted' || r.code === 'early')) {
    bad.push(R('lowered', 'bad', `Al reventar gastaste parte de la cadena de ${P0} que tenías lista (ahora ${P1}).`, `gastaste la cadena de ${P0} que tenías lista`));
  }
  if (!same && PB >= 2 && PB > P1 && bc.chain < PB) {
    bad.push(R('bestlong', 'bad',
      `Poniendo ${bestText}, la cadena posible sube a ${PB}.`,
      `con otra jugada la cadena llegaba a ${PB}`));
  }
  if (!same && bc.chain >= 2 && uc.chain < bc.chain) {
    bad.push(R('bestfire', 'bad', `Poniendo ${bestText}, disparabas una cadena de ${bc.chain}.`, `había una cadena de ${bc.chain} para disparar`));
  }
  if (uF.col3Danger && uF.col3Height > bF.col3Height && !bad.some((r) => r.code === 'death')) {
    bad.push(R('col3', 'bad', `La columna 3 quedó muy alta (${uF.col3Height} de 12): si se tapa, perdés.`, 'la columna 3 quedó muy alta'));
  }
  if (uF.isolated >= bF.isolated + 1 && uF.isolated >= 2) {
    bad.push(R('isolated', 'bad', 'Esta jugada deja más bolitas sueltas (sin vecinos de su color) que la mejor.', 'dejaste bolitas sueltas'));
  }
  if (uF.bumpiness >= bF.bumpiness + 3) {
    bad.push(R('bumpy', 'bad', 'Dejaste el tablero desparejo: hay columnas muy altas junto a otras muy bajas.', 'el tablero quedó desparejo'));
  }

  if (uc.chain >= 3 && (same || loss <= GRADE_THRESHOLDS.bien)) {
    good.push(R('fired', 'good', `Disparaste en buen momento: cadena de ${uc.chain} (${uc.score} puntos).`, `disparaste una cadena de ${uc.chain}`));
  }
  if (uc.chain === 0) {
    if (P1 >= 2 && P1 >= P0 && uF.neededForTrigger >= 1 && (P1 > P0 || same)) {
      good.push(R('keeps', 'good',
        P1 > P0 ? (P0 >= 2 ? `Alargaste la cadena posible de ${P0} a ${P1}.` : `Armaste una cadena posible de ${P1}.`) : `Mantenés tu cadena de ${P1} lista sin tapar el disparador.`,
        P1 > P0 ? `alargaste la cadena a ${P1}` : `mantenés la cadena de ${P1}`));
    }
    const cells = placementCells(beforeBoard, pair, user.col, user.rot);
    if (uF.trios > analysis.beforeFeatures.trios) {
      const hit = cells.find((c) => groupSizeAt(user.board, c.y * W + c.x) === 3);
      if (hit) {
        good.push(R('joined3', 'good',
          `Juntaste 3 bolitas ${colorName(hit.v)} en la columna ${hit.x + 1}: quedan listas para disparar más adelante.`,
          `juntaste 3 de ${colorName(hit.v)} (col. ${hit.x + 1})`));
      }
    }
  }

  let reasons;
  if (grade === 'excelente') reasons = [...good, ...bad.filter((r) => r.code === 'col3')].slice(0, 3);
  else if (grade === 'bien') reasons = [...good, ...bad].slice(0, 3);
  else reasons = [...bad, ...good].slice(0, 3);
  if (reasons.length === 0) {
    if (grade === 'excelente') reasons = [R('best', 'good', 'Es la jugada que elegiría el entrenador.', 'es la mejor jugada')];
    else if (grade === 'bien') reasons = [R('ok', 'good', 'Jugada razonable: no rompe nada, aunque había otra un poco mejor.', 'jugada razonable')];
    else reasons = [R('other', 'bad', `Había una jugada mejor: ${bestText}.`, 'había una jugada mejor')];
  }
  const headline = `${GRADE_LABEL[grade]}: ${reasons[0].short}`;
  return {
    grade, headline, reasons, loss: loss === Infinity ? 999 : Math.round(loss * 10) / 10, best: { col: bestMove.col, rot: bestMove.rot }, bestText,
  };
}

/** One sentence for the hint button. */
export function hintReason(pair, analysis) {
  const b = analysis.best;
  const f = b.features;
  const before = analysis.before.chain;
  if (b.chainResult.chain >= 2) return `Dispara una cadena de ${b.chainResult.chain} y suma ${b.chainResult.score} puntos.`;
  if (f.potentialChain >= 2 && f.potentialChain > before) return `Con esto la cadena posible sube a ${f.potentialChain}.`;
  if (f.potentialChain >= 2) return `Mantiene tu cadena de ${f.potentialChain} lista y no tapa el disparador.`;
  if (analysis.beforeFeatures.col3Danger && f.col3Height < analysis.beforeFeatures.col3Height) return 'Baja la columna 3, que estaba peligrosa.';
  if (f.trios > analysis.beforeFeatures.trios) return 'Junta bolitas del mismo color sin reventarlas.';
  if (b.chainResult.chain === 1) return 'Reventar acá es lo que mejor te deja: no hay un lugar mejor para esta pieza.';
  return 'Deja el tablero parejo y sin bolitas sueltas.';
}

export { cap };
