// Small SVG pictures in the board's style (bolitas with a dark outline and a highlight), for the focus card, the
// focus chip and the result sheet tiles. Pure DOM builders, no assets.

import { COLORS, TONES } from './palette.js';

const NS = 'http://www.w3.org/2000/svg';
const tones = (n) => [COLORS[n].base, COLORS[n].light, COLORS[n].dark];
export const BOLITA = {
  red: tones(1),
  green: tones(2),
  blue: tones(3),
  yellow: tones(4),
  purple: tones(5),
};
const CYCLE = ['green', 'blue', 'red', 'yellow', 'purple'];

const node = (tag, attrs = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

export function svg(w, h, cls = '') {
  const s = node('svg', { viewBox: `0 0 ${w} ${h}`, width: w, height: h, 'aria-hidden': 'true' });
  if (cls) s.setAttribute('class', cls);
  return s;
}

/** One bolita centred at (x, y). hollow: only a dashed ring (a place that is still empty). */
export function bola(x, y, r, color, { hollow = false, cls = '' } = {}) {
  const g = node('g');
  if (cls) g.setAttribute('class', cls);
  if (hollow) {
    g.append(node('circle', {
      cx: x, cy: y, r: r - 1, fill: 'none', stroke: TONES.linea, 'stroke-width': 2, 'stroke-dasharray': '3 3',
    }));
    return g;
  }
  const [base, light, dark] = BOLITA[color] || BOLITA.blue;
  g.append(node('circle', {
    cx: x, cy: y, r: r - 1, fill: base, stroke: dark, 'stroke-width': 1.6,
  }));
  g.append(node('ellipse', {
    cx: x - r * 0.3, cy: y - r * 0.34, rx: r * 0.3, ry: r * 0.2, fill: light, opacity: 0.85,
  }));
  return g;
}

/** A group of bolitas drawn from [x, y, color] triples. */
function draw(s, items) {
  for (const [x, y, c, o] of items) s.append(bola(x, y, 9, c, o));
  return s;
}

/** The picture of each session focus (48x48). */
export function focusIcon(id, size = 48) {
  const s = svg(48, 48, 'ficon');
  s.setAttribute('width', size);
  s.setAttribute('height', size);
  if (id === 'lone') {
    draw(s, [[24, 24, 'red']]);
    s.append(node('circle', {
      cx: 24, cy: 24, r: 19, fill: 'none', stroke: TONES.crema, 'stroke-width': 3,
    }));
    s.append(node('path', { d: 'M11 37 37 11', stroke: TONES.crema, 'stroke-width': 3, 'stroke-linecap': 'round' }));
  } else if (id === 'trigger') {
    draw(s, [[15, 39, 'blue'], [15, 21, 'blue'], [33, 39, 'green'], [33, 21, 'green'], [33, 8, 'blue', { hollow: true }]]);
  } else if (id === 'join') {
    draw(s, [[14, 14, 'blue'], [14, 33, 'blue'], [33, 14, 'green'], [33, 33, 'green']]);
  } else {
    draw(s, [[10, 38, 'red'], [24, 38, 'green'], [38, 38, 'blue'], [24, 22, 'blue'], [38, 22, 'red'], [38, 6, 'green']]);
  }
  return s;
}

/** Lone pops against the limit: filled = popped, dashed = still allowed, red ring = over the limit. */
export function loneRow(dots) {
  const step = 24;
  const s = svg(Math.max(1, dots.length) * step, 26, 'lrow');
  dots.forEach((d, i) => {
    const cx = 12 + i * step;
    if (d.on) s.append(bola(cx, 13, 11, d.over ? 'red' : 'blue'));
    else s.append(bola(cx, 13, 11, 'blue', { hollow: true }));
  });
  return s;
}

/** Chained bolitas: `n` filled up to the best chain, hollow up to the target. */
export function chainRow(n, target) {
  const total = Math.max(n, target, 1);
  const shown = Math.min(total, 6);
  const step = 22;
  const s = svg(shown * step, 28, 'crow');
  for (let i = 0; i < shown; i++) {
    const cx = 12 + i * step;
    if (i > 0) s.append(node('path', { d: `M${cx - step + 8} 14 H${cx - 8}`, stroke: TONES.suave, 'stroke-width': 2, 'stroke-linecap': 'round' }));
    const g = i < n ? bola(cx, 14, 11, CYCLE[i % CYCLE.length], { cls: 'hop' }) : bola(cx, 14, 11, 'blue', { hollow: true });
    g.style.setProperty('--i', String(i));
    s.append(g);
  }
  return s;
}

/** A small bar: how much of the goal's pieces were placed. */
export function pieceBar(frac) {
  const s = svg(64, 14, 'pbar');
  s.append(node('rect', { x: 1, y: 3, width: 62, height: 8, rx: 4, fill: TONES.linea }));
  s.append(node('rect', {
    x: 1, y: 3, width: Math.max(8, Math.round(62 * frac)), height: 8, rx: 4, fill: TONES.crema,
  }));
  return s;
}

const GLYPH = {
  diamond: ['path', { d: 'M24 13.5 32.5 24 24 34.5 15.5 24Z' }],
  triangle: ['path', { d: 'M24 14.5 33.5 31H14.5Z' }],
  ring: ['circle', { cx: 24, cy: 24, r: 8 }],
  star: ['path', { d: 'M24 12 27 21 36 24 27 27 24 36 21 27 12 24 21 21Z' }],
  square: ['rect', { x: 16, y: 16, width: 16, height: 16, rx: 1.5 }],
};

/**
 * One grape of the home's bunch (48x48), colour `n` of the five. done: the glossy ball of the board with its glyph;
 * now: filled from the bottom up to `frac` (the speeds already passed) with its number; ahead: a quiet outline with its number.
 */
export function grape(n, label, state, frac = 0) {
  const c = COLORS[n];
  const s = svg(48, 48, 'grape-art');
  s.removeAttribute('width');
  s.removeAttribute('height');
  if (state === 'done') {
    const id = `grape-${c.name}`;
    const g = node('radialGradient', { id, cx: '34%', cy: '30%', r: '74%' });
    for (const [offset, color] of [[0, c.light], [0.5, c.base], [1, c.dark]]) g.append(node('stop', { offset, 'stop-color': color }));
    s.append(node('defs'), node('circle', { cx: 24, cy: 24, r: 23, fill: `url(#${id})` }));
    s.firstChild.append(g);
    const [tag, attrs] = GLYPH[c.glyph];
    s.append(node(tag, { ...attrs, ...(c.glyph === 'ring' ? { fill: 'none', stroke: c.ink, 'stroke-width': 4 } : { fill: c.ink }) }));
    s.append(node('ellipse', { cx: 15.5, cy: 12, rx: 5, ry: 2.8, fill: '#fff', opacity: 0.55, transform: 'rotate(-34 15.5 12)' }));
    return s;
  }
  s.append(node('circle', {
    cx: 24, cy: 24, r: 22, fill: state === 'now' ? TONES.pozo : TONES.fondo, stroke: TONES.linea, 'stroke-width': 1.8,
  }));
  if (state === 'now' && frac > 0) {
    // the chord at height y closes the lower part of the circle
    const y = 46 - 44 * Math.min(1, frac);
    const x = Math.sqrt(Math.max(0, 22 * 22 - (y - 24) * (y - 24)));
    s.append(node('path', { d: `M${24 - x} ${y}A22 22 0 ${frac > 0.5 ? 1 : 0} 0 ${24 + x} ${y}Z`, fill: c.base }));
  }
  const text = node('text', { x: 24, y: 30, 'text-anchor': 'middle', 'font-size': 18, 'font-weight': state === 'now' ? 800 : 500, fill: state === 'now' ? TONES.crema : TONES.suave });
  text.textContent = label;
  s.append(text);
  return s;
}
