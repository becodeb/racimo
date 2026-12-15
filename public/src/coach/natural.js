// Plain-language reasons for a move that was not the best. Pure; runs in Node and in the worker.
// Every reason is {code, kind, problem, better, text, short}: `problem` says what happened with the
// player's move pointing at real colours and columns, `better` what the best move gets instead,
// `text` joins them. Wording varies deterministically with the move index.

import {
  W, VISIBLE, H, colHeight, idx,
} from '../core/board.js';
import { placementCells } from '../ai/util.js';
import { colorName, COLOR_NAMES } from '../ai/names.js';
import { detectChains } from '../ai/chains.js';
import { resolveTracked } from '../ai/tracked.js';
import { putPhrase, colorPlural } from './text.js';

const MASC = new Set(Object.values(COLOR_NAMES)); // every colour word is masculine: el rojo, los rojos
const art = (v) => (MASC.has(colorName(v)) ? `el ${colorName(v)}` : `la ${colorName(v)}`);
const plu = colorPlural;
const arts = (v) => (MASC.has(colorName(v)) ? `los ${plu(v)}` : `las ${plu(v)}`);
/** "sola" / "solo" / "solas" / "solos" agreeing with the colour. */
const alone = (v, n = 1) => `sol${MASC.has(colorName(v)) ? 'o' : 'a'}${n === 1 ? '' : 's'}`;
const otras = (v) => (MASC.has(colorName(v)) ? `los otros ${plu(v)}` : `las otras ${plu(v)}`);
const ninguna = (v) => (MASC.has(colorName(v)) ? `ningún ${colorName(v)}` : `ninguna ${colorName(v)}`);
const otra = (v) => (MASC.has(colorName(v)) ? `otro ${colorName(v)}` : `otra ${colorName(v)}`);
const fmt = (n) => new Intl.NumberFormat('es-AR').format(n);
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function groupSize(b, i) {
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

/** Board with the two bolitas of a placement written in (before anything pops). */
function placed(board, cells) {
  const b = board.slice();
  for (const c of cells) if (c.y < H) b[idx(c.x, c.y)] = c.v;
  return b;
}

const isoSet = (b) => {
  const s = new Set();
  for (let y = 0; y < VISIBLE; y++) for (let x = 0; x < W; x++) {
    const v = b[idx(x, y)];
    if (v > 0 && v < 6 && groupSize(b, idx(x, y)) === 1) s.add(idx(x, y));
  }
  return s;
};

const R = (code, kind, problem, better = '', at = null) => ({
  code, kind, problem, better, text: better ? `${problem} ${better}` : problem, short: problem, at,
});

/**
 * naturalFacts(ctx) -> {bad: [reason], good: [reason]} ordered by impact.
 * ctx: {beforeBoard, pair, user, bm, same, before, beforeFeatures, seed}
 */
export function naturalFacts(ctx) {
  const {
    beforeBoard, pair, user, bm, same, before, beforeFeatures, seed,
  } = ctx;
  const uF = user.features;
  const bF = bm.features;
  const P0 = before.chain;
  const P1 = uF.potentialChain || 0;
  const PB = bF.potentialChain || 0;
  const uc = user.chainResult;
  const bc = bm.chainResult;
  const uCells = placementCells(beforeBoard, pair, user.col, user.rot);
  const bCells = placementCells(beforeBoard, pair, bm.col, bm.rot);
  const uPb = placed(beforeBoard, uCells);
  const bPb = placed(beforeBoard, bCells);
  const body = putPhrase(pair, bm.col, bm.rot);
  const pick = (code, arr) => arr[(seed + code.charCodeAt(0) + code.length) % arr.length];
  const bad = [];
  const good = [];

  // 1. death
  if (user.value === -Infinity && !same) {
    bad.push(R('death', 'bad',
      pick('death', ['Con esa pieza la columna 3 llega hasta arriba y perdés la partida.', 'Esa pieza llena la columna 3 hasta el tope y perdés la partida.']),
      `Tenías que ponerla a un costado: ${body}.`));
  }
  // 2. column 3 too high
  if (uF.col3Danger && uF.col3Height > bF.col3Height && !bad.some((r) => r.code === 'death')) {
    bad.push(R('col3', 'bad',
      pick('col3', [`La columna 3 quedó casi arriba de todo (${uF.col3Height} de 12) y si se llena perdés.`, `La columna 3 ya tiene ${uF.col3Height} de 12 y si llega al tope perdés.`]),
      `Convenía poner ${body}.`, { x: 2, y: Math.max(0, uF.col3Height - 1), v: 0 }));
  }
  // 3. covered the trigger / shortened a ready chain
  const trig = before.best;
  if (P0 >= 2 && P1 < P0 && uc.chain === 0) {
    let culpritAt = null;
    const trigCovered = trig && uCells.find((c) => c.x === trig.col && c.y >= colHeight(beforeBoard, trig.col));
    const keeps = PB >= P0 ? `Poniendo ${body}, tu cadena de ${P0} seguía lista.` : `Poniendo ${body}, quedaba mejor.`;
    if (trigCovered) {
      bad.push(R('covered', 'bad',
        pick('covered', [
          `Tapaste el lugar donde iba ${art(trig.color)} que disparaba tu cadena de ${P0}, en la columna ${trig.col + 1}.`,
          `Pusiste una pieza encima de la columna ${trig.col + 1}, justo donde iba ${art(trig.color)} que disparaba tu cadena de ${P0}.`,
        ]),
        keeps, trigCovered ? { x: trigCovered.x, y: trigCovered.y, v: trigCovered.v } : null));
    } else {
      const base = before.boardWithTrigger;
      const orig = base ? resolveTracked(base) : null;
      let sentence = `La cadena que tenías lista de ${P0} bajó a ${P1} con esa pieza.`;
      if (orig && orig.chain === P0) {
        const pbt = base.slice();
        let ok = true;
        for (const c of uCells) { if (pbt[idx(c.x, c.y)]) ok = false; else pbt[idx(c.x, c.y)] = c.v; }
        if (ok) {
          const c1 = resolveTracked(pbt).chain;
          if (c1 < P0) {
            const stepCells = orig.steps[c1] ? orig.steps[c1].cells : [];
            const lostColor = stepCells.length ? base[stepCells[0]] : 0;
            const stepCols = new Set(orig.steps.slice(0, c1 + 1).flatMap((s) => s.cells.map((i) => i % W)));
            const culprit = uCells.find((c) => stepCols.has(c.x)) || uCells[0];
            culpritAt = { x: culprit.x, y: culprit.y, v: culprit.v };
            const tail = P1 > 0 ? `quedó de ${P1}` : 'ya no se dispara';
            sentence = lostColor
              ? `Tenías una cadena de ${P0} lista; al poner ${art(culprit.v)} en la columna ${culprit.x + 1}, ${arts(lostColor)} ya no se juntan y ${tail}.`
              : `Tenías una cadena de ${P0} lista; al poner ${art(culprit.v)} en la columna ${culprit.x + 1} ${tail}.`;
          }
        }
      }
      bad.push(R('lowered', 'bad', sentence, keeps, culpritAt));
    }
  } else if (P0 >= 2 && P1 < P0 && uc.chain >= 1 && !same && uc.chain < P0
    && !(uc.chain === 1 && bc.chain !== 1) && !(uc.chain >= 2 && PB > uc.chain && bc.chain < uc.chain)) {
    bad.push(R('lowered', 'bad',
      `Al reventar gastaste parte de la cadena de ${P0} que tenías lista, y ahora podés armar una de ${P1}.`,
      PB >= P0 ? `Poniendo ${body}, tu cadena de ${P0} seguía en pie.` : ''));
  }
  // 4. fired too early
  if (uc.chain >= 2 && !same && PB > uc.chain && bc.chain < uc.chain) {
    bad.push(R('early', 'bad',
      pick('early', [`Disparaste una cadena de ${uc.chain}, pero todavía no estaba en su mejor momento.`, `Reventaste una cadena de ${uc.chain} apenas pudiste.`]),
      `Si seguías armando, poniendo ${body}, podía llegar a ${PB}.`));
  }
  // 5. wasted pop
  if (uc.chain === 1 && bc.chain !== 1) {
    const hit = uCells.find((c) => c.y < VISIBLE && groupSize(uPb, idx(c.x, c.y)) >= 4);
    const colour = hit ? hit.v : 0;
    const n = uc.popped;
    const what = colour ? `${n} ${plu(colour)}` : `${n} bolitas`;
    const adj = colour ? alone(colour, n) : 'solas';
    bad.push(R('wasted', 'bad',
      pick('wasted', [
        `Reventaste ${what} ${adj}: no armaron cadena y sumaron solo ${fmt(uc.score)} puntos.`,
        `Esas ${what} explotaron ${adj}, sin cadena, por ${fmt(uc.score)} puntos.`,
      ]),
      bc.chain >= 2
        ? `Poniendo ${body}, explotaba una cadena de ${bc.chain} y sumabas ${fmt(bc.score)} puntos.`
        : `En una cadena valen mucho más: convenía guardarlas y poner ${body}.`,
      hit ? { x: hit.x, y: hit.y, v: hit.v } : null));
  }
  // 6. best move fired a chain / grew a longer one
  if (!same && bc.chain >= 2 && uc.chain < bc.chain) {
    bad.push(R('bestfire', 'bad',
      P0 >= 2 ? `Tenías una cadena de ${bc.chain} al alcance y no la disparaste.` : 'Había una cadena lista para disparar y la dejaste pasar.',
      `Poniendo ${body}, explotaba una cadena de ${bc.chain} y sumabas ${fmt(bc.score)} puntos.`));
  } else if (!same && PB >= 2 && PB > P1 && bc.chain < PB && !(P0 >= 2 && P1 < P0)) {
    const where = bF.triggerCol >= 0 ? ` (se dispara con ${art(bF.triggerColor)} en la columna ${bF.triggerCol + 1})` : '';
    bad.push(R('bestlong', 'bad',
      P1 >= 2 ? `Esa pieza no ayuda a tu cadena de ${P1}.` : pick('bestlong', ['Esa pieza no te acerca a ninguna cadena.', 'Con esa pieza no se arma ninguna cadena.', 'Esa pieza no suma a ninguna cadena.']),
      `Poniendo ${body}, la cadena posible sube a ${PB}${where}.`));
  }
  // 7. lonely bolita
  if (uF.isolated >= bF.isolated + 1 && uF.isolated >= 2) {
    const lone = uCells.find((c) => c.y < VISIBLE && uc.chain === 0 && groupSize(uPb, idx(c.x, c.y)) === 1);
    let problem;
    let isoAt = lone ? { x: lone.x, y: lone.y, v: lone.v } : null;
    if (lone) {
      const others = beforeBoard.filter((v) => v === lone.v).length;
      const far = others > 0 ? `lejos de ${otras(lone.v)}` : `sin ${ninguna(lone.v)} cerca`;
      problem = pick('isolated', [
        `Pusiste ${art(lone.v)} en la columna ${lone.x + 1}, ${far}, y quedó ${alone(lone.v)}.`,
        `${cap1(art(lone.v))} de la columna ${lone.x + 1} quedó ${alone(lone.v)}, ${far}.`,
      ]);
    } else {
      const keyOf = (b, i) => `${i % W}:${b[i]}`;
      const was = new Set([...isoSet(beforeBoard)].map((i) => keyOf(beforeBoard, i)));
      const now = [...isoSet(user.board)];
      const i = now.find((j) => !was.has(keyOf(user.board, j))) ?? now[0];
      const v = i === undefined ? 0 : user.board[i];
      if (i !== undefined) isoAt = { x: i % W, y: (i / W) | 0, v };
      problem = v
        ? `${cap1(art(v))} de la columna ${(i % W) + 1} quedó ${alone(v)}, sin ${ninguna(v)} al lado.`
        : 'Esa jugada deja bolitas solas, sin ninguna otra del mismo color al lado.';
    }
    const top = bCells.filter((c) => c.y < VISIBLE).map((c) => ({ c, g: groupSize(bPb, idx(c.x, c.y)) })).sort((p, q) => q.g - p.g)[0];
    let better = `Poniendo ${body}, quedaban menos bolitas solas.`;
    if (top && top.g >= 2) {
      const { c, g } = top;
      const sameColour = lone && lone.v === c.v;
      const lead = sameColour ? `En la columna ${c.x + 1}, ${art(c.v)}` : `Poniendo ${body}, ${art(c.v)}`;
      if (bc.chain >= 1) better = `${lead} completaba un grupo de ${g} y explotaba.`;
      else if (g === 2) better = `${lead} se pegaba a ${otra(c.v)} y ya formaban una pareja.`;
      else better = `${lead} se pegaba a ${g === 3 ? `${MASC.has(colorName(c.v)) ? 'los dos' : 'las dos'} ${plu(c.v)}` : `${g - 1} ${plu(c.v)}`} y ya tenías un grupo de ${g} listo.`;
    }
    bad.push(R('isolated', 'bad', problem, better, isoAt));
  }
  // 8. shape
  if (uF.bumpiness >= bF.bumpiness + 3) {
    const h = uF.heights;
    const hb = bF.heights;
    const h0 = Array.from({ length: W }, (_, x) => colHeight(beforeBoard, x));
    let well = null;
    for (let x = 0; x < W; x++) {
      const l = x > 0 ? h[x - 1] : Infinity;
      const r = x < W - 1 ? h[x + 1] : Infinity;
      const depth = Math.min(l, r) - h[x];
      const wasDepth = Math.min(x > 0 ? hb[x - 1] : Infinity, x < W - 1 ? hb[x + 1] : Infinity) - hb[x];
      const depth0 = Math.min(x > 0 ? h0[x - 1] : Infinity, x < W - 1 ? h0[x + 1] : Infinity) - h0[x];
      if (depth >= 3 && depth > wasDepth && depth > depth0 && (!well || depth > well.depth)) well = { x, depth };
    }
    let problem;
    if (well) {
      problem = `Dejaste un pozo de una sola columna en la columna ${well.x + 1}: ahí solo entran piezas paradas y te va a costar llenarlo.`;
    } else {
      let hi = 0;
      let gap = -1;
      for (let x = 0; x < W - 1; x++) { const d = Math.abs(h[x] - h[x + 1]); if (d > gap) { gap = d; hi = h[x] > h[x + 1] ? x : x + 1; } }
      const lo = h[hi] > (hi > 0 ? h[hi - 1] : Infinity) ? hi - 1 : hi + 1;
      const low = Math.min(Math.max(lo, 0), W - 1);
      problem = `La columna ${hi + 1} quedó ${gap} bolitas más alta que la ${low + 1}: así cuesta apoyar piezas del mismo color.`;
    }
    bad.push(R('bumpy', 'bad', problem, `Poniendo ${body}, quedaba más parejo.`));
  }

  // praise
  if (uc.chain >= 3 && (same || user.value >= bm.value - 14)) {
    good.push(R('fired', 'good', `Disparaste en buen momento: cadena de ${uc.chain} y ${fmt(uc.score)} puntos.`));
  }
  if (uc.chain === 0) {
    if (P1 >= 2 && P1 >= P0 && uF.neededForTrigger >= 1 && (P1 > P0 || same)) {
      good.push(R('keeps', 'good',
        P1 > P0
          ? (P0 >= 2 ? `Alargaste la cadena que tenías lista, de ${P0} a ${P1}.` : `Armaste una cadena posible de ${P1}.`)
          : `Seguís con tu cadena de ${P1} lista y sin tapar el disparador.`));
    }
    if (uF.trios > beforeFeatures.trios) {
      const hit = uCells.find((c) => c.y < VISIBLE && groupSize(uPb, idx(c.x, c.y)) === 3);
      if (hit) {
        good.push(R('joined3', 'good',
          `Juntaste 3 ${plu(hit.v)} en la columna ${hit.x + 1}.`));
      }
    }
  }
  return { bad, good };
}

export { art, arts, plu, cap1 };
