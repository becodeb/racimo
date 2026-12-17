// Spanish copy helpers (Argentine voseo). UI text never says "puyo": bolitas / colour names.

import { colorName, colorAdj } from '../ai/names.js';
import { census } from '../ai/evaluate.js';
import { nuisanceFrom } from '../core/index.js';

export const GRADE_LABEL = {
  excelente: 'Excelente', bien: 'Bien', imprecision: 'Imprecisión', error: 'Error',
};
export const GRADE_ORDER = ['excelente', 'bien', 'imprecision', 'error'];

export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** Plural of a colour name: rojo -> rojos, azul -> azules. */
export const colorPlural = (v) => { const n = colorName(v); return /[lrdnz]$/.test(n) ? `${n}es` : `${n}s`; };
export const plural = (n, one, many) => (n === 1 ? one : many);
export const balls = (n) => `${n} ${plural(n, 'bolita', 'bolitas')}`;

/** "el verde abajo y el azul arriba en la columna 3" for a placement of a pair. */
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

const withArticle = (v) => `el ${colorName(v)}`;

/** Full sentence for the hint note: "Poné el verde abajo y el azul arriba, en la columna 4." */
export function placementAction(pair, col, rot) {
  const same = pair.axis === pair.child;
  if (rot === 0 || rot === 2) {
    if (same) return `Poné las dos bolitas ${colorAdj(pair.axis, 2)} juntas, en la columna ${col + 1}.`;
    const top = rot === 0 ? pair.child : pair.axis;
    const bottom = rot === 0 ? pair.axis : pair.child;
    return `Poné ${withArticle(bottom)} abajo y ${withArticle(top)} arriba, en la columna ${col + 1}.`;
  }
  const left = rot === 1 ? { v: pair.axis, x: col } : { v: pair.child, x: col - 1 };
  const right = rot === 1 ? { v: pair.child, x: col + 1 } : { v: pair.axis, x: col };
  if (same) return `Poné una bolita ${colorAdj(pair.axis)} en la columna ${left.x + 1} y otra en la columna ${right.x + 1}.`;
  return `Poné ${withArticle(left.v)} en la columna ${left.x + 1} y ${withArticle(right.v)} en la columna ${right.x + 1}.`;
}

/** "el rojo abajo y el violeta arriba, en la columna 4": where a placement goes, without a verb. */
export function putPhrase(pair, col, rot) {
  const same = pair.axis === pair.child;
  if (rot === 0 || rot === 2) {
    if (same) return `los dos ${colorPlural(pair.axis)} juntos, en la columna ${col + 1}`;
    const top = rot === 0 ? pair.child : pair.axis;
    const bottom = rot === 0 ? pair.axis : pair.child;
    return `${withArticle(bottom)} abajo y ${withArticle(top)} arriba, en la columna ${col + 1}`;
  }
  const left = rot === 1 ? { v: pair.axis, x: col } : { v: pair.child, x: col - 1 };
  const right = rot === 1 ? { v: pair.child, x: col + 1 } : { v: pair.axis, x: col };
  if (same) {
    return `un ${colorName(pair.axis)} en la columna ${left.x + 1} y otro en la ${right.x + 1}`;
  }
  return `${withArticle(left.v)} en la columna ${left.x + 1} y ${withArticle(right.v)} en la ${right.x + 1}`;
}

/**
 * A coach sentence without WHERE the move goes: "en la columna 4" and the like. Used wherever the board already shows the move
 * (the "Cómo jugué" card, the live note of the coach game), so the words only say the idea. "La columna 3" as the place where
 * losing happens is not a placement and stays.
 */
export function plainWhere(text) {
  return String(text || '')
    .replace(/,? en las columnas \d+ y \d+/g, '')
    .replace(/ encima de la columna \d+/g, ' encima')
    .replace(/,? (?:en|de) la columna \d+/g, '')
    .replace(/ y otro en la \d+\b/g, ' y otro')
    .replace(/ y ((?:el|la|los|las) [a-zñ]+) en la \d+\b/g, ' y $1')
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** "el rojo abajo y el violeta arriba": a placement told by colours only (the board shows where it goes). */
export function putPlain(pair, rot) {
  const same = pair.axis === pair.child;
  if (rot === 0 || rot === 2) {
    if (same) return `los dos ${colorPlural(pair.axis)} juntos`;
    const top = rot === 0 ? pair.child : pair.axis;
    const bottom = rot === 0 ? pair.axis : pair.child;
    return `${withArticle(bottom)} abajo y ${withArticle(top)} arriba`;
  }
  if (same) return `los dos ${colorPlural(pair.axis)} lado a lado`;
  return `${withArticle(pair.axis)} y ${withArticle(pair.child)} lado a lado`;
}

/**
 * Positive feedback for a placement, or '' when the grade has no special line.
 * `loss` 0 means exactly the best move; 'excelente' with some loss is "almost the best".
 */
export function bestMoveLine(grade, loss) {
  if (grade !== 'excelente') return '';
  return loss === 0 ? '¡Esa era la mejor jugada!' : 'Excelente: casi igual que la mejor.';
}

/**
 * The payoff line under the chain celebration: "1.000 puntos · 14 piedras" (what it would send),
 * or "1.000 puntos · le mandás 9" in versus once offsetting is done (`attack` is the sent amount).
 */
export function chainPayoff(score, attack, allowed = null) {
  const pts = `${new Intl.NumberFormat('es-AR').format(score)} puntos`;
  if (allowed && !allowed.has('stones')) return pts; // stones are the idea of stage 7: before it a chain is only points
  if (typeof attack === 'number') return attack > 0 ? `${pts} · le mandás ${attack}` : `${pts} · frenó las piedras`;
  const n = nuisanceFrom(score, 0).nuisance;
  return `${pts} · ${n} ${plural(n, 'piedra', 'piedras')}`;
}

export const FOLLOWED_HINT = '¡Bien! Seguiste la pista.';

/**
 * Vision legend for the persistent study note: {legend, result}.
 * With a chain, legend explains the three marks on screen; otherwise only the closest-state sentence.
 */
export function visionNote(det, board, { shown = Infinity, target = 0, allowed = null } = {}) {
  const b = det.best;
  if (b && b.chain >= 2 && (!allowed || allowed.has('chain'))) {
    const where = b.needed === 1 ? `va en la columna ${b.col + 1}` : `van en la columna ${b.col + 1}`;
    const partial = shown < b.chain ? `Mostrando ${shown} de ${b.chain} pasos. ` : '';
    let result = `Así hacés una cadena de ${b.chain}.`;
    if (target >= 2) {
      if (b.chain === target) result = `Tenés una cadena de ${b.chain} lista: es tu objetivo, ¡disparala!`;
      else if (b.chain > target) result = `Tenés una cadena de ${b.chain} lista: más que tu objetivo de ${target}, ¡disparala!`;
      else if (b.chain === target - 1) result = `Así hacés una cadena de ${b.chain}. Te falta un paso para llegar a ${target}.`;
      else result = `Así hacés una cadena de ${b.chain}. Te faltan ${target - b.chain} pasos para llegar a ${target}.`;
    }
    return {
      legend: `${partial}Números: orden en que explotan. Bolitas con +: ${b.needed === 1 ? 'la que te falta' : 'las que te faltan'} (${where}). Anillo: dónde cae la primera.`,
      result,
      total: b.chain,
    };
  }
  const tail = target >= 2 ? ` Tu objetivo ahora: una cadena de ${target}.` : '';
  return { legend: '', result: `${visionCaption(det, board, allowed)}${allowed && !allowed.has('chain') ? '' : tail}`, total: 0 };
}

/** Caption for the vision overlay, from a detectChains result and the board. */
export function visionCaption(det, board, allowed = null) {
  const b = det.best;
  if (allowed && !allowed.has('chain')) {
    // groups only: no chain is named before the lesson that introduces it
    const g = census(board);
    if (g.trios > 0) return `Tenés ${g.trios} ${plural(g.trios, 'grupo', 'grupos')} de 3: dejalos esperando.`;
    if (g.pairs > 0) return `Tenés ${g.pairs} ${plural(g.pairs, 'pareja', 'parejas')} para juntar.`;
    return 'Juntá bolitas del mismo color.';
  }
  if (b && b.chain >= 2) {
    const what = b.needed === 1 ? `una bolita ${colorAdj(b.color)}` : `${b.needed} bolitas ${colorAdj(b.color, 2)} (una sobre otra)`;
    return `Cadena de ${b.chain} lista: poné ${what} en la columna ${b.col + 1}.`;
  }
  const cs = census(board);
  if (cs.trios > 0) {
    return `Sin cadena todavía: tenés ${cs.trios} ${plural(cs.trios, 'grupo', 'grupos')} de 3 para disparar.`;
  }
  if (cs.pairs > 0) {
    return `Sin cadena todavía: tenés ${cs.pairs} ${plural(cs.pairs, 'pareja', 'parejas')} para juntar.`;
  }
  return 'Sin cadena todavía: juntá bolitas del mismo color.';
}
