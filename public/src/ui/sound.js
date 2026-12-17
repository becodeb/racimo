// Sound effects, synthesized with WebAudio: no asset files. The AudioContext is created lazily on the first user gesture (browsers
// refuse to start audio before one) and one mute switch is saved in the progress store (field `muted`, last write wins).
//
//   sfx.unlock()            call from a gesture; safe to call many times
//   sfx.land(delayMs)       a piece lands          sfx.rotate()    a piece turns
//   sfx.pop(link)           a link of a chain pops; the pitch climbs a whole tone per link
//   sfx.stones()            stones arrive          sfx.win() / sfx.lose()
//
// Every method does nothing while muted or when WebAudio is missing, and never throws: sound is an extra, never a requirement.

import { store } from '../progress/store.js';

export const POP_BASE = 392; // G4 for the first link
export const POP_STEP = 2; // semitones per link
export const POP_MAX_LINK = 12; // past this the pitch stays put (it would turn into a whistle)

/** Frequency of the pop of chain link `n` (1-based): a whole tone higher per link, capped. */
export const popFreq = (n) => POP_BASE * 2 ** ((Math.max(0, Math.min(POP_MAX_LINK, n) - 1) * POP_STEP) / 12);

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = !!store.field('muted', false);
    this.noiseBuf = null;
  }

  /** Create (or resume) the audio context. Must run inside a user gesture. */
  unlock() {
    if (this.muted && !this.ctx) return;
    try {
      if (!this.ctx) {
        const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.55;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch { this.ctx = null; }
  }

  setMuted(v) {
    this.muted = !!v;
    store.set('muted', this.muted);
    if (!this.muted) this.unlock();
  }

  get ready() { return !!this.ctx && !this.muted; }

  /** One enveloped oscillator: frequency glides `from` -> `to` over `dur` seconds. */
  tone({
    from, to = from, dur = 0.12, type = 'sine', gain = 0.2, delay = 0,
  }) {
    if (!this.ready) return;
    const c = this.ctx;
    const t0 = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, t0);
    if (to !== from) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }

  /** A burst of filtered noise (the stones' thud). */
  noise({
    dur = 0.2, gain = 0.25, freq = 400, delay = 0,
  }) {
    if (!this.ready) return;
    const c = this.ctx;
    if (!this.noiseBuf) {
      const n = Math.floor(c.sampleRate * 0.5);
      this.noiseBuf = c.createBuffer(1, n, c.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      let seed = 7;
      for (let i = 0; i < n; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; d[i] = seed / 2147483648 - 1; }
    }
    const t0 = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  land(delayMs = 0) { this.tone({ from: 200, to: 95, dur: 0.09, type: 'triangle', gain: 0.22, delay: delayMs / 1000 }); }

  rotate() { this.tone({ from: 560, to: 700, dur: 0.05, type: 'sine', gain: 0.07 }); }

  pop(link = 1) {
    const f = popFreq(link);
    this.tone({ from: f, to: f * 1.5, dur: 0.2, type: 'sine', gain: 0.2 });
    this.tone({ from: f * 2, to: f * 2.6, dur: 0.12, type: 'triangle', gain: 0.07 });
  }

  stones() {
    this.noise({ dur: 0.22, gain: 0.3, freq: 500 });
    this.tone({ from: 120, to: 55, dur: 0.22, type: 'sine', gain: 0.3 });
  }

  win() { [523, 659, 784, 1047].forEach((f, i) => this.tone({ from: f, dur: 0.22, type: 'triangle', gain: 0.16, delay: i * 0.11 })); }

  lose() { [392, 330, 262].forEach((f, i) => this.tone({ from: f, to: f * 0.96, dur: 0.3, type: 'triangle', gain: 0.15, delay: i * 0.18 })); }
}
