// Lessons screen and drill play (on top of the normal game screen).
// Pure logic lives in coach/ (drills, lessons); this file only wires screens and events.
// The App exposes startFixed(), showFrame(), hintProvider, undoGuard and the 'move'/'undo'/'settled' events.

import { tapReady } from './guards.js';
import { Renderer } from './renderer.js';
import {
  newRun, stepRun, judge, solveDrill, solveFrom, drillBoard,
} from '../coach/drills.js';
import { LESSONS, lessonById, cardView } from '../coach/lessons.js';
import { visionCaption } from '../coach/text.js';
import { framesFromBoard, annotationsFor } from '../ai/preview.js';
import { detectChains } from '../ai/chains.js';
import { placementCells } from '../ai/util.js';
import { W } from '../core/index.js';
import { store } from '../progress/store.js';
import { freeModes } from '../path/progress.js';
import { tlog } from '../telemetry/log.js';

const $ = (sel) => document.querySelector(sel);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  Object.assign(e, props);
  for (const k of kids) e.append(k);
  return e;
};

/** Frames that show a list of placements one by one: the move, then what it does. */
export function placementFrames(def, placements, { mine = false } = {}) {
  const frames = [];
  let run = newRun(def);
  placements.forEach((p, i) => {
    const pair = def.pairs[i];
    const cells = placementCells(run.board, pair, p.col, p.rot);
    frames.push({
      board: run.board,
      marks: [{ cells, style: 'hint' }],
      tags: [{ col: Math.min(...cells.map((c) => c.x)), text: 'acá', kind: 'best' }],
      annotations: null,
      caption: `${mine ? 'Tu pieza' : 'Pieza'} ${i + 1} de ${placements.length}.`,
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
    this.cur = null; // drill in progress: {def, lessonId, index, runs, placements, attempts, hinted, pending, finished}
    this.mini = new Renderer($('#ls-canvas'), null);
    this.mini.mini = true;
    this.frames = null;
    this.frameIndex = 0;
    this.guided = null; // set by the guided path: {lessonId, drillIds, why, k, ...callbacks}
    this.bind();
  }

  // ---------- progress ----------
  isDone(id) { return store.has('drills', id); }

  lessonProgress(l) {
    const done = l.drills.filter((d) => this.isDone(d.id)).length;
    return { done, total: l.drills.length, complete: done === l.drills.length };
  }

  /** "3 de 24 ejercicios", or nothing before the first one (the entry in "Más formas de practicar"). */
  progressText() {
    const all = LESSONS.flatMap((l) => l.drills);
    const done = all.filter((d) => this.isDone(d.id)).length;
    return done ? `${done} de ${all.length} ejercicios` : '';
  }

  // ---------- wiring ----------
  bind() {
    $('#ls-back').addEventListener('click', () => {
      if (this.guided) this.guided.onExit();
      else if (this.view === 'list') this.app.show('menu');
      else this.openList();
    });
    $('#ls-prev').addEventListener('click', () => this.goCard(this.card - 1));
    $('#ls-next').addEventListener('click', () => this.goCard(this.card + 1));
    $('#ls-reread').addEventListener('click', () => this.goCard(0));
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
    $('#ls-title').textContent = v === 'lesson' && this.lesson ? this.lesson.title : 'Lecciones';
    if (v !== 'lesson') $('#ls-step').textContent = '';
    const back = this.guided ? 'Salir de la sesión' : v === 'list' ? 'Volver al inicio' : 'Volver a las lecciones';
    $('#ls-back').setAttribute('aria-label', back);
    $('#ls-back').title = back;
    const why = $('#ls-why');
    why.hidden = !(this.guided && v === 'lesson' && this.guided.why);
    why.textContent = this.guided && this.guided.why ? this.guided.why : '';
  }

  // ---------- lesson list ----------
  openList() {
    this.guided = null;
    this.leaveDrill();
    this.app.show('lessons');
    this.setView('list');
    const ol = $('#ls-list');
    ol.innerHTML = '';
    const reached = freeModes(store.path).lessons;
    const open = LESSONS.filter((l) => reached.has(l.id));
    open.forEach((l, i) => {
      const p = this.lessonProgress(l);
      const b = el('button', { type: 'button', className: 'ls-item' });
      b.dataset.id = l.id;
      b.append(
        el('span', { className: `ls-num${p.complete ? ' is-done' : ''}`, textContent: p.complete ? '✓' : String(i + 1) }),
        el('span', { className: 'ls-body' },
          el('strong', { textContent: l.title }),
          el('small', { textContent: l.summary })),
        el('span', { className: 'ls-prog', ariaLabel: `${p.done} de ${p.total} ejercicios`, textContent: `${p.done}/${p.total}` }),
      );
      b.addEventListener('click', () => this.openLesson(l.id));
      ol.append(el('li', {}, b));
    });
    const left = LESSONS.length - open.length;
    $('#ls-locked').textContent = left ? `${left === 1 ? 'Queda 1' : `Quedan ${left}`} por abrir: ${left === 1 ? 'aparece' : 'aparecen'} a medida que pasás las etapas.` : '';
    $('#ls-list-view').scrollTop = 0;
  }

  // ---------- lesson cards ----------
  openLesson(id, at = 0) {
    this.guided = null;
    this.lesson = lessonById(id);
    this.leaveDrill();
    this.app.show('lessons');
    this.setView('lesson');
    this.goCard(at === 'drills' ? this.lesson.cards.length : at);
  }

  /** The card on screen is done: how long he stayed on it (usage log). */
  cardEnd() {
    const c = this.cardAt;
    this.cardAt = null;
    if (c) tlog('lesson_card', { lesson: c.lesson, card: c.card, of: c.of, ms: Math.round(performance.now() - c.at), guided: c.guided });
  }

  goCard(i) {
    this.cardEnd();
    const l = this.lesson;
    if (this.guided && i >= l.cards.length) { this.afterCards(); return; }
    this.card = Math.max(0, Math.min(l.cards.length, i));
    const onDrills = this.card >= l.cards.length;
    $('#ls-card').hidden = onDrills;
    $('#ls-drills').hidden = !onDrills;
    $('#ls-step').textContent = onDrills ? '' : `${this.card + 1} de ${l.cards.length}`;
    if (!onDrills) {
      this.cardAt = {
        lesson: l.id, card: this.card, of: l.cards.length, at: performance.now(), guided: !!this.guided,
      };
    }
    // The stage description is said once, on the first card: repeating it on every card is noise.
    const why = $('#ls-why');
    why.hidden = !(this.guided && this.guided.why && this.card === 0 && !onDrills);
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
    $('#ls-prev').hidden = this.card === 0;
    const last = this.card === l.cards.length - 1;
    const g = this.guided;
    $('#ls-next').textContent = last ? (g && !g.drillIds.length ? 'Listo' : 'Ir a los ejercicios') : 'Siguiente';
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
    this.begin({ def: l.drills[index], lessonId: l.id, index }, 1);
  }

  begin(ctx, attempts) {
    const prev = this.cur;
    this.cardEnd();
    this.cur = {
      startedAt: performance.now(), solutionUsed: prev ? prev.def === ctx.def && prev.solutionUsed : false, ...ctx, runs: [newRun(ctx.def)], placements: [], attempts, hinted: prev ? prev.hinted && prev.def === ctx.def : false, pending: null, finished: null,
    };
    const app = this.app;
    app.hintProvider = () => this.hint();
    app.undoGuard = () => !!this.cur && this.cur.finished !== 'won';
    app.onGameMenu = () => this.exitDrill();
    app.startFixed({
      board: drillBoard(ctx.def),
      pairs: ctx.def.pairs,
      title: ctx.def.title,
      goalText: ctx.def.goalText,
      incoming: ctx.def.incoming,
      attempt: attempts,
    });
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
      text: 'La pieza va acá.',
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
    tlog('drill', {
      kind: 'lesson',
      drill: c.def.id || null,
      lesson: c.lessonId || null,
      status: j.status,
      attempt: c.attempts,
      hinted: !!c.hinted,
      solution: !!c.solutionUsed,
      moves: c.placements.length,
      ms: Math.round(performance.now() - (c.startedAt || performance.now())),
      guided: !!this.guided,
    });
    c.pending = null;
    this.app.inputLocked = true;
    this.app.hidePiece = true;
    this.app.requestRender();
    this.finishLesson(j);
  }

  finishLesson(j) {
    const c = this.cur;
    if (this.guided) { this.finishGuidedLesson(j); return; }
    const last = c.index === this.lesson.drills.length - 1;
    if (j.status === 'won') {
      store.add('drills', c.def.id);
      store.upsert('drills', { id: store.newId(), d: c.def.id, ok: 1, n: c.attempts });
      const buttons = [{
        label: last ? 'Terminar la lección' : 'Siguiente ejercicio',
        primary: true,
        run: () => (last ? this.openLesson(c.lessonId, 'drills') : this.startLessonDrill(c.index + 1)),
      }];
      if (c.runs.some((r) => r.results.some((x) => x.chain > 0))) buttons.push({ label: 'Ver cómo explotó', run: () => this.playFrames(placementFrames(c.def, c.placements, { mine: true })) });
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
    this.begin({ def: c.def, lessonId: c.lessonId, index: c.index }, c.attempts + 1);
  }

  exitDrill() {
    const c = this.cur;
    if (this.guided) { this.guided.onExit(); return; }
    if (!c) { this.app.show('lessons'); return; }
    this.openLesson(c.lessonId, 'drills');
  }

  /** Result sheet over the board. buttons: [{label, primary?, run}] */
  sheet(result, title, text, buttons) {
    $('#ov-drill .sheet').dataset.result = result;
    $('#od-title').textContent = title;
    $('#od-text').textContent = text;
    const box = $('#od-actions');
    box.innerHTML = '';
    const openedAt = Date.now();
    const gid = this.app.meta.id;
    for (const b of buttons) {
      const btn = el('button', { type: 'button', textContent: b.label, className: b.primary ? 'primary' : '' });
      btn.addEventListener('click', () => {
        tlog('sheet_closed', { name: title, ms: Date.now() - openedAt, button: b.label, gid });
        $('#ov-drill').hidden = true;
        b.run();
      });
      box.append(btn);
    }
    $('#ov-drill').hidden = false;
    tlog('sheet_shown', { name: title, gid });
    for (const btn of box.querySelectorAll('button')) {
      btn.addEventListener('click', (e) => { if (!tapReady(openedAt, Date.now())) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
    }
    box.querySelector('button')?.focus();
  }

  reshowSheet() {
    if (this.cur && this.cur.finished) $('#ov-drill').hidden = false;
  }

  // ---------- guided path ----------
  /**
   * One lesson step of a session. opts: {lessonId, cards: 'all' | [index], drillIds, why, onCardsSeen, onDone, onExit}
   * Cards are read in order, then the listed drills run one after the other (no free choice of drill).
   */
  guidedLesson(opts) {
    const full = lessonById(opts.lessonId);
    this.leaveDrill();
    this.guided = { ...opts, k: 0 };
    const cards = opts.cards === 'all' ? full.cards : (opts.cards || []).map((i) => full.cards[i]).filter(Boolean);
    this.lesson = { ...full, cards };
    this.app.show('lessons');
    this.setView('lesson');
    if (!cards.length) { this.afterCards(); return; }
    this.goCard(0);
  }

  afterCards() {
    const g = this.guided;
    if (!g) return;
    g.onCardsSeen?.();
    if (g.drillIds.length) this.guidedDrill(0);
    else g.onDone();
  }

  guidedDrill(k) {
    const g = this.guided;
    const full = lessonById(g.lessonId);
    const index = full.drills.findIndex((d) => d.id === g.drillIds[k]);
    g.k = k;
    this.lesson = full;
    this.begin({ def: full.drills[index], lessonId: g.lessonId, index }, 1);
  }

  finishGuidedLesson(j) {
    const c = this.cur;
    const g = this.guided;
    const last = g.k >= g.drillIds.length - 1;
    const advance = () => (last ? g.onDone() : this.guidedDrill(g.k + 1));
    if (j.status === 'won') {
      store.add('drills', c.def.id);
      store.upsert('drills', { id: store.newId(), d: c.def.id, ok: 1, n: c.attempts });
      const buttons = [{ label: last ? 'Terminar este paso' : 'Siguiente ejercicio', primary: true, run: advance }];
      if (c.runs.some((r) => r.results.some((x) => x.chain > 0))) buttons.push({ label: 'Ver cómo explotó', run: () => this.playFrames(placementFrames(c.def, c.placements, { mine: true })) });
      buttons.push({ label: 'Reintentar', run: () => this.retry() });
      this.sheet('won', '¡Lo lograste!', c.def.learned, buttons);
    } else {
      this.sheet('lost', 'Todavía no', j.reason, [
        { label: 'Reintentar', primary: true, run: () => this.retry() },
        { label: 'Deshacer la última', run: () => this.app.undo() },
        { label: 'Ver solución', run: () => this.showSolution() },
        { label: last ? 'Dejar este y seguir' : 'Saltar este ejercicio', run: advance },
      ]);
    }
  }

  // ---------- step-by-step frames ----------
  showSolution() {
    const c = this.cur;
    if (!c) return;
    c.solutionUsed = true;
    const sol = solveDrill(c.def);
    if (!sol) return;
    $('#ov-drill').hidden = true;
    this.playFrames(placementFrames(c.def, sol));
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
}
