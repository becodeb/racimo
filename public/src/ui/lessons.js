// Lessons screen, drill play (on top of the normal game screen) and the "Encontrá la cadena" trainer.
// Pure logic lives in coach/ (drills, lessons, pattern); this file only wires screens and events.
// The App exposes startFixed(), showFrame(), hintProvider, undoGuard and the 'move'/'undo'/'settled' events.

import { Renderer } from './renderer.js';
import {
  newRun, stepRun, judge, solveDrill, solveFrom, drillBoard,
} from '../coach/drills.js';
import { LESSONS, lessonById, cardView } from '../coach/lessons.js';
import { LEVELS, puzzleDrill } from '../coach/pattern.js';
import { describePlacement, visionCaption } from '../coach/text.js';
import { framesFromBoard, annotationsFor } from '../ai/preview.js';
import { detectChains } from '../ai/chains.js';
import { placementCells } from '../ai/util.js';
import { W } from '../core/index.js';
import { store } from '../progress/store.js';

const $ = (sel) => document.querySelector(sel);
const BUFFER = 2;

// Progress lives in the shared store: set "drills" (completed), fields patternLevel/patternStreak,
// max patternBest, counter patternSolved, logs "drills" and "patterns" (one entry per finished try).
const pattern = {
  get level() { return store.field('patternLevel', 1); },
  set level(v) { store.set('patternLevel', v); },
  get streak() { return store.field('patternStreak', 0); },
  set streak(v) { store.set('patternStreak', v); },
  get best() { return store.max('patternBest'); },
  set best(v) { store.raise('patternBest', v); },
  get solved() { return store.count('patternSolved'); },
};

const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  Object.assign(e, props);
  for (const k of kids) e.append(k);
  return e;
};

/** Frames that show a list of placements one by one: the move, then what it does. */
export function placementFrames(def, placements, { intro = false } = {}) {
  const frames = [];
  let run = newRun(def);
  if (intro) {
    const det = detectChains(run.board);
    const ann = annotationsFor(det);
    if (ann) {
      frames.push({
        board: run.board,
        marks: null,
        annotations: ann,
        caption: `Había una cadena de ${det.best.chain}: el anillo marca dónde disparar y los números, el orden en que explota.`,
      });
    }
  }
  placements.forEach((p, i) => {
    const pair = def.pairs[i];
    const cells = placementCells(run.board, pair, p.col, p.rot);
    frames.push({
      board: run.board,
      marks: [{ cells, style: 'hint' }],
      annotations: null,
      caption: `Pieza ${i + 1} de ${placements.length}: poné ${describePlacement(pair, p.col, p.rot)}.`,
    });
    const next = stepRun(def, run, p.col, p.rot);
    if (next.results[next.results.length - 1].chain > 0) {
      const dropped = run.board.slice();
      for (const c of cells) if (c.y < 13) dropped[c.y * W + c.x] = c.v;
      frames.push(...framesFromBoard(dropped, null));
    } else {
      const det = detectChains(next.board);
      frames.push({
        board: next.board,
        marks: null,
        annotations: annotationsFor(det),
        caption: det.best && det.best.chain >= 2 ? visionCaption(det, next.board) : 'Así queda el tablero.',
      });
    }
    run = next;
  });
  return frames;
}

export class Lessons {
  constructor(app) {
    this.app = app;
    this.view = 'list';
    this.lesson = null;
    this.card = 0;
    this.cur = null; // drill in progress: {def, kind, lessonId, index, runs, placements, attempts, hinted, pending, finished, puzzle}
    this.buffer = { 1: [], 2: [], 3: [] };
    this.filling = false;
    this.mini = new Renderer($('#ls-canvas'), null);
    this.mini.mini = true;
    this.frames = null;
    this.frameIndex = 0;
    this.bind();
    this.refreshMenu();
  }

  // ---------- progress ----------
  isDone(id) { return store.has('drills', id); }

  lessonProgress(l) {
    const done = l.drills.filter((d) => this.isDone(d.id)).length;
    return { done, total: l.drills.length, complete: done === l.drills.length };
  }

  refreshMenu() {
    const all = LESSONS.flatMap((l) => l.drills);
    const done = all.filter((d) => this.isDone(d.id)).length;
    $('#lessons-progress').textContent = done ? `${done} de ${all.length}` : '';
    const best = pattern.best;
    $('#pattern-best').textContent = best ? `racha ${best}` : '';
    const lb = $('#ls-pattern-best');
    if (lb) lb.textContent = best ? `racha ${best}` : '';
  }

  // ---------- wiring ----------
  bind() {
    $('#btn-lessons').addEventListener('click', () => this.openList());
    $('#btn-pattern').addEventListener('click', () => this.openPattern());
    $('#ls-open-pattern').addEventListener('click', () => this.openPattern());
    $('#ls-back').addEventListener('click', () => (this.view === 'list' ? this.app.show('menu') : this.openList()));
    $('#ls-prev').addEventListener('click', () => this.goCard(this.card - 1));
    $('#ls-next').addEventListener('click', () => this.goCard(this.card + 1));
    $('#ls-reread').addEventListener('click', () => this.goCard(0));
    $('#pt-start').addEventListener('click', () => this.startPattern());
    $('#btn-retry').addEventListener('click', () => this.retry());
    $('#btn-solution').addEventListener('click', () => this.showSolution());
    $('#fr-prev').addEventListener('click', () => this.stepFrame(-1));
    $('#fr-next').addEventListener('click', () => this.stepFrame(1));
    $('#fr-retry').addEventListener('click', () => this.retry());
    $('#fr-close').addEventListener('click', () => this.closeFrames());
    window.addEventListener('resize', () => { if (this.app.screen === 'lessons' && this.view === 'lesson') this.drawCard(); });
    window.addEventListener('keydown', (e) => {
      if (this.app.screen === 'game' && this.frames) {
        if (e.key === 'ArrowRight') this.stepFrame(1);
        else if (e.key === 'ArrowLeft') this.stepFrame(-1);
        else if (e.key === 'Escape') this.closeFrames();
      }
    });
    const ev = this.app.events;
    ev.addEventListener('move', (e) => this.onMove(e.detail.entry));
    ev.addEventListener('undo', () => this.onUndo());
    ev.addEventListener('settled', () => this.onSettled());
  }

  setView(v) {
    this.view = v;
    $('#ls').dataset.view = v;
    $('#ls-title').textContent = v === 'pattern' ? 'Encontrá la cadena' : v === 'lesson' && this.lesson ? this.lesson.title : 'Lecciones';
    $('#ls-back').textContent = v === 'list' ? 'Menú' : 'Lecciones';
  }

  // ---------- lesson list ----------
  openList() {
    this.leaveDrill();
    this.app.show('lessons');
    this.setView('list');
    const ol = $('#ls-list');
    ol.innerHTML = '';
    LESSONS.forEach((l, i) => {
      const p = this.lessonProgress(l);
      const b = el('button', { type: 'button', className: 'ls-item' });
      b.dataset.id = l.id;
      b.append(
        el('span', { className: `ls-num${p.complete ? ' is-done' : ''}`, textContent: p.complete ? '✓' : String(i + 1) }),
        el('span', { className: 'ls-body' },
          el('strong', { textContent: l.title }),
          el('small', { textContent: l.summary }),
          el('small', { className: 'ls-prog', textContent: p.complete ? 'Completa' : `${p.done} de ${p.total} ejercicios` })),
      );
      b.addEventListener('click', () => this.openLesson(l.id));
      ol.append(el('li', {}, b));
    });
    $('#ls-list-view').scrollTop = 0;
  }

  // ---------- lesson cards ----------
  openLesson(id, at = 0) {
    this.lesson = lessonById(id);
    this.leaveDrill();
    this.app.show('lessons');
    this.setView('lesson');
    this.goCard(at === 'drills' ? this.lesson.cards.length : at);
  }

  goCard(i) {
    const l = this.lesson;
    this.card = Math.max(0, Math.min(l.cards.length, i));
    const onDrills = this.card >= l.cards.length;
    $('#ls-card').hidden = onDrills;
    $('#ls-drills').hidden = !onDrills;
    $('#ls-step').textContent = onDrills
      ? `${l.title} · ejercicios`
      : `${l.title} · tarjeta ${this.card + 1} de ${l.cards.length}`;
    if (onDrills) this.renderDrillList();
    else this.renderCard();
    $('#ls-lesson-view').scrollTop = 0;
  }

  renderCard() {
    const l = this.lesson;
    const c = l.cards[this.card];
    $('#ls-text').textContent = c.text;
    const table = $('#ls-table');
    table.hidden = !c.table;
    $('#ls-diagram').hidden = !!c.table;
    if (c.table) {
      table.innerHTML = '';
      for (const [k, v] of c.table) table.append(el('li', {}, el('span', { textContent: k }), el('strong', { textContent: v })));
    }
    $('#ls-prev').disabled = this.card === 0;
    $('#ls-next').textContent = this.card === l.cards.length - 1 ? 'Ir a los ejercicios' : 'Siguiente';
    requestAnimationFrame(() => this.drawCard());
  }

  drawCard() {
    const c = this.lesson && this.lesson.cards[this.card];
    if (!c || c.table || $('#ls-card').hidden) return;
    const wrap = $('#ls-diagram');
    const rows = c.rows ?? Math.max(c.board.length + 1, 4);
    const availW = Math.min(wrap.clientWidth || 280, 300);
    const availH = Math.min(window.innerHeight * 0.42, 320);
    this.mini.rows = rows;
    this.mini.resize(availW, availH);
    const v = cardView(c);
    this.mini.render({ board: v.board, annotations: v.annotations });
  }

  renderDrillList() {
    const l = this.lesson;
    const ol = $('#ls-drill-list');
    ol.innerHTML = '';
    const p = this.lessonProgress(l);
    $('#ls-drills-title').textContent = p.complete ? 'Ejercicios: lección completa' : 'Ejercicios';
    l.drills.forEach((d, i) => {
      const done = this.isDone(d.id);
      const b = el('button', { type: 'button', className: 'ls-item' });
      b.append(
        el('span', { className: `ls-num${done ? ' is-done' : ''}`, textContent: done ? '✓' : String(i + 1) }),
        el('span', { className: 'ls-body' },
          el('strong', { textContent: d.title }),
          el('small', { textContent: d.goalText })),
      );
      b.addEventListener('click', () => this.startLessonDrill(i));
      ol.append(el('li', {}, b));
    });
  }

  // ---------- drills ----------
  leaveDrill() {
    this.cur = null;
    this.frames = null;
    if (this.app.mode === 'drill') this.app.setMode('practice');
  }

  startLessonDrill(index) {
    const l = this.lesson;
    this.begin({ def: l.drills[index], kind: 'lesson', lessonId: l.id, index }, 1);
  }

  begin(ctx, attempts) {
    const prev = this.cur;
    this.cur = {
      ...ctx, runs: [newRun(ctx.def)], placements: [], attempts, hinted: prev ? prev.hinted && prev.def === ctx.def : false, pending: null, finished: null,
    };
    const app = this.app;
    app.hintProvider = () => this.hint();
    app.undoGuard = () => !!this.cur && this.cur.finished !== 'won';
    app.onGameMenu = () => this.exitDrill();
    app.startFixed({
      board: drillBoard(ctx.def),
      pairs: ctx.def.pairs,
      title: ctx.kind === 'pattern' ? 'Encontrá la cadena' : ctx.def.title,
      goalText: ctx.def.goalText,
      incoming: ctx.def.incoming,
      attempt: attempts,
    });
    $('#btn-solution').textContent = ctx.kind === 'pattern' ? 'Rendirme' : 'Solución';
    $('#ov-drill').hidden = true;
  }

  get run() { return this.cur.runs[this.cur.runs.length - 1]; }

  hint() {
    const c = this.cur;
    if (!c) return { text: '' };
    c.hinted = true;
    const sol = solveFrom(c.def, this.run);
    if (!sol) return { text: 'Con lo que pusiste ya no se puede. Deshacé la última jugada o tocá Reintentar.' };
    const pair = c.def.pairs[this.run.placed];
    return {
      cells: placementCells(this.run.board, pair, sol[0].col, sol[0].rot),
      text: `Pista: poné ${describePlacement(pair, sol[0].col, sol[0].rot)}.`,
    };
  }

  onMove(entry) {
    const c = this.cur;
    if (!c || this.app.mode !== 'drill') return;
    const next = stepRun(c.def, this.run, entry.col, entry.rot);
    c.runs.push(next);
    c.placements.push({ col: entry.col, rot: entry.rot });
    const j = judge(c.def, next);
    c.pending = j.status === 'playing' ? null : j;
    if (c.pending) this.app.inputLocked = true;
  }

  onUndo() {
    const c = this.cur;
    if (!c || this.app.mode !== 'drill' || c.runs.length < 2) return;
    c.runs.pop();
    c.placements.pop();
    c.pending = null;
    c.finished = null;
    this.app.inputLocked = false;
    this.app.hidePiece = false;
    $('#ov-drill').hidden = true;
  }

  onSettled() {
    const c = this.cur;
    if (!c || this.app.mode !== 'drill' || !c.pending) return;
    this.finish(c.pending);
  }

  finish(j) {
    const c = this.cur;
    c.finished = j.status;
    c.pending = null;
    this.app.inputLocked = true;
    this.app.hidePiece = true;
    this.app.requestRender();
    if (c.kind === 'lesson') this.finishLesson(j);
    else this.finishPattern(j);
  }

  finishLesson(j) {
    const c = this.cur;
    const last = c.index === this.lesson.drills.length - 1;
    if (j.status === 'won') {
      store.add('drills', c.def.id);
      store.upsert('drills', { id: store.newId(), d: c.def.id, ok: 1, n: c.attempts });
      const buttons = [{
        label: last ? 'Terminar la lección' : 'Siguiente ejercicio',
        primary: true,
        run: () => (last ? this.openLesson(c.lessonId, 'drills') : this.startLessonDrill(c.index + 1)),
      }];
      if (c.placements.length) buttons.push({ label: 'Ver cómo explotó', run: () => this.playFrames(placementFrames(c.def, c.placements)) });
      buttons.push({ label: 'Reintentar', run: () => this.retry() });
      this.sheet('won', '¡Lo lograste!', c.def.learned, buttons);
    } else {
      this.sheet('lost', 'Todavía no', j.reason, [
        { label: 'Reintentar', primary: true, run: () => this.retry() },
        { label: 'Deshacer la última', run: () => this.app.undo() },
        { label: 'Ver solución', run: () => this.showSolution() },
        { label: 'Volver a la lección', run: () => this.exitDrill() },
      ]);
    }
  }

  retry() {
    const c = this.cur;
    if (!c) return;
    if (c.kind === 'pattern' && !c.failed) this.recordMiss();
    this.begin({ def: c.def, kind: c.kind, lessonId: c.lessonId, index: c.index, puzzle: c.puzzle, failed: true }, c.attempts + 1);
  }

  exitDrill() {
    const c = this.cur;
    if (!c) { this.app.show('lessons'); return; }
    if (c.kind === 'pattern') {
      if (!c.finished && !c.failed && c.placements.length) this.recordMiss();
      this.openPattern();
    } else {
      this.openLesson(c.lessonId, 'drills');
    }
  }

  /** Result sheet over the board. buttons: [{label, primary?, run}] */
  sheet(result, title, text, buttons) {
    $('#ov-drill .sheet').dataset.result = result;
    $('#od-title').textContent = title;
    $('#od-text').textContent = text;
    const box = $('#od-actions');
    box.innerHTML = '';
    for (const b of buttons) {
      const btn = el('button', { type: 'button', textContent: b.label, className: b.primary ? 'primary' : '' });
      btn.addEventListener('click', () => { $('#ov-drill').hidden = true; b.run(); });
      box.append(btn);
    }
    $('#ov-drill').hidden = false;
    box.querySelector('button')?.focus();
  }

  reshowSheet() {
    if (this.cur && this.cur.finished) $('#ov-drill').hidden = false;
  }

  // ---------- step-by-step frames ----------
  showSolution() {
    const c = this.cur;
    if (!c) return;
    if (c.kind === 'pattern') this.giveUp();
    const sol = solveDrill(c.def);
    if (!sol) return;
    $('#ov-drill').hidden = true;
    this.playFrames(placementFrames(c.def, sol, { intro: c.kind === 'pattern' }));
  }

  playFrames(frames) {
    if (!frames.length) { this.reshowSheet(); return; }
    this.frames = frames;
    this.frameIndex = 0;
    $('#ov-drill').hidden = true;
    this.app.inputLocked = true;
    this.showFrameAt();
  }

  showFrameAt() {
    const f = this.frames[this.frameIndex];
    this.app.showFrame({ ...f, caption: `${this.frameIndex + 1} de ${this.frames.length}. ${f.caption}` });
    $('#fr-prev').disabled = this.frameIndex === 0;
    $('#fr-next').disabled = this.frameIndex === this.frames.length - 1;
  }

  stepFrame(d) {
    if (!this.frames) return;
    this.frameIndex = Math.max(0, Math.min(this.frames.length - 1, this.frameIndex + d));
    this.showFrameAt();
  }

  closeFrames() {
    if (!this.frames) return;
    this.frames = null;
    this.app.showFrame(null);
    this.app.updateVision();
    if (this.cur && this.cur.finished) {
      this.app.inputLocked = true;
      this.reshowSheet();
    } else {
      this.app.inputLocked = false;
    }
  }

  // ---------- pattern trainer ----------
  openPattern() {
    this.leaveDrill();
    this.app.show('lessons');
    this.setView('pattern');
    const seg = $('#pt-level');
    seg.innerHTML = '';
    for (const lv of LEVELS) {
      const label = el('label', {},
        el('input', { type: 'radio', name: 'ptlevel', value: String(lv.id), checked: lv.id === pattern.level }),
        el('span', {}, `${lv.label}`, el('small', { textContent: lv.range })));
      label.querySelector('input').addEventListener('change', () => {
        pattern.level = lv.id;
        this.fill(lv.id);
      });
      seg.append(label);
    }
    this.renderPatternStats();
    $('#pt-status').textContent = '';
    $('#pt-start').disabled = false;
    this.fill(pattern.level);
  }

  renderPatternStats() {
    const p = pattern;
    $('#pt-streak').textContent = p.streak;
    $('#pt-best').textContent = p.best;
    $('#pt-solved').textContent = p.solved;
    this.refreshMenu();
  }

  /** Keep a small buffer of generated puzzles; generation runs in the AI worker. */
  async fill(level) {
    if (this.filling) return;
    this.filling = true;
    try {
      while (this.buffer[level].length < BUFFER) {
        const r = await this.app.ai.genPuzzle({ level, budgetMs: 8000 });
        if (r && r.puzzle) this.buffer[level].push(r.puzzle);
        else break;
      }
    } catch { /* the trainer asks again on demand */ } finally {
      this.filling = false;
    }
  }

  async startPattern() {
    const level = pattern.level;
    const btn = $('#pt-start');
    let puzzle = this.buffer[level].shift();
    if (!puzzle) {
      btn.disabled = true;
      $('#pt-status').textContent = 'Buscando una posición…';
      let waited = 0;
      while (!puzzle && waited < 12) {
        // eslint-disable-next-line no-await-in-loop
        await this.fill(level);
        puzzle = this.buffer[level].shift();
        waited++;
        if (!puzzle) {
          // eslint-disable-next-line no-await-in-loop
          await new Promise((r) => setTimeout(r, 300));
        }
      }
      btn.disabled = false;
      if (!puzzle) { $('#pt-status').textContent = 'No pude armar una posición. Probá de nuevo.'; return; }
      $('#pt-status').textContent = '';
    }
    if (this.app.screen !== 'lessons' || this.view !== 'pattern') return;
    this.begin({ def: puzzleDrill(puzzle), kind: 'pattern', puzzle }, 1);
    this.fill(level);
  }

  recordMiss() {
    const c = this.cur;
    if (c) c.failed = true;
    if (pattern.streak !== 0) pattern.streak = 0;
  }

  giveUp() {
    const c = this.cur;
    if (!c || c.finished === 'won') return;
    this.recordMiss();
  }

  finishPattern(j) {
    const c = this.cur;
    const p = pattern;
    const n = c.puzzle.n;
    if (j.status === 'won') {
      store.inc('patternSolved');
      const first = c.attempts === 1 && !c.failed && !c.hinted;
      store.upsert('patterns', { id: store.newId(), n, lv: p.level, ok: 1, first: first ? 1 : 0, hint: c.hinted ? 1 : 0 });
      let text;
      if (first) {
        p.streak += 1;
        p.best = p.streak;
        text = `Al primer intento. Racha: ${p.streak}.`;
      } else {
        p.streak = 0;
        text = c.hinted ? 'La encontraste con pista, así que la racha vuelve a 0.' : 'La encontraste, pero no al primer intento: la racha vuelve a 0.';
      }
      this.renderPatternStats();
      this.sheet('won', `¡Era una cadena de ${n}!`, text, [
        { label: 'Otra', primary: true, run: () => this.startPattern() },
        { label: 'Ver la cadena paso a paso', run: () => this.playFrames(placementFrames(c.def, solveDrill(c.def), { intro: true })) },
        { label: 'Salir', run: () => this.exitDrill() },
      ]);
    } else {
      this.recordMiss();
      this.renderPatternStats();
      this.sheet('lost', 'Esa no era', j.reason, [
        { label: 'Reintentar', primary: true, run: () => this.retry() },
        { label: 'Deshacer la última', run: () => this.app.undo() },
        { label: 'Rendirme y ver la respuesta', run: () => this.showSolution() },
        { label: 'Salir', run: () => this.exitDrill() },
      ]);
    }
  }
}
