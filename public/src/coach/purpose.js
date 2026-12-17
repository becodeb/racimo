// The purpose of a move: what it does for him, derived from the real board effect of the placement against the position
// before it (and, for a weak or near-best move, against the better move). Pure; runs in the worker and in Node.
//
// purposeOf(ctx) -> {
//   text,      one or two short sentences, plain colour words, no position words, gated by the concepts he has met
//   marks,     [{cells: [{x, y, v}], style: 'glow'}] the balls the text talks about (on the board after his move)
//   ghost,     {color, cells: [{x, y}]} | null  where the trigger of a ready chain goes
//   plan,      the replay plan of the chain this move fires or leaves ready (coach/replay.js planFor) | null
//   fired,     the chain the move fired (0 = none)
//   better,    null | {text, board, marks, ghost, plan, placed}  the better move, for "Ver la mejor"
// }

import {
  W, VISIBLE, idx, colHeight,
} from '../core/board.js';
import { placementCells } from '../ai/util.js';
import { colorName } from '../ai/names.js';
import { detectChains } from '../ai/chains.js';
import { planFor } from './replay.js';
import { allows } from '../path/concepts.js';
import { plu, art } from './natural.js';

/** A why up to this long is shown right in the note; a longer one waits behind "por qué". */
export const SHORT_MAX = 70;

const fmt = (n) => new Intl.NumberFormat('es-AR').format(n);
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const num = (n, v) => `${n} ${plu(v)}`;
const addText = (color, needed) => (needed === 1 ? `un ${colorName(color)}` : `${needed} ${plu(color)}`);

/** How a why is laid out: inline (short enough to read at a glance) and whether "por qué" has anything to open. */
export function whyLayout(p) {
  if (!p || !p.text) return { inline: false, hasMore: false };
  const inline = p.text.length <= SHORT_MAX;
  return { inline, hasMore: !inline || !!p.plan || !!p.better };
}

function groupCells(b, i) {
  const v = b[i];
  const seen = new Set([i]);
  const st = [i];
  const out = [];
  while (st.length) {
    const j = st.pop();
    const x = j % W;
    const y = (j / W) | 0;
    out.push({ x, y, v });
    const ns = [];
    if (x > 0) ns.push(j - 1);
    if (x < W - 1) ns.push(j + 1);
    if (y > 0) ns.push(j - W);
    if (y < VISIBLE - 1) ns.push(j + W);
    for (const n of ns) if (!seen.has(n) && b[n] === v) { seen.add(n); st.push(n); }
  }
  return out;
}

/** What a placement does on the board (before anything of the text is decided). */
function facts(board, pair, m, before) {
  const cells = placementCells(board, pair, m.col, m.rot).filter((c) => c.y < VISIBLE);
  const pic = board.slice();
  for (const c of cells) pic[idx(c.x, c.y)] = c.v;
  const seen = new Set();
  const groups = [];
  for (const c of cells) {
    if (seen.has(idx(c.x, c.y))) continue;
    const g = groupCells(pic, idx(c.x, c.y));
    for (const q of g) seen.add(idx(q.x, q.y));
    groups.push({ v: c.v, size: g.length, cells: g });
  }
  const cr = m.chainResult;
  const chain = cr.chain;
  const f = m.features || {};
  const P = f.potentialChain || 0;
  const F = {
    m, cells, pic, groups, chain, popped: cr.popped || 0, score: cr.score || 0, P, f, ready: null, readyCells: [], plan: null,
    gmax: chain === 0 ? groups.reduce((a, g) => Math.max(a, g.size), 0) : 0,
    lone: chain === 0 ? groups.filter((g) => g.size === 1) : [],
  };
  if (chain === 0 && P >= 2) {
    const det = detectChains(m.board);
    if (det.best && det.best.chain >= 2) {
      F.ready = {
        color: det.best.color, needed: det.best.needed, chain: det.best.chain, cells: det.best.added.map((i) => ({ x: i % W, y: (i / W) | 0 })),
      };
      if (det.stepOf) {
        for (let i = 0; i < det.stepOf.length; i++) if (det.stepOf[i] > 0) F.readyCells.push({ x: i % W, y: (i / W) | 0, v: m.board[i] });
      }
    }
  }
  if (chain >= 2 || F.ready) {
    try { F.plan = planFor({ board, pairs: [pair], best: m, before }); } catch { F.plan = null; }
  }
  return F;
}

/** The glow marks of a move's own effect: groups it joined, or the balls of the chain it leaves ready. */
function marksOf(F) {
  const out = [];
  if (F.chain === 0) {
    const cells = [];
    for (const g of F.groups) if (g.size >= 2) cells.push(...g.cells);
    if (F.readyCells.length) cells.push(...F.readyCells.filter((c) => !cells.some((q) => q.x === c.x && q.y === c.y)));
    if (cells.length) out.push({ cells, style: 'glow' });
  }
  return out;
}

const ghostOf = (F) => (F.ready ? { color: F.ready.color, cells: F.ready.cells } : null);

/** What the move does, as a verb phrase in the imperfect ("juntaba 3 azules"): alternatives, first allowed one wins. */
function topGroup(F) {
  return F.groups.filter((g) => g.size >= 2).sort((a, b) => b.size - a.size)[0] || null;
}

/** What B has that U lacks, as a verb phrase ("juntaba 3 azules"), or the best general statement of B. */
function gapClause(U, B, ok, chainOk, P0 = 0) {
  const first = (...alts) => alts.find(ok) || '';
  let t = '';
  if (chainOk && P0 >= 2 && U.chain === 0 && U.P < P0 && B.ready && B.ready.chain >= P0) {
    t = first(`mantenía tu cadena de ${P0} lista`);
  } else if (B.chain >= 2 && U.chain < B.chain) {
    t = first(`disparaba una cadena de ${B.chain}`, `explotaba un grupo y sumaba ${fmt(B.score)} puntos`);
  } else if (B.ready && B.ready.chain > (U.ready ? U.ready.chain : 0) && chainOk) {
    t = first(`dejaba una cadena de ${B.ready.chain} lista`);
  }
  if (!t) {
    const g = topGroup(B);
    if (g && B.gmax > U.gmax) t = first(`juntaba ${num(g.size, g.v)}`);
  }
  if (!t && U.f.isolated > B.f.isolated) {
    t = B.f.isolated === 0 ? 'no dejaba ninguna bolita suelta' : 'dejaba menos bolitas sueltas';
  }
  if (!t && U.f.bumpiness >= B.f.bumpiness + 2) t = 'dejaba el tablero más parejo';
  if (!t && B.ready && U.ready && B.ready.chain === U.ready.chain && B.ready.needed < U.ready.needed) t = chainOk ? 'dejaba la cadena más cerca de empezar' : '';
  if (!t && B.f.connections > U.f.connections) t = 'dejaba más bolitas del mismo color pegadas';
  if (!t && B.f.maxHeight < U.f.maxHeight) t = 'dejaba el tablero más bajo';
  if (!t && B.f.trios > U.f.trios) t = 'dejaba más grupos de 3 listos para completar';
  if (!t && B.f.col3Height < U.f.col3Height) t = 'dejaba más lugar libre para seguir';
  if (!t && B.chain === 1 && U.chain === 0) t = `explotaba un grupo y sumaba ${fmt(B.score)} puntos`;
  return t;
}

/** One sentence that says what a move does for him (no comparison). */
function effectSentence(F, before, ok, chainOk) {
  const first = (...alts) => alts.find(ok) || '';
  const P0 = before.chain || 0;
  let t = '';
  if (F.chain >= 2) {
    t = first(`Disparaste una cadena de ${F.chain}: ${fmt(F.score)} puntos.`, `Explotaron ${F.popped} bolitas y sumaste ${fmt(F.score)} puntos.`);
  } else if (F.chain === 1) {
    const hit = F.groups.find((g) => g.size >= 4);
    const what = hit ? num(F.popped, hit.v) : `${F.popped} bolitas`;
    t = first(`Explotaron ${what}: no había una cadena mejor para armar.`, `Explotaron ${what} y sumaste ${fmt(F.score)} puntos.`);
  } else if (F.ready && chainOk) {
    const add = addText(F.ready.color, F.ready.needed);
    t = F.ready.chain > P0
      ? first(`Armaste una cadena de ${F.ready.chain}: con ${add} más empieza.`)
      : first(`Tu cadena de ${F.ready.chain} sigue lista: con ${add} más empieza.`);
  }
  if (!t) {
    const gs = F.groups.filter((g) => g.size >= 2).sort((a, b) => b.size - a.size).slice(0, 2);
    if (gs.length) {
      const parts = gs.map((g) => `${g.size} ${plu(g.v)} juntos`).join(' y ');
      const top = gs[0];
      t = `Ahora hay ${parts}: ${top.size === 3 ? 'con uno más explotan' : `faltan ${4 - top.size} para explotar`}.`;
    }
  }
  if (!t) {
    t = F.lone.length ? 'Es la que menos estorba: no tapa nada.' : 'No tapaste nada importante y no dejaste bolitas sueltas.';
  }
  return t;
}

/** The sentence about what went wrong with a weak move, with the marks it points at. */
function problemOf(U, B, ctx, ok, chainOk) {
  const {
    before, beforeBoard, user,
  } = ctx;
  const first = (...alts) => alts.find(ok) || '';
  const P0 = before.chain || 0;
  const P1 = U.P;
  const trig = before.best;
  if (user.value === -Infinity) return { text: 'Con esa pieza el tablero se llena y perdés la partida.', marks: [{ cells: U.cells, style: 'glow' }] };
  if (U.f.col3Danger && U.f.col3Height > B.f.col3Height) {
    return { text: 'Se llenó mucho el lugar donde caen las piezas: si se tapa, perdés.', marks: [{ cells: U.cells, style: 'glow' }] };
  }
  if (P0 >= 2 && P1 < P0 && U.chain === 0 && chainOk) {
    const cov = trig ? U.cells.filter((c) => c.x === trig.col && c.y >= colHeight(beforeBoard, trig.col)) : [];
    if (cov.length) {
      return {
        text: first(`Tapaste el lugar donde iba ${art(trig.color)} que arrancaba tu cadena de ${P0}.`),
        marks: [{ cells: cov.map((c) => ({ x: c.x, y: c.y, v: c.v })), style: 'glow' }],
      };
    }
    return {
      text: first(P1 > 0 ? `Esa pieza achicó tu cadena de ${P0} a ${P1}.` : `Con esa pieza tu cadena de ${P0} ya no se dispara.`),
      marks: [{ cells: U.cells, style: 'glow' }],
    };
  }
  if (U.chain >= 2 && B.chain < U.chain && B.ready && B.ready.chain > U.chain && chainOk) {
    return { text: first(`Disparaste una cadena de ${U.chain} antes de tiempo.`), marks: [] };
  }
  if (U.chain === 1 && B.chain !== 1) {
    const hit = U.groups.find((g) => g.size >= 4);
    const what = hit ? num(U.popped, hit.v) : `${U.popped} bolitas`;
    return {
      text: first(`Reventaste ${what} solos: sumaron ${fmt(U.score)} puntos.`, `Reventaste ${what} solos.`),
      marks: [],
    };
  }
  if (B.chain >= 2 && U.chain < B.chain && chainOk) {
    return { text: first(`No disparaste la cadena de ${B.chain} que tenías al alcance.`), marks: [] };
  }
  if (U.lone.length && U.f.isolated > B.f.isolated) {
    const c = U.lone[0].cells[0];
    return {
      text: `${cap1(art(c.v))} quedó solo: no tiene otro ${colorName(c.v)} cerca.`,
      marks: [{ cells: [c], style: 'glow' }],
    };
  }
  if (B.ready && B.ready.chain > P1 && chainOk) {
    return {
      text: first(P1 >= 2 ? `Esa pieza no ayuda a tu cadena de ${P1}.` : 'Esa pieza no suma a ninguna cadena.'),
      marks: [{ cells: U.cells, style: 'glow' }],
    };
  }
  if (U.f.bumpiness >= B.f.bumpiness + 3) return { text: 'Quedó desparejo: cuesta apoyar piezas del mismo color.', marks: [] };
  if (U.chain === 0 && U.gmax <= 1) return { text: 'Esa pieza no juntó ninguna bolita con otra del mismo color.', marks: [{ cells: U.cells, style: 'glow' }] };
  return { text: '', marks: [] };
}

/**
 * purposeOf({beforeBoard, pair, user, best, same, grade, before, allowed, praise}) -> purpose | null
 * user / best are analyzeMove moves ({col, rot, value, board, chainResult, features}); `before` is analysis.before.
 * `praise` forces the "what it does" text even when the grade says weak (a longer chain than the target).
 */
export function purposeOf({
  beforeBoard, pair, user, best, same, grade, before, allowed = null, praise = false,
}) {
  if (!user || !best || !beforeBoard || !before) return null;
  const chainOk = !allowed || allowed.has('chain');
  const ok = (t) => !!t && allows(t, allowed);
  const weak = !praise && (grade === 'imprecision' || grade === 'error');
  const U = facts(beforeBoard, pair, user, before);
  const B = same ? U : facts(beforeBoard, pair, best, before);
  const out = {
    text: '', marks: [], ghost: null, plan: null, fired: U.chain >= 2 ? U.chain : 0, previewLabel: '', better: null,
  };

  const better = (clause) => {
    const text = cap1(`esta ${clause}.`);
    return {
      text,
      board: Array.from(B.pic),
      placed: B.cells.map((c) => ({ x: c.x, y: c.y, v: c.v })),
      marks: [{ cells: B.cells.map((c) => ({ x: c.x, y: c.y, v: c.v })), style: 'hint' }, ...marksOf(B)],
      ghost: ghostOf(B),
      plan: chainOk ? B.plan : null,
      previewLabel: B.chain >= 2 ? 'Mirá cómo explotaba' : 'Mirá cómo explotaría',
    };
  };

  if (weak) {
    let p = problemOf(U, B, { before, beforeBoard, user }, ok, chainOk);
    const clause = gapClause(U, B, ok, chainOk, before.chain || 0) || 'dejaba el tablero un poco mejor armado';
    out.text = ok(p.text) ? `${p.text} ${cap1(`otra jugada ${clause}.`)}` : `Había otra jugada que ${clause}.`;
    if (!ok(p.text)) p = { text: '', marks: [] };
    out.marks = p.marks;
    out.better = better(clause);
  } else if (!same && (grade !== 'excelente' || gapClause(U, B, ok, chainOk, before.chain || 0))) {
    const clause = gapClause(U, B, ok, chainOk, before.chain || 0) || 'dejaba el tablero un poco mejor armado';
    out.text = cap1(`la mejor además ${clause}.`);
    out.marks = marksOf(U);
    out.ghost = ghostOf(U);
    out.better = better(clause);
  } else {
    out.text = effectSentence(U, before, ok, chainOk);
    out.marks = marksOf(U);
    out.ghost = ghostOf(U);
  }
  if (!ok(out.text)) out.text = 'No tapaste nada importante y no dejaste bolitas sueltas.';
  if (chainOk && (weak ? U.chain >= 2 : (U.chain >= 2 || U.ready))) {
    out.plan = U.plan;
    out.previewLabel = U.chain >= 2 ? 'Mirá cómo explotó' : 'Mirá cómo explotaría';
  }
  return out;
}
