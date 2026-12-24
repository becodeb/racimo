// "¿Dónde va?": the speed drill screen. A round of sparse positions, 4 s down to 2.5 s each, placed with the normal gestures.
// Pure parts (rounds, verdicts, scoring) are in coach/speeddrill.js: the verdict is "did it do the idea of the stage", known
// from the position itself, so the flash is instant. After the round, "Ver las que fallaste" walks through the misses
// slowly (coach/speedreview.js, shown with the replay viewer: tap to advance, no timer, skippable).
//
// Used two ways: as the "Reflejos" step of the daily session (path.runQuick) and from "Más" (open()).

import { store } from '../progress/store.js';
import { parseBoard } from '../core/board.js';
import { placementCells } from '../ai/util.js';
import { loadGames } from './games.js';
import { position } from '../path/progress.js';
import {
  ROUND, PROMPT_OF_KIND, GOAL_LINE, askNeedsTap, buildRound, ownPositions, positionInput, judgeAnswer, needsGrade, summarize, adaptTime, allLate,
  practicePositions, bankPositions,
} from '../coach/speeddrill.js';
import { walkthrough, missFrames } from '../coach/speedreview.js';
import { tlog } from '../telemetry/log.js';
import { setChipText } from './chips.js';

const $ = (sel) => document.querySelector(sel);

export const BEST_KEY = 'dondeBest';
export const TIME_KEY = 'dondeMs'; // his current time per position (a field: the last device to play wins)
export const INTRO_KEY = 'speedIntro'; // the first-time example was seen

export class SpeedUI {
  constructor(app) {
    this.app = app;
    this.s = null; // the round in progress
    this.timer = 0;
    this.flashTimer = 0;
    this.askTimer = 0;
    $('#sa-go').addEventListener('click', () => this.startClock(true));
    app.events.addEventListener('move', (e) => this.onMove(e.detail));
  }

  get best() { return store.path.max(BEST_KEY); }

  /** From "Más formas de practicar": a round on its own, back to the home when done. */
  open() {
    const pos = position(store.path);
    this.run({
      count: ROUND.count,
      stage: pos.endless ? 9 : pos.stage.id,
      onDone: () => this.leave(),
      onExit: () => this.leave(),
      again: true,
    });
  }

  leave() {
    this.stop();
    this.app.show('menu');
  }

  /** opts: {count, stage, onDone(summary), onExit(), again?} */
  run(opts) {
    const app = this.app;
    this.stop();
    app.lessons.guided = null;
    app.lessons.cur = null;
    const past = store.path.log('speedRounds').slice(0, 2).flatMap((e) => e.ids || []);
    const stageId = opts.stage || 2;
    // "Prueba de hoy": the positions come ready (same ones all day), untimed, and the end is the test's own card.
    const positions = opts.positions || buildRound({
      own: ownPositions(loadGames(), stageId),
      stageId,
      count: opts.count || ROUND.count,
      seed: (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0,
      recent: past,
    });
    const first = !opts.untimed && !opts.test && !store.path.has(INTRO_KEY, '1');
    const pre = first ? practicePositions(stageId, positions) : [];
    const ms = store.path.field(TIME_KEY, ROUND.msStart);
    this.s = {
      opts,
      positions,
      pre, // untimed positions before the round, the first time only (i counts up from -pre.length)
      i: -pre.length - 1,
      results: [],
      outcomes: [],
      placed: [],
      phase: 'idle',
      untimed: !!opts.untimed,
      ms: Math.max(ROUND.msMin, Math.min(ROUND.msMax, Number(ms) || ROUND.msStart)),
      token: (this.seq = (this.seq || 0) + 1),
    };
    app.onGameMenu = () => { const s = this.s; this.stop(); if (s) s.opts.onExit(); };
    if (first) this.explain(positions, stageId);
    else this.next();
  }

  /** The first time: one solved example that plays itself (the position, the piece going where it goes, what it does), no clock. */
  explain(round, stageId) {
    const s = this.s;
    const app = this.app;
    const own = practicePositions(stageId, round, 40);
    const ex = own.find((p) => p.kind === 'fire2') || own[0] || bankPositions()[0];
    const input = positionInput(ex);
    app.startFixed({
      board: input.board, pairs: input.pairs, title: PROMPT_OF_KIND[ex.kind], goalText: '', incoming: 0, attempt: 1,
    });
    app.setHints(false);
    app.hintProvider = null;
    app.undoGuard = () => false;
    app.undoOff = true;
    app.onGameMenu = () => { const cur = this.s; this.stop(); if (cur) cur.opts.onExit(); };
    $('#screen-game').dataset.sub = 'speed';
    $('#drill-banner').hidden = true;
    app.inputLocked = true;
    s.phase = 'explain';
    const rest = missFrames(ex, null).slice(1);
    const frames = [{
      board: input.board, marks: null, tags: null, annotations: null, caption: GOAL_LINE,
    }, ...rest].map((f, k, all) => ({
      ...f,
      caption: k === 0 ? f.caption : k === 1 ? 'Acá va' : '', // shown, not explained: the badges say the rest
      ...(k === all.length - 1 ? {} : { auto: k === 0 ? 2800 : 1500 }),
    }));
    tlog('speed_intro', { stage: stageId, pos: ex.id });
    app.replay.open(frames, {
      src: 'speed_intro',
      onClose: () => {
        if (this.s !== s) return;
        store.path.add(INTRO_KEY, '1');
        this.next();
      },
    });
  }

  stop() {
    clearTimeout(this.timer);
    clearTimeout(this.flashTimer);
    clearTimeout(this.askTimer);
    $('#speed-ask').hidden = true;
    this.s = null;
    const bar = $('#speed-bar');
    bar.hidden = true;
    bar.classList.remove('run');
    $('#speed-dots').hidden = true;
    $('#speed-flash').className = 'speed-flash';
    $('#screen-game').dataset.sub = $('#screen-game').dataset.sub === 'speed' ? '' : $('#screen-game').dataset.sub;
    if (this.app.mode === 'drill') { this.app.showFrame(null); this.app.onGameMenu = null; }
  }

  /** The pause sheet: only while a position waits for his answer (the verdict and the example play themselves). */
  canHold() { return !this.s || (this.s.phase === 'play' && !this.app.frame); }

  /** Paused: the bar, its timer and the position's own time wait. */
  hold(on) {
    const s = this.s;
    if (!s || s.phase !== 'play') return;
    const now = performance.now();
    $('#speed-bar i').style.animationPlayState = on ? 'paused' : '';
    if (on) {
      s.heldAt = now;
      clearTimeout(this.timer);
      clearTimeout(this.askTimer);
      return;
    }
    if (!s.heldAt) return;
    s.shownAt += now - s.heldAt;
    s.askedAt += now - s.heldAt;
    s.heldAt = 0;
    if (!$('#speed-ask').hidden) {
      if (!s.askWait) this.askTimer = setTimeout(() => this.startClock(false), ROUND.askMs);
    } else if (s.i >= 0 && !s.untimed) this.timer = setTimeout(() => this.answer(null), Math.max(0, s.ms - (now - s.shownAt)));
  }

  next() {
    const s = this.s;
    const app = this.app;
    if (!s) return;
    clearTimeout(this.flashTimer);
    s.i++;
    if (s.i >= s.positions.length) { this.finish(); return; }
    const practice = s.i < 0;
    const pos = practice ? s.pre[s.pre.length + s.i] : s.positions[s.i];
    const input = positionInput(pos);
    app.startFixed({
      board: input.board, pairs: input.pairs, title: PROMPT_OF_KIND[pos.kind] || '¿Dónde va?', goalText: '', incoming: 0, attempt: 1,
    });
    app.setHints(false);
    app.hintProvider = null;
    app.undoGuard = () => false;
    app.undoOff = true;
    app.syncTools();
    app.onGameMenu = () => { const cur = this.s; this.stop(); if (cur) cur.opts.onExit(); };
    $('#screen-game').dataset.sub = 'speed';
    $('#drill-banner').hidden = true;
    $('#speed-flash').className = 'speed-flash';
    this.drawDots();
    s.phase = 'play';
    s.before = input.board.slice();
    s.shownAt = performance.now();
    const bar = $('#speed-bar');
    bar.classList.remove('run', 'done');
    clearTimeout(this.timer);
    // The instruction first, big; the clock starts after it (a tap on "Listo", or a short look when it is the same idea again).
    bar.hidden = practice || s.untimed;
    this.ask(pos);
  }

  /** The instruction card over the board. The bar waits, the piece cannot move, nothing is timed yet. */
  ask(pos) {
    const s = this.s;
    const app = this.app;
    const free = s.i < 0 || s.untimed; // no clock: the card always waits for his tap
    const wait = free || askNeedsTap(s.lastKind, pos.kind);
    s.lastKind = pos.kind;
    s.askedAt = performance.now();
    s.askWait = wait;
    app.inputLocked = true;
    setChipText($('#sa-text'), PROMPT_OF_KIND[pos.kind] || '¿Dónde va?');
    $('#sa-go').hidden = !wait;
    $('#speed-ask').hidden = false;
    if (!wait) this.askTimer = setTimeout(() => this.startClock(false), ROUND.askMs);
  }

  /** Hide the instruction and start the clock of the position on the board. */
  startClock(tapped) {
    const s = this.s;
    if (!s || s.phase !== 'play' || $('#speed-ask').hidden) return;
    clearTimeout(this.askTimer);
    $('#speed-ask').hidden = true;
    tlog('speed_ask', { pos: s.i, idea: s.lastKind, tapped: !!tapped, wait: !!s.askWait, ms: Math.round(performance.now() - s.askedAt), stage: s.opts.stage });
    this.app.inputLocked = false;
    if (s.i < 0 || s.untimed) {
      // No clock: he looks as long as he wants. The line says so, so the empty bar does not read as a bug.
      this.app.say(s.i < 0 ? 'Sin reloj. Probá tranquilo.' : 'Sin reloj.', { sticky: true });
      return;
    }
    const bar = $('#speed-bar');
    bar.style.setProperty('--ms', `${s.ms}ms`);
    void bar.offsetWidth; // restart the CSS animation
    bar.classList.add('run');
    s.shownAt = performance.now();
    this.timer = setTimeout(() => this.answer(null), s.ms);
  }

  drawDots() {
    const s = this.s;
    const box = $('#speed-dots');
    box.hidden = s.i < 0 || s.untimed;
    if (box.hidden) return;
    box.innerHTML = '';
    s.positions.forEach((_, k) => {
      const i = document.createElement('i');
      const r = s.results[k];
      i.className = r === undefined ? (k === s.i ? 'now' : '') : r ? 'ok' : 'miss';
      box.append(i);
    });
  }

  onMove(detail) {
    const s = this.s;
    if (!s || s.phase !== 'play' || this.app.mode !== 'drill') return;
    this.answer({ col: detail.entry.col, rot: detail.entry.rot });
  }

  /** placement = {col, rot}, or null when the time ran out. */
  async answer(placement) {
    const s = this.s;
    if (!s || s.phase !== 'play') return;
    s.phase = 'judge';
    clearTimeout(this.timer);
    const app = this.app;
    app.inputLocked = true;
    $('#speed-bar').classList.remove('run');
    $('#speed-bar').classList.add('done');
    const k = s.i;
    const practice = k < 0;
    const pos = practice ? s.pre[s.pre.length + k] : s.positions[k];
    // A placement outside the list is still right when the coach grades it excelente or bien (a longer chain, say).
    let graded = null;
    if (needsGrade(pos, placement)) {
      try {
        graded = await app.ai.analyzeMove({
          board: s.before, pairs: pos.pairs, col: placement.col, rot: placement.rot,
        });
      } catch { graded = null; }
      if (this.s !== s) return;
    }
    const verdict = judgeAnswer(pos, placement, graded);
    const limit = s.ms;
    const outcome = !placement ? 'late' : verdict.grade === 'also' ? 'also' : verdict.ok ? 'ok' : 'miss';
    if (!practice) {
      s.placed[k] = placement;
      s.results[k] = verdict.ok;
      s.outcomes[k] = outcome;
      if (!s.untimed) {
        s.ms = adaptTime(s.ms, s.outcomes);
        store.path.set(TIME_KEY, s.ms);
      }
    }
    tlog('drill', {
      kind: 'speed', pos: pos.id, idea: pos.kind, ok: !!verdict.ok, also: verdict.grade === 'also', timeout: !placement, limit: s.untimed || practice ? 0 : limit, practice, untimed: s.untimed, test: !!s.opts.test, ms: Math.round(performance.now() - s.shownAt), col: placement ? placement.col : null, rot: placement ? placement.rot : null, stage: s.opts.stage, i: k,
    });
    this.flash(verdict.ok, verdict.ok && verdict.grade !== 'also' ? null : pos.answers[0], pos, false, verdict.grade === 'also', outcome === 'late');
  }

  /** A green or red flash; a miss also shows the right placement as a ghost on the board as it was ("va acá"). */
  flash(ok, best, pos, silent, also = false, late = false) {
    const s = this.s;
    const app = this.app;
    const box = $('#speed-flash');
    const canvas = $('#board');
    box.style.width = canvas.style.width; // the flash sits exactly on the board
    box.style.height = canvas.style.height;
    box.className = `speed-flash ${silent ? '' : ok ? 'is-ok' : 'is-miss'} on`;
    this.drawDots();
    if (best) {
      const cells = placementCells(s.before, pos.pairs[0], best.col, best.rot);
      app.showFrame({
        board: s.before,
        marks: [{ cells, style: 'hint' }],
        tags: [{
          x: cells[0].x, y: cells[0].y, text: also ? 'la otra' : 'va acá', kind: 'best',
        }],
        caption: '',
      }, { bar: false });
      $('#replay-bar').hidden = true;
    }
    // A timeout in the first rounds keeps the ghost up longer: he needs the time to see where it goes.
    const learning = store.path.log('speedRounds').length < ROUND.learningRounds;
    const ms = ok && !also ? ROUND.flashMs * 0.55 : late && learning ? ROUND.lateFlashMs : ROUND.flashMs;
    this.flashTimer = setTimeout(() => this.next(), ms);
  }

  finish() {
    const s = this.s;
    const app = this.app;
    const summary = summarize(s.results);
    if (s.opts.test) {
      const { opts } = s;
      this.stop();
      app.showFrame(null);
      opts.onDone({ ...summary, results: s.results.slice() });
      return;
    }
    tlog('speed_round', { stage: s.opts.stage, score: summary.score, of: summary.of, streak: summary.streak });
    const old = this.best;
    const late = allLate(s.outcomes);
    if (!s.untimed) { // a round without the clock is practice: it never counts as a played round or a streak
      store.path.raise(BEST_KEY, summary.streak);
      store.path.upsert('speedRounds', {
        id: store.path.newId(), score: summary.score, of: summary.of, streak: summary.streak, ids: s.positions.map((p) => p.id),
      });
    }
    if (late) tlog('speed_all_late', { stage: s.opts.stage });
    $('#speed-bar').hidden = true;
    $('#speed-dots').hidden = true;
    $('#speed-flash').className = 'speed-flash';
    $('#mode-name').textContent = '¿Dónde va?';
    app.showFrame(null);
    this.summary = { summary, old, late };
    this.showSummary();
  }

  /** The end-of-round sheet; "Ver las que fallaste" opens the slow walkthrough of the misses and comes back here. */
  showSummary() {
    const s = this.s;
    const app = this.app;
    const { summary, old, late } = this.summary;
    const opts = s.opts;
    const record = summary.streak > old;
    app.path.openSheet((box) => {
      box.classList.add('result-sheet', 'speed-sheet');
      const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text || '' });
      box.append(Object.assign(el('h2', 'rs-word is-win play', `Racha ${summary.streak}`), { id: 'ps-title' }));
      const row = el('div', 'rs-dots');
      row.setAttribute('role', 'img');
      row.setAttribute('aria-label', `${summary.score} de ${summary.of} bien`);
      summary.dots.forEach((d) => row.append(el('i', d === 'ok' ? 'd-pass' : 'd-fail')));
      row.append(el('span', 'rs-dots-label', `${summary.score} de ${summary.of}`));
      box.append(row);
      box.append(el('p', 'rs-line', late ? 'Probá sin reloj' : record ? 'Tu mejor racha' : `Tu mejor racha: ${Math.max(old, summary.streak)}`));
      const done = el('button', 'primary', opts.again ? 'Listo' : 'Seguir');
      done.type = 'button';
      done.addEventListener('click', () => { app.path.closeSheet(); this.s = null; opts.onDone(summary); });
      const actions = el('div', 'actions');
      actions.append(done);
      if (late) {
        const calm = el('button', 'primary', 'Sin reloj');
        calm.type = 'button';
        calm.addEventListener('click', () => { app.path.closeSheet(); this.run({ ...opts, untimed: true, count: 4 }); });
        done.className = '';
        actions.prepend(calm);
      }
      const misses = walkthrough(s.positions, s.results, s.placed);
      if (misses.length) {
        const see = el('button', '', 'Ver las que fallaste');
        see.type = 'button';
        see.addEventListener('click', () => {
          app.path.closeSheet();
          const frames = misses.flatMap((m, j) => m.frames.map((f, k) => (k === 0 ? { ...f, caption: `${j + 1} de ${misses.length}. ${f.caption}` } : f)));
          app.replay.open(frames, { src: 'speed', onClose: () => { if (this.s === s) this.showSummary(); } });
        });
        actions.append(see);
      }
      if (opts.again) {
        const again = el('button', '', 'Otra ronda');
        again.type = 'button';
        again.addEventListener('click', () => { app.path.closeSheet(); this.run(opts); });
        actions.append(again);
      }
      box.append(actions);
    });
    $('#path-sheet').classList.add('rs');
  }
}
