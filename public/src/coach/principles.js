// Named strategy principles. Every critique and hint carries one, derived from the real feature differences between
// the move played and the better one. Pure; runs in Node and in the worker. Tiny losses with no clear principle are
// silent: evaluator noise is never presented as a lesson.

import { placementCells } from '../ai/util.js';
import { shapeLinks, WEIGHTS } from '../ai/evaluate.js';

/** id -> {short (<= 60 chars, the one-line note), full (the sentence behind "por qué")}. */
export const PRINCIPLES = {
  costados: {
    short: 'Mejor por los costados.',
    full: 'Las piezas caen por la columna 3 y si se llena perdés. Empezá por los costados y dejá el medio bajo.',
  },
  pared: {
    short: 'Armá la cadena contra la pared.',
    full: 'Una cadena apoyada contra la pared crece para arriba sin desarmarse por un lado, y es más fácil de leer.',
  },
  junta: {
    short: 'Juntá cada color con su color.',
    full: 'Dos del mismo color pegadas ya son medio camino a explotar. Una sola, suelta, no sirve para nada.',
  },
  disparador: {
    short: 'Dejá libre el disparador.',
    full: 'El disparador es la pieza que empieza la cadena. Si lo tapás, la cadena que ya armaste no explota.',
  },
  parejo: {
    short: 'Mantené parejo: evitá los pozos.',
    full: 'Una columna mucho más baja que las de al lado es un pozo: solo entran piezas paradas y cuesta llenarlo.',
  },
  escalones: {
    short: 'Armá escalones: un color más arriba.',
    full: 'Con escalones, cuando explota un color lo de arriba cae y toca al siguiente. Así se encadena.',
  },
  guardar: {
    short: 'Dejá los grupos en 3: solos, se desperdician.',
    full: 'Un grupo de 4 que explota solo suma muy poco. Dejalo en 3 y esperá: dentro de una cadena vale muchísimo más.',
  },
};
export const PRINCIPLE_IDS = Object.keys(PRINCIPLES);

/** Below this loss (evaluator units) a move is noise: no principle, no word. */
export const MIN_LOSS = 2;

const cols = (cells) => [...new Set(cells.map((c) => c.x))];

/** One sentence about THIS board. It never says where to put anything: the board shows that (press and hold). */
function hereFor(id, c) {
  const { uCols, uF, bF } = c;
  switch (id) {
    case 'costados':
      return uCols.every((x) => x === 2 || x === 3)
        ? 'Pusiste la pieza en el medio: si el medio crece, se llena antes la columna de caída y perdés.'
        : 'Esa pieza hace crecer el medio, y se llena antes la columna de caída.';
    case 'pared':
      return 'La mejor se apoyaba contra la pared: ahí la cadena sube sin estorbos.';
    case 'junta':
      return uF.isolated > bF.isolated ? 'La marcada quedó sola, sin otra del mismo color al lado.' : 'Con la mejor quedaban más del mismo color pegadas.';
    case 'disparador':
      return 'La marcada tapa el lugar donde iba la pieza que dispara tu cadena.';
    case 'parejo':
      return 'Quedó una columna mucho más baja que la de al lado.';
    case 'escalones':
      return 'Con la mejor se armaba un escalón: cada color un piso más arriba.';
    default:
      return 'Esas bolitas explotaron solas, sin cadena.';
  }
}

/**
 * principleFor({beforeBoard, pair, user, bm, same, loss, reasons}) -> {id, short, full, here} | null
 * user / bm are analyzeMove moves ({col, rot, features, board, chainResult}); reasons are natural.js reasons.
 * The first matching feature difference wins, in order of how decisive it is for the learner.
 */
export function principleFor(ctx) {
  const {
    beforeBoard, pair, user, bm, same, loss, reasons = [],
  } = ctx;
  if (same || !user || !bm) return null;
  const big = loss === Infinity || user.value === -Infinity;
  if (!big && !(loss >= MIN_LOSS)) return null;
  const uF = user.features;
  const bF = bm.features;
  const uCols = cols(placementCells(beforeBoard, pair, user.col, user.rot));
  const bCols = cols(placementCells(beforeBoard, pair, bm.col, bm.rot));
  const has = (code) => reasons.some((r) => r.code === code && r.kind === 'bad');
  const w = WEIGHTS;
  const c = {
    uCols, bCols, uF, bF, reasons,
  };

  let id = null;
  if (has('covered') || has('lowered')) id = 'disparador';
  else if (has('wasted')) id = 'guardar';
  else if (big || has('death') || has('col3') || bF.col3Height < uF.col3Height - 1 && uF.col3Danger) id = 'costados';
  else {
    const central = uCols.every((x) => x === 2 || x === 3) && bCols.some((x) => x !== 2 && x !== 3);
    const sideDiff = (bF.valley - uF.valley) * w.valley + (uF.bumpiness - bF.bumpiness) * w.bump;
    const bPot = bF.potentialChain || 0;
    const uPot = uF.potentialChain || 0;
    const wall = bCols.some((x) => x === 0 || x === 5) && !uCols.some((x) => x === 0 || x === 5);
    const stairsB = shapeLinks(bm.board).stairs + shapeLinks(bm.board).sandwiches;
    const stairsU = shapeLinks(user.board).stairs + shapeLinks(user.board).sandwiches;
    if (bPot >= 2 && bPot > uPot && wall) id = 'pared';
    else if (central && sideDiff >= 1) id = 'costados';
    else if (stairsB > stairsU) id = 'escalones';
    else if (has('isolated') || uF.isolated - bF.isolated >= 1 || (bF.pairs + bF.trios) - (uF.pairs + uF.trios) >= 2) id = 'junta';
    else if (has('bumpy') || uF.bumpiness - bF.bumpiness >= 2) id = 'parejo';
  }
  if (!id) return null;
  return { id, short: PRINCIPLES[id].short, full: PRINCIPLES[id].full, here: hereFor(id, c) };
}

/** The principle behind the best move, for the hint ("Pista: ... Por qué: ..."). Derived from what the move improves. */
export function hintPrinciple(beforeBoard, pair, analysis) {
  const b = analysis.best;
  const f = b.features;
  const bf = analysis.beforeFeatures;
  const bCols = cols(placementCells(beforeBoard, pair, b.col, b.rot));
  const out = (id, here) => ({
    id, short: PRINCIPLES[id].short, full: PRINCIPLES[id].full, here,
  });
  if (b.chainResult.chain >= 2) return null;
  if ((analysis.before.chain || 0) >= 2 && (f.potentialChain || 0) >= analysis.before.chain) {
    return out('disparador', 'Esta pieza deja libre el lugar del disparador y tu cadena sigue lista.');
  }
  if (bf.col3Danger && f.col3Height < bf.col3Height) return out('costados', 'La columna de caída estaba alta y esta pieza la baja.');
  const wall = bCols.some((x) => x === 0 || x === 5);
  if ((f.potentialChain || 0) >= 2 && (f.potentialChain || 0) > (analysis.before.chain || 0) && wall) {
    return out('pared', `La cadena posible sube a ${f.potentialChain}, apoyada en la pared.`);
  }
  if (shapeLinks(b.board).stairs > shapeLinks(beforeBoard).stairs) return out('escalones', 'Acá se arma un escalón.');
  if (f.trios > bf.trios || f.isolated < bf.isolated) return out('junta', 'Esta pieza se pega a otra del mismo color.');
  if (f.bumpiness < bf.bumpiness) return out('parejo', 'Deja el tablero más parejo.');
  const away = bCols.reduce((t, x) => t + Math.abs(x - 2.5), 0) / bCols.length;
  if (wall || away >= 1) return out('costados', 'Queda lejos de la columna de caída.');
  return null;
}
