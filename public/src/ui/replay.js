// "Mirá cómo explotaría": steps through the frames of a plan over the game board. One tap on Siguiente
// advances one step of the chain and animates only that step (its pop, then the fall). Closing puts the game
// back exactly as it was (hint marks included).

import { tlog } from '../telemetry/log.js';

const $ = (sel) => document.querySelector(sel);

const POP_MS = 520;
const FALL_MS = 280;

export class Replay {
  constructor(app) {
    this.app = app;
    this.frames = null;
    this.i = 0;
    this.sim = null; // {step, t}: the pop + fall of the current step
    this.phase = 'ready'; // 'ready' (group highlighted, about to explode) | 'play' | 'done' (settled after the fall)
    this.saved = null;
    $('#rp-prev').addEventListener('click', () => this.go(-1));
    $('#rp-next').addEventListener('click', () => this.next());
    $('#rp-close').addEventListener('click', () => this.close());
  }

  get active() { return !!this.frames; }

  /** opts.onClose runs once when the replay is closed (a guided flow continues from there). */
  open(frames, { onClose = null, src = null } = {}) {
    if (!frames || !frames.length || this.frames) return;
    this.onClose = onClose;
    this.log = { src, at: performance.now(), seen: 1 };
    const app = this.app;
    this.saved = { hint: app.hint, annotations: app.annotations };
    this.frames = frames;
    this.show(0);
  }

  show(i) {
    this.i = i;
    if (this.log) this.log.seen = Math.max(this.log.seen, i + 1);
    const f = this.frames[i];
    this.app.showFrame({ ...f, caption: f.caption }, { bar: false });
    this.phase = 'ready';
    this.sim = null;
    this.idle = 0;
    $('#rp-prev').disabled = i === 0;
    $('#rp-next').textContent = i === this.frames.length - 1 ? 'Listo' : 'Siguiente';
    this.app.requestRender();
  }

  /** Siguiente: a step first explodes (pop, fall, settle); the next tap moves on to the next group. */
  next() {
    const f = this.frames[this.i];
    if (f.play && this.phase === 'ready') {
      this.phase = this.app.reducedQuery.matches ? 'done' : 'play';
      this.sim = { step: f.play, t: 0 };
      this.app.requestRender();
      return;
    }
    if (this.i >= this.frames.length - 1) this.close();
    else this.go(1);
  }

  go(d) {
    const j = Math.max(0, Math.min(this.frames.length - 1, this.i + d));
    if (j !== this.i) this.show(j);
  }

  close() {
    if (!this.frames) return;
    const { hint, annotations } = this.saved;
    if (this.log) {
      this.lastSeen = this.log.seen;
      tlog('replay', {
        src: this.log.src, n: this.frames.length, seen: this.log.seen, ms: Math.round(performance.now() - this.log.at), gid: this.app.meta.id,
      });
      this.log = null;
    }
    this.frames = null;
    this.sim = null;
    this.saved = null;
    const app = this.app;
    app.showFrame(null);
    app.hint = hint;
    app.annotations = annotations;
    app.updateVision();
    app.requestRender();
    const cb = this.onClose;
    this.onClose = null;
    if (cb) cb();
  }

  update(dt) {
    if (this.sim && this.phase === 'play') {
      this.sim.t += dt;
      if (this.sim.t >= POP_MS + FALL_MS) { this.sim.t = POP_MS + FALL_MS; this.phase = 'done'; }
      this.app.requestRender();
      return;
    }
    // A frame with `auto` (ms) plays itself: it waits that long, explodes if it has a step, and moves on (the first-time
    // example of "¿Dónde va?"). Frames without it wait for the tap, as always.
    const f = this.frames && this.frames[this.i];
    if (f && f.auto) {
      this.idle = (this.idle || 0) + dt;
      if (this.idle >= f.auto) { this.idle = 0; this.next(); }
    }
  }

  /** The renderer view for the current frame. */
  view(frame) {
    const view = { board: frame.board, texts: [], annotations: frame.annotations, marks: frame.marks || undefined, tags: frame.tags };
    const s = this.sim;
    if (!s || this.phase === 'ready') return view;
    const { step } = s;
    view.annotations = null; // badges only ever sit on bolitas that still exist
    if (this.phase === 'done') { view.board = step.boardAfter; return view; }
    if (s.t < POP_MS) {
      view.board = step.before;
      view.pop = { cells: new Set(step.poppedCells), garbage: new Set(step.garbageCells), t: s.t / POP_MS };
    } else {
      view.board = step.boardAfter;
      view.fall = { from: step.boardPop, to: step.boardAfter, t: Math.min(1, (s.t - POP_MS) / FALL_MS) };
    }
    return view;
  }
}
