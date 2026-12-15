// "¿Dónde va?": the speed drill screen. A round of sparse positions, 4 s down to 2.5 s each, placed with the normal gestures.
// Pure parts (rounds, verdicts, scoring) are in coach/speeddrill.js: the verdict is "did it do the idea of the stage", known
// from the position itself, so the flash is instant. After the round, "Ver las que fallaste" walks through the misses
// slowly (coach/speedreview.js, shown with the replay viewer: tap to advance, no timer, skippable).
//
// Used two ways: as the "Reflejos" step of the daily session (path.runQuick) and from "Más" (open()).

import { store } from '../progress/store.js';
import { placementCells } from '../ai/util.js';
import { loadGames } from './games.js';
import { position } from '../path/progress.js';
import {
  ROUND, PROMPT_OF_KIND, buildRound, ownPositions, positionInput, judgeAnswer, needsGrade, summarize, timeFor,
} from '../coach/speeddrill.js';
import { walkthrough } from '../coach/speedreview.js';
import { tlog } from '../telemetry/log.js';

const $ = (sel) => document.querySelector(sel);

export const BEST_KEY = 'dondeBest';

export class SpeedUI {
  constructor(app) {
    this.app = app;
    this.s = null; // the round in progress
    this.timer = 0;
    this.flashTimer = 0;
    app.events.addEventListener('move', (e) => this.onMove(e.detail));
    $('#btn-speed').addEventListener('click', () => this.open());
  }

  get best() { return store.path.max(BEST_KEY); }

  /** From "Más": a round on its own, back to the home when done. */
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
    const positions = buildRound({
      own: ownPositions(loadGames(), stageId),
      stageId,
      count: opts.count || ROUND.count,
      seed: (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0,
      recent: past,
    });
    this.s = {
      opts, positions, i: -1, results: [], placed: [], phase: 'idle', token: (this.seq = (this.seq || 0) + 1),
    };
    app.onGameMenu = () => { const s = this.s; this.stop(); if (s) s.opts.onExit(); };
    this.next();
  }

  stop() {
    clearTimeout(this.timer);
    clearTimeout(this.flashTimer);
    this.s = null;
    const bar = $('#speed-bar');
    bar.hidden = true;
    bar.classList.remove('run');
    $('#speed-dots').hidden = true;
    $('#speed-flash').className = 'speed-flash';
    $('#screen-game').dataset.sub = $('#screen-game').dataset.sub === 'speed' ? '' : $('#screen-game').dataset.sub;
    if (this.app.mode === 'drill') { this.app.showFrame(null); this.app.onGameMenu = null; }
  }

  next() {
    const s = this.s;
    const app = this.app;
    if (!s) return;
    clearTimeout(this.flashTimer);
    s.i++;
    if (s.i >= s.positions.length) { this.finish(); return; }
    const pos = s.positions[s.i];
    const input = positionInput(pos);
    app.startFixed({
      board: input.board, pairs: input.pairs, title: PROMPT_OF_KIND[pos.kind] || '¿Dónde va?', goalText: '', incoming: 0, attempt: 1,
    });
    app.setHints(false);
    app.hintProvider = null;
    app.undoGuard = () => false;
    app.onGameMenu = () => { const cur = this.s; this.stop(); if (cur) cur.opts.onExit(); };
    $('#screen-game').dataset.sub = 'speed';
    $('#drill-banner').hidden = true;
    $('#speed-flash').className = 'speed-flash';
    this.drawDots();
    s.phase = 'play';
    s.before = input.board.slice();
    s.shownAt = performance.now();
    const bar = $('#speed-bar');
    bar.hidden = false;
    s.ms = timeFor(s.results);
    bar.style.setProperty('--ms', `${s.ms}ms`);
    bar.classList.remove('run', 'done');
    void bar.offsetWidth; // restart the CSS animation
    bar.classList.add('run');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.answer(null), s.ms);
  }

  drawDots() {
    const s = this.s;
    const box = $('#speed-dots');
    box.hidden = false;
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
    const pos = s.positions[k];
    s.placed[k] = placement;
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
    s.results[k] = verdict.ok;
    tlog('drill', {
      kind: 'speed', pos: pos.id, idea: pos.kind, ok: !!verdict.ok, also: verdict.grade === 'also', timeout: !placement, limit: s.ms, ms: Math.round(performance.now() - s.shownAt), col: placement ? placement.col : null, rot: placement ? placement.rot : null, stage: s.opts.stage, i: k,
    });
    this.flash(verdict.ok, verdict.ok && verdict.grade !== 'also' ? null : pos.answers[0], pos, false, verdict.grade === 'also');
  }

  /** A green or red flash; a miss also shows the right placement as a ghost on the board as it was ("va acá"). */
  flash(ok, best, pos, silent, also = false) {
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
    this.flashTimer = setTimeout(() => this.next(), ok && !also ? ROUND.flashMs * 0.55 : ROUND.flashMs);
  }

  finish() {
    const s = this.s;
    const app = this.app;
    const summary = summarize(s.results);
    tlog('speed_round', { stage: s.opts.stage, score: summary.score, of: summary.of, streak: summary.streak });
    const old = this.best;
    store.path.raise(BEST_KEY, summary.streak);
    store.path.upsert('speedRounds', {
      id: store.path.newId(), score: summary.score, of: summary.of, streak: summary.streak, ids: s.positions.map((p) => p.id),
    });
    $('#speed-bar').hidden = true;
    $('#speed-dots').hidden = true;
    $('#speed-flash').className = 'speed-flash';
    $('#mode-name').textContent = '¿Dónde va?';
    app.showFrame(null);
    this.summary = { summary, old };
    this.showSummary();
  }

  /** The end-of-round sheet; "Ver las que fallaste" opens the slow walkthrough of the misses and comes back here. */
  showSummary() {
    const s = this.s;
    const app = this.app;
    const { summary, old } = this.summary;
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
      box.append(el('p', 'rs-line', record ? 'Tu mejor racha' : `Tu mejor racha: ${Math.max(old, summary.streak)}`));
      const done = el('button', 'primary', opts.again ? 'Listo' : 'Seguir');
      done.type = 'button';
      done.addEventListener('click', () => { app.path.closeSheet(); this.s = null; opts.onDone(summary); });
      const actions = el('div', 'actions');
      actions.append(done);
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
