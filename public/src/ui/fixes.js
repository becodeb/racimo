// "Probala de nuevo": after a timed game the weak moves of the stage's idea (path/fixes.js) open by themselves in "Cómo jugué",
// each with his move next to a good one, the why in big plain words and a retry of that exact position without a clock.
// The same positions come back as the warm-up of the next session until he solves them ("Para repasar").
//
// Used by the path (path.js): offer(info, done) after a timed game, redo(step, cb) as a session step.

import { store } from '../progress/store.js';
import { Renderer } from './renderer.js';
import { setChipText } from './chips.js';
import { placementCells, samePlacement } from '../ai/util.js';
import { allowedAtStage } from '../path/concepts.js';
import {
  weakMoves, saveFixes, solveFix, fixPosition, isGood,
} from '../path/fixes.js';
import { tlog } from '../telemetry/log.js';

const $ = (sel) => document.querySelector(sel);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  Object.assign(e, props);
  for (const k of kids) e.append(k);
  return e;
};

const cellsOf = (board, pair, p) => placementCells(board, pair, p.col, p.rot).filter((c) => c.y < 12).map((c) => ({ x: c.x, y: c.y, v: c.v }));

/** One small board of the card: the position with one placement ghosted and tagged. */
function miniBoard(label, pos, placement, style, tag) {
  const canvas = el('canvas', { className: 'wk-canvas', ariaHidden: 'true' });
  const fig = el('figure', { className: `wk-fig is-${style}` }, canvas, el('figcaption', { textContent: label }));
  requestAnimationFrame(() => {
    const rd = new Renderer(canvas, null);
    rd.mini = true;
    let top = 0;
    for (let i = 0; i < pos.board.length; i++) if (pos.board[i] > 0) top = Math.max(top, Math.floor(i / 6) + 1);
    rd.rows = Math.max(6, Math.min(12, top + 3));
    rd.resize(Math.min(150, Math.floor((canvas.parentElement.clientWidth || 150))), 200);
    const cells = cellsOf(pos.board, pos.pairs[0], placement);
    rd.render({
      board: pos.board,
      marks: [{ cells, style }],
      tags: cells[0] ? [{ x: cells[0].x, y: cells[0].y, text: tag, kind: style === 'hint' ? 'best' : 'user' }] : [],
    });
  });
  return fig;
}

export class FixesUI {
  constructor(app) {
    this.app = app;
    this.cur = null; // the retry in progress {entry, pos, attempt, pending, last, src, onSolved}
    app.events.addEventListener('move', (e) => this.onMove(e.detail));
    app.events.addEventListener('settled', () => this.resolve());
  }

  get path() { return this.app.path; }

  get p() { return store.path; }

  // ---------- after a timed game ----------
  /**
   * info: {rec, analysis, step, gid}. Opens "Cómo jugué" on its own with the weak moves and calls done() when he is through
   * Returns false (and never calls done) when there is nothing worth showing. The positions are stored first, so they come back
   * even if he skips.
   */
  offer(info, done) {
    const { rec, analysis, step, gid } = info;
    const weak = weakMoves({
      moves: rec.moves, analysis, allowed: allowedAtStage(step.stage), focus: step.focus,
    });
    if (!weak.length) return false;
    const list = saveFixes(this.p, weak, { stage: step.stage, gid });
    if (!list.length) return false;
    this.card(list, 0, 'game', done);
    return true;
  }

  card(list, k, src, done) {
    if (k >= list.length) { done(); return; }
    const e = list[k];
    const pos = fixPosition(e);
    tlog('fix', {
      state: 'shown', src, id: e.id, gid: e.gid, stage: e.stage, kind: e.kind, i: k, n: list.length,
    });
    const next = () => this.card(list, k + 1, src, done);
    this.path.openSheet((box) => {
      box.classList.add('fix-sheet');
      box.append(el('p', { className: 'eyebrow', textContent: list.length > 1 ? `${k + 1} de ${list.length}` : 'Una jugada' }));
      box.append(el('h2', { id: 'ps-title', textContent: 'Cómo jugué' }));
      box.append(el('div', { className: 'wk-boards' },
        miniBoard('Vos', pos, e.mine, 'user', 'vos'),
        miniBoard('Una buena', pos, e.best, 'hint', 'buena')));
      const why = el('p', { className: 'wk-why' });
      setChipText(why, e.why);
      box.append(why);
      const again = el('button', { type: 'button', className: 'primary', textContent: 'Probala de nuevo' });
      again.addEventListener('click', () => {
        tlog('fix', {
          state: 'retried', src, id: e.id, gid: e.gid, stage: e.stage,
        });
        this.path.closeSheet();
        this.play(e, { src, onSolved: next });
      });
      const skip = el('button', { type: 'button', textContent: k === list.length - 1 ? 'Seguir' : 'Siguiente' });
      skip.addEventListener('click', () => {
        tlog('fix', {
          state: 'skipped', src, id: e.id, gid: e.gid, stage: e.stage,
        });
        this.path.closeSheet();
        next();
      });
      box.append(el('div', { className: 'actions' }, again, skip));
    }, { escape: () => { this.path.closeSheet(); next(); } });
  }

  // ---------- the position, untimed, until a good move ----------
  play(entry, { src, onSolved }) {
    this.cur = {
      entry, pos: fixPosition(entry), attempt: 1, pending: null, last: null, lastChain: 0, src, onSolved, t0: performance.now(),
    };
    this.start();
  }

  start(note = '') {
    const c = this.cur;
    const app = this.app;
    const token = this.path.token;
    this.path.reset();
    this.path.token = token;
    app.startFixed({
      board: c.pos.board, pairs: c.pos.pairs, title: 'Probala de nuevo', goalText: c.entry.why, incoming: 0, attempt: c.attempt,
    });
    app.setLive(false);
    // "Pista" shows a good placement as a dashed outline (no clock here, nothing to lose by looking).
    app.hintProvider = () => ({ cells: placementCells(c.pos.board, c.pos.pairs[0], c.pos.best.col, c.pos.best.rot), text: 'La punteada es una buena.' });
    app.onGameMenu = () => { this.cur = null; this.path.exit(); };
    $('#screen-game').dataset.sub = 'retry';
    app.hooks.hintBtn.disabled = false;
    if (note) app.say(note, { sticky: true });
    this.path.renderBar();
  }

  onMove(detail) {
    const c = this.cur;
    if (!c || c.pending || this.app.mode !== 'drill') return;
    const e = detail.entry;
    this.app.inputLocked = true;
    c.last = { col: e.col, rot: e.rot };
    c.lastChain = e.chain;
    c.pending = this.app.ai.analyzeMove({
      board: e.boardBefore, pairs: c.pos.pairs, col: e.col, rot: e.rot,
    }).catch(() => null);
  }

  async resolve() {
    const c = this.cur;
    if (!c || !c.pending) return;
    const res = await c.pending;
    if (this.cur !== c) return;
    c.pending = null;
    const { pos, entry } = c;
    const isBest = !!c.last && samePlacement(pos.pairs[0], c.last, pos.best);
    const fired = pos.kind === 'chain' && c.lastChain >= Math.max(2, pos.bestChain || 2);
    const good = !res || isBest || fired || isGood(res.grade);
    tlog('fix', {
      state: 'attempt', src: c.src, id: entry.id, good, grade: res ? res.grade : null, attempt: c.attempt, ms: Math.round(performance.now() - c.t0),
    });
    if (!good) {
      c.attempt++;
      this.start('Esa no. Probá otra.');
      return;
    }
    solveFix(this.p, entry.id);
    tlog('fix', {
      state: 'solved', src: c.src, id: entry.id, gid: entry.gid, stage: entry.stage, attempts: c.attempt, ms: Math.round(performance.now() - c.t0),
    });
    this.cur = null;
    this.app.lessons.sheet('won', '¡Esa era!', '', [{ label: 'Seguir', primary: true, run: () => c.onSolved() }]);
  }

  // ---------- the warm-up of the next session ----------
  /** step: {ids}. cb: {onDone, onExit}. The positions he missed last time, one by one, until each is solved. */
  redo(step, { onDone }) {
    const entries = (step.ids || []).map((id) => this.p.log('fixes').find((e) => e.id === id)).filter((e) => e && !this.p.has('fixesDone', e.id));
    if (!entries.length) { onDone(); return; }
    tlog('fix', { state: 'redo_start', n: entries.length });
    const run = (k) => {
      if (k >= entries.length) { onDone(); return; }
      const e = entries[k];
      tlog('fix', {
        state: 'shown', src: 'redo', id: e.id, gid: e.gid, stage: e.stage, kind: e.kind, i: k, n: entries.length,
      });
      this.path.closeSheet();
      this.play(e, { src: 'redo', onSolved: () => run(k + 1) });
    };
    run(0);
  }
}
