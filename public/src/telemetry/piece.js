// Per-piece play stats for the usage log: how long he took (without the time the game was frozen) and how
// many gestures it cost. Pure: the clock is injected. ready() when the piece becomes playable, take() at its lock.

export class PieceTracker {
  constructor(clock = () => performance.now()) {
    this.clock = clock;
    this.frozen = new Set(); // reasons the game is not waiting for him: 'paused', 'hold', 'frame'
    this.undos = 0;
    this.ready();
  }

  /** A new piece is playable now (game start, after a lock animation, after an undo). */
  ready() {
    this.start = this.clock();
    this.lost = 0; // ms frozen
    this.since = this.frozen.size ? this.start : 0;
    this.g = {
      mv: 0, rot: 0, soft: 0, drop: 0,
    };
  }

  /** The game is frozen (on) or waiting for him again (off) for `reason`. */
  freeze(reason, on) {
    const was = this.frozen.size > 0;
    if (on) this.frozen.add(reason); else this.frozen.delete(reason);
    const is = this.frozen.size > 0;
    const t = this.clock();
    if (!was && is) this.since = t;
    else if (was && !is) { this.lost += t - this.since; this.since = 0; }
  }

  /** kind: 'mv' | 'rot' | 'soft' | 'drop' (a gesture that did something) */
  count(kind) {
    if (kind in this.g) this.g[kind]++;
  }

  undo() {
    this.undos++;
  }

  /** The piece locked: {ms, g}. Counters restart; the next ready() starts the clock. */
  take() {
    const t = this.clock();
    const open = this.frozen.size ? t - this.since : 0;
    const ms = Math.max(0, Math.round(t - this.start - this.lost - open));
    const out = { ms, g: { ...this.g, undo: this.undos } };
    this.undos = 0;
    this.ready();
    return out;
  }
}
