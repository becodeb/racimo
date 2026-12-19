// Canvas renderer. Board cell (x, y): y = 0 is the floor, y = 12 the hidden row,
// drawn as the top strip. All drawing is in CSS pixels (the context is pre-scaled).

import {
  W, GARBAGE, DEATH_X, DEATH_Y, colHeight,
} from '../core/board.js';
import { OFF_X, OFF_Y } from '../core/piece.js';

export const ROWS_SHOWN = 13; // 12 visible + hidden row
// The next pairs as a row (phones: centred above the board, out of the thumb's way), in units of the ball size.
export const NEXT_ROW_W = 4.2;
export const NEXT_ROW_H = 2.1;

export const COLORS = {
  1: { name: 'rojo', base: '#e5484d', light: '#ffa3a6', dark: '#98202a', glyph: 'diamond', ink: 'rgba(255,255,255,.92)' },
  2: { name: 'verde', base: '#2e9e5b', light: '#93e8b2', dark: '#145a33', glyph: 'triangle', ink: 'rgba(255,255,255,.92)' },
  3: { name: 'azul', base: '#2d6cdf', light: '#a2c0ff', dark: '#173b92', glyph: 'ring', ink: 'rgba(255,255,255,.95)' },
  4: { name: 'amarillo', base: '#f0b323', light: '#ffe69a', dark: '#a56c00', glyph: 'star', ink: 'rgba(74,44,0,.88)' },
  5: { name: 'violeta', base: '#8a4fd1', light: '#d3adff', dark: '#4e2685', glyph: 'square', ink: 'rgba(255,255,255,.92)' },
};

const PAL = {
  tablero: '#f9fbfa',
  hidden: '#e3eaec',
  grid: '#dbe4e7',
  edge: '#16242e',
  marca: '#0b6f8f',
  alerta: '#c2325a',
};

const clamp01 = (t) => Math.max(0, Math.min(1, t));
const easeIn = (t) => t * t;
const easeOut = (t) => 1 - (1 - t) * (1 - t);
const LAND_AT = 0.8; // a falling bolita reaches its place at 80% of the frame and squashes for the rest
const landSquash = (t) => (t > LAND_AT ? 0.13 * Math.sin(((t - LAND_AT) / (1 - LAND_AT)) * Math.PI) : 0);

export function setupCanvas(canvas, cssW, cssH) {
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

function glyph(ctx, kind, cx, cy, r, ink) {
  const s = r * 0.42;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (kind === 'diamond') {
    ctx.moveTo(0, -s * 1.2); ctx.lineTo(s * 0.95, 0); ctx.lineTo(0, s * 1.2); ctx.lineTo(-s * 0.95, 0); ctx.closePath();
    ctx.fill();
  } else if (kind === 'triangle') {
    ctx.moveTo(0, -s * 1.05); ctx.lineTo(s * 1.05, s * 0.8); ctx.lineTo(-s * 1.05, s * 0.8); ctx.closePath();
    ctx.fill();
  } else if (kind === 'ring') {
    ctx.lineWidth = Math.max(2, r * 0.2);
    ctx.arc(0, 0, s * 0.95, 0, Math.PI * 2);
    ctx.stroke();
  } else if (kind === 'star') {
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI / 4) * i - Math.PI / 2;
      const rad = i % 2 === 0 ? s * 1.3 : s * 0.42;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else {
    const h = s * 0.95;
    ctx.rect(-h, -h, h * 2, h * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** `stretch` squashes (> 0: wider and shorter) or stretches (< 0) the bolita around its centre, for landings and pops. */
export function drawCell(ctx, cx, cy, r, value, alpha = 1, scale = 1, stretch = 0) {
  const rr = r * scale;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (stretch) {
    ctx.translate(cx, cy);
    ctx.scale(1 + stretch, 1 - stretch);
    ctx.translate(-cx, -cy);
  }
  if (value === GARBAGE) {
    const g = ctx.createRadialGradient(cx - rr * 0.3, cy - rr * 0.35, rr * 0.1, cx, cy, rr);
    g.addColorStop(0, '#d3dadd');
    g.addColorStop(0.6, '#9aa6ab');
    g.addColorStop(1, '#66737a');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rr * 0.96, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(22,36,46,.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = 'rgba(40,52,60,.35)';
    for (const [dx, dy, k] of [[-0.3, 0.2, 0.13], [0.25, -0.15, 0.1], [0.12, 0.38, 0.08]]) {
      ctx.beginPath();
      ctx.arc(cx + dx * rr, cy + dy * rr, k * rr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }
  const c = COLORS[value];
  const g = ctx.createRadialGradient(cx - rr * 0.35, cy - rr * 0.4, rr * 0.08, cx, cy, rr);
  g.addColorStop(0, c.light);
  g.addColorStop(0.5, c.base);
  g.addColorStop(1, c.dark);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, rr, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(22,36,46,.5)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  glyph(ctx, c.glyph, cx, cy + rr * 0.04, rr, c.ink);
  ctx.fillStyle = 'rgba(255,255,255,.5)';
  ctx.beginPath();
  ctx.ellipse(cx - rr * 0.38, cy - rr * 0.5, rr * 0.22, rr * 0.12, -0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export class Renderer {
  constructor(boardCanvas, nextCanvas) {
    this.canvas = boardCanvas;
    this.nextCanvas = nextCanvas;
    this.cell = 40;
    this.reduced = false;
    this.ctx = null;
    this.nextCtx = null;
    /** Rows drawn. `mini` boards (lesson diagrams) show rows 0..rows-1 with no hidden strip. */
    this.rows = ROWS_SHOWN;
    this.mini = false;
    // Scratch space reused every frame: the drawable cells (pooled objects) and the cell lookup for the connectors.
    this.cells = [];
    this.fromYs = new Int8Array(14);
    this.at = new Array(W * 14).fill(null);
  }

  /** Fit the board to the available CSS box. Returns the chosen cell size. */
  resize(availW, availH) {
    const cell = Math.max(this.minCell ?? (this.mini ? 12 : 18), Math.floor(Math.min(availW / W, availH / this.rows)));
    this.cell = cell;
    this.ctx = setupCanvas(this.canvas, cell * W, cell * this.rows);
    let ns = Math.max(22, Math.min(40, Math.floor(cell * 0.62)));
    // On the game screen the app sizes the next pairs itself (`nextSize`, a row above the board on phones, a column beside it on wide screens).
    if (this.nextSize) ns = this.nextSize;
    else if (this.nextWidth) ns = Math.max(13, Math.min(ns, Math.floor(this.nextWidth / 2.3)));
    this.nextCell = ns;
    if (this.nextCanvas) {
      const [nw, nh] = this.nextRow ? [ns * NEXT_ROW_W, ns * NEXT_ROW_H] : [ns * 2.3, ns * 5.4];
      this.nextCtx = setupCanvas(this.nextCanvas, nw, nh);
    }
    return cell;
  }

  px(x) { return x * this.cell; }
  py(y) { return (this.rows - 1 - y) * this.cell; }

  /** Canvas CSS point -> board column (0..5) */
  colAt(clientX) {
    const rect = this.canvas.getBoundingClientRect();
    return Math.max(0, Math.min(W - 1, Math.floor((clientX - rect.left) / this.cell)));
  }

  drawField() {
    const { ctx, cell } = this;
    const w = cell * W;
    const h = cell * this.rows;
    const top = this.mini ? 0 : 1; // rows above the grid: the hidden strip on the game board
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = PAL.tablero;
    ctx.fillRect(0, 0, w, h);
    if (!this.mini) {
      // hidden row strip
      ctx.fillStyle = PAL.hidden;
      ctx.fillRect(0, 0, w, cell);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, cell);
      ctx.clip();
      ctx.strokeStyle = 'rgba(22,36,46,.08)';
      ctx.lineWidth = 1;
      for (let i = -cell; i < w + cell; i += 9) {
        ctx.beginPath();
        ctx.moveTo(i, cell);
        ctx.lineTo(i + cell, 0);
        ctx.stroke();
      }
      ctx.restore();
    }
    // grid
    ctx.strokeStyle = PAL.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < W; x++) { ctx.moveTo(x * cell + 0.5, top * cell); ctx.lineTo(x * cell + 0.5, h); }
    for (let r = top + 1; r < this.rows; r++) { ctx.moveTo(0, r * cell + 0.5); ctx.lineTo(w, r * cell + 0.5); }
    ctx.stroke();
    if (!this.mini) {
      // line between hidden and visible rows
      ctx.strokeStyle = PAL.edge;
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, cell + 0.5);
      ctx.lineTo(w, cell + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // danger cell: column 3, row 12
    if (this.rows > DEATH_Y) {
      const dx = this.px(DEATH_X);
      const dy = this.py(DEATH_Y);
      ctx.strokeStyle = PAL.alerta;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 2;
      const m = cell * 0.3;
      ctx.beginPath();
      ctx.moveTo(dx + m, dy + m); ctx.lineTo(dx + cell - m, dy + cell - m);
      ctx.moveTo(dx + cell - m, dy + m); ctx.lineTo(dx + m, dy + cell - m);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // frame: a clean ink line (the well's shadow and rounded corners come from CSS)
    ctx.strokeStyle = PAL.edge;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(1.25, 1.25, w - 2.5, h - 2.5);
  }

  cellCenter(x, y) {
    return [this.px(x) + this.cell / 2, this.py(y) + this.cell / 2];
  }

  /** A pooled cell record: no allocation once the pool has grown to the size of the board. */
  cellAt(n, x, y, v, i) {
    let c = this.cells[n];
    if (!c) { c = { x: 0, y: 0, v: 0, i: 0, pop: undefined, stretch: 0 }; this.cells[n] = c; }
    c.x = x; c.y = y; c.v = v; c.i = i; c.pop = undefined; c.stretch = 0;
    return c;
  }

  /** Fill the reused `this.cells` with the drawable cells of a view; returns how many (the array may be longer). */
  collect(view) {
    let n = 0;
    const { board, fall, pop, enter } = view;
    if (fall) {
      // Bolitas speed up as they fall, reach their place at 80% of the frame and squash for the rest.
      const t = clamp01(fall.t);
      const k = easeIn(clamp01(t / LAND_AT));
      const sq = landSquash(t);
      const from = this.fromYs;
      for (let x = 0; x < W; x++) {
        let nf = 0;
        for (let y = 0; y < 14; y++) if (fall.from[y * W + x]) from[nf++] = y;
        let ti = 0;
        for (let y = 0; y < 14; y++) {
          const v = fall.to[y * W + x];
          if (!v) continue;
          const fy = ti < nf ? from[ti] : y; // the k-th bolita of the column starts where the k-th of the old one was
          ti++;
          const c = this.cellAt(n++, x, fy + (y - fy) * k, v, y * W + x);
          if (fy !== y) c.stretch = sq;
        }
      }
      return n;
    }
    for (let i = 0; i < W * 13; i++) {
      const v = board[i];
      if (!v) continue;
      const c = this.cellAt(n++, i % W, (i / W) | 0, v, i);
      if (pop && (pop.cells.has(i) || pop.garbage.has(i))) {
        const t = clamp01(pop.t);
        c.pop = pop.cells.has(i) ? t : -t;
      }
      if (enter && enter.cells.has(i)) {
        // stones rain in from above the board, speed up, and squash where they land
        const t = clamp01(enter.t);
        c.y += (1 - easeIn(clamp01(t / LAND_AT))) * (13.5 - c.y);
        c.stretch = landSquash(t);
      }
    }
    return n;
  }

  /**
   * view: {board, piece?, ghost?, fall?, pop?, enter?, texts?, annotations?}
   * piece/ghost: {x, y, rot, a, c} (y may be fractional)
   */
  render(view) {
    if (!this.ctx) return;
    const { ctx, cell } = this;
    const r = cell * 0.45;
    this.drawField();
    const count = this.collect(view);
    const cells = this.cells;

    // connectors between same-colour neighbours (static boards only)
    if (!view.fall) {
      const at = this.at;
      at.fill(null);
      for (let j = 0; j < count; j++) {
        const c = cells[j];
        if (c.pop === undefined && c.v !== GARBAGE && c.stretch === 0 && c.y === (c.i / W | 0)) at[c.i] = c;
      }
      ctx.lineCap = 'butt';
      for (let j = 0; j < count; j++) {
        const c = at[cells[j].i];
        if (!c) continue;
        const [cx, cy] = this.cellCenter(c.x, c.y);
        ctx.fillStyle = COLORS[c.v].base;
        const right = at[c.i + 1];
        if (c.x < W - 1 && right && right.v === c.v) ctx.fillRect(cx, cy - r * 0.5, cell, r);
        const up = at[c.i + W];
        if (up && up.v === c.v) ctx.fillRect(cx - r * 0.5, cy - cell, r, cell);
      }
    }

    for (let j = 0; j < count; j++) {
      const c = cells[j];
      const [cx, cy] = this.cellCenter(c.x, c.y);
      if (c.pop !== undefined) {
        const t = Math.abs(c.pop);
        const garbage = c.pop < 0;
        if (this.reduced) {
          drawCell(ctx, cx, cy, r, c.v, 1 - t);
        } else if (t < 0.45) {
          // anticipation: the bolita squashes wide and short, wobbling, and flashes white just before it bursts
          const w = Math.sin((t / 0.45) * Math.PI);
          drawCell(ctx, cx, cy, r, c.v, 1, 1 + 0.08 * w, 0.2 * w);
          if (!garbage) {
            ctx.fillStyle = `rgba(255,255,255,${0.7 * w})`;
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          const u = (t - 0.45) / 0.55;
          drawCell(ctx, cx, cy, r, c.v, 1 - u, garbage ? 1 - 0.3 * u : 1 + 0.5 * u, -0.12 * (1 - u));
        }
      } else {
        drawCell(ctx, cx, cy, r, c.v, 1, 1, c.stretch);
      }
    }

    if (view.danger && this.rows > DEATH_Y) this.drawDanger();
    if (view.ghost && view.piece) this.drawGhost(view.ghost, r);
    if (view.piece) this.drawPiece(view.piece, r);
    if (view.marks) for (const m of view.marks) this.drawMark(m, r);
    if (view.annotations) this.drawAnnotations(view.annotations, r);
    if (view.tags) this.drawTags(view.tags, r, view.board);
    if (view.fx) view.fx.draw(ctx);
    if (view.texts) for (const t of view.texts) this.drawText(t);
  }

  /** At speed the coach is silent, but a stack close to the top of column 3 still shows a pulsing red cell (no words). */
  drawDanger() {
    const { ctx, cell } = this;
    const pulse = this.reduced ? 1 : 0.55 + 0.45 * Math.sin(performance.now() / 160);
    const dx = this.px(DEATH_X);
    const dy = this.py(DEATH_Y);
    ctx.save();
    ctx.fillStyle = PAL.alerta;
    ctx.globalAlpha = 0.22 * pulse;
    ctx.fillRect(dx, dy, cell, cell);
    ctx.globalAlpha = 0.9 * pulse;
    ctx.strokeStyle = PAL.alerta;
    ctx.lineWidth = 3;
    ctx.strokeRect(dx + 1.5, dy + 1.5, cell - 3, cell - 3);
    ctx.restore();
  }

  pieceCells(p) {
    return [
      { x: p.x, y: p.y, v: p.a },
      { x: p.x + OFF_X[p.rot], y: p.y + OFF_Y[p.rot], v: p.c },
    ];
  }

  drawPiece(p, r) {
    const { ctx } = this;
    for (const c of this.pieceCells(p)) {
      const [cx, cy] = this.cellCenter(c.x, c.y);
      drawCell(ctx, cx, cy, r, c.v, 1, 1, p.squash || 0);
    }
  }

  drawGhost(p, r) {
    const { ctx } = this;
    ctx.save();
    for (const c of this.pieceCells(p)) {
      if (c.y > 12) continue;
      const [cx, cy] = this.cellCenter(c.x, c.y);
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = COLORS[c.v].dark;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.92, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  /**
   * Placement ghosts for hints and the review: m = {cells: [{x, y, v}], style: 'hint' | 'user'}.
   * hint: solid teal ring over a tinted fill (the move to play); user: dashed rose ring (the move played).
   */
  drawMark(m, r) {
    const { ctx } = this;
    const user = m.style === 'user';
    const future = m.style === 'future'; // pieces that are not on the board yet
    ctx.save();
    for (const c of m.cells) {
      if (c.y > 12) continue;
      const [cx, cy] = this.cellCenter(c.x, c.y);
      const col = COLORS[c.v];
      if (m.style === 'glow') {
        // what the coach's sentence talks about: a white ring with a glow in the ball's own colour (matches the colour chips)
        ctx.shadowColor = col.base;
        ctx.shadowBlur = r * 0.7;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.04, 0, Math.PI * 2);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = col.base;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.2, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }
      if (!user) {
        ctx.globalAlpha = future ? 0.25 : 0.42;
        ctx.fillStyle = col.base;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = user ? PAL.alerta : PAL.marca;
      ctx.lineWidth = user ? 2.5 : 3.5;
      ctx.setLineDash(user || future ? [4, 4] : []);
      ctx.beginPath();
      ctx.arc(cx, cy, r * (user ? 1.0 : 1.06), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = user ? 0.55 : 0.85;
      glyph(ctx, col.glyph, cx, cy, r * 0.85, user ? col.dark : '#0b2f3d');
    }
    ctx.restore();
  }

  /** Study-board marks: numbers on pieces by pop step and a ring around the trigger. */
  drawAnnotations(a, r) {
    const { ctx } = this;
    ctx.save();
    if (a.trigger) {
      // the puyos you would add: dashed outline + glyph of their colour, stacked on the column
      const col = COLORS[a.trigger.color];
      for (const c of a.trigger.cells) {
        const [cx, cy] = this.cellCenter(c.x, c.y);
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = col.light;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
        ctx.fill();
        // a bold "+" = "agregar": clearly not the dashed landing outline of the falling piece
        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = col.dark;
        ctx.lineWidth = Math.max(3, r * 0.2);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.36, cy); ctx.lineTo(cx + r * 0.36, cy);
        ctx.moveTo(cx, cy - r * 0.36); ctx.lineTo(cx, cy + r * 0.36);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    const rings = [];
    if (a.ring !== undefined && a.ring !== null) rings.push(a.ring);
    if (a.rings) rings.push(...a.rings);
    for (const ring of rings) {
      const [cx, cy] = this.cellCenter(ring % W, (ring / W) | 0);
      ctx.strokeStyle = PAL.marca;
      ctx.lineWidth = 3.5;
      ctx.setLineDash([7, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.08, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (a.numbers) {
      ctx.font = `700 ${Math.round(this.cell * 0.3)}px ui-monospace, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const [i, n] of a.numbers) {
        const [cx, cy] = this.cellCenter(i % W, (i / W) | 0);
        const bx = cx + r * 0.62;
        const by = cy - r * 0.62;
        ctx.fillStyle = PAL.marca;
        ctx.beginPath();
        ctx.arc(bx, by, this.cell * 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.fillText(String(n), bx, by + 0.5);
      }
    }
    ctx.restore();
  }

  /**
   * Tiny labelled pointers: {x, y, text, kind?} rings the bolita at (x, y); {col, text, kind: 'best'} points an arrow at the
   * spot where the column's next bolita lands. The label is a small pill beside the mark (2-3 words).
   */
  drawTags(tags, r, board) {
    const { ctx, cell } = this;
    ctx.save();
    ctx.font = `700 ${Math.max(11, Math.round(cell * 0.28))}px "Avenir Next", "Segoe UI", system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.lineCap = 'round';
    const placed = [];
    for (const t of tags) {
      const isCol = t.col !== undefined;
      const x = isCol ? t.col : t.x;
      const y = isCol ? Math.min(11, colHeight(board, t.col)) : t.y;
      const [cx, cy] = this.cellCenter(x, y);
      const color = t.kind === 'best' ? PAL.marca : PAL.alerta;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 3.5;
      if (isCol) {
        // arrow pointing down at the landing spot
        const a = cell * 0.3;
        ctx.beginPath();
        ctx.moveTo(cx - a, cy - cell * 0.35 - a);
        ctx.lineTo(cx + a, cy - cell * 0.35 - a);
        ctx.lineTo(cx, cy - cell * 0.35 + a * 0.6);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.12, 0, Math.PI * 2);
        ctx.stroke();
      }
      const pad = 5;
      const w = ctx.measureText(t.text).width + pad * 2;
      const h = Math.round(cell * 0.4);
      let ly = isCol ? cy - cell * 0.35 - cell * 0.5 : cy;
      const bw = cell * W;
      const room = bw - (cx + r * 1.15);
      const fit = (v) => Math.max(2, Math.min(bw - w - 2, v));
      const right = fit(cx + r * 1.15);
      const left = fit(cx - r * 1.15 - w);
      let lx = room >= w + 2 ? right : left;
      // Never let two pills overlap: try the other side, then step upwards.
      const hits = (x0, y0) => placed.some((q) => x0 < q.x + q.w + 2 && x0 + w + 2 > q.x && y0 - h / 2 < q.y + q.h / 2 + 2 && y0 + h / 2 + 2 > q.y - q.h / 2);
      if (hits(lx, ly)) {
        const other = lx === right ? left : right;
        if (!hits(other, ly)) lx = other;
        else for (let k = 0; k < 6 && hits(lx, ly); k++) ly -= h + 3;
      }
      placed.push({ x: lx, y: ly, w, h });
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(lx, ly - h / 2, w, h, h / 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.fillText(t.text, lx + pad, ly + 0.5);
    }
    ctx.restore();
  }

  drawText(t) {
    const { ctx, cell } = this;
    const u = clamp01(t.t);
    const rise = this.reduced ? 0 : easeOut(u) * cell * 0.9;
    const alpha = u < 0.15 ? u / 0.15 : u > 0.7 ? (1 - u) / 0.3 : 1;
    ctx.save();
    ctx.globalAlpha = clamp01(alpha);
    // a chain label pops in big and settles (each link of a chain says its number a little larger)
    const grow = t.pop && !this.reduced && u < 0.22 ? 1 + 0.45 * (1 - easeOut(u / 0.22)) : 1;
    ctx.font = `700 ${Math.round(cell * t.size * grow)}px "Iowan Old Style", Palatino, Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = cell * 0.16;
    ctx.strokeStyle = '#f9fbfa';
    ctx.fillStyle = t.color || '#16242e';
    const y = t.y - rise;
    ctx.strokeText(t.text, t.x, y);
    ctx.fillText(t.text, t.x, y);
    ctx.restore();
  }

  renderNext(pairs) {
    const ctx = this.nextCtx;
    if (!ctx) return;
    if (this.nextRow) { this.renderNextRow(ctx, pairs); return; }
    const s = this.nextCell;
    const w = s * 2.3;
    ctx.clearRect(0, 0, w, s * 5.4);
    ctx.fillStyle = PAL.tablero;
    roundRectPath(ctx, 1, 1, w - 2, s * 5.4 - 2, s * 0.32);
    ctx.fill();
    ctx.strokeStyle = PAL.edge;
    ctx.lineWidth = 2;
    ctx.stroke();
    pairs.forEach((p, i) => {
      const sc = i === 0 ? 1 : 0.8;
      const cx = w / 2;
      const top = i === 0 ? s * 0.3 : s * 2.95;
      const r = s * 0.46 * sc;
      drawCell(ctx, cx, top + s * 0.5 * sc, r, p.child);
      drawCell(ctx, cx, top + s * 1.5 * sc, r, p.axis);
      if (i === 0) {
        ctx.strokeStyle = PAL.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(6, s * 2.75);
        ctx.lineTo(w - 6, s * 2.75);
        ctx.stroke();
      }
    });
  }

  /** Next and next-next side by side in a lit tray: the next pair at full size, the one after it smaller. */
  renderNextRow(ctx, pairs) {
    const s = this.nextCell;
    const w = s * NEXT_ROW_W;
    const h = s * NEXT_ROW_H;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = PAL.tablero;
    roundRectPath(ctx, 1, 1, w - 2, h - 2, s * 0.32);
    ctx.fill();
    ctx.strokeStyle = PAL.edge;
    ctx.lineWidth = 2;
    ctx.stroke();
    const split = s * 2.25;
    if (pairs.length > 1) {
      ctx.strokeStyle = PAL.grid;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(split, s * 0.35);
      ctx.lineTo(split, h - s * 0.35);
      ctx.stroke();
    }
    pairs.forEach((p, i) => {
      const r = s * (i === 0 ? 0.47 : 0.38);
      const cx = i === 0 ? s * 1.12 : s * 3.2;
      const mid = h / 2;
      drawCell(ctx, cx, mid - r, r, p.child);
      drawCell(ctx, cx, mid + r, r, p.axis);
    });
  }
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
