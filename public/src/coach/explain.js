// Reason generator: compares what the player did with the engine's best placement and says why,
// in plain Spanish. Pure; runs in Node and in the worker.

import { samePlacement } from '../ai/util.js';
import {
  cap, describePlacement, putPhrase, bestMoveLine,
} from './text.js';
import { naturalFacts } from './natural.js';
import { colorName } from '../ai/names.js';
import { principleFor, hintPrinciple } from './principles.js';
import { purposeOf } from './purpose.js';

/** One short sentence per reason (the line under the board) and the 2-3 word label drawn next to the bolita. */
const TINY = {
  isolated: (at) => (at && at.v ? `El ${colorName(at.v)} quedó solo.` : 'Quedó una bolita sola.'),
  covered: () => 'Tapaste el disparador.',
  wasted: () => 'Reventaste un grupo suelto.',
  lowered: () => 'Achicaste tu cadena lista.',
  col3: () => 'La columna 3 está muy alta.',
  death: () => 'Esa pieza te hace perder.',
  bestfire: () => 'Había una cadena para disparar.',
  early: () => 'Disparaste antes de tiempo.',
  bestlong: () => 'Esa pieza no suma a la cadena.',
  bumpy: () => 'Quedó desparejo.',
  other: () => 'Había una jugada mejor.',
};
const TAG = {
  isolated: 'quedó solo', covered: 'tapa el disparador', wasted: 'explotó solo', lowered: 'achica la cadena', col3: 'muy alta',
};

/** Value-loss thresholds (evaluator units, see ai/evaluate.js) for each grade. */
export const GRADE_THRESHOLDS = { excelente: 3, bien: 14, imprecision: 40 };

export function gradeFor(loss) {
  if (loss <= GRADE_THRESHOLDS.excelente) return 'excelente';
  if (loss <= GRADE_THRESHOLDS.bien) return 'bien';
  if (loss <= GRADE_THRESHOLDS.imprecision) return 'imprecision';
  return 'error';
}

const R = (code, kind, problem, better = '') => ({
  code, kind, problem, better, text: better ? `${problem} ${better}` : problem, short: problem,
});

/**
 * explain(beforeBoard, pair, userPlacement, bestPlacement, analysis) ->
 *   {grade, headline, reasons: [{code, kind: 'bad'|'good', problem, better, text, short}, summary], loss, best: {col, rot}, bestText}
 * analysis comes from ai/analysis.js analyzeMove (moves ranked, best, user, before, beforeFeatures).
 */
export function explain(beforeBoard, pair, userPlacement, bestPlacement, analysis, opts = {}) {
  const bestMove = analysis.moves.find((m) => samePlacement(pair, m, bestPlacement)) || analysis.best;
  const user = analysis.moves.find((m) => samePlacement(pair, m, userPlacement)) || analysis.user;
  const same = samePlacement(pair, userPlacement, bestPlacement);
  const before = analysis.before;
  let loss = 0;
  if (!same) {
    if (user.value === -Infinity) loss = bestMove.value === -Infinity ? 0 : Infinity;
    else loss = Math.max(0, bestMove.value - user.value);
  }
  const grade = same ? 'excelente' : gradeFor(loss);
  const bestText = describePlacement(pair, bestMove.col, bestMove.rot);

  const { bad, good } = naturalFacts({
    beforeBoard, pair, user, bm: bestMove, same, before, beforeFeatures: analysis.beforeFeatures, seed: opts.index || 0,
  });

  let reasons;
  if (grade === 'excelente') reasons = [...good, ...bad.filter((r) => r.code === 'col3')].slice(0, 3);
  else if (grade === 'bien') reasons = [...good, ...bad].slice(0, 3);
  else reasons = [...bad, ...good].slice(0, 3);
  // The strategic reason behind the difference. A move that is not the best and has no clear principle stays quiet.
  const principle = grade === 'excelente' ? null : principleFor({
    beforeBoard, pair, user, bm: bestMove, same, loss, reasons: bad,
  });
  if (reasons.length === 0) {
    if (grade === 'excelente') reasons = [R('best', 'good', 'Es la jugada que elegiría el entrenador.')];
    else if (grade === 'bien') reasons = [R('ok', 'good', 'Esa jugada no rompe nada.')];
    else reasons = [R('other', 'bad', 'Había una jugada mejor.', `Convenía poner ${putPhrase(pair, bestMove.col, bestMove.rot)}.`)];
  }
  for (const r of reasons) if (r.kind === 'bad' && TINY[r.code]) r.tiny = TINY[r.code](r.at);
  // What to draw on the board: a ring + tiny label on the bolita in question (only for a move that was not fine).
  const mark = grade !== 'excelente' ? reasons.find((r) => r.kind === 'bad' && r.at && TAG[r.code]) : null;
  const tag = mark ? { x: mark.at.x, y: mark.at.y, text: TAG[mark.code] } : null;
  const lossR = loss === Infinity ? 999 : Math.round(loss * 10) / 10;
  const praise = bestMoveLine(grade, lossR);
  const lead = reasons[0];
  const headline = praise ? [praise, good[0] ? good[0].text : ''].filter(Boolean).join(' ') : lead.text;
  const summary = praise ? headline : lead.problem;
  // What the move does for him on the real board (coach/purpose.js): the text behind "por qué" and what the board shows for it.
  const purpose = opts.purpose === false ? null : purposeOf({
    beforeBoard, pair, user, best: bestMove, same: same || (grade === 'excelente' && loss <= 0.5), grade, before, allowed: opts.allowed || null,
  });
  return {
    grade, headline, summary, reasons, principle, purpose, loss: lossR, best: { col: bestMove.col, rot: bestMove.rot }, bestText, tag, bestCol: bestMove.col,
  };
}

/** One sentence for the hint button. */
export function hintReason(pair, analysis) {
  const p = analysis.beforeBoard ? hintPrinciple(analysis.beforeBoard, pair, analysis) : null;
  if (p) return p.short;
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
