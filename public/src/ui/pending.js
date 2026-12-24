// Pending-garbage indicator: stones queued for a player, drawn as Tsu-like units
// (small stone = 1, big stone = 6, rock = 30, mountain = 180). Original shapes, no copied icons.

import { setupCanvas } from './renderer.js';
import { TONES, FONT } from './palette.js';

export const UNITS = [
  { value: 180, kind: 'mountain' },
  { value: 30, kind: 'rock' },
  { value: 6, kind: 'big' },
  { value: 1, kind: 'small' },
];

/** Greedy split of n stones into units, biggest first: 14 -> [6, 6, 1, 1]. */
export function splitStones(n) {
  const out = [];
  let rest = Math.max(0, Math.floor(n));
  for (const u of UNITS) {
    while (rest >= u.value) { out.push(u); rest -= u.value; }
  }
  return out;
}

const INK = 'rgba(4,18,22,.6)';

function stoneFill(ctx, cx, cy, r, light, mid, dark) {
  const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.1, cx, cy, r);
  g.addColorStop(0, light);
  g.addColorStop(0.6, mid);
  g.addColorStop(1, dark);
  ctx.fillStyle = g;
}

export function drawUnit(ctx, kind, cx, cy, r) {
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  if (kind === 'small') {
    stoneFill(ctx, cx, cy, r * 0.62, '#d3dadd', '#9aa6ab', '#66737a');
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'big') {
    stoneFill(ctx, cx, cy, r * 0.92, '#d3dadd', '#8d9aa0', '#4f5d65');
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.92, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
    ctx.stroke();
  } else if (kind === 'rock') {
    stoneFill(ctx, cx, cy, r, '#c4ccd0', '#7d8a91', '#3d4a52');
    ctx.beginPath();
    for (let i = 0; i < 7; i++) {
      const a = (Math.PI * 2 * i) / 7 - Math.PI / 2;
      const k = i % 2 === 0 ? 1 : 0.82;
      const px = cx + Math.cos(a) * r * k;
      const py = cy + Math.sin(a) * r * k;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.45, cy + r * 0.1); ctx.lineTo(cx, cy - r * 0.3); ctx.lineTo(cx + r * 0.4, cy + r * 0.2);
    ctx.stroke();
  } else {
    stoneFill(ctx, cx, cy, r * 1.05, '#b4bec3', '#66737a', '#2c3841');
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 1.05);
    ctx.lineTo(cx + r * 1.05, cy + r * 0.8);
    ctx.lineTo(cx - r * 1.05, cy + r * 0.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f9fbfa';
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 1.05); ctx.lineTo(cx + r * 0.32, cy - r * 0.4); ctx.lineTo(cx - r * 0.32, cy - r * 0.4);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Draw `n` queued stones on `canvas` in a w x h CSS box. Icons that do not fit are replaced by "+". */
export function drawPending(canvas, n, w, h) {
  w = Math.max(24, Math.floor(w));
  h = Math.max(16, Math.floor(h));
  const ctx = setupCanvas(canvas, w, h);
  ctx.clearRect(0, 0, w, h);
  if (n <= 0) return;
  const r = Math.min(h / 2 - 1, 12);
  const step = r * 2 + 1;
  const room = Math.max(1, Math.floor(w / step));
  const units = splitStones(n);
  const shown = units.length > room ? units.slice(0, room - 1) : units;
  shown.forEach((u, i) => drawUnit(ctx, u.kind, r + 1 + i * step, h / 2, r));
  if (shown.length < units.length) {
    ctx.fillStyle = TONES.crema;
    ctx.font = `700 ${Math.round(r * 1.3)}px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('+', r + 1 + shown.length * step - r * 0.4, h / 2);
  }
}
