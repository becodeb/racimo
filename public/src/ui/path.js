// "Tu camino": the guided home screen and the session runner.
//
// Home: one "Seguir" button, the route of stages, "Tus números", "Más" (free modes that unlock along the path)
// and the sync footer. Runner: walks the steps of today's session (see path/session.js) and reuses the existing
// screens in a guided wrapper: lessons.guidedLesson / guidedWarmup, a normal game with a goal banner, and a
// one-position retry for the worst moves. Every step returns here, never to the free menu.
//
// All state is in the progress store (path bag), so the other device can resume (see path/sessions.js); this file
// keeps only transient UI state (which sheet is open, the game in progress).

import { store } from '../progress/store.js';
import { loadGames, saveGameRecord } from './games.js';
import { LESSONS, lessonById, cardView } from '../coach/lessons.js';
import { Renderer } from './renderer.js';
import { summarize } from '../coach/review.js';
import { placementCells, samePlacement } from '../ai/util.js';
import { stageById, STAGES } from '../path/stages.js';
import {
  position, tries, checkpointStatus, recordTry, recordMetrics, metricsList, weakPoint, series, freeModes, settle,
  stageDone, phaseDone,
} from '../path/progress.js';
import {
  compose, labelOf, progressOf, minutesOf, previewText, STEP_LABEL,
} from '../path/session.js';
import {
  openSession, markStep, doneKeys, activeSession, stepEntry, didSessionToday,
} from '../path/sessions.js';
import { evaluateGoal, metricsFromGame, lonePer30 } from '../path/goals.js';

const $ = (sel) => document.querySelector(sel);
const NUM = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
const plural = (n, one, many) => (n === 1 ? one : many);
const svgNS = 'http://www.w3.org/2000/svg';

const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  const { dataset, role, ariaHidden, ...rest } = props;
  Object.assign(e, rest);
  if (dataset) Object.assign(e.dataset, dataset);
  if (role) e.setAttribute('role', role);
  if (ariaHidden) e.setAttribute('aria-hidden', ariaHidden);
  for (const k of kids) if (k !== null && k !== undefined) e.append(k);
  return e;
};

const lcFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const triesLine = (st) => {
  const n = st.last.length;
  return `${n} ${plural(n, 'intento', 'intentos')}, ${st.passes} ${plural(st.passes, 'aprobado', 'aprobados')}`;
};
/** Reasons that do not give the answer away (the "better move" ones do). */
const SPOILERS = new Set(['bestlong', 'bestfire', 'other']);
const hints = (a) => a.reasons.filter((x) => !SPOILERS.has(x.code)).map((x) => x.text);
const needLine = (st) => `pasás con ${st.need} aprobados entre tus últimos ${st.of} intentos`;

export class PathUI {
  constructor(app) {
    this.app = app;
    this.run = null; // {sid, steps, stage, phase} while a session is open on this screen
    this.token = 0; // invalidates async work (analysis, retries) when the player leaves
    this.ctx = null; // the guided game in progress
    this.retry = null; // the position retry in progress
    this.lastRecord = null;
    this.stale = false;
    this.bind();
  }

  bind() {
    $('#btn-follow').addEventListener('click', () => this.follow());
    const ev = this.app.events;
    ev.addEventListener('move', (e) => this.onMove(e.detail));
    ev.addEventListener('settled', () => this.onSettled());
    ev.addEventListener('gameover', (e) => this.onGameOver(e.detail));
    $('#ov-path').addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.escape) this.escape(); });
  }

  get p() { return store.path; }

  // ================= home =================

  needsWelcome() {
    const p = this.p;
    if (p.has('welcomed', '1')) return false;
    const active = store.setIds('drills').length || store.count('games') || p.log('checkpoints').length || p.log('sessions').length;
    return !active;
  }

  composeNow(id) {
    const p = this.p;
    return compose({
      id,
      position: position(p),
      drillsDone: new Set(store.setIds('drills')),
      cardsSeen: new Set(p.setIds('cardsSeen')),
      patterns: store.log('patterns'),
      metrics: metricsList(p),
      needsWelcome: this.needsWelcome(),
    });
  }

  /** Remote progress: refresh the home when it is on screen; during a session wait until he comes back. */
  onRemote() {
    if (this.run) { this.stale = true; return; }
    if (this.app.screen === 'menu') this.renderHome();
  }

  renderHome() {
    if (this.run) return;
    this.stale = false;
    const p = this.p;
    const pos = position(p);
    this.renderFollow(pos);
    this.renderRoute(pos);
    this.renderNumbers();
    this.renderMore(pos);
  }

  renderFollow(pos) {
    const p = this.p;
    const note = $('#today-note');
    const active = activeSession(p, Date.now());
    if (active) {
      const pr = progressOf({ steps: active.steps }, doneKeys(p, active.id));
      const next = active.steps[pr.next];
      note.textContent = next
        ? `Seguís en: ${lcFirst(labelOf(next))} (paso ${pr.done + 1} de ${active.steps.length}).`
        : 'Tu sesión está lista para cerrar.';
      return;
    }
    const plan = this.composeNow('preview');
    const names = plan.steps.map((s) => lcFirst(labelOf(s))).filter((n, i, a) => a.indexOf(n) === i);
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}` : names[0];
    const today = didSessionToday(p, Date.now()) ? 'Hoy ya practicaste; podés hacer otra. ' : '';
    note.textContent = `${today}${plan.welcome ? 'Tu primera sesión' : 'La sesión de hoy'}: ${list}. Unos ${minutesOf(plan)} minutos.`;
  }

  renderRoute(pos) {
    const p = this.p;
    const ol = $('#route');
    ol.innerHTML = '';
    const stages = pos.endless ? [...STAGES, stageById(10)] : STAGES;
    for (const stage of stages) {
      const done = stageDone(p, stage);
      const current = stage.id === pos.stage.id;
      const state = done ? 'is-done' : current ? 'is-current' : 'is-locked';
      const li = el('li', { className: `stage-row c${((stage.id - 1) % 5) + 1} ${state}` });
      if (current) li.setAttribute('aria-current', 'step');
      li.append(el('span', { className: 'node', textContent: stage.endless ? '+' : String(stage.id), ariaHidden: 'true' }));
      const body = el('div', { className: 'stage-body' });
      body.append(el('p', { className: 'stage-name', textContent: stage.title }));
      if (done) body.append(el('p', { className: 'stage-tag', textContent: 'Hecha' }));
      if (current) body.append(this.stageNow(stage, pos.phase));
      li.append(body);
      ol.append(li);
    }
  }

  stageNow(stage, phase) {
    const p = this.p;
    const box = el('div', { className: 'stage-now' });
    box.append(el('p', { textContent: stage.why }));
    if (stage.phases.length > 1) box.append(el('p', { className: 'stage-tag', textContent: `Parte ${phase.id} de ${stage.phases.length}` }));
    const plan = this.currentGame();
    box.append(el('p', { className: 'goal', textContent: `Objetivo: ${lcFirst(plan ? plan.goalText : phase.goalText)}` }));
    const st = checkpointStatus(tries(p, stage.id, phase.id));
    const tr = el('div', { className: 'tries', role: 'img' });
    const last = st.last.slice().reverse();
    for (let i = 0; i < st.of; i++) {
      const j = i - (st.of - last.length);
      tr.append(el('span', { className: `try${j >= 0 ? (last[j] ? ' is-pass' : ' is-fail') : ''}` }));
    }
    const n = st.last.length;
    tr.setAttribute('aria-label', n ? triesLine(st) : 'Sin intentos todavía');
    tr.append(el('span', {
      className: 'txt',
      textContent: n ? `${triesLine(st)}. Con ${st.need} aprobados pasás.` : `Pasás con ${st.need} aprobados entre tus últimos ${st.of} intentos.`,
    }));
    box.append(tr);
    return box;
  }

  currentGame() {
    const plan = this.composeNow('preview');
    return plan.steps.find((s) => s.kind === 'game') || null;
  }

  renderNumbers() {
    const list = metricsList(this.p);
    const wrap = $('#spark-list');
    wrap.innerHTML = '';
    const weak = weakPoint(list);
    $('#weak-point').textContent = weak ? weak.text : 'Jugá tu primera partida y acá vas a ver cómo mejorás.';
    if (!list.length) return;
    const s = series(list);
    const cur = list[0];
    const rows = [
      ['Reventadas sueltas', 'cada 30 piezas; menos es mejor', NUM.format(Math.round(lonePer30(cur) * 10) / 10), s.lone],
      ['Nota de tus jugadas', 'promedio de 0 a 3', NUM.format(cur.grade / 100), s.grade],
      ['Cadena más larga', 'la que disparaste', cur.chain >= 2 ? `x${cur.chain}` : '-', s.chain],
      ['Cadena lista', 'la mayor que tuviste armada', cur.pot >= 2 ? `x${cur.pot}` : '-', s.pot],
    ];
    const dl = el('dl', { className: 'spark-list-dl' });
    for (const [label, hint, value, data] of rows) {
      const row = el('div', { className: 'spark-row' });
      row.append(el('div', { className: 'sp-text' }, el('dt', { textContent: label }), el('span', { className: 'sp-hint', textContent: hint })));
      const right = el('div', { className: 'sp-right' });
      right.style.display = 'flex';
      right.style.alignItems = 'center';
      right.style.gap = '0.7rem';
      right.append(this.spark(data), el('dd', { textContent: value }));
      row.append(right);
      dl.append(row);
    }
    wrap.append(dl);
  }

  spark(data) {
    const W = 78;
    const H = 26;
    const n = Math.max(data.length, 1);
    const gap = 3;
    const bw = Math.max(3, Math.min(8, (W - gap * (n - 1)) / n));
    const max = Math.max(...data, 1);
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'spark');
    svg.setAttribute('width', String(W));
    svg.setAttribute('height', String(H));
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('aria-hidden', 'true');
    const total = n * bw + (n - 1) * gap;
    data.forEach((v, i) => {
      const h = Math.max(2, Math.round((v / max) * (H - 2)));
      const r = document.createElementNS(svgNS, 'rect');
      r.setAttribute('x', String(W - total + i * (bw + gap)));
      r.setAttribute('y', String(H - h));
      r.setAttribute('width', String(bw));
      r.setAttribute('height', String(h));
      r.setAttribute('rx', '1.5');
      if (i === data.length - 1) r.setAttribute('class', 'last');
      svg.append(r);
    });
    return svg;
  }

  renderMore(pos) {
    const f = freeModes(this.p, pos);
    const set = (btn, line, open, text) => {
      $(btn).disabled = !open;
      $(line).textContent = open ? '' : text;
    };
    set('#btn-lessons', '#lock-lessons', true, '');
    set('#btn-pattern', '#lock-pattern', f.pattern, f.lines.pattern);
    set('#btn-free', '#lock-practice', f.practice, f.lines.practice);
    set('#btn-vsmenu', '#lock-vs', f.vs.open, f.lines.vs);
  }

  /** The versus form from "Más" only offers the levels and tempo the path has already reached. */
  prepareVsForm() {
    const f = freeModes(this.p);
    const form = $('#vs-form');
    for (const input of form.elements.level) {
      const lv = Number(input.value);
      input.disabled = lv > f.vs.maxLevel;
    }
    for (const input of form.elements.tempo) input.disabled = input.value === 'realtime' && !f.vs.realtime;
    if (Number(form.elements.level.value) > f.vs.maxLevel) form.elements.level.value = String(f.vs.maxLevel);
    if (form.elements.tempo.value === 'realtime' && !f.vs.realtime) form.elements.tempo.value = 'turns';
    $('#vs-lock-note').textContent = 'Los niveles más fuertes y el tiempo real se abren al llegar a esas etapas del camino.';
  }

  // ================= session bar and screens =================

  onScreen(name) {
    const on = !!this.run && name !== 'menu';
    $('#session-bar').hidden = !on;
    $('#app').classList.toggle('in-session', on);
  }

  setGuided(on) {
    const app = this.app;
    app.guided = on;
    $('#app').dataset.guided = on ? '1' : '0';
    if (!on) {
      $('#session-bar').hidden = true;
      $('#app').classList.remove('in-session');
      $('#btn-menu').textContent = 'Inicio';
    } else {
      $('#btn-menu').textContent = 'Salir';
    }
  }

  renderBar() {
    const run = this.run;
    const ol = $('#sb-steps');
    ol.innerHTML = '';
    if (!run) return;
    const pr = progressOf({ steps: run.steps }, doneKeys(this.p, run.sid));
    pr.items.forEach((it, i) => {
      const li = el('li', { className: `sb-step${it.done ? ' is-done' : i === pr.next ? ' is-current' : ''}`, textContent: labelOf(it.step) });
      if (i === pr.next) li.setAttribute('aria-current', 'step');
      ol.append(li);
    });
    $('#session-bar').hidden = this.app.screen === 'menu';
    $('#app').classList.toggle('in-session', this.app.screen !== 'menu');
  }

  // ================= sheets (welcome, end of session, stage complete) =================

  openSheet(build, { escape = null } = {}) {
    const box = $('#path-sheet');
    box.innerHTML = '';
    build(box);
    $('#ov-path').hidden = false;
    this.escape = escape;
    box.querySelector('button.primary, button')?.focus();
  }

  closeSheet() {
    $('#ov-path').hidden = true;
    $('#ov-path').classList.remove('solid');
    this.escape = null;
  }

  // ---------- welcome ----------
  showWelcome(onStart) {
    const cards = [
      {
        title: 'Así se juega',
        art: true,
        text: 'Las bolitas caen de a dos. Cuando juntás 4 del mismo color, explotan y lo de arriba cae. Si al caer arma otro grupo de 4, explota también: eso es una cadena.',
      },
      {
        title: 'Cómo vas a avanzar',
        facts: [
          'Tu camino tiene 9 etapas y avanzás de a una.',
          'Cada día tocás Seguir: la app arma la sesión con calentamiento, un paso nuevo, una partida con objetivo y un repaso de tus peores jugadas.',
          'Pasás de etapa cuando cumplís el objetivo 2 veces en tus últimos 3 intentos.',
        ],
      },
      {
        title: 'Cómo se maneja',
        controls: true,
        text: 'Al principio no hay apuro: en Zen la pieza espera hasta que la sueltes. Podés deshacer y pedir una pista cuando quieras.',
      },
    ];
    let i = 0;
    const draw = () => {
      const c = cards[i];
      const last = i === cards.length - 1;
      this.openSheet((box) => {
        box.append(el('p', { className: 'eyebrow', textContent: `${i + 1} de ${cards.length}` }));
        box.append(el('h2', { id: 'ps-title', textContent: c.title }));
        if (c.art) {
          const canvas = el('canvas', { className: 'wel-art', ariaHidden: 'true' });
          box.append(canvas);
          requestAnimationFrame(() => this.drawWelcomeArt(canvas));
        }
        if (c.text) box.append(el('p', { textContent: c.text }));
        if (c.facts) box.append(el('ul', { className: 'facts' }, ...c.facts.map((t) => el('li', { textContent: t }))));
        if (c.controls) {
          box.append(el('p', {},
            el('span', { className: 'only-fine', textContent: 'Con el teclado: flechas para mover, Z y X para girar, Espacio para soltar, U para deshacer y H para pedir una pista.' }),
            el('span', { className: 'only-coarse', textContent: 'En el celular: arrastrá sobre el tablero para mover, tocá a la izquierda o a la derecha para girar y deslizá hacia abajo para soltar.' })));
        }
        box.append(el('div', { className: 'dots' }, ...cards.map((_, k) => el('i', { className: k === i ? 'on' : '' }))));
        const next = el('button', { type: 'button', className: 'primary', textContent: last ? 'Empezar la primera sesión' : 'Siguiente' });
        next.addEventListener('click', () => { if (last) { this.closeSheet(); onStart(); } else { i++; draw(); } });
        const actions = el('div', { className: 'actions' }, next);
        if (i > 0) {
          const back = el('button', { type: 'button', textContent: 'Anterior' });
          back.addEventListener('click', () => { i--; draw(); });
          actions.append(back);
        }
        box.append(actions);
      });
    };
    draw();
  }

  drawWelcomeArt(canvas) {
    const card = lessonById('cadena').cards[1];
    const rd = new Renderer(canvas, null);
    rd.mini = true;
    rd.rows = 4;
    const w = Math.min(canvas.parentElement.clientWidth - 8, 200);
    rd.resize(w, 190);
    const v = cardView(card);
    rd.render({ board: v.board, annotations: v.annotations });
  }

  // ================= follow / run =================

  follow() {
    const p = this.p;
    if (this.needsWelcome()) {
      this.showWelcome(() => { p.add('welcomed', '1'); this.beginSession(); });
      return;
    }
    if (!p.has('welcomed', '1')) p.add('welcomed', '1');
    this.beginSession();
  }

  beginSession() {
    const p = this.p;
    settle(p);
    let a = activeSession(p, Date.now());
    if (!a) {
      const id = `s${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
      const plan = this.composeNow(id);
      openSession(p, plan);
      a = { id: plan.id, steps: plan.steps, stage: plan.stage, phase: plan.phase };
    }
    this.run = {
      sid: a.id, steps: a.steps, stage: a.stage, phase: a.phase,
    };
    this.setGuided(true);
    this.next();
  }

  /** Back to the home keeping the session open (the player left on purpose). */
  exit() {
    this.token++;
    this.reset();
    this.run = null;
    this.setGuided(false);
    this.app.show('menu');
  }

  reset() {
    const app = this.app;
    this.ctx = null;
    this.retry = null;
    app.lessons.guided = null;
    app.lessons.cur = null;
    app.lessons.frames = null;
    app.hintProvider = null;
    app.undoGuard = null;
    app.onGameMenu = null;
    app.inputLocked = false;
    app.hidePiece = false;
    app.vs.deactivate();
    app.cancelAnim();
    app.showFrame(null);
    app.hooks.hintBtn.disabled = false;
    $('#ov-drill').hidden = true;
    $('#ov-vs').hidden = true;
    $('#ov-over').hidden = true;
    $('#goal-banner').hidden = true;
    $('#screen-game').dataset.sub = '';
    this.closeSheet();
  }

  mark(key, extra = {}) {
    markStep(this.p, this.run.sid, key, extra);
  }

  done(key, extra = {}) {
    this.mark(key, extra);
    this.next();
  }

  next() {
    const run = this.run;
    if (!run) return;
    this.token++;
    this.reset();
    const pr = progressOf({ steps: run.steps }, doneKeys(this.p, run.sid));
    this.renderBar();
    if (pr.next < 0) { this.finishSession(); return; }
    const step = run.steps[pr.next];
    ({
      warmup: () => this.runWarmup(step),
      lesson: () => this.runLesson(step),
      game: () => this.runGame(step),
      review: () => this.runReview(step),
    })[step.kind]();
  }

  // ---------- warm-up ----------
  runWarmup(step) {
    const done = [...doneKeys(this.p, this.run.sid)].filter((k) => /^warmup\d+$/.test(k)).length;
    if (done >= step.count) { this.done(step.key); return; }
    let k = done;
    this.app.lessons.guidedWarmup({
      level: step.level,
      left: step.count - done,
      onItem: (info) => {
        this.mark(`warmup${k}`, { first: info.first ? 1 : 0, skipped: info.skipped ? 1 : 0 });
        k++;
        this.renderBar();
      },
      onDone: () => this.done(step.key, { n: step.count }),
      onExit: () => this.exit(),
    });
    this.renderBar();
  }

  // ---------- lesson / remedy ----------
  runLesson(step) {
    const p = this.p;
    const drillIds = step.remedy ? step.drillIds : step.drillIds.filter((id) => !store.has('drills', id));
    const seen = !step.remedy && p.has('cardsSeen', step.lessonId);
    const cards = seen ? [] : step.cards;
    if (!drillIds.length && (cards === 'all' ? false : !cards.length)) { this.done(step.key); return; }
    this.app.lessons.guidedLesson({
      lessonId: step.lessonId,
      cards,
      drillIds,
      why: step.why,
      onCardsSeen: () => { if (!step.remedy) p.add('cardsSeen', step.lessonId); },
      onDone: () => this.done(step.key),
      onExit: () => this.exit(),
    });
  }

  // ---------- game ----------
  runGame(step) {
    const stage = stageById(step.stage);
    const intro = () => {
      this.openSheet((box) => {
        box.append(el('p', { className: 'eyebrow', textContent: `Etapa ${stage.id}: ${stage.title}` }));
        box.append(el('h2', { id: 'ps-title', textContent: 'Tu partida de hoy' }));
        box.append(el('p', { textContent: step.goalText }));
        const notes = [];
        if (step.mode === 'practice') {
          notes.push(step.speed === 'zen' ? 'En Zen la pieza espera hasta que la sueltes.' : `Las piezas caen solas (${step.speed === 'slow' ? 'velocidad Lenta' : 'velocidad Normal'}).`);
          notes.push(step.coach ? 'El comentario en vivo te va diciendo cómo salió cada jugada.' : 'Esta vez sin comentarios en vivo.');
        } else {
          notes.push(step.tempo === 'turns' ? 'Por turnos: ponés una pieza y después pone la máquina.' : 'Tiempo real: las piezas caen solas y la máquina juega a la vez. Podés pausar.');
        }
        box.append(el('ul', { className: 'facts' }, ...notes.map((t) => el('li', { textContent: t }))));
        const go = el('button', { type: 'button', className: 'primary', textContent: 'Empezar la partida' });
        go.addEventListener('click', () => { this.closeSheet(); this.startGame(step); });
        box.append(el('div', { className: 'actions' }, go));
      });
    };
    this.app.show('menu'); // neutral backdrop while the intro sheet is up; the bar stays hidden on the home
    $('#session-bar').hidden = false;
    $('#app').classList.add('in-session');
    intro();
    $('#ov-path').classList.add('solid');
    this.escape = null;
  }

  startGame(step) {
    const app = this.app;
    const stage = stageById(step.stage);
    this.ctx = {
      step, ended: false, reason: null, token: this.token,
    };
    if (step.mode === 'practice') {
      app.startGuided({
        speed: step.speed, colors: step.colors, coach: step.coach, title: stage.title,
      });
    } else {
      app.vs.start({ level: step.level, tempo: step.tempo, colors: step.colors });
    }
    this.renderBar();
    this.updateBanner();
    $('#goal-banner').hidden = false;
  }

  updateBanner() {
    const ctx = this.ctx;
    if (!ctx) return;
    const { step } = ctx;
    const g = this.app.game;
    $('#gb-text').textContent = `Objetivo: ${lcFirst(step.goalText)}`;
    const log = g ? g.moveLog : [];
    const lone = log.filter((m) => m.chain === 1).length;
    const best = log.reduce((m, x) => Math.max(m, x.chain), 0);
    let prog = '';
    if (step.mode === 'practice') {
      prog = `Pieza ${g ? g.pieces : 0}${step.goal.type === 'lonePopsAtMost' ? ` de ${step.goal.pieces}` : ''}`;
      if (step.goal.type === 'lonePopsAtMost') prog += ` · sueltas: ${lone} (máximo ${step.goal.max})`;
      else prog += ` · tu mayor cadena: ${best >= 2 ? `x${best}` : '-'}`;
    } else {
      prog = `${step.tempo === 'turns' ? 'Por turnos' : 'Tiempo real'} · tu mayor cadena: ${best >= 2 ? `x${best}` : '-'}`;
    }
    $('#gb-prog').textContent = prog;
  }

  onMove(detail) {
    const ctx = this.ctx;
    if (ctx && !ctx.ended && this.app.mode !== 'drill') {
      const { step } = ctx;
      if (step.mode === 'practice') {
        const g = this.app.game;
        if (step.goal.type === 'fireChainAtLeast' && detail.entry.chain >= step.goal.n) ctx.reason = 'goal';
        else if (step.maxPieces && g.pieces >= step.maxPieces) ctx.reason = 'limit';
      }
      this.updateBanner();
      return;
    }
    const r = this.retry;
    if (r && !r.pending && this.app.mode === 'drill') {
      const e = detail.entry;
      this.app.inputLocked = true;
      r.last = { col: e.col, rot: e.rot };
      const m = r.rec.moves[r.i];
      r.pending = this.app.ai.analyzeMove({
        board: e.boardBefore, pairs: m.pairs, col: e.col, rot: e.rot, depth: 2,
      }).catch(() => null);
    }
  }

  onSettled() {
    const ctx = this.ctx;
    if (ctx && !ctx.ended && ctx.reason) { this.finishGame(ctx.reason); return; }
    if (ctx && !ctx.ended) this.updateBanner();
    if (this.retry && this.retry.pending) this.resolveRetry();
  }

  onGameOver(detail) {
    const ctx = this.ctx;
    if (!ctx || ctx.ended) return;
    this.finishGame(ctx.reason || (detail && detail.versus ? 'versus' : 'over'));
  }

  async finishGame(reason) {
    const ctx = this.ctx;
    const app = this.app;
    if (!ctx || ctx.ended) return;
    ctx.ended = true;
    const { step } = ctx;
    const token = this.token;
    app.inputLocked = true;
    app.hideChip();
    const g = app.game;
    const rec = app.makeRecord();
    if (step.mode === 'practice') app.persistGame();
    const won = step.mode === 'versus' ? app.vs.match.winner === 'you' : false;
    const sheet = app.lessons.sheet.bind(app.lessons);
    sheet('won', 'Mirando tu partida…', 'Un momento: reviso tus jugadas.', []);
    let analysis = null;
    if (rec.moves.length) {
      try {
        const payload = { moves: rec.moves.map((m) => ({ board: m.board, pairs: m.pairs, col: m.col, rot: m.rot })) };
        const out = await app.ai.analyzeGame(payload, (d, t) => {
          if (token === this.token) $('#od-text').textContent = `Reviso la jugada ${Math.min(d + 1, t)} de ${t}.`;
        });
        if (!out.cancelled) analysis = out.results.map((r) => { const { top, ms, ...rest } = r; return rest; });
      } catch { analysis = null; }
    }
    if (token !== this.token || !this.run) return;
    rec.analysis = analysis;
    this.lastRecord = rec;
    if (analysis && step.mode === 'practice') saveGameRecord(rec);

    const result = {
      kind: step.mode,
      speed: g.speed,
      fresh: true,
      moves: rec.moves,
      analysis,
      won,
      level: step.level,
      tempo: step.tempo,
    };
    const ev = evaluateGoal(step.goal, result);
    const p = this.p;
    let r = { phaseDone: false, stageDone: false, status: null };
    if (!ev.unverified) r = recordTry(p, { stageId: step.stage, phaseId: step.phase, passed: ev.passed });
    let worst = [];
    if (analysis) {
      recordMetrics(p, rec.id, step.stage, metricsFromGame({ moves: rec.moves, analysis }));
      worst = summarize(rec.moves, analysis).worst.slice(0, 2);
    }
    this.mark(step.key, {
      gid: rec.id, passed: ev.passed ? 1 : 0, unverified: ev.unverified ? 1 : 0, worst, reason,
    });
    this.renderBar();

    const stage = stageById(step.stage);
    let text = ev.text;
    if (ev.unverified) text += ' Esta partida no cuenta como intento.';
    else if (r.status) {
      text += ` Llevás ${triesLine(r.status)}; ${needLine(r.status)}.`;
    }
    if (r.phaseDone && !r.stageDone) text += ' Esta parte está lista: sigue la otra.';
    const title = r.stageDone ? `¡Etapa ${stage.id} completa!` : ev.passed ? 'Objetivo cumplido' : ev.unverified ? 'Partida terminada' : 'Esta vez no';
    sheet(ev.passed ? 'won' : 'lost', title, text, [{
      label: 'Seguir',
      primary: true,
      run: () => (r.stageDone ? this.celebrate(stage) : this.next()),
    }]);
  }

  // ---------- stage complete ----------
  celebrate(stage) {
    const reduced = this.app.reducedQuery.matches;
    const pos = position(this.p);
    this.openSheet((box) => {
      box.append(el('p', { className: 'eyebrow', textContent: `Etapa ${stage.id}` }));
      box.append(el('h2', { id: 'ps-title', textContent: `${stage.title}: hecha` }));
      const cel = el('div', { className: `celebrate ${reduced ? 'static' : 'play'}`, ariaHidden: 'true' },
        ...[1, 2, 3].map((n) => el('span', { className: `cb c${n}` }, el('b', { textContent: String(n) }))));
      box.append(cel);
      const reveal = el('div', { className: `stage-reveal ${reduced ? 'static' : 'play'}` });
      if (pos.endless) {
        reveal.append(el('p', { textContent: 'Terminaste las nueve etapas.' }));
        reveal.append(el('p', { textContent: stageById(10).why }));
      } else {
        reveal.append(el('p', { className: 'eyebrow', textContent: `Sigue la etapa ${pos.stage.id}: ${pos.stage.title}` }));
        reveal.append(el('p', { textContent: pos.stage.why }));
      }
      box.append(reveal);
      const go = el('button', { type: 'button', className: 'primary', textContent: 'Seguir' });
      go.addEventListener('click', () => { this.closeSheet(); this.next(); });
      box.append(el('div', { className: 'actions' }, go));
    });
  }

  // ---------- review: retry the worst moves ----------
  runReview(step) {
    const p = this.p;
    const g = stepEntry(p, this.run.sid, 'game');
    const items = ((g && g.worst) || []).slice(0, step.count);
    let rec = null;
    if (g) rec = this.lastRecord && this.lastRecord.id === g.gid ? this.lastRecord : loadGames().find((x) => x.id === g.gid) || null;
    const doneN = [...doneKeys(p, this.run.sid)].filter((k) => /^review\d+$/.test(k)).length;
    if (!rec || !rec.analysis || doneN >= items.length) { this.done(step.key, { skipped: items.length ? 0 : 1 }); return; }
    this.retryItem(rec, items, doneN, 1);
  }

  retryItem(rec, items, k, attempt) {
    const app = this.app;
    const i = items[k];
    const m = rec.moves[i];
    const a = rec.analysis[i];
    const token = this.token;
    this.reset();
    this.token = token;
    this.retry = {
      rec, items, k, i, attempt, pending: null, peeked: false,
    };
    app.hintProvider = () => this.retryHint();
    app.startFixed({
      board: m.board,
      pairs: m.pairs,
      title: `Repaso ${k + 1} de ${items.length}`,
      goalText: `Jugada ${i + 1} de tu partida: ${a.headline}. Buscá una jugada mejor.`,
      incoming: 0,
      attempt,
    });
    app.onGameMenu = () => this.exit();
    $('#screen-game').dataset.sub = 'retry';
    app.setLive(false);
    app.hideChip();
    app.hooks.setCoach(hints(a).join(' ') || 'Mirá el tablero con calma y buscá una jugada que lo deje mejor.');
    this.renderBar();
  }

  retryHint() {
    const r = this.retry;
    if (!r) return { text: '' };
    const a = r.rec.analysis[r.i];
    if (!r.peeked) return { text: 'Probá vos primero. Si no la encontrás, jugá cualquiera y después tocá «Ver la mejor».' };
    const m = r.rec.moves[r.i];
    return { cells: placementCells(m.board, m.pairs[0], a.best.col, a.best.rot), text: `La mejor: poné ${a.bestText}.` };
  }

  async resolveRetry() {
    const r = this.retry;
    const app = this.app;
    if (!r || !r.pending) return;
    const pending = r.pending;
    const token = this.token;
    const res = await pending;
    if (token !== this.token || this.retry !== r) return;
    const a = r.rec.analysis[r.i];
    // Playing the move the review itself calls best always counts, even if a deeper search ranks another one higher.
    const isBest = !!r.last && samePlacement(r.rec.moves[r.i].pairs[0], r.last, a.best);
    const good = !res || isBest || res.grade === 'excelente' || res.grade === 'bien';
    const last = r.k >= r.items.length - 1;
    const sheet = app.lessons.sheet.bind(app.lessons);
    if (good) {
      sheet('won', res ? 'Mucho mejor' : 'Listo', res ? (isBest && res.grade !== 'excelente' && res.grade !== 'bien' ? 'Esa es la jugada que el repaso marcó como la mejor.' : res.headline) : 'No pude revisar esta jugada, pero seguimos.', [{
        label: last ? 'Terminar el repaso' : 'Siguiente jugada',
        primary: true,
        run: () => {
          this.mark(`review${r.k}`, { tries: r.attempt, peeked: r.peeked ? 1 : 0 });
          if (last) this.done('review');
          else this.retryItem(r.rec, r.items, r.k + 1, 1);
        },
      }]);
      return;
    }
    const again = () => {
      app.undo();
      app.inputLocked = false;
      app.hidePiece = false;
      r.pending = null;
      r.attempt++;
      $('#drill-attempt').textContent = `Intento ${r.attempt}`;
    };
    sheet('lost', 'Todavía se puede mejorar', `${res.headline}${hints(res)[0] ? `. ${hints(res)[0]}` : ''}`, [
      { label: 'Probá de nuevo', primary: true, run: () => { again(); app.hooks.setCoach(hints(a).join(' ') || 'Probá otra jugada.'); } },
      {
        label: 'Ver la mejor',
        run: () => {
          again();
          r.peeked = true;
          app.requestHint();
        },
      },
    ]);
  }

  // ---------- end of session ----------
  finishSession() {
    const p = this.p;
    const run = this.run;
    this.mark('end', { stage: run.stage });
    const summary = this.buildSummary(run);
    this.run = null;
    this.reset();
    this.setGuided(false);
    this.app.show('menu');
    this.showEnd(summary);
  }

  buildSummary(run) {
    const p = this.p;
    const g = stepEntry(p, run.sid, 'game');
    const lines = [];
    const list = metricsList(p);
    const idx = g ? list.findIndex((m) => m.id === g.gid) : -1;
    const cur = idx >= 0 ? list[idx] : null;
    const prev = idx >= 0 ? list[idx + 1] : null;
    if (cur && prev) {
      const better = [];
      if (lonePer30(cur) < lonePer30(prev) - 0.4) better.push(`Reventaste menos grupos sueltos: de ${NUM.format(Math.round(lonePer30(prev) * 10) / 10)} a ${NUM.format(Math.round(lonePer30(cur) * 10) / 10)} cada 30 piezas.`);
      if (cur.grade > prev.grade + 5) better.push(`Tus jugadas mejoraron: nota media de ${NUM.format(prev.grade / 100)} a ${NUM.format(cur.grade / 100)} (de 3).`);
      if (cur.chain > prev.chain) better.push(`Tu cadena más larga subió de x${prev.chain} a x${cur.chain}.`);
      if (cur.pot > prev.pot) better.push(`Llegaste a tener lista una cadena más grande: de x${prev.pot} a x${cur.pot}.`);
      if (better.length) lines.push(...better.map((t) => ({ kind: 'up', text: t })));
      else lines.push({ kind: '', text: 'Tus números quedaron parecidos a los de tu partida anterior: se mueven de a poco, y la práctica se acumula.' });
    } else if (cur) {
      lines.push({ kind: '', text: 'Esta es tu primera partida medida: desde acá comparo cada una con la anterior.' });
    }
    if (g && !g.unverified) {
      const stage = stageById(run.stage);
      const st = checkpointStatus(tries(p, run.stage, run.phase));
      const done = stage.phases.every((ph) => phaseDone(p, stage.id, ph.id));
      lines.push({
        kind: g.passed ? 'ok' : 'no',
        text: `${g.passed ? 'Cumpliste el objetivo' : 'Esta vez no cumpliste el objetivo'}. ${done ? `Etapa ${stage.id} completa.` : `Llevás ${triesLine(st)}; ${needLine(st)}.`}`,
      });
    }
    const rv = stepEntry(p, run.sid, 'review');
    if (rv && rv.skipped) lines.push({ kind: '', text: 'No hubo jugadas flojas para repasar en esta partida.' });
    const nextPlan = this.composeNow('next');
    const nextPos = position(p);
    const changed = nextPos.stage.id !== run.stage;
    lines.push({
      kind: 'next',
      text: `${changed ? `Sigue la etapa ${nextPos.stage.id}, ${nextPos.stage.title}. ` : 'Próxima sesión: '}${changed ? '' : lcFirst(previewText(nextPlan))}${changed ? nextPos.stage.why : ''}`,
    });
    return lines;
  }

  showEnd(lines) {
    this.openSheet((box) => {
      box.append(el('p', { className: 'eyebrow', textContent: 'Sesión terminada' }));
      box.append(el('h2', { id: 'ps-title', textContent: 'Qué pasó hoy' }));
      box.append(el('ul', { className: 'facts' }, ...lines.map((l) => el('li', { className: l.kind, textContent: l.text }))));
      const ok = el('button', { type: 'button', className: 'primary', textContent: 'Listo' });
      ok.addEventListener('click', () => { this.closeSheet(); this.renderHome(); });
      box.append(el('div', { className: 'actions' }, ok));
    }, { escape: () => { this.closeSheet(); this.renderHome(); } });
  }
}

export { STEP_LABEL, LESSONS };
