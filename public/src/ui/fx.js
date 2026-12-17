// Burst particles for the pops. A fixed pool of typed arrays: spawning, updating and drawing allocate nothing, so a chain
// of many links costs the same per frame as a quiet board. Purely visual (the renderer draws it, the game never reads it).

import { COLORS } from './renderer.js';

const GRAVITY = 900; // px/s^2
const SPARKS = 3; // particles per popped bolita

export class Fx {
  constructor(max = 192) {
    this.max = max;
    this.x = new Float32Array(max);
    this.y = new Float32Array(max);
    this.vx = new Float32Array(max);
    this.vy = new Float32Array(max);
    this.age = new Float32Array(max); // ms; negative = waiting for its moment
    this.life = new Float32Array(max); // ms; 0 = free slot
    this.size = new Float32Array(max);
    this.color = new Uint8Array(max);
    this.alive = 0;
    this.seed = 12345;
  }

  /** A tiny deterministic rng: particles never touch Math.random (tests and the replay rebuild stay stable). */
  rand() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /** `n` sparks flying out of (cx, cy), `delay` ms from now, sized to the cell. */
  burst(cx, cy, color, cell, delay = 0, n = SPARKS) {
    let placed = 0;
    for (let i = 0; i < this.max && placed < n; i++) {
      if (this.life[i] > 0) continue;
      const a = this.rand() * Math.PI * 2;
      const sp = cell * (2.2 + this.rand() * 3.2);
      this.x[i] = cx;
      this.y[i] = cy;
      this.vx[i] = Math.cos(a) * sp;
      this.vy[i] = Math.sin(a) * sp - cell * 2;
      this.age[i] = -delay;
      this.life[i] = 380 + this.rand() * 220;
      this.size[i] = cell * (0.08 + this.rand() * 0.08);
      this.color[i] = color;
      this.alive++;
      placed++;
    }
  }

  update(dt) {
    if (!this.alive) return;
    const s = dt / 1000;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.age[i] += dt;
      if (this.age[i] < 0) continue;
      if (this.age[i] >= this.life[i]) { this.life[i] = 0; this.alive--; continue; }
      this.vy[i] += GRAVITY * s;
      this.x[i] += this.vx[i] * s;
      this.y[i] += this.vy[i] * s;
    }
  }

  clear() {
    this.life.fill(0);
    this.alive = 0;
  }

  draw(ctx) {
    if (!this.alive) return;
    ctx.save();
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0 || this.age[i] < 0) continue;
      const u = this.age[i] / this.life[i];
      ctx.globalAlpha = 1 - u * u;
      const c = COLORS[this.color[i]];
      ctx.fillStyle = c ? c.base : '#9aa6ab';
      ctx.beginPath();
      ctx.arc(this.x[i], this.y[i], this.size[i] * (1 - 0.5 * u), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
