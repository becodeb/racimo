// "¿Dónde va?": the speed drill screen. A round of positions, ~3 s each, placed with the normal gestures.
// Pure parts (rounds, verdicts, scoring) are in coach/speeddrill.js; the verdict comes from the grading itself, computed
// in the AI worker (ai.rankMoves) while the previous position is played, so the flash is instant.
//
// Used two ways: as the "Reflejos" step of the daily session (path.runQuick) and from "Más" (open()).

import { store } from '../progress/store.js';
import { parseBoard } from '../core/board.js';
import { placementCells } from '../ai/util.js';
import { loadGames } from './games.js';
import {
  ROUND, buildRound, ownPositions, positionInput, judgeAnswer, summarize,
} from '../coach/speeddrill.js';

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
    this.run({
      count: ROUND.count,
      onDone: () => this.leave(),
      onExit: () => this.leave(),
      again: true,
    });
  }

  leave() {
    this.stop();
    this.app.show('menu');
  }

  /** opts: {count, onDone(summary), onExit(), again?} */
  run(opts) {
    const app = this.app;
    this.stop();
    app.lessons.guided = null;
    app.lessons.cur = null;
    const past = store.path.log('speedRounds').slice(0, 2).flatMap((e) => e.ids || []);
    const positions = buildRound({
      own: ownPositions(loadGames()),
      count: opts.count || ROUND.count,
      seed: (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0,
      recent: past,
    });
    this.s = {
      opts, positions, i: -1, results: [], ranks: new Map(), phase: 'idle', token: (this.seq = (this.seq || 0) + 1),
    };
    app.onGameMenu = () => { const s = this.s; this.stop(); if (s) s.opts.onExit(); };
    this.prefetch(0);
    this.prefetch(1);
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

  /** Start the analysis of position `k` in the worker (one request, kept in a map). */
  prefetch(k) {
    const s = this.s;
    if (!s || k >= s.positions.length || s.ranks.has(k)) return;
    const input = positionInput(s.positions[k]);
    s.ranks.set(k, this.app.ai.rankMoves({ board: input.board, pairs: input.pairs }).catch(() => null));
  }

  next() {
    const s = this.s;
    const app = this.app;
    if (!s) return;
    clearTimeout(this.flashTimer);
    s.i++;
    if (s.i >= s.positions.length) { this.finish(); return; }
    this.prefetch(s.i + 1);
    const pos = s.positions[s.i];
    const input = positionInput(pos);
    app.startFixed({
      board: input.board, pairs: input.pairs, title: '¿Dónde va?', goalText: '', incoming: 0, attempt: 1,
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
    bar.style.setProperty('--ms', `${ROUND.ms}ms`);
    bar.classList.remove('run', 'done');
    void bar.offsetWidth; // restart the CSS animation
    bar.classList.add('run');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.answer(null), ROUND.ms);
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
    const token = s.token;
    let ranking = null;
    try { ranking = await s.ranks.get(k); } catch { ranking = null; }
    if (this.s !== s || s.token !== token) return;
    if (!ranking) { // the worker failed: do not count it for or against him
      s.results[k] = true;
      this.flash(true, null, pos, true);
      return;
    }
    const verdict = judgeAnswer(ranking, placement, pos.pairs[0]);
    s.results[k] = verdict.ok;
    this.flash(verdict.ok, verdict.best, pos, false);
  }

  /** A green or red flash; a miss also shows the better placement as a ghost on the board as it was ("mejor acá"). */
  flash(ok, best, pos, silent) {
    const s = this.s;
    const app = this.app;
    const box = $('#speed-flash');
    const canvas = $('#board');
    box.style.width = canvas.style.width; // the flash sits exactly on the board
    box.style.height = canvas.style.height;
    box.className = `speed-flash ${silent ? '' : ok ? 'is-ok' : 'is-miss'} on`;
    this.drawDots();
    if (!ok && best) {
      const cells = placementCells(s.before, pos.pairs[0], best.col, best.rot);
      app.showFrame({
        board: s.before,
        marks: [{ cells, style: 'hint' }],
        tags: [{
          x: cells[0].x, y: cells[0].y, text: 'mejor acá', kind: 'best',
        }],
        caption: '',
      }, { bar: false });
      $('#replay-bar').hidden = true;
    }
    this.flashTimer = setTimeout(() => this.next(), ok ? ROUND.flashMs * 0.55 : ROUND.flashMs);
  }

  finish() {
    const s = this.s;
    const app = this.app;
    const summary = summarize(s.results);
    const old = this.best;
    store.path.raise(BEST_KEY, summary.streak);
    store.path.upsert('speedRounds', {
      id: store.path.newId(), score: summary.score, of: summary.of, streak: summary.streak, ids: s.positions.map((p) => p.id),
    });
    $('#speed-bar').hidden = true;
    $('#speed-dots').hidden = true;
    app.showFrame(null);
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
