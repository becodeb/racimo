// "Tu camino": the guided home screen and the session runner.
//
// Home: the bunch (nine grapes, one per stage), the stage he is at, today's session and the extra games one tap away, and the
// rest in a sheet ("Más formas de practicar"). "Vos" holds his numbers. Runner: walks the steps of today's session (see path/session.js) and reuses the existing
// screens in a guided wrapper: lessons.guidedLesson / guidedWarmup, a normal game with a goal banner, and a
// one-position retry for the worst moves. Every step returns here, never to the free menu.
//
// All state is in the progress store (path bag), so the other device can resume (see path/sessions.js); this file
// keeps only transient UI state (which sheet is open, the game in progress).

import { tapReady, canRefreshHome } from './guards.js';
import { store } from '../progress/store.js';
import { saveGameRecord } from './games.js';
import { LESSONS, lessonById, cardView } from '../coach/lessons.js';
import { Renderer } from './renderer.js';
import { samePlacement } from '../ai/util.js';
import { FOCI, TONE } from '../coach/policy.js';
import { planFrames } from '../coach/replay.js';
import {
  alternativeFrame, isGood, scoreOf, compareScore, momentsOf, momentFrames, walk,
} from '../coach/howplayed.js';
import { pickFocus } from '../path/focus.js';
import { pendingFixes } from '../path/fixes.js';
import { keyMomentWanted, keyFound, keyTitle, KEY_ASK } from '../path/keymoment.js';
import { missedChance, recapEligible } from '../path/recap.js';
import { resultView, goalShort } from '../path/result.js';
import {
  focusIcon, loneRow, chainRow, pieceBar, grape,
} from './icons.js';
import { stageById, STAGES, RUNG_LABEL } from '../path/stages.js';
import {
  coachGameStep, timeAttackStep, rivalStep, rivalRungs, streakOf, previewSteps, previewStageOf, TIME_ATTACK_MS,
} from '../path/extra.js';
import { allowedAtStage } from '../path/concepts.js';
import { rivalCopy } from '../versus/rivals.js';
import { isTimed, supportAt } from '../path/speedrules.js';
import {
  position, phaseStatus, recordTry, recordMetrics, metricsList, weakPoint, series, freeModes, settle, migrateCurriculum,
  stageDone, ladderState,
} from '../path/progress.js';
import {
  compose, labelOf, progressOf, minutesOf, STEP_LABEL,
} from '../path/session.js';
import {
  openSession, markStep, doneKeys, activeSession, stepEntry, didSessionToday,
} from '../path/sessions.js';
import {
  evaluateGoal, metricsFromGame, lonePer30, countsAsTry,
} from '../path/goals.js';
import { FIND, buildSet } from '../coach/findchain.js';
import { ROUND } from '../coach/speeddrill.js';
import { TIME_KEY } from './speed.js';
import {
  TEST_TITLE, TEST_SUB, SPEED_PARTS, SPEED_PIECES, CHAIN_EACH, LOG as TEST_LOG, testOfDay, dayKey, seedOfDay, testGameStep, speedPart,
  splitChainSet, chainPart, ideaSet, resultEntry, previousResult, cardRows, logFields,
} from '../path/daily.js';
import { tlog } from '../telemetry/log.js';
import { encodeBoard } from '../telemetry/codec.js';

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

/**
 * The speed ladder as small rungs: [Sin reloj] [Lento] [Normal]. done = filled, now = the rung the next game is played
 * at (highlighted), locked = dashed. `playedId` rings the rung of the game just played (result sheet).
 */
export function ladderEl(rungs, { playedId = 0, small = false } = {}) {
  const ol = el('ol', { className: `ladder${small ? ' is-small' : ''}`, role: 'img' });
  const words = rungs.map((r) => `${r.label}: ${{ done: 'pasada', now: 'ahora', locked: 'falta' }[r.state]}`);
  ol.setAttribute('aria-label', `Velocidades. ${words.join(', ')}`);
  for (const r of rungs) {
    ol.append(el('li', {
      className: `rung is-${r.state} s-${r.speed}${r.id === playedId ? ' is-played' : ''}`,
      textContent: r.label,
    }));
  }
  return ol;
}

const lcFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const triesLine = (st) => {
  const n = st.last.length;
  return `${n} ${plural(n, 'intento', 'intentos')}, ${st.passes} ${plural(st.passes, 'aprobado', 'aprobados')}`;
};
/** "mejor acá" on the first bolita of the better placement, for the first frame of a replay. */
const bestTag = (plan) => (plan && plan.placed && plan.placed[0] ? [{ x: plan.placed[0].x, y: plan.placed[0].y, text: 'mejor acá', kind: 'best' }] : null);
const capFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** What the next session is about, in a few words. */
const nextLine = (plan) => {
  const game = plan.steps.find((s) => s.kind === 'game');
  const learn = plan.steps.some((s) => s.kind === 'lesson' && !s.remedy);
  return `${learn ? 'un paso nuevo y ' : ''}${learn ? 'una partida' : lcFirst(goalShort(game.goal))}.`;
};

export class PathUI {
  constructor(app) {
    this.app = app;
    this.run = null; // {sid, steps, stage, phase} while a session is open on this screen
    this.token = 0; // invalidates async work (analysis, retries) when the player leaves
    this.ctx = null; // the guided game in progress
    this.retry = null; // the position retry in progress
    this.lastRecord = null;
    this.stale = false;
    this.justPassed = 0; // the stage whose grape fills in the next time the home shows
    this.go = { main: () => this.follow(), second: () => this.startExtra('coach') }; // what the two big buttons do now
    this.bind();
  }

  bind() {
    $('#btn-main').addEventListener('click', () => this.go.main());
    $('#btn-second').addEventListener('click', () => this.go.second());
    $('#btn-rivals').addEventListener('click', () => this.openRivalLadder());
    $('#btn-more').addEventListener('click', () => this.openMore());
    $('#btn-you').addEventListener('click', () => { this.renderNumbers(); this.app.show('you'); });
    $('#you-back').addEventListener('click', () => this.app.show('menu'));
    const ev = this.app.events;
    ev.addEventListener('finish', () => { if (this.ctx && !this.ctx.ended) this.finishGame('done'); });
    ev.addEventListener('tick', () => this.updateGoal());
    ev.addEventListener('timeup', () => this.onTimeUp());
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
      fixes: pendingFixes(p),
    });
  }

  /** Remote progress: refresh the home when it is on screen; during a session wait until he comes back. */
  onRemote() {
    if (this.run) { this.stale = true; return; }
    if (canRefreshHome({ screen: this.app.screen, sheetOpen: !$('#ov-path').hidden, running: false })) this.renderHome();
    else this.stale = true;
    if (this.app.screen === 'you') this.renderNumbers();
  }

  renderHome() {
    migrateCurriculum(this.p); // one-time: progress of the first curriculum keeps counting (path/progress.js)
    if (this.run) return;
    this.stale = false;
    const pos = position(this.p);
    this.renderBunch(pos);
    this.renderStage(pos);
    this.renderActions(pos);
  }

  /** Nobody has finished a session here yet: the extra games wait, so the first screens offer one thing to do. */
  isNewcomer(pos) {
    return !pos.endless && pos.stage.id === 1 && !this.p.log('steps').some((s) => s.key === 'end');
  }

  /** The bunch: 4 + 3 + 2 grapes, one per stage. The one just passed fills in, once, when no sheet covers the home. */
  renderBunch(pos) {
    const p = this.p;
    const ol = $('#bunch');
    ol.innerHTML = '';
    const pop = this.justPassed && $('#ov-path').hidden ? this.justPassed : 0;
    for (const stage of STAGES) {
      const done = stageDone(p, stage);
      const now = !done && stage.id === pos.stage.id;
      const rungs = now ? ladderState(p, stage) : [];
      const frac = rungs.length ? rungs.filter((r) => r.state === 'done').length / rungs.length : 0;
      const li = el('li', { className: `grape is-${done ? 'done' : now ? 'now' : 'ahead'}${stage.id === pop ? ' is-new' : ''}` });
      li.append(grape(((stage.id - 1) % 5) + 1, String(stage.id), done ? 'done' : now ? 'now' : 'ahead', frac));
      // a stage that is still ahead is only a number: its title would name an idea before its lesson
      li.append(el('span', { className: 'sr', textContent: done ? `Etapa ${stage.id}, ${stage.title}: hecha` : now ? `Etapa ${stage.id}, ${stage.title}: estás acá` : `Etapa ${stage.id}` }));
      if (now) li.setAttribute('aria-current', 'step');
      if (stage.id === pop) li.addEventListener('animationend', () => { this.justPassed = 0; li.classList.remove('is-new'); }, { once: true });
      ol.append(li);
    }
  }

  /** The stage he is at: its name, the goal in one line, the speeds as rungs and, when some tries already count, what is missing. */
  renderStage(pos) {
    const p = this.p;
    $('#stage-now').hidden = this.needsWelcome();
    $('#home-tip').hidden = !this.needsWelcome();
    const stage = pos.endless ? stageById(10) : pos.stage;
    const plan = this.currentGame();
    const goal = plan ? plan.goalText : pos.phase.goalText;
    $('#stage-name').textContent = stage.title;
    const rungs = ladderState(p, stage);
    // the rungs under it already say the speed
    $('#stage-goal').textContent = rungs.length ? goal.replace(/ En velocidad \S+\.$/, '') : goal;
    $('#stage-ladder').replaceChildren(...(rungs.length ? [ladderEl(rungs)] : []));
    const st = phaseStatus(p, stage.id, pos.phase.id);
    const left = st.need - st.passes;
    $('#stage-left').textContent = st.passes > 0 && left > 0 ? `Ya te salió ${plural(st.passes, 'una vez', `${st.passes} veces`)}: ${plural(left, 'falta una', `faltan ${left}`)}.` : '';
  }

  /** The two big buttons: today's session first; once it is done, the coach game takes its place and the session steps back. */
  renderActions(pos) {
    const p = this.p;
    const now = Date.now();
    const active = activeSession(p, now);
    const newcomer = this.isNewcomer(pos);
    const played = !active && didSessionToday(p, now);
    const session = { title: played ? 'Otra sesión' : 'Sesión de hoy', sub: '', run: () => this.follow() };
    if (active) {
      const pr = progressOf({ steps: active.steps }, doneKeys(p, active.id));
      const next = active.steps[pr.next];
      session.title = 'Seguir la sesión';
      session.sub = next ? `Paso ${pr.done + 1} de ${active.steps.length}: ${lcFirst(labelOf(next))}` : 'Lista para cerrar';
    } else {
      const plan = this.composeNow('preview');
      if (this.needsWelcome()) session.title = 'Empezar';
      session.sub = `${plan.steps.length} ${plural(plan.steps.length, 'paso', 'pasos')}, unos ${minutesOf(plan)} minutos`;
    }
    const coach = { title: 'Jugar con el coach', sub: 'Sin reloj, con ayuda', run: () => this.startExtra('coach') };
    const [main, second] = played ? [coach, session] : [session, coach];
    if (played) session.sub = session.sub.replace(/^.*, /, ''); // the small button has room for the time only
    this.go = { main: main.run, second: second.run };
    const paint = (sel, title, sub) => $(sel).replaceChildren(el('b', { textContent: title }), el('span', { textContent: sub }));
    paint('#btn-main', main.title, main.sub);
    paint('#btn-second', second.title, second.sub);
    const streak = streakOf(p.log('rivalRuns'));
    paint('#btn-rivals', 'Contra la máquina', streak > 1 ? `Racha de ${streak}` : 'Una escalera de rivales');
    $('#go-two').hidden = newcomer;
    $('#btn-more').hidden = newcomer;
  }

  currentGame() {
    const plan = this.composeNow('preview');
    return plan.steps.find((s) => s.kind === 'game') || null;
  }

  renderNumbers() {
    const list = metricsList(this.p);
    const wrap = $('#spark-list');
    wrap.innerHTML = '';
    const weak = weakPoint(list, allowedAtStage(position(this.p).endless ? 10 : position(this.p).stage.id));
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

  /**
   * "Más formas de practicar": everything else, one row each. What the path has not opened yet is left out (naming it would
   * be noise), with one line saying that more opens. All of it is practice: none can pass or fail a rung.
   */
  openMore() {
    const p = this.p;
    const app = this.app;
    const pos = position(p);
    const f = freeModes(p, pos);
    const dondeBest = p.max('dondeBest');
    const timeBest = p.max('timeAttackBest');
    const lessons = app.lessons.progressText();
    const entries = [
      { title: 'Prueba de hoy', sub: this.testSub(pos), run: () => this.openTest() },
      { title: 'Encontrá la cadena', sub: 'Buscala en el tablero', open: pos.endless || pos.stage.id >= FIND.from, run: () => this.runFindChainExtra() },
      { title: '¿Dónde va?', sub: dondeBest ? `Mejor racha: ${dondeBest}` : 'Poné la pieza antes de que se acabe la barra', open: f.speed, run: () => app.speed.open() },
      { title: 'Contrarreloj', sub: timeBest ? `Récord: ${NUM.format(timeBest)}` : '2 minutos', run: () => this.startExtra('timeattack') },
      { title: 'Probar lo que viene', sub: 'La próxima etapa, sin que cuente', open: previewSteps({ position: pos }).length > 0, run: () => this.runPreview() },
      { title: 'Lecciones', sub: lessons || 'Tarjetas y ejercicios', run: () => app.lessons.openList() },
      { title: 'Práctica libre', sub: 'Solo, a la velocidad que elijas', open: f.practice, run: () => app.show('free') },
    ];
    const shown = entries.filter((e) => e.open !== false);
    const close = () => { this.closeSheet(); $('#btn-more').focus({ preventScroll: true }); };
    this.openSheet((box) => {
      box.classList.add('more-sheet');
      box.append(el('h2', { id: 'ps-title', textContent: 'Más formas de practicar' }));
      const list = el('ul', { className: 'more-list' });
      for (const e of shown) {
        const b = el('button', { type: 'button', className: 'more-item' }, el('b', { textContent: e.title }), el('span', { textContent: e.sub }));
        b.addEventListener('click', () => { this.closeSheet(); e.run(); });
        list.append(el('li', {}, b));
      }
      box.append(list);
      if (shown.length < entries.length) box.append(el('p', { className: 'hint', textContent: 'Se abren más a medida que avanzás por el camino.' }));
      const back = el('button', { type: 'button', className: 'ghost', textContent: 'Cerrar' });
      back.addEventListener('click', close);
      box.append(el('div', { className: 'actions' }, back));
    }, { escape: close });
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
    if (!on) { app.learnerStage = null; app.syncConceptCopy(); }
    $('#app').dataset.guided = on ? '1' : '0';
    if (!on) {
      $('#session-bar').hidden = true;
      $('#app').classList.remove('in-session');
    }
    this.app.syncMenuLabel();
  }

  renderBar() {
    const run = this.run;
    const ol = $('#sb-steps');
    ol.innerHTML = '';
    if (!run) return;
    const pr = progressOf({ steps: run.steps }, doneKeys(this.p, run.sid));
    pr.items.forEach((it, i) => {
      const li = el('li', { className: `sb-step${it.done ? ' is-done' : i === pr.next ? ' is-current' : ''}`, });
      li.append(el('span', { className: 'sr', textContent: `${labelOf(it.step)}${it.done ? ', hecho' : ''}` }));
      if (i === pr.next) li.setAttribute('aria-current', 'step');
      ol.append(li);
    });
    $('#sb-now').textContent = pr.items[pr.next] ? labelOf(pr.items[pr.next].step) : '';
    $('#session-bar').hidden = this.app.screen === 'menu';
    $('#app').classList.toggle('in-session', this.app.screen !== 'menu');
  }

  // ================= sheets (welcome, end of session, stage complete) =================

  openSheet(build, { escape = null } = {}) {
    const box = $('#path-sheet');
    if (this.sheetLog) this.closeSheetLog(); // a card replaced by the next one
    box.className = 'sheet path-sheet';
    box.innerHTML = '';
    build(box);
    $('#ov-path').hidden = false;
    this.escape = escape;
    const openedAt = Date.now();
    const sheet = { name: (box.querySelector('h2') || {}).textContent || '', at: openedAt, button: null };
    this.sheetLog = sheet;
    tlog('sheet_shown', { name: sheet.name, gid: this.app.meta.id });
    box.addEventListener('click', (e) => {
      if (!tapReady(openedAt, Date.now()) && e.target.closest('button')) { e.stopImmediatePropagation(); e.preventDefault(); return; }
      const b = e.target.closest('button');
      if (b) sheet.button = b.textContent;
    }, true);
    const first = box.querySelector('button.primary');
    if (!first) box.tabIndex = -1; // nothing to recommend: the dialog itself takes the focus, no item looks chosen
    (first || box).focus();
  }

  closeSheetLog() {
    const l = this.sheetLog;
    this.sheetLog = null;
    if (l) tlog('sheet_closed', { name: l.name, ms: Date.now() - l.at, button: l.button, gid: this.app.meta.id });
  }

  closeSheet() {
    if (!$('#ov-path').hidden) this.closeSheetLog();
    this.sheetLog = null;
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
        text: 'Las bolitas caen de a dos. Cuando juntás 4 del mismo color, explotan y lo de arriba cae.',
      },
      {
        title: 'Cómo vas a avanzar',
        facts: [
          'Tu camino es un racimo de 9 etapas y avanzás de a una.',
          'Cada día tenés una sesión corta: calentamiento, algo nuevo y una partida con objetivo.',
          'En cada etapa repetís lo mismo cada vez más rápido: sin reloj, lento y normal. Pasás cuando te sale.',
        ],
      },
      {
        title: 'Cómo se maneja',
        controls: true,
        text: 'Al principio la pieza espera hasta que la sueltes. Podés deshacer y pedir una pista cuando quieras.',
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
            el('span', { className: 'only-fine', textContent: 'Con el teclado: flechas a los costados para mover, flecha arriba para girar, flecha abajo para bajar rápido, Espacio para soltar, U para deshacer y H para pedir una pista.' }),
            el('span', { className: 'only-coarse', textContent: 'En el celular: deslizá de lado para mover, tocá en cualquier parte para girar y dale un golpe hacia abajo para soltar la pieza. Si seguís apretando, baja rápido.' })));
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
    tlog('session_start', {
      sid: a.id, stage: a.stage, rung: a.phase, steps: a.steps.map((x) => x.kind),
    });
    this.setGuided(true);
    this.next();
  }

  /** Back to the home keeping the session open (the player left on purpose). */
  exit() {
    if (this.run) tlog('session_exit', { sid: this.run.sid, stage: this.run.stage, step: this.stepNow ? this.stepNow.kind : null, screen: this.app.screen });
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
    app.speed.stop();
    app.findchain.stop();
    app.vs.deactivate();
    app.cancelAnim();
    app.showFrame(null);
    app.setHints(true);
    app.hold = false;
    app.setFocus(null);
    $('#key-card').hidden = true;
    $('#ov-drill').hidden = true;
    $('#ov-over').hidden = true;
    $('#goal-banner').hidden = true;
    $('#screen-game').dataset.sub = '';
    this.closeSheet();
  }

  mark(key, extra = {}) {
    tlog('session_step', { state: 'end', sid: this.run.sid, stage: this.run.stage, rung: this.run.phase, key, ...extra });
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
    if (pr.next < 0) { if (run.preview) this.endExtra(); else this.finishSession(); return; }
    const step = run.steps[pr.next];
    this.stepNow = step;
    tlog('session_step', {
      state: 'start', sid: run.sid, stage: run.stage, rung: run.phase, key: step.key, kind: step.kind, speed: step.speed || null, mode: step.mode || null, remedy: !!step.remedy,
    });
    ({
      warmup: () => this.runWarmup(step),
      lesson: () => this.runLesson(step),
      game: () => this.runGame(step),
      findchain: () => this.runFindChain(step),
      quick: () => this.runQuick(step),
      redo: () => this.runRedo(step),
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

  // ---------- speed drill "¿Dónde va?" ----------
  runQuick(step) {
    const app = this.app;
    app.learnerStage = this.run.stage;
    app.speed.run({
      count: step.count,
      stage: this.run.stage,
      onDone: (summary) => this.done(step.key, { score: summary.score, streak: summary.streak }),
      onExit: () => this.exit(),
    });
    this.renderBar();
  }

  // ---------- "Encontrá la cadena": read a ready chain, then fire it (untimed) ----------
  runFindChain(step) {
    this.app.learnerStage = this.run.stage;
    this.app.findchain.run({
      count: step.count,
      stage: this.run.stage,
      src: this.run.extra ? 'seguir' : 'session',
      onDone: (summary) => this.done(step.key, { n: summary.n }),
      onExit: () => this.exit(),
    });
    this.renderBar();
  }

  /** "Seguir jugando" > "Encontrá la cadena": a few positions on their own. Practice only. */
  runFindChainExtra() {
    const pos = position(this.p);
    const stageId = pos.endless ? 9 : pos.stage.id;
    this.token++;
    this.reset();
    this.run = {
      sid: `x${Date.now().toString(36)}`,
      steps: [{ key: 'findchain', kind: 'findchain', count: FIND.extraCount, stage: stageId }],
      stage: stageId, phase: pos.phase.id, extra: true, preview: true,
    };
    tlog('extra_start', { stage: stageId, rung: pos.phase.id, submode: 'findchain' });
    this.setGuided(true);
    this.next();
  }

  // ---------- "Para repasar": the positions he missed in his last timed games, untimed ----------
  runRedo(step) {
    this.app.learnerStage = this.run.stage;
    this.app.fixes.redo(step, { onDone: () => this.done(step.key, { n: step.ids.length }) });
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
  runGame(step0) {
    const step = { ...step0, focus: step0.focus || pickFocus({ stageId: step0.stage, metrics: metricsList(this.p) }) };
    const stage = stageById(step.stage);
    // One glanceable card: the picture of today's focus, the focus in one line and the goal in a few words.
    this.app.show('menu'); // neutral backdrop while the card is up; the bar stays hidden on the home
    $('#session-bar').hidden = false;
    $('#app').classList.add('in-session');
    this.openSheet((box) => {
      box.classList.add('focus-card');
      box.append(el('div', { className: 'fc-icon' }, focusIcon(step.focus, 76)));
      box.append(el('p', { className: 'eyebrow', textContent: 'Hoy mirá esto' }));
      box.append(el('h2', { id: 'ps-title', textContent: capFirst(FOCI[step.focus].line) }));
      box.append(el('p', { className: 'fc-goal', textContent: `Etapa ${stage.id} · ${goalShort(step.goal)}` }));
      const rungs = ladderState(this.p, stage);
      if (rungs.length) box.append(ladderEl(rungs));
      const rival = step.rival ? rivalCopy(step.rival, allowedAtStage(step.stage)) : null;
      if (rival) {
        box.append(el('p', { className: 'fc-rival' }, el('b', { textContent: `${rival.name}. ` }), rival.blurb));
      }
      const go = el('button', { type: 'button', className: 'primary', textContent: 'Empezar' });
      go.addEventListener('click', () => { this.closeSheet(); this.startGame(step); });
      box.append(el('div', { className: 'actions' }, go));
    });
    $('#ov-path').classList.add('solid');
    this.escape = null;
  }

  startGame(step) {
    const app = this.app;
    const stage = stageById(step.stage);
    app.learnerStage = step.stage;
    this.ctx = {
      step, ended: false, reason: null, token: this.token, keyDone: false, keyChecking: false, key: null,
    };
    if (step.mode === 'practice') {
      app.startGuided({
        speed: step.speed, colors: step.colors, coach: step.coach, title: stage.title, extra: !!step.extra, submode: step.submode || null, timeLimit: step.timeLimit || 0, seed: step.seed || 0, test: step.submode === 'test',
      });
    } else {
      app.vs.start({
        level: step.level, rival: step.rival, tempo: step.tempo, colors: step.colors, speed: step.speed,
      });
    }
    app.setFocus(step.focus);
    this.renderBar();
    this.updateGoal();
  }

  /**
   * The line under the header: [what counts, where he is], or null. Only a goal, a clock or a part of the test has one; the coach
   * game, a preview and a match have nothing to reach that is not already on screen (the rival's name is over its board).
   */
  goalLine(step) {
    const g = this.app.game;
    const placed = g ? g.pieces : 0;
    if (step.submode === 'timeattack') {
      const left = this.app.timeLeft === null ? TIME_ATTACK_MS : Math.max(0, this.app.timeLeft);
      const sec = Math.ceil(left / 1000);
      return ['Contrarreloj', `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`];
    }
    if (step.submode === 'test') return [`Prueba de hoy: ${lcFirst(RUNG_LABEL[step.speed])}`, `Pieza ${placed} de ${step.maxPieces}`];
    if (step.extra || step.mode !== 'practice') return null;
    if (step.goal.type === 'lonePopsAtMost') {
      const lone = g ? g.moveLog.filter((m) => m.chain === 1).length : 0;
      return [`Hasta ${step.goal.max} ${plural(step.goal.max, 'suelto', 'sueltos')}: llevás ${lone}`, `Pieza ${placed} de ${step.goal.pieces}`];
    }
    return [`Objetivo: ${lcFirst(goalShort(step.goal))}`, step.maxPieces ? `Pieza ${placed} de ${step.maxPieces}` : `Pieza ${placed}`];
  }

  updateGoal() {
    if (!this.ctx) return;
    const line = this.goalLine(this.ctx.step);
    $('#goal-banner').hidden = !line;
    if (!line) return;
    $('#gb-text').textContent = line[0];
    $('#gb-prog').textContent = line[1];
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
      const k = ctx.key;
      if (k && k.state === 'play' && detail.entry.index === k.index) {
        const e = detail.entry;
        k.found = keyFound({
          chain: e.chain,
          target: this.app.targetNow(),
          isBest: samePlacement(e.pair, { col: e.col, rot: e.rot }, k.best),
        });
        if (k.found) this.app.quietNext = e.index;
        else {
          // Not the move the coach found: the coach's own grading decides (a longer chain set up is as good).
          const g = this.app.game;
          k.mine = { col: e.col, rot: e.rot };
          k.pairs = [e.pair, g.sequence.pairAt(e.index + 1), g.sequence.pairAt(e.index + 2)];
          k.before = e.boardBefore;
          k.pending = this.app.ai.analyzeMove({
            board: e.boardBefore, pairs: k.pairs, col: e.col, rot: e.rot, index: e.index,
          }).catch(() => null);
        }
      }
      this.updateGoal();
      return;
    }
    const r = this.retry;
    if (r && !r.pending && this.app.mode === 'drill') {
      const e = detail.entry;
      this.app.inputLocked = true;
      r.last = { col: e.col, rot: e.rot };
      r.lastChain = e.chain;
      const m = r.rec.moves[r.i];
      r.pending = this.app.ai.analyzeMove({
        board: e.boardBefore, pairs: m.pairs, col: e.col, rot: e.rot,
      }).catch(() => null);
    }
  }

  onSettled() {
    const ctx = this.ctx;
    if (ctx && !ctx.ended && ctx.reason) { this.finishGame(ctx.reason); return; }
    if (ctx && !ctx.ended) {
      this.updateGoal();
      if (ctx.key && ctx.key.state === 'play' && ctx.key.found !== undefined) this.endKey();
      else this.checkKey();
    }
    if (this.retry && this.retry.pending) this.resolveRetry();
  }

  onGameOver(detail) {
    const ctx = this.ctx;
    if (!ctx || ctx.ended) return;
    this.finishGame(ctx.reason || (detail && detail.versus ? 'versus' : 'over'));
  }

  // ---------- momento clave: at most one per game, a pause on a real chance ----------
  /** After each placed piece: is there a chain of the learner's size to fire right now? Then pause and ask. */
  async checkKey() {
    const ctx = this.ctx;
    const app = this.app;
    if (!ctx || ctx.ended || ctx.keyDone || ctx.keyChecking || ctx.step.mode !== 'practice' || !app.live || app.mode !== 'practice' || ctx.step.submode === 'coach' || ctx.step.submode === 'test') return;
    if (!supportAt(app.game.speed).keyMomentPauses) return; // at speed nothing pauses the game, extra games included
    const g = app.game;
    const target = app.targetNow();
    const gate = (bestChain) => keyMomentWanted({
      pieces: g.pieces, bestChain, target, allowed: app.allowedNow(), done: ctx.keyDone, lastMoment: this.p.log('moments')[0] || null, lastGameId: (metricsList(this.p)[0] || {}).id || null,
    });
    if (!gate(Infinity)) return; // too early, or he skipped the last one: no analysis needed
    ctx.keyChecking = true;
    const token = this.token;
    const at = g.pieceIndex;
    const pairs = [g.pair, ...g.nextPairs(2)];
    let r = null;
    try { r = await app.ai.hint({ board: g.board.slice(), pairs }); } catch { r = null; }
    ctx.keyChecking = false;
    if (!r || token !== this.token || this.ctx !== ctx || ctx.ended || g !== app.game || g.pieceIndex !== at || app.anim || app.frame || app.paused) return;
    if (!gate(r.best.chain)) return;
    this.showKey({
      chain: r.best.chain, best: { col: r.best.col, rot: r.best.rot }, plan: r.plan, bestText: r.best.text, index: at,
    });
  }

  showKey(k) {
    const ctx = this.ctx;
    const app = this.app;
    ctx.keyDone = true;
    ctx.key = { ...k, state: 'ask' };
    const askedAt = performance.now();
    tlog('key_moment', {
      state: 'offered', gid: app.meta.id, i: k.index, chain: k.chain, best: k.best, speed: app.game.speed,
    });
    app.hold = true;
    app.clearHint();
    app.hideChip();
    app.hideHintNote();
    app.say('');
    $('#kc-title').textContent = keyTitle(k.chain);
    $('#kc-ask').textContent = KEY_ASK;
    $('#key-card').hidden = false;
    $('#kc-go').focus();
    const reduced = app.reducedQuery.matches;
    $('#key-card').classList.toggle('still', reduced);
    const gid = app.meta.id;
    const decide = (skipped) => {
      $('#key-card').hidden = true;
      app.hold = false;
      this.p.upsert('moments', { id: gid, skipped: skipped ? 1 : 0, chain: k.chain });
      tlog('key_moment', { state: skipped ? 'skipped' : 'accepted', gid, i: k.index, ms: Math.round(performance.now() - askedAt) });
      if (skipped) ctx.key = null;
      else { ctx.key.state = 'play'; ctx.key.playAt = performance.now(); }
      app.requestRender();
    };
    $('#kc-go').onclick = () => decide(false);
    $('#kc-skip').onclick = () => decide(true);
  }

  /** He moved after "La busco": celebrate when he found it, otherwise step through the right move. */
  async endKey() {
    const ctx = this.ctx;
    const app = this.app;
    const k = ctx.key;
    ctx.key = null;
    let alt = false;
    if (!k.found && k.pending) {
      const res = await k.pending;
      if (res && isGood(res.grade)) { k.found = true; alt = true; }
    }
    ctx.keyOutcome = k.found ? 'found' : 'missed';
    tlog('key_moment', {
      state: 'result', gid: app.meta.id, i: k.index, found: !!k.found, alt, ms: Math.round(performance.now() - (k.playAt || performance.now())),
    });
    if (alt) {
      this.alsoSheet({
        board: k.before, pairs: k.pairs, mine: k.mine, best: k.best, onDone: () => {},
      });
      return;
    }
    if (k.found) {
      if (k.chain >= 2 && app.coachHist) app.coachHist = { ...app.coachHist, firstSaid: true }; // the chain he found is his: no "primera" later
      app.showChip({ grade: TONE.praise, headline: `¡La encontraste! Cadena de ${k.chain}.` });
      const sc = $('#screen-game');
      if (!app.reducedQuery.matches) {
        sc.classList.add('key-win');
        setTimeout(() => sc.classList.remove('key-win'), 900);
      }
      return;
    }
    if (!k.plan) return;
    const frames = planFrames(k.plan);
    frames[0] = { ...frames[0], caption: 'Mirá cómo explotaba.', tags: bestTag(k.plan) };
    app.replay.open(frames, { src: 'key' });
  }

  /** "También vale": his move is as good as the coach's. The other one can be looked at, ghosted, and put away. */
  alsoSheet({
    board, pairs, mine, best, onDone,
  }) {
    const app = this.app;
    const show = () => app.lessons.sheet('won', 'También vale', '', [
      { label: 'Seguir', primary: true, run: onDone },
      {
        label: 'Ver la otra',
        run: () => app.replay.open([alternativeFrame({
          board, pairs, mine, best,
        })], { src: 'also', onClose: show }),
      },
    ]);
    show();
  }

  // ---------- result sheet ----------
  async finishGame(reason) {
    const ctx = this.ctx;
    const app = this.app;
    if (!ctx || ctx.ended) return;
    ctx.ended = true;
    const { step } = ctx;
    const token = this.token;
    app.inputLocked = true;
    app.hold = false;
    $('#key-card').hidden = true;
    app.hideChip();
    const g = app.game;
    const rec = app.makeRecord();
    if (step.mode === 'practice') app.persistGame();
    const won = step.mode === 'versus' ? app.vs.match.winner === 'you' : false;
    const sheet = app.lessons.sheet.bind(app.lessons);
    sheet('won', 'Mirando tu partida…', '', []);
    let analysis = null;
    if (rec.moves.length) {
      try {
        const payload = { moves: rec.moves.map((m) => ({ board: m.board, pairs: m.pairs, col: m.col, rot: m.rot })) };
        const out = await app.ai.analyzeGame(payload, (d, t) => {
          if (token === this.token) $('#od-text').textContent = `${Math.min(d + 1, t)} de ${t}`;
        });
        if (!out.cancelled) analysis = out.results.map((r) => { const { top, ms, ...rest } = r; return rest; });
      } catch { analysis = null; }
    }
    if (token !== this.token || !this.run) return;
    rec.analysis = analysis;
    this.lastRecord = rec;
    if (analysis && step.mode === 'practice') saveGameRecord(rec);
    if (step.submode === 'test') { this.testGameDone({ step, rec, analysis, g, reason }); return; }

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
    // An extra game is practice: it is never a checkpoint try, so it can neither pass nor fail a rung.
    let ev = step.extra ? { passed: false, unverified: true } : evaluateGoal(step.goal, result);
    // Many hints turn a checkpoint game into practice: it is not a try (and not a metric, which would flatter him).
    const practice = step.mode === 'practice' && !countsAsTry(app.hintedPieces ? app.hintedPieces.size : 0);
    if (practice) ev = { ...ev, passed: false, unverified: true };
    const p = this.p;
    const before = metricsList(p);
    const prev = before[0] || null;
    const prevBestChain = before.reduce((m, x) => Math.max(m, x.chain || 0), 0);
    let r = { phaseDone: false, stageDone: false, status: null };
    if (!ev.unverified) r = recordTry(p, { stageId: step.stage, phaseId: step.phase, passed: ev.passed });
    let cur = null;
    if (analysis && !practice) {
      cur = metricsFromGame({ moves: rec.moves, analysis });
      recordMetrics(p, rec.id, step.stage, cur);
    }
    tlog('game_end', {
      gid: app.meta.id,
      reason,
      stage: step.stage,
      rung: step.phase,
      mode: step.mode,
      speed: g.speed,
      goal: step.goal.type,
      extra: !!step.extra,
      submode: step.submode || null,
      passed: !!ev.passed,
      practice,
      unverified: !!ev.unverified,
      pieces: g.pieces,
      best: g.maxChain,
      score: g.score,
      lone: rec.moves.filter((m) => m.chain === 1).length,
      hints: app.hintedPieces ? app.hintedPieces.size : 0,
      won,
      key: ctx.keyOutcome || null,
      board: encodeBoard(g.board),
    });
    if (!step.extra) {
      this.mark(step.key, {
        gid: rec.id, passed: ev.passed ? 1 : 0, unverified: ev.unverified ? 1 : 0, reason,
      });
    }
    this.renderBar();

    const stage = stageById(step.stage);
    const view = resultView({
      goal: step.goal,
      passed: ev.passed,
      unverified: ev.unverified,
      stageDone: r.stageDone,
      stageId: stage.id,
      moves: rec.moves,
      goalPieces: step.goal.pieces || step.maxPieces || 0,
      status: r.status,
      practice,
      announced: !!(app.coachHist && app.coachHist.firstSaid),
      won,
      allowed: allowedAtStage(step.stage),
      focus: step.focus,
      cur,
      prev,
      prevBestChain,
      ladder: step.extra ? [] : ladderState(p, stage),
      playedId: step.phase,
      phaseDone: r.phaseDone,
    });
    if (r.stageDone) this.justPassed = stage.id;
    if (!view.line && r.phaseDone && !r.stageDone) view.line = 'Parte lista: sigue la otra.';
    // After a loss against a rival: one short tip on how to beat that style.
    if (step.rival && step.mode === 'versus' && !won) {
      const tip = rivalCopy(step.rival, allowedAtStage(step.stage)).tip;
      if (tip) view.line = tip;
    }

    // A recap only when the game had a clearly missed chance and none was shown in the last two sessions.
    // At speed the key moment never paused the game: the chance he missed is offered here instead, every time.
    const missed = analysis && !r.stageDone ? missedChance(rec.moves, analysis, app.targetNow(), allowedAtStage(step.stage)) : null;
    const timed = isTimed(step.speed) && step.mode === 'practice';
    const prevSids = p.log('sessions').filter((x) => x.id !== this.run.sid).slice(0, 2).map((x) => x.id);
    const recap = step.extra ? null : timed
      ? (missed && missed.kind === 'chain' ? missed : null)
      : (recapEligible({ missed, recaps: p.log('recaps'), recentSids: prevSids }) ? missed : null);

    // "Cómo jugué": at speed the coach stayed quiet, so the game ends with a score and up to 3 key moments to look at.
    let hp = null;
    if (analysis && analysis.length && step.mode === 'practice' && (isTimed(step.speed) || step.extra)) {
      const score = scoreOf(analysis);
      const rung = `${step.preview ? 'p' : ''}${step.stage}.${step.phase}`; // a preview never compares with the real rung
      const before = p.log('played').filter((e) => e.rung === rung && e.id !== rec.id).sort((a, b) => b.t - a.t)[0] || null;
      p.upsert('played', {
        id: rec.id, rung, speed: step.speed, good: score.good, total: score.total, extra: step.extra ? 1 : 0,
      });
      hp = {
        rec, analysis, score, before, cmp: compareScore(before, score), moments: momentsOf(rec.moves, analysis), viewed: 0, extra: !!step.extra, gid: rec.id,
      };
    }

    $('#ov-drill').hidden = true;
    if (missed) tlog('recap', { state: recap ? 'offered' : 'not_offered', gid: rec.id, kind: missed.kind, i: missed.index, timed });
    let again = null;
    if (step.extra && step.preview) {
      view.next = 'Listo'; // a look at the next stage: one game, then back home
    } else if (step.extra) {
      // Between extra games: one tap for the same kind again, or back home, where the others are one tap away.
      again = this.extraResult(step, view, { won, rec, g });
      view.next = again.label;
      view.extraButtons = [
        ...(step.submode === 'rival' ? [{ label: 'Elegir rival', run: () => { this.endExtra(); this.openRivalLadder(); } }] : []),
        { label: 'Volver al inicio', quiet: true, run: () => this.endExtra() },
      ];
    }
    const onNext = () => {
      if (step.preview) this.endExtra();
      else if (step.extra) again.run();
      else if (recap) this.runRecap(rec, recap, { keyMoment: timed });
      else if (r.stageDone) this.celebrate(stage);
      else this.next();
    };
    const showResult = () => {
      if (view.outcome === 'win' || view.outcome === 'won') app.sfx.win();
      else if (view.outcome === 'retry' || reason === 'over') app.sfx.lose();
      this.showResult(view, onNext, hp);
    };
    // After a timed game "Cómo jugué" opens by itself with his weakest moves of the stage's idea (one tap skips it).
    const offered = hp && timed && step.submode !== 'timeattack' && this.app.fixes.offer({
      rec, analysis, step, gid: rec.id,
    }, showResult);
    if (!offered) showResult();
  }

  /** The visual result: outcome word, 2-3 tiles, the checkpoint dots, at most one sentence, one button. */
  showResult(view, onNext, hp = null) {
    const reduced = this.app.reducedQuery.matches;
    this.openSheet((box) => {
      box.classList.add('result-sheet');
      const good = view.outcome === 'win' || view.outcome === 'won';
      box.append(el('h2', { id: 'ps-title', className: `rs-word is-${view.outcome} ${good && !reduced ? 'play' : ''}`, textContent: view.word }));
      // no chain and none asked for: there is nothing to show
      const shown = view.tiles.filter((t) => t.id !== 'chain' || t.chain || t.target);
      const tiles = el('div', { className: `rs-tiles n${shown.length} ${reduced ? 'still' : 'play'}` });
      for (const t of shown) {
        const big = t.id === 'chain' && !t.chain ? '0' : t.big;
        const art = el('div', { className: 'rs-art', ariaHidden: 'true' });
        if (t.id === 'lone') art.append(loneRow(t.dots));
        else if (t.id === 'chain') art.append(chainRow(t.chain, t.target));
        else art.append(pieceBar(t.frac));
        const tile = el('div', { className: `rs-tile t-${t.id}${t.ok === false && big !== '0' ? ' is-off' : ''}` }, art,
          el('b', { className: 'rs-big', textContent: big }),
          el('span', { className: 'rs-label', textContent: t.label }));
        tile.setAttribute('role', 'img');
        tile.setAttribute('aria-label', `${big} ${t.label}`);
        tiles.append(tile);
      }
      box.append(tiles);
      if (view.ladder && view.ladder.length) box.append(ladderEl(view.ladder, { playedId: view.playedId, small: true }));
      if (view.dots) {
        const row = el('div', { className: 'rs-dots', role: 'img' });
        row.setAttribute('aria-label', `${view.dotsLabel}: ${view.dots.map((d) => ({ pass: 'aprobado', fail: 'no aprobado', pending: 'pendiente' }[d])).join(', ')}`);
        const newest = view.dots.filter((d) => d !== 'pending').length - 1;
        view.dots.forEach((d, i) => row.append(el('i', { className: `d-${d}${i === newest ? ' is-new' : ''}` })));
        row.append(el('span', { className: 'rs-dots-label', textContent: view.dotsLabel }));
        box.append(row);
      }
      if (hp) box.append(this.scoreEl(hp));
      if (view.line) box.append(el('p', { className: 'rs-line', textContent: view.line }));
      const ok = el('button', { type: 'button', className: 'primary', textContent: view.next || 'Seguir' });
      ok.addEventListener('click', () => { this.logHow(hp); this.closeSheet(); onNext(); });
      const actions = el('div', { className: 'actions' }, ok);
      if (hp && hp.moments.length) {
        const how = el('button', { type: 'button', textContent: 'Cómo jugué' });
        how.addEventListener('click', () => this.openHow(hp, view, onNext));
        actions.append(how);
      }
      for (const b of view.extraButtons || []) {
        const x = el('button', { type: 'button', className: b.quiet ? 'ghost' : '', textContent: b.label });
        x.addEventListener('click', () => { this.logHow(hp); this.closeSheet(); b.run(); });
        actions.append(x);
      }
      box.append(actions);
    });
    $('#path-sheet').classList.add('rs');
  }

  /** The "Cómo jugué" score: good moves out of all (a bar), and an arrow against the last timed game of this rung. */
  scoreEl(hp) {
    const { good, total } = hp.score;
    const bar = el('div', { className: 'rs-how', role: 'img' });
    const says = `${good} de ${total} ${plural(total, 'jugada buena', 'jugadas buenas')}`;
    bar.setAttribute('aria-label', says);
    const track = el('div', { className: 'rs-how-bar', ariaHidden: 'true' });
    const fill = el('i', {});
    fill.style.width = `${Math.round((100 * good) / Math.max(1, total))}%`;
    track.append(fill);
    const label = el('div', { className: 'rs-how-label' }, el('b', { textContent: says }));
    if (hp.cmp) {
      const arrow = { up: '↑', down: '↓', same: '=' }[hp.cmp.dir];
      label.append(el('span', { className: `rs-how-cmp is-${hp.cmp.dir}`, textContent: `${arrow} antes, ${hp.before.good} de ${hp.before.total}` }));
    }
    bar.append(track, label);
    return bar;
  }

  logHow(hp) {
    if (!hp || hp.logged) return;
    hp.logged = true;
    tlog('how_i_played', {
      gid: hp.gid, good: hp.score.good, total: hp.score.total, dir: hp.cmp ? hp.cmp.dir : null, delta: hp.cmp ? hp.cmp.delta : null, moments: hp.moments.length, viewed: hp.viewed, extra: hp.extra,
    });
  }

  /** Up to 3 key moments: the board as it was, his piece and "mejor acá" ghosted, then the numbered steps of the better move. */
  async openHow(hp, view, onNext) {
    const app = this.app;
    const token = this.token;
    const items = [];
    for (const mo of hp.moments) {
      const m = hp.rec.moves[mo.index];
      const best = hp.analysis[mo.index].best;
      let plan = null;
      try { plan = (await app.ai.hint({ board: m.board, pairs: m.pairs })).plan; } catch { plan = null; }
      items.push(momentFrames({
        board: m.board, pairs: m.pairs, col: m.col, rot: m.rot,
      }, best, plan, ''));
    }
    if (token !== this.token || this.run === null) return;
    const starts = [];
    let n = 0;
    for (const f of items) { starts.push(n); n += f.length; }
    this.closeSheet();
    app.replay.open(walk(items), {
      src: 'how',
      onClose: () => {
        const seen = app.replay.lastSeen || 1;
        hp.viewed = Math.max(hp.viewed, starts.filter((st) => st < seen).length);
        if (token === this.token && this.run) this.showResult(view, onNext, hp);
      },
    });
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

  // ---------- recap "La que se te escapó": one position, one piece ----------
  /** Old stored plans may still carry a review step: it is now only the occasional recap, decided after the game. */
  runReview(step) {
    this.done(step.key, { skipped: 1 });
  }

  runRecap(rec, missed, { keyMoment = false } = {}) {
    const app = this.app;
    const { index: i } = missed;
    const m = rec.moves[i];
    const token = this.token;
    tlog('recap', { state: 'opened', gid: rec.id, kind: missed.kind, i, timed: keyMoment });
    this.recapAt = performance.now();
    this.p.upsert('recaps', {
      id: this.run.sid, sid: this.run.sid, gid: rec.id, kind: missed.kind,
    });
    this.reset();
    this.token = token;
    this.retry = {
      rec, i, pending: null, recap: missed, last: null, lastChain: 0,
    };
    app.hintProvider = () => ({ text: 'Probá vos primero.' });
    const title = keyMoment ? 'Momento clave' : 'La que se te escapó';
    app.startFixed({
      board: m.board, pairs: m.pairs, title, goalText: title, incoming: 0, attempt: 1,
    });
    $('#drill-attempt').textContent = '';
    app.onGameMenu = () => this.exit();
    $('#screen-game').dataset.sub = 'retry';
    app.setLive(false);
    app.hideChip();
    app.hintOff = true; // he looks for it himself first
    app.undoOff = true;
    app.syncTools();
    app.hooks.setCoach(missed.kind === 'chain' ? 'Acá había una cadena. ¿La ves?' : '¿Qué harías acá?');
    this.renderBar();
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
    const m = r.rec.moves[r.i];
    // Playing the move the analysis calls best always counts, even if a deeper search ranks another one higher.
    const isBest = !!r.last && samePlacement(m.pairs[0], r.last, a.best);
    const fired = r.recap.kind === 'chain' && r.lastChain >= Math.max(2, Math.min(app.targetNow(), a.bestChain || 2));
    const good = !res || isBest || fired || res.grade === 'excelente' || res.grade === 'bien';
    tlog('recap', {
      state: 'answered', gid: r.rec.id, i: r.i, good, best: isBest, grade: res ? res.grade : null, col: r.last ? r.last.col : null, rot: r.last ? r.last.rot : null, ms: Math.round(performance.now() - (this.recapAt || performance.now())),
    });
    const sheet = app.lessons.sheet.bind(app.lessons);
    const after = () => this.next();
    if (good && !isBest && res) {
      this.alsoSheet({
        board: m.board, pairs: m.pairs, mine: r.last, best: a.best, onDone: after,
      });
      return;
    }
    if (good) {
      sheet('won', '¡Esa era!', '', [{ label: 'Seguir', primary: true, run: after }]);
      return;
    }
    // Not it: step through the right move, then on.
    let plan = null;
    try { plan = (await app.ai.hint({ board: m.board, pairs: m.pairs })).plan; } catch { plan = null; }
    if (token !== this.token || this.retry !== r) return;
    if (!plan) {
      sheet('lost', 'Esta era', '', [{ label: 'Seguir', primary: true, run: after }]);
      return;
    }
    const frames = planFrames(plan);
    frames[0] = { ...frames[0], caption: 'Mirá cómo salía.', tags: bestTag(plan) };
    app.replay.open(frames, { onClose: after, src: 'recap' });
  }

  // ---------- extra games: keep playing after the day's session ----------
  // ---------- "Prueba de hoy": one short test a day (path/daily.js); practice, it never counts toward a rung ----------
  /** The date the test rotates by (a seam for the tests and the browser harness). */
  today() { return new Date(); }

  /** The line under "Prueba de hoy": what today's test is, and that it was taken already. */
  testSub(pos) {
    const date = this.today();
    const kind = testOfDay(date, pos.endless ? 9 : pos.stage.id);
    const done = this.p.log(TEST_LOG).some((e) => e.test === kind && e.day === dayKey(date));
    return `${TEST_TITLE[kind]}${done ? ' · hecha hoy' : ''}`;
  }

  openTest() {
    const pos = position(this.p);
    const date = this.today();
    const stage = pos.endless ? 9 : pos.stage.id;
    const kind = testOfDay(date, stage);
    this.token++;
    this.reset();
    this.run = {
      sid: `x${Date.now().toString(36)}`, steps: [], stage, phase: pos.phase.id, extra: true, test: true,
    };
    this.testRun = {
      id: this.p.newId(), kind, day: dayKey(date), stage, seed: seedOfDay(date), parts: {}, pos, chains: allowedAtStage(stage).has('chain'),
    };
    tlog('test_start', {
      test: kind, day: this.testRun.day, stage, id: this.testRun.id,
    });
    this.setGuided(true);
    $('#session-bar').hidden = true;
    if (kind === 'speed') this.speedTest(0);
    else if (kind === 'chain') this.chainTest();
    else this.ideaTest();
  }

  /** A small card between the parts: which part comes and one button. */
  testIntro({ eyebrow, title, line = '' }, go) {
    this.reset();
    this.app.show('menu');
    $('#session-bar').hidden = true;
    this.openSheet((box) => {
      box.classList.add('choice-sheet');
      box.append(el('p', { className: 'eyebrow', textContent: eyebrow }));
      box.append(el('h2', { id: 'ps-title', textContent: title }));
      if (line) box.append(el('p', { className: 'rs-line', textContent: line }));
      const ok = el('button', { type: 'button', className: 'primary', textContent: 'Empezar' });
      ok.addEventListener('click', () => { this.closeSheet(); go(); });
      const back = el('button', { type: 'button', className: 'ghost', textContent: 'Salir' });
      back.addEventListener('click', () => { this.closeSheet(); this.endExtra(); });
      box.append(el('div', { className: 'actions' }, ok, back));
    }, { escape: () => { this.closeSheet(); this.endExtra(); } });
    $('#ov-path').classList.add('solid');
  }

  testPart(part, numbers) {
    const t = this.testRun;
    tlog('test_part', {
      test: t.kind, day: t.day, id: t.id, stage: t.stage, part, ...numbers,
    });
  }

  // a. the same seeded start at Sin reloj, Lento and Normal
  speedTest(i) {
    const t = this.testRun;
    if (i >= SPEED_PARTS.length) { this.testFinish(); return; }
    const speed = SPEED_PARTS[i];
    this.testIntro({
      eyebrow: `Prueba de hoy · ${i + 1} de ${SPEED_PARTS.length}`,
      title: RUNG_LABEL[speed],
      line: i === 0 ? `${SPEED_PIECES} piezas, sin ayuda` : 'La misma partida',
    }, () => {
      const step = testGameStep({
        position: t.pos, speed, seed: t.seed, title: stageById(t.pos.endless ? 10 : t.pos.stage.id).title,
      });
      t.i = i;
      this.stepNow = step;
      this.startGame(step);
      $('#session-bar').hidden = true;
    });
  }

  /** A game of the speed test ended (called from finishGame with its analysis): keep its numbers and go on. */
  testGameDone({
    step, rec, analysis, g, reason,
  }) {
    const t = this.testRun;
    const part = speedPart(rec.moves, analysis);
    t.parts[step.speed] = part;
    tlog('game_end', {
      gid: this.app.meta.id, reason, stage: step.stage, rung: step.phase, mode: step.mode, speed: g.speed, goal: step.goal.type, extra: true, submode: 'test', passed: false, practice: true, unverified: true, pieces: g.pieces, best: g.maxChain, score: g.score, lone: rec.moves.filter((m) => m.chain === 1).length, hints: 0, won: false, key: null, board: encodeBoard(g.board),
    });
    this.testPart(step.speed, {
      good: part.good, total: part.total, missed: part.missed, gid: rec.id,
    });
    $('#ov-drill').hidden = true;
    this.closeSheet();
    this.speedTest(t.i + 1);
  }

  // b. "Encontrá la cadena": four positions untimed, four others against a time bar
  chainTest() {
    const t = this.testRun;
    const set = buildSet({
      stage: t.stage, count: CHAIN_EACH * 2, seed: t.seed, recent: [],
    });
    const { untimed, timed } = splitChainSet(set);
    const ms = Math.max(ROUND.msMin, Math.min(ROUND.msMax, Number(this.p.field(TIME_KEY, ROUND.msStart)) || ROUND.msStart));
    this.app.learnerStage = t.stage;
    const part = (name, positions, opts, next) => this.app.findchain.run({
      positions, stage: t.stage, src: 'test', test: opts, onExit: () => this.exit(), onDone: (sum) => {
        t.parts[name] = chainPart(sum.results);
        this.testPart(name, { good: t.parts[name].good, n: t.parts[name].n, ms: t.parts[name].ms });
        next();
      },
    });
    this.testIntro({ eyebrow: 'Prueba de hoy · 1 de 2', title: 'Sin reloj', line: 'Encontrá la cadena' }, () => {
      part('untimed', untimed, { timed: false }, () => {
        this.testIntro({ eyebrow: 'Prueba de hoy · 2 de 2', title: 'Con reloj', line: 'Mirá la barra' }, () => {
          part('timed', timed, { timed: true, ms }, () => this.testFinish());
        });
      });
    });
  }

  // c. six positions of the idea of his stage, untimed, no hints
  ideaTest() {
    const t = this.testRun;
    const positions = ideaSet({ stage: t.stage, seed: t.seed });
    this.app.learnerStage = t.stage;
    this.testIntro({ eyebrow: 'Prueba de hoy', title: TEST_TITLE.idea, line: `${positions.length} posiciones, sin reloj` }, () => {
      this.app.speed.run({
        positions, count: positions.length, stage: t.stage, untimed: true, test: true, onExit: () => this.exit(), onDone: (sum) => {
          t.parts.idea = { good: sum.score, n: sum.of };
          this.testPart('idea', t.parts.idea);
          this.testFinish();
        },
      });
    });
  }

  /** The card of the result: the numbers of each part, and his previous result of the same test under them. */
  testFinish() {
    const t = this.testRun;
    const entry = resultEntry({
      id: t.id, test: t.kind, day: t.day, stage: t.stage, parts: t.parts,
    });
    const prev = previousResult(this.p.log(TEST_LOG), t.kind, t.id);
    this.p.upsert(TEST_LOG, entry);
    tlog('test_result', {
      test: t.kind, day: t.day, id: t.id, stage: t.stage, ...logFields(entry), prev: prev ? prev.day : null,
    });
    this.reset();
    this.app.show('menu');
    $('#session-bar').hidden = true;
    this.showTestCard(entry, prev, t.chains);
  }

  showTestCard(entry, prev, chains = true) {
    this.openSheet((box) => {
      box.classList.add('result-sheet', 'test-sheet');
      box.append(el('p', { className: 'eyebrow', textContent: 'Prueba de hoy' }));
      box.append(el('h2', { id: 'ps-title', textContent: TEST_TITLE[entry.test] }));
      const list = el('div', { className: 'tp-rows' });
      for (const r of cardRows(entry, prev, { chains })) {
        list.append(el('div', { className: 'tp-row' },
          el('span', { className: 'tp-label', textContent: r.label }),
          el('b', { className: 'tp-now', textContent: r.now || '-' }),
          r.detail ? el('span', { className: 'tp-detail', textContent: r.detail }) : null,
          r.before ? el('span', { className: 'tp-before', textContent: `antes: ${r.before}` }) : null));
      }
      box.append(list);
      const ok = el('button', { type: 'button', className: 'primary', textContent: 'Listo' });
      ok.addEventListener('click', () => { this.closeSheet(); this.endExtra(); });
      box.append(el('div', { className: 'actions' }, ok));
    }, { escape: () => { this.closeSheet(); this.endExtra(); } });
    $('#path-sheet').classList.add('rs');
  }

  /** "Contra la máquina": the next rival, big, with the one button; the ones he has beaten to play again; how many are left. */
  openRivalLadder() {
    const p = this.p;
    const rungs = rivalRungs(p.setIds('rivalsBeaten'));
    const streak = streakOf(p.log('rivalRuns'));
    const allowed = this.app.allowedNow();
    const home = () => { this.closeSheet(); this.renderHome(); };
    const TEMPO = { turns: 'por turnos', realtime: 'en tiempo real' };
    const play = (r) => () => { this.closeSheet(); this.startExtra('rival', { rungId: r.id }); };
    const next = rungs.find((r) => r.state === 'open');
    const locked = rungs.filter((r) => r.state === 'locked').length;
    this.openSheet((box) => {
      box.classList.add('choice-sheet', 'ladder-sheet');
      box.append(el('h2', { id: 'ps-title', textContent: 'Contra la máquina' }));
      if (streak) box.append(el('p', { className: 'rs-line', textContent: `Racha: ${streak} ${plural(streak, 'ganada seguida', 'ganadas seguidas')}` }));
      if (next) {
        const info = next.rival ? rivalCopy(next.rival, allowed) : null;
        const go = el('button', { type: 'button', className: 'primary', textContent: 'Jugar' });
        go.addEventListener('click', play(next));
        const name = info ? info.name : next.name;
        box.append(el('div', { className: 'rival-next' },
          el('h3', { textContent: name }),
          el('p', { textContent: info ? info.blurb || '' : 'La más difícil hasta acá.' }),
          el('p', { className: 'rival-tempo', textContent: capFirst(TEMPO[next.tempo]) }),
          go));
        if (locked) box.append(el('p', { className: 'rival-left', textContent: `${locked === 1 ? 'Queda 1' : `Quedan ${locked}`} por abrir: ganale para abrir la que sigue.` }));
      } else box.append(el('p', { className: 'rs-line', textContent: 'Les ganaste a todas.' }));
      for (const tempo of ['turns', 'realtime']) {
        const beaten = rungs.filter((r) => r.state === 'beaten' && r.tempo === tempo);
        if (!beaten.length) continue;
        const list = el('ul', { className: 'rival-beaten' });
        for (const r of beaten) {
          const b = el('button', { type: 'button', textContent: r.name });
          b.addEventListener('click', play(r));
          list.append(el('li', {}, b));
        }
        box.append(el('h3', { className: 'rival-title', textContent: `Revancha ${TEMPO[tempo]}` }), list);
      }
      const back = el('button', { type: 'button', className: 'ghost', textContent: 'Volver' });
      back.addEventListener('click', home);
      box.append(el('div', { className: 'actions' }, back));
    }, { escape: home });
  }

  /** Start one extra game: submode 'coach' | 'timeattack' | 'rival' (opts {rungId, tempo}). It is practice: it never counts toward a rung. */
  startExtra(submode, opts = {}) {
    const p = this.p;
    const pos = position(p);
    const title = stageById(pos.endless ? 10 : pos.stage.id).title;
    const base = { position: pos, metrics: metricsList(p), title };
    const step = submode === 'timeattack' ? timeAttackStep(base)
      : submode === 'rival' ? rivalStep({ position: pos, rungId: opts.rungId })
        : coachGameStep(base);
    const stageId = step.stage;
    this.extraN = (this.extraN || 0) + 1;
    this.token++;
    this.reset();
    this.run = {
      sid: `x${Date.now().toString(36)}`, steps: [], stage: stageId, phase: pos.phase.id, extra: true,
    };
    this.stepNow = step;
    this.setGuided(true);
    tlog('extra_start', {
      stage: stageId, rung: pos.phase.id, speed: step.speed, focus: step.focus, n: this.extraN, submode: step.submode, rival: step.rungId || null, tempo: step.tempo || null,
    });
    this.startGame(step);
    $('#session-bar').hidden = true;
  }

  /**
   * What an extra game leaves behind and what its button does next. Rivals: the result and the ladder (a win opens the next one,
   * merge-safe set + log), Contrarreloj: the personal record (a max, merge-safe), the coach game: nothing to keep.
   * Mutates `view` (word, line, tiles) and returns {label, run} for the main button.
   */
  extraResult(step, view, { won, rec, g }) {
    const p = this.p;
    if (step.submode === 'rival') {
      const before = rivalRungs(p.setIds('rivalsBeaten'));
      p.upsert('rivalRuns', {
        id: rec.id, rival: step.rungId, won: won ? 1 : 0, tempo: step.tempo,
      });
      view.outcome = won ? 'won' : 'retry';
      view.word = won ? '¡Ganaste!' : 'Otra vez';
      const same = { label: 'Revancha', run: () => this.startExtra('rival', { rungId: step.rungId }) };
      if (!won) return same;
      if (!before.find((r) => r.id === step.rungId && r.state === 'beaten')) p.add('rivalsBeaten', step.rungId);
      const after = rivalRungs(p.setIds('rivalsBeaten'));
      const next = after.find((r) => r.state === 'open');
      const n = streakOf(p.log('rivalRuns'));
      const streak = n > 1 ? ` Racha de ${n}.` : '';
      if (!next) { view.line = `Les ganaste a todas.${streak}`; return same; }
      const wasOpen = before.find((r) => r.id === next.id).state === 'locked';
      const name = `${next.name}${next.tempo === 'realtime' ? ', tiempo real' : ''}`;
      view.line = wasOpen ? `Se abrió ${name}.${streak}` : (streak.trim() || view.line);
      return wasOpen ? { label: `Contra ${name}`, run: () => this.startExtra('rival', { rungId: next.id }) } : same;
    }
    if (step.submode === 'timeattack') {
      const prev = p.max('timeAttackBest');
      const score = g.score;
      const record = score > prev;
      if (record) p.raise('timeAttackBest', score);
      p.upsert('timeAttackRuns', {
        id: rec.id, score, pieces: g.pieces, chain: g.maxChain,
      });
      view.outcome = record ? 'win' : 'done';
      view.word = record ? '¡Récord nuevo!' : 'Se acabó el tiempo';
      view.tiles = [{
        id: 'pieces', big: NUM.format(score), label: 'puntos', frac: Math.min(1, score / Math.max(1, prev, score)), of: 0,
      }, ...view.tiles.filter((t) => t.id === 'chain')];
      view.line = record ? (prev ? `Antes: ${NUM.format(prev)}.` : 'Tu primer récord.') : `Tu récord: ${NUM.format(prev)}.`;
      return { label: 'Otra vez', run: () => this.startExtra('timeattack') };
    }
    return { label: 'Otra partida', run: () => this.startExtra('coach') };
  }

  /** The two minutes are over: end the game once the piece in flight has settled. */
  onTimeUp() {
    const ctx = this.ctx;
    if (!ctx || ctx.ended || ctx.step.submode !== 'timeattack') return;
    ctx.reason = 'time';
    if (!this.app.anim) this.finishGame('time');
  }

  /** "Probar lo que viene": the next stage's lesson and one practice game on it. Practice only, it never counts toward passing. */
  runPreview() {
    const p = this.p;
    const steps = previewSteps({ position: position(p), metrics: metricsList(p) });
    if (!steps.length) return;
    const stageId = previewStageOf(position(p)).id;
    this.token++;
    this.reset();
    this.run = {
      sid: `x${Date.now().toString(36)}`, steps, stage: stageId, phase: 1, extra: true, preview: true,
    };
    tlog('preview_start', { stage: stageId, steps: steps.map((s) => s.kind) });
    this.setGuided(true);
    this.next();
  }

  endExtra() {
    this.extraN = 0;
    this.exit();
    this.renderHome();
  }

  // ---------- end of session ----------
  finishSession() {
    const run = this.run;
    this.mark('end', { stage: run.stage });
    const summary = this.buildSummary(run);
    tlog('session_end', { sid: run.sid, stage: run.stage, rung: run.phase });
    this.run = null;
    this.reset();
    this.setGuided(false);
    this.app.show('menu');
    this.showEnd(summary);
  }

  /** Two short lines at most: one thing that improved (if any) and what comes next. The game sheet already said the rest. */
  buildSummary(run) {
    const p = this.p;
    const g = stepEntry(p, run.sid, 'game');
    const lines = [];
    const list = metricsList(p);
    const idx = g ? list.findIndex((m) => m.id === g.gid) : -1;
    const cur = idx >= 0 ? list[idx] : null;
    const prev = idx >= 0 ? list[idx + 1] : null;
    if (cur && prev) {
      if (lonePer30(cur) < lonePer30(prev) - 0.4) lines.push({ kind: 'up', text: 'Reventaste menos sueltos que antes.' });
      else if (cur.chain > prev.chain && allowedAtStage(run.stage).has('chain')) lines.push({ kind: 'up', text: `Tu cadena más larga subió a x${cur.chain}.` });
      else if (cur.grade > prev.grade + 5) lines.push({ kind: 'up', text: 'Tus jugadas mejoraron.' });
    }
    const nextPlan = this.composeNow('next');
    const nextPos = position(p);
    const changed = nextPos.stage.id !== run.stage;
    lines.push({
      kind: 'next',
      text: changed ? `Sigue la etapa ${nextPos.stage.id}: ${nextPos.stage.title}.` : `Próxima vez: ${nextLine(nextPlan)}`,
    });
    return lines;
  }

  showEnd(lines) {
    this.openSheet((box) => {
      box.append(el('h2', { id: 'ps-title', textContent: 'Listo por hoy' }));
      box.append(el('ul', { className: 'facts' }, ...lines.map((l) => el('li', { className: l.kind, textContent: l.text }))));
      const ok = el('button', { type: 'button', className: 'primary', textContent: 'Listo' });
      ok.addEventListener('click', () => { this.closeSheet(); this.renderHome(); });
      const more = el('button', { type: 'button', textContent: 'Jugar con el coach' });
      more.addEventListener('click', () => { this.closeSheet(); this.startExtra('coach'); });
      box.append(el('div', { className: 'actions' }, ok, more));
    }, { escape: () => { this.closeSheet(); this.renderHome(); } });
  }
}

export { STEP_LABEL, LESSONS };
