// "Encontrá la cadena": untimed positions with a chain ready (coach/findchain.js). Two steps on the board, one short line each:
//   1. "¿En qué orden explotan?": tap the groups in the order they pop. A right tap numbers the group (1, 2, 3, with the glow
//      mark); a wrong one plays the fall step by step (the coach's replay) and he tries again.
//   2. "Poné la pieza que la dispara": place the given pair. Any placement that fires the whole chain counts; the chain then
//      plays out with the chain counter. After a few wrong tries the answer is shown and played.
// Used as the "Encontrá la cadena" step of the daily session (path.runFindChain) and from the "Seguir jugando" chooser.
// It never counts toward a rung.

import { store } from '../progress/store.js';
import { parseBoard } from '../core/board.js';
import { enumeratePlacements } from '../core/piece.js';
import { detectChains } from '../ai/chains.js';
import { placementCells } from '../ai/util.js';
import {
  FIND, buildSet, readChain, judgeTap, orderFrame, fallFrames, firesAll,
} from '../coach/findchain.js';
import { planFor, planFrames } from '../coach/replay.js';
import { tlog } from '../telemetry/log.js';

const $ = (sel) => document.querySelector(sel);

export const ASK_ORDER = '¿En qué orden explotan?';
export const ASK_PLACE = 'Poné la pieza que la dispara';
const TAP_SLOP = 12; // px: a finger that moved more than this was a swipe, not a tap
const SETTLE_MS = 1400; // the numbered board stays up this long before the piece step

export class FindChainUI {
  constructor(app) {
    this.app = app;
    this.s = null;
    this.timer = 0;
    this.down = null;
    app.events.addEventListener('move', (e) => this.onMove(e.detail));
    app.events.addEventListener('settled', () => this.settled());
    document.addEventListener('pointerdown', (e) => { this.down = { x: e.clientX, y: e.clientY }; }, true);
    document.addEventListener('pointerup', (e) => this.onTap(e), true);
  }

  /** opts: {count, stage, src, onDone(summary), onExit()} */
  run(opts) {
    const app = this.app;
    this.stop();
    app.lessons.guided = null;
    app.lessons.cur = null;
    const past = store.path.log('findRounds').slice(0, 3).flatMap((e) => e.ids || []);
    const stage = opts.stage || FIND.from;
    const positions = buildSet({
      stage, count: opts.count || FIND.count, seed: (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0, recent: past,
    });
    this.s = {
      opts, stage, positions, i: -1, token: (this.seq = (this.seq || 0) + 1), results: [], step: 'idle',
    };
    app.onGameMenu = () => { this.stop(); opts.onExit(); };
    tlog('findchain', { state: 'start', stage, n: positions.length, src: opts.src || 'session' });
    this.next();
  }

  stop() {
    clearTimeout(this.timer);
    this.s = null;
    if (this.app.replay.active) this.app.replay.close();
    $('#screen-game').dataset.sub = $('#screen-game').dataset.sub === 'findchain' ? '' : $('#screen-game').dataset.sub;
    if (this.app.mode === 'drill') { this.app.showFrame(null); this.app.onGameMenu = null; }
  }

  get pos() { return this.s.positions[this.s.i]; }

  next() {
    const s = this.s;
    if (!s) return;
    s.i++;
    if (s.i >= s.positions.length) { this.finish(); return; }
    const pos = this.pos;
    s.read = readChain(parseBoard(pos.board));
    s.done = 0;
    s.wrong = 0;
    s.tries = 0;
    s.hinted = false;
    s.busy = false;
    s.shownAt = performance.now();
    tlog('findchain', {
      state: 'shown', pos: pos.id, n: pos.n, i: s.i, of: s.positions.length, stage: s.stage, src: s.opts.src || 'session',
    });
    if (s.read) this.showOrder(); else this.startPlace('');
  }

  finish() {
    const s = this.s;
    store.path.upsert('findRounds', { id: store.path.newId(), ids: s.positions.map((p) => p.id) });
    tlog('findchain', { state: 'end', stage: s.stage, n: s.positions.length, src: s.opts.src || 'session' });
    const { opts } = s;
    this.stop();
    opts.onDone({ n: s.positions.length });
  }

  /** The board of the position with the chain's groups, the trigger as a "+" ghost and the numbers so far. */
  frameOf(caption) {
    const s = this.s;
    return orderFrame(s.read, s.done, caption);
  }

  paint(caption) {
    const app = this.app;
    app.showFrame(this.frameOf(caption), { bar: false });
    $('#replay-bar').hidden = true;
  }

  // ---------- step 1: the order ----------
  showOrder() {
    const s = this.s;
    const app = this.app;
    const pos = this.pos;
    const input = { board: parseBoard(pos.board), pairs: pos.pairs };
    app.startFixed({
      board: input.board, pairs: input.pairs, title: 'Encontrá la cadena', goalText: '', incoming: 0, attempt: 1, quiet: true,
    });
    app.hintProvider = null;
    app.undoGuard = () => false;
    app.onGameMenu = () => { const cur = this.s; this.stop(); if (cur) cur.opts.onExit(); };
    app.inputLocked = true;
    $('#screen-game').dataset.sub = 'findchain';
    $('#drill-banner').hidden = true;
    s.step = 'order';
    this.paint(ASK_ORDER);
  }

  /** A finger lifted: the cell under it, when it was a tap on the board in step 1. */
  onTap(e) {
    const s = this.s;
    const app = this.app;
    if (!s || s.step !== 'order' || s.busy || app.replay.active || app.screen !== 'game' || !$('#ov-path').hidden || !$('#ov-drill').hidden) return;
    const d = this.down;
    if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > TAP_SLOP) return;
    const rd = app.renderer;
    const rect = rd.canvas.getBoundingClientRect();
    if (!rect.width || !rd.cell) return;
    const scale = rect.width / (rd.cell * 6);
    const x = Math.floor((e.clientX - rect.left) / (rd.cell * scale));
    const row = Math.floor((e.clientY - rect.top) / (rd.cell * scale));
    const y = rd.rows - 1 - row;
    if (x < 0 || x > 5 || y < 0 || y > 11) return;
    this.tap(y * 6 + x);
  }

  /** Judge a tap on cell `idx` (also what the tests and the browser harness call). */
  tap(idx) {
    const s = this.s;
    if (!s || s.step !== 'order' || s.busy) return null;
    const j = judgeTap(s.read, s.done, idx);
    if (j.kind === 'none') return j;
    const base = { pos: this.pos.id, n: this.pos.n, step: j.step };
    if (j.kind === 'right') {
      s.done++;
      tlog('findchain', { state: 'order_right', ...base, ms: Math.round(performance.now() - s.shownAt) });
      if (s.done >= s.read.n) {
        s.busy = true;
        this.paint('¡Eso!');
        this.timer = setTimeout(() => this.startPlace(''), SETTLE_MS);
      } else this.paint('¿Y después?');
      return j;
    }
    s.wrong++;
    s.busy = true;
    tlog('findchain', { state: 'order_wrong', ...base, expected: s.done + 1, tries: s.wrong });
    const token = s.token;
    this.app.replay.open(fallFrames(s.read), {
      src: 'findchain',
      onClose: () => {
        if (this.s !== s || s.token !== token) return;
        if (s.wrong >= FIND.triesBeforeShow) this.revealOrder();
        else { s.done = 0; s.busy = false; this.paint(ASK_ORDER); }
      },
    });
    return j;
  }

  /** After a few wrong tries: all the groups numbered, then on to the piece. */
  revealOrder() {
    const s = this.s;
    s.done = s.read.n;
    s.busy = true;
    tlog('findchain', {
      state: 'gave_up', pos: this.pos.id, n: this.pos.n, at: 'order', tries: s.wrong,
    });
    this.paint('Así explotan');
    this.timer = setTimeout(() => this.startPlace(''), SETTLE_MS + 600);
  }

  // ---------- step 2: the piece ----------
  startPlace(note) {
    const s = this.s;
    const app = this.app;
    const pos = this.pos;
    clearTimeout(this.timer);
    const input = { board: parseBoard(pos.board), pairs: pos.pairs };
    app.showFrame(null);
    app.startFixed({
      board: input.board, pairs: input.pairs, title: 'Encontrá la cadena', goalText: '', incoming: 0, attempt: s.tries + 1,
    });
    app.hintProvider = () => {
      s.hinted = true;
      return { cells: placementCells(input.board, pos.pairs[0], pos.answers[0].col, pos.answers[0].rot), text: 'La punteada la dispara.' };
    };
    app.undoGuard = () => false;
    app.onGameMenu = () => { const cur = this.s; this.stop(); if (cur) cur.opts.onExit(); };
    $('#screen-game').dataset.sub = 'findchain';
    $('#drill-banner').hidden = true;
    app.inputLocked = false;
    app.hooks.hintBtn.disabled = false;
    s.step = 'place';
    s.last = null;
    s.busy = false;
    app.say(note || ASK_PLACE, { sticky: true });
  }

  onMove(detail) {
    const s = this.s;
    if (!s || s.step !== 'place' || this.app.mode !== 'drill' || s.last) return;
    const e = detail.entry;
    s.last = { col: e.col, rot: e.rot, chain: e.chain };
    this.app.inputLocked = true;
  }

  settled() {
    const s = this.s;
    if (!s || s.step !== 'place' || !s.last) return;
    const pos = this.pos;
    const last = s.last;
    s.last = null;
    s.tries++;
    const ok = firesAll(pos, last);
    const base = {
      pos: pos.id, n: pos.n, tries: s.tries, chain: last.chain, col: last.col, rot: last.rot, hinted: s.hinted, ms: Math.round(performance.now() - s.shownAt),
    };
    if (ok) {
      tlog('findchain', { state: 'fired', ...base, wrong: s.wrong });
      s.step = 'done';
      const more = s.i < s.positions.length - 1;
      this.app.lessons.sheet('won', `¡Cadena de ${last.chain}!`, '', [{ label: more ? 'Otra' : 'Seguir', primary: true, run: () => this.next() }]);
      return;
    }
    tlog('findchain', { state: 'place_wrong', ...base });
    if (s.tries >= FIND.triesBeforeShow) { this.showAnswer(); return; }
    this.startPlace('Esa no la dispara. Probá otra.');
  }

  /** After a few wrong pieces: where it goes, then the chain going off. */
  showAnswer() {
    const s = this.s;
    const app = this.app;
    const pos = this.pos;
    tlog('findchain', {
      state: 'gave_up', pos: pos.id, n: pos.n, at: 'place', tries: s.tries,
    });
    s.step = 'done';
    const board = parseBoard(pos.board);
    const pair = pos.pairs[0];
    const answer = pos.answers[0];
    const entry = enumeratePlacements(board, pair).find((p) => p.col === answer.col && p.rot === answer.rot);
    const cells = placementCells(board, pair, answer.col, answer.rot).filter((c) => c.y < 12).map((c) => ({ x: c.x, y: c.y, v: c.v }));
    app.startFixed({
      board, pairs: pos.pairs, title: 'Encontrá la cadena', goalText: '', incoming: 0, attempt: s.tries + 1,
    });
    $('#screen-game').dataset.sub = 'findchain';
    $('#drill-banner').hidden = true;
    app.onGameMenu = () => { const cur = this.s; this.stop(); if (cur) cur.opts.onExit(); };
    const frames = [{
      board, marks: [{ cells, style: 'hint' }], tags: cells[0] ? [{ x: cells[0].x, y: cells[0].y, text: 'va acá', kind: 'best' }] : null, annotations: null, caption: 'Va acá',
    }];
    if (entry) {
      const before = detectChains(board, { top: 1, full: false });
      const plan = planFor({
        board, pairs: pos.pairs, best: { col: entry.col, rot: entry.rot, chainResult: entry.chainResult, board: entry.board, line: [] }, before,
      });
      if (plan) frames.push(...planFrames(plan).slice(1).map((f, k, all) => ({ ...f, caption: k < all.length - 1 ? `Paso ${k + 1}` : f.caption })));
    }
    app.replay.open(frames, {
      src: 'findchain',
      onClose: () => { if (this.s === s) this.next(); },
    });
  }
}
