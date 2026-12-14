// Spanish copy helpers (Argentine voseo). UI text never says "puyo": bolitas / colour names.

import { colorName } from '../ai/names.js';
import { census } from '../ai/evaluate.js';

export const GRADE_LABEL = {
  excelente: 'Excelente', bien: 'Bien', imprecision: 'Imprecisión', error: 'Error',
};
export const GRADE_ORDER = ['excelente', 'bien', 'imprecision', 'error'];

export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export const plural = (n, one, many) => (n === 1 ? one : many);
export const balls = (n) => `${n} ${plural(n, 'bolita', 'bolitas')}`;

/** "el hoja abajo y el mar arriba en la columna 3" for a placement of a pair. */
export function describePlacement(pair, col, rot) {
  const a = colorName(pair.axis);
  const c = colorName(pair.child);
  const same = pair.axis === pair.child;
  if (rot === 0 || rot === 2) {
    if (same) return `las dos bolitas ${a} en la columna ${col + 1}`;
    const top = rot === 0 ? c : a;
    const bottom = rot === 0 ? a : c;
    return `${bottom} abajo y ${top} arriba en la columna ${col + 1}`;
  }
  const left = rot === 1 ? { v: a, x: col } : { v: c, x: col - 1 };
  const right = rot === 1 ? { v: c, x: col + 1 } : { v: a, x: col };
  if (same) return `dos bolitas ${a} en las columnas ${left.x + 1} y ${right.x + 1}`;
  return `${left.v} en la columna ${left.x + 1} y ${right.v} en la columna ${right.x + 1}`;
}

/** Caption for the vision overlay, from a detectChains result and the board. */
export function visionCaption(det, board) {
  const b = det.best;
  if (b && b.chain >= 2) {
    const what = b.needed === 1 ? 'una bolita' : `${b.needed} bolitas (una sobre otra)`;
    return `Tu tablero tiene una cadena de ${b.chain} lista: poné ${what} ${colorName(b.color)} en la columna ${b.col + 1}.`;
  }
  const cs = census(board);
  if (cs.trios > 0) {
    return `Todavía no hay cadena: tenés ${cs.trios} ${plural(cs.trios, 'grupo', 'grupos')} de 3 ${plural(cs.trios, 'listo', 'listos')} para disparar.`;
  }
  if (cs.pairs > 0) {
    return `Todavía no hay cadena: tenés ${cs.pairs} ${plural(cs.pairs, 'pareja', 'parejas')} para ir juntando.`;
  }
  return 'Todavía no hay cadena: empezá juntando bolitas del mismo color.';
}
