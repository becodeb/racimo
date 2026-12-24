// Versus-the-machine screen logic. The match itself (two core Games, garbage routing, winner)
// lives in versus/match.js; this file drives it: the CPU's turns (a dedicated AI worker, separate
// from the hint worker), the small CPU board with its own animation queue, the pending-stones
// indicators, results, statistics and the menu form.
//
// The player's own board reuses the practice screen: App keeps `app.game = match.you` and calls
// onPlayerLock() / onPlayerSettled() around each placement.

import { Match } from '../versus/match.js';
import { LEVELS, resolveCpu } from '../versus/cpu.js';
import { RIVALS, rivalInfo } from '../versus/rivals.js';
import { allows } from '../path/concepts.js';
import { randomSeed } from '../core/rng.js';
import { createAI } from '../ai/client.js';
import { Renderer, drawCell } from './renderer.js';
import { TONES } from './palette.js';
import { buildFrames, frameView, stepCenter } from './anim.js';
import { drawPending } from './pending.js';
import { saveData } from './storage.js';
import { tlog } from '../telemetry/log.js';
import { encodeBoard } from '../telemetry/codec.js';

const $ = (sel) => document.querySelector(sel);
const THINK_MIN_MS = 450; // the CPU never answers faster than this, so you can follow what it did
const DESKTOP = '(orientation: landscape) and (min-width: 640px)';

export class VersusUI {
  constructor(app) {
    this.app = app;
    this.active = false;
    this.match = null;
    this.level = 2;
    this.rival = '';
    this.rung = 'normal';
    this.tempo = 'turns';
    this.rd = new Renderer($('#cpu-board'), null);
    this.rd.minCell = 8;
    this.cpuAnim = null;
    this.texts = [];
    this.dirty = true;
    this.thinking = false;
    this.inFlight = false;
    this.waiting = null; // a CPU decision that arrived while paused
    this.token = 0;
    this.clock = 0; // ms since the CPU last placed (real time)
    this.chainLabelAge = 0;
    this.resultShown = false;
    this.ai = null;
    this.desktop = window.matchMedia(DESKTOP);
    this.bind();
  }

  cpuAI() {
    if (!this.ai) this.ai = createAI();
    return this.ai;
  }

  bind() {
    const form = $('#vs-form');
    const v = this.app.data.vs;
    form.elements.level.value = v.rival || String(v.level);
    form.elements.tempo.value = v.tempo;
    form.elements.vscolors.value = String(v.colors);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      // the radio is a plain level ("1".."4") or a rival id; a rival plays at its base level
      const pick = form.elements.level.value;
      const rival = rivalInfo(pick);
      this.app.data.vs = {
        ...this.app.data.vs,
        level: rival ? rival.level : Number(pick),
        rival: rival ? rival.id : '',
        tempo: form.elements.tempo.value,
        colors: Number(form.elements.vscolors.value),
      };
      saveData(this.app.data);
      this.start();
    });
    $('#vs-again').addEventListener('click', () => this.start());
    $('#vs-review').addEventListener('click', () => this.app.openReview('game'));
    $('#vs-menu').addEventListener('click', () => this.app.toMenu());
    this.renderStats();
  }

  // ---------- lifecycle ----------
  /** Who the CPU is: name, blurb, tip (rivals only) and its real-time pace, for the current level/rival/rung. */
  cpuInfo() {
    const c = resolveCpu({ level: this.level, rival: this.rival, rung: this.rung });
    const r = rivalInfo(this.rival);
    return {
      name: c.name, blurb: r ? r.blurb : '', tip: r ? r.tip : '', delay: c.delay, key: r ? r.id : this.level,
    };
  }

  /** Start a match with the saved menu choices (or `opts` {level, rival, tempo, colors, speed}: the guided path) and a new seed. */
  start(opts = null) {
    const app = this.app;
    const { level, tempo, colors } = opts || app.data.vs;
    const rival = (opts ? opts.rival : app.data.vs.rival) || '';
    const speed = (opts && opts.speed && opts.speed !== 'zen') ? opts.speed : (level <= 2 ? 'slow' : 'normal');
    this.stopWork();
    this.level = level;
    this.rival = rival;
    // The rung sets a rival's noise and pace: the path's rung, or in free play slow by turns and normal in real time.
    this.rung = (opts && opts.speed) || (tempo === 'turns' ? 'slow' : 'normal');
    this.tempo = tempo;
    this.match = new Match({
      seed: randomSeed(), numColors: colors, tempo, speed,
    });
    this.active = true;
    this.resultShown = false;
    this.cpuAnim = null;
    this.texts = [];
    this.thinking = false;
    this.inFlight = false;
    this.waiting = null;
    this.clock = 0;
    app.setMode('versus');
    $('#screen-game').dataset.tempo = tempo;
    app.game = this.match.you;
    app.meta = { id: app.newId(), startIndex: 0, startBoard: null };
    app.cancelAnim();
    app.setPaused(false);
    $('#ov-over').hidden = true;
    $('#ov-vs').hidden = true;
    app.shownChain = 0;
    app.annotations = null;
    app.clearHint();
    app.hideChip();
    app.setLive(false);
    app.toggleVision(false);
    const info = this.cpuInfo();
    $('#mode-name').textContent = `${info.name} · ${tempo === 'turns' ? 'por turnos' : 'tiempo real'}`;
    $('#cpu-name').textContent = info.name;
    $('#cpu-status').textContent = '';
    $('#cpu-chain').textContent = '';
    const realtime = tempo === 'realtime';
    app.hooks.hintBtn.disabled = realtime;
    app.hooks.visionBtn.disabled = realtime;
    // in the guided path a rival's blurb may only say what he has met (the intro of a later rival is hidden, not shown early)
    const blurb = app.guided && info.blurb && !allows(info.blurb, app.allowedNow()) ? '' : info.blurb;
    app.hooks.setCoach(blurb || (realtime
      ? 'Tiempo real: podés pausar.'
      : 'Tu turno, después la máquina.'));
    app.updateStats();
    app.show('game');
    document.activeElement?.blur?.();
    this.refreshPending();
    this.layout();
    this.dirty = true;
    app.logStart('versus', { level, tempo, rival });
    app.events.dispatchEvent(new CustomEvent('start', { detail: { seed: this.match.seed, settings: app.data.vs, versus: true } }));
  }

  /** Called when leaving the match screen (menu, other modes). */
  deactivate() {
    this.stopWork();
    this.active = false;
    this.cpuAnim = null;
    this.texts = [];
  }

  stopWork() {
    this.token++;
    this.thinking = false;
    this.inFlight = false;
    this.waiting = null;
  }

  /** True while the player must not act: the CPU is choosing (turn-based) or the match is decided. */
  blocksInput() {
    return this.active && (this.thinking || !!this.match.winner);
  }

  coachLocked() {
    return this.active && this.tempo === 'realtime';
  }

  // ---------- the player's side ----------
  /** A piece of yours has just been placed: send its attack across, update the queues. */
  onPlayerLock(r) {
    const m = this.match;
    m.settle('you', r);
    this.refreshPending();
    if (r.chainResult.chain >= 2) {
      this.app.hooks.setCoach(r.attack > 0
        ? `Tu cadena frenó las piedras y mandó ${r.attack}.`
        : 'Tu cadena frenó las piedras.');
    }
    if (r.garbageDrop) {
      this.app.hooks.setCoach(`Cayeron ${r.garbageDrop.dropped} piedras.`);
    }
  }

  /** The animation of your placement is over. */
  onPlayerSettled() {
    if (!this.active) return;
    if (this.match.winner) { this.maybeResult(); return; }
    if (this.tempo === 'turns') this.requestCpu();
  }

  // ---------- the CPU's side ----------
  requestCpu() {
    if (!this.active || this.match.winner || this.inFlight) return;
    const m = this.match;
    const v = m.view('cpu');
    const token = ++this.token;
    this.inFlight = true;
    if (this.tempo === 'turns') {
      this.thinking = true;
      $('#cpu-status').textContent = 'Piensa…';
    }
    const t0 = performance.now();
    const budget = this.level >= 3 ? 700 : 300;
    this.cpuAI().cpuMove({
      level: this.level,
      rival: this.rival,
      rung: this.rung,
      board: v.board.slice(),
      pairs: v.pairs,
      own: v.own,
      opp: { board: v.opp.board.slice(), pending: v.opp.pending },
      seed: m.seed,
      index: v.index,
      side: 2,
      budgetMs: budget,
    }).then(
      (res) => {
        if (token !== this.token) return;
        const wait = Math.max(0, THINK_MIN_MS - (performance.now() - t0));
        setTimeout(() => { if (token === this.token) this.arrived(res); }, wait);
      },
      () => { if (token === this.token) { this.inFlight = false; this.thinking = false; $('#cpu-status').textContent = ''; } },
    );
  }

  arrived(res) {
    if (this.app.paused) { this.waiting = res; return; }
    this.applyCpu(res);
  }

  applyCpu(res) {
    const m = this.match;
    this.inFlight = false;
    this.waiting = null;
    this.thinking = false;
    $('#cpu-status').textContent = '';
    if (!this.active || m.winner) return;
    const idx = m.cpu.pieceIndex;
    const r = m.place('cpu', res.col, res.rot);
    tlog('vs_cpu', {
      gid: this.app.meta.id, i: idx, col: res.col, rot: res.rot, chain: r.chainResult.chain, attack: r.attack,
    });
    this.clock = 0;
    this.playCpu(r);
    this.refreshPending();
    if (r.attack > 0) {
      const mine = m.pending('you');
      this.app.hooks.setCoach(`La máquina te manda ${mine} piedras.`);
    } else if (r.chainResult.chain > 0) {
      this.app.hooks.setCoach('Cadena de la máquina, ya compensada.');
    }
  }

  playCpu(r) {
    const frames = buildFrames(r, this.app.reducedQuery.matches);
    this.texts = [];
    if (frames.length === 0) { this.cpuAnim = null; this.dirty = true; return; }
    this.cpuAnim = { r, frames, i: 0, t: 0 };
    this.enterCpuFrame();
  }

  enterCpuFrame() {
    const a = this.cpuAnim;
    const f = a.frames[a.i];
    if (f.type === 'pop') {
      const { x, y } = stepCenter(this.rd, f.step);
      if (f.step.chain >= 2) {
        this.texts.push({
          text: `x${f.step.chain}`, x, y, age: 0, dur: 1000, size: 1.1,
        });
        $('#cpu-chain').textContent = `Cadena x${f.step.chain}`;
        this.chainLabelAge = 0;
      }
    } else if (f.type === 'banner') {
      this.texts.push({
        text: '¡Limpio!', x: this.rd.cell * 3, y: this.rd.cell * 6, age: 0, dur: 1000, size: 0.9, color: TONES.ok,
      });
    }
    this.dirty = true;
  }

  advanceCpu(dt) {
    const a = this.cpuAnim;
    a.t += dt;
    let f = a.frames[a.i];
    const scale = this.app.motion;
    while (a.t >= f.dur * scale) {
      a.t -= f.dur * scale;
      a.i++;
      if (a.i >= a.frames.length) { this.cpuAnim = null; this.maybeResult(); return; }
      this.enterCpuFrame();
      f = a.frames[a.i];
    }
    this.dirty = true;
  }

  // ---------- per frame ----------
  update(dt) {
    if (!this.active) return;
    const app = this.app;
    if (!app.paused) {
      if (this.waiting) this.applyCpu(this.waiting);
      if (this.cpuAnim) this.advanceCpu(dt);
      if (this.texts.length) {
        for (const t of this.texts) t.age += dt;
        this.texts = this.texts.filter((t) => t.age < t.dur);
        this.dirty = true;
      }
      if (this.chainLabelAge < 1800) {
        this.chainLabelAge += dt;
        if (this.chainLabelAge >= 1800) $('#cpu-chain').textContent = '';
      }
      if (this.tempo === 'realtime' && !this.match.winner) {
        this.clock += dt;
        if (this.clock >= this.cpuInfo().delay && !this.cpuAnim && !this.inFlight) this.requestCpu();
      }
      this.maybeResult();
    }
  }

  render() {
    if (!this.active || !this.dirty || !this.rd.ctx) return;
    this.dirty = false;
    const m = this.match;
    this.rd.reduced = this.app.reducedQuery.matches;
    const view = { board: m.cpu.board, texts: this.texts };
    if (this.cpuAnim) frameView(this.cpuAnim, this.app.motion, view);
    for (const t of this.texts) t.t = t.age / t.dur;
    this.rd.render(view);
    this.drawNext();
  }

  drawNext() {
    const canvas = $('#cpu-next');
    const m = this.match;
    const s = Math.max(16, Math.min(26, Math.floor(this.rd.cell * 1.15)));
    if (canvas.dataset.s !== String(s)) {
      canvas.dataset.s = String(s);
      canvas.dataset.pair = '';
    }
    const p = m.cpu.over ? null : m.cpu.pair;
    const key = p ? `${p.axis}${p.child}` : '-';
    if (canvas.dataset.pair === key) return;
    canvas.dataset.pair = key;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    canvas.style.width = `${s * 1.1}px`;
    canvas.style.height = `${s * 2.1}px`;
    canvas.width = Math.round(s * 1.1 * dpr);
    canvas.height = Math.round(s * 2.1 * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, s * 1.1, s * 2.1);
    if (!p) return;
    drawCell(ctx, s * 0.55, s * 0.55, s * 0.48, p.child);
    drawCell(ctx, s * 0.55, s * 1.55, s * 0.48, p.axis);
  }

  // ---------- layout and pending stones ----------
  layout() {
    if (!this.active) return;
    const panel = $('#cpu-panel');
    const box = panel.querySelector('.cpu-boardbox');
    const w = box.clientWidth;
    // Room under the gutter's top for the CPU board: what is left after its own strips and your next pairs.
    const gut = panel.parentElement;
    const nb = $('#next-box');
    const others = [...panel.children].filter((c) => c !== box).reduce((a, c) => a + c.offsetHeight, 0);
    const h = Math.max(60, gut.clientHeight - (nb.hidden || !gut.contains(nb) ? 0 : nb.offsetHeight) - others - 40);
    if (w) this.rd.resize(w, h);
    this.dirty = true;
    this.refreshPending();
  }

  refreshPending() {
    if (!this.active) return;
    const m = this.match;
    const you = m.pending('you');
    const cpu = m.pending('cpu');
    $('#pend-you-label').textContent = you > 0 ? `Te vienen ${you}` : '';
    $('#pend-cpu-label').textContent = cpu > 0 ? `Le vienen ${cpu}` : '';
    $('#pend-you').setAttribute('aria-label', you > 0 ? `Te vienen ${you} piedras` : 'Sin piedras en camino');
    const strip = $('#pend-you');
    const wYou = strip.clientWidth - $('#pend-you-label').offsetWidth - 10;
    drawPending($('#pend-you-canvas'), you, wYou, 28);
    const cpuStrip = $('#cpu-panel .pend-cpu');
    const row = this.desktop.matches;
    const wCpu = row ? cpuStrip.clientWidth - $('#pend-cpu-label').offsetWidth - 10 : cpuStrip.clientWidth;
    drawPending($('#pend-cpu-canvas'), cpu, wCpu, row ? 28 : 20);
  }

  // ---------- result ----------
  /** Show the result once both boards have finished animating. */
  maybeResult() {
    if (!this.active || !this.match.winner || this.resultShown) return;
    if (this.app.anim || this.cpuAnim) return;
    this.resultShown = true;
    const m = this.match;
    const won = m.winner === 'you';
    tlog('vs_result', {
      gid: this.app.meta.id, winner: m.winner, pieces: m.you.pieces, cpuPieces: m.cpu.pieces, best: m.you.maxChain, cpuBest: m.cpu.maxChain, sent: m.you.totalSent, level: this.level, rival: this.rival, tempo: this.tempo, board: encodeBoard(m.you.board),
    });
    const st = this.app.data.vs.stats;
    const info = this.cpuInfo();
    const cur = st[info.key] || { w: 0, l: 0 };
    st[info.key] = { w: cur.w + (won ? 1 : 0), l: cur.l + (won ? 0 : 1) };
    saveData(this.app.data);
    if (this.app.guided) {
      // The guided path shows its own result; the free-mode sheet (rematch, menu...) never appears.
      this.app.events.dispatchEvent(new CustomEvent('gameover', { detail: { versus: true, winner: m.winner } }));
      this.renderStats();
      return;
    }
    const sheet = $('#ov-vs .sheet');
    sheet.dataset.result = won ? 'won' : 'lost';
    $('#vs-title').textContent = won ? '¡Ganaste!' : 'Perdiste';
    $('#vs-sub').textContent = won
      ? `A la máquina se le tapó la columna 3 (${info.name}).`
      : `Se te tapó la columna 3.${info.tip ? ` ${info.tip}` : ' Mirá el repaso para ver dónde se complicó.'}`;
    $('#vs-pieces').textContent = m.you.pieces;
    $('#vs-mychain').textContent = m.you.maxChain ? `x${m.you.maxChain}` : '-';
    $('#vs-sent').textContent = m.you.totalSent;
    $('#vs-cpuchain').textContent = m.cpu.maxChain ? `x${m.cpu.maxChain}` : '-';
    const s = st[info.key];
    $('#vs-record').textContent = `Contra ${info.name}: ${s.w} ${s.w === 1 ? 'ganada' : 'ganadas'}, ${s.l} ${s.l === 1 ? 'perdida' : 'perdidas'}.`;
    $('#vs-review').disabled = m.you.moveLog.length === 0;
    $('#ov-vs').hidden = false;
    $('#vs-again').focus();
    this.app.events.dispatchEvent(new CustomEvent('gameover', { detail: { versus: true, winner: m.winner } }));
    this.renderStats();
  }

  // ---------- menu ----------
  renderStats() {
    const st = this.app.data.vs.stats;
    const parts = [...LEVELS, ...RIVALS].filter((l) => st[l.id] && (st[l.id].w || st[l.id].l)).map((l) => `${l.name} ${st[l.id].w}-${st[l.id].l}`);
    $('#vs-stats').textContent = parts.length ? `Ganadas y perdidas · ${parts.join(' · ')}` : '';
  }
}
