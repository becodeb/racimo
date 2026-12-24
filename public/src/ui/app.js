// Practice-mode controller: screens, game loop, animation of lock results, DOM stats.
//
// Hook points for later tasks (all exposed on window.racimo):
//   app.game                 current Game (core/game.js)
//   app.getMoveLog()         game.moveLog: [{index, pair:{axis,child}, col, rot, boardBefore,
//                            chain, score, popped, attack}] for the review screen
//   app.events               EventTarget: 'start', 'move' (detail = lock result), 'undo', 'gameover'
//   app.hooks.coachEl        <section id="coach"> small toast over the top of the board
//   app.hooks.setCoach(text, {sticky}) one short line for ~3 s (sticky: full text, stays until replaced)
//   app.hooks.hintBtn / visionBtn / liveBtn
//   app.setAnnotations({numbers: Map(cellIndex -> step), ring: cellIndex, trigger}) study-board marks
//   app.requestRender()
//   app.ai                   promise client for the worker (hint, vision, analyzeMove, analyzeGame)
//   app.toggleVision(), app.requestHint(), app.openReview(returnTo), app.startFromPosition(record, i)

import { Game, SPEEDS } from '../core/game.js';
import { normalizeSeed, randomSeed, createFixedSequence } from '../core/rng.js';
import { Renderer, NEXT_ROW_H } from './renderer.js';
import { TONES } from './palette.js';
import { Fx } from './fx.js';
import { Sfx } from './sound.js';
import { attachInput } from './input.js';
import { loadData, saveData } from './storage.js';
import { createAI } from '../ai/client.js';
import { detectChains } from '../ai/chains.js';
import { annotationsFor } from '../ai/preview.js';
import { placementCells } from '../ai/util.js';
import { visionNote, chainPayoff, placementAction } from '../coach/text.js';
import { mentorSay } from '../coach/mentor.js';
import { movesFromGame, offsetSequence } from '../coach/review.js';
import { Review } from './review.js';
import { loadGames, saveGameRecord } from './games.js';
import { Lessons } from './lessons.js';
import { buildFrames, frameView, stepCenter } from './anim.js';
import { VersusUI } from './versus.js';
import { LinkUI } from './link.js';
import { FixesUI } from './fixes.js';
import { PathUI } from './path.js';
import { SpeedUI } from './speed.js';
import { FindChainUI } from './findchain.js';
import { Replay } from './replay.js';
import { planFrames, visionPlan } from '../coach/replay.js';
import { whyLayout } from '../coach/purpose.js';
import { setChipText } from './chips.js';
import { store } from '../progress/store.js';
import { learnerTarget } from '../path/target.js';
import { allowedAtStage } from '../path/concepts.js';
import { position } from '../path/progress.js';
import { supportAt, DANGER_FROM } from '../path/speedrules.js';
import { colHeight, DEATH_X } from '../core/board.js';
import { samePlacement } from '../ai/util.js';
import {
  decide, newHistory, TONE, FOCI,
} from '../coach/policy.js';
import { focusIcon } from './icons.js';
import { revealFor, chainReveal } from '../coach/reveal.js';
import { tlog } from '../telemetry/log.js';
import { PieceTracker } from '../telemetry/piece.js';
import { encodeBoard, encodePairs } from '../telemetry/codec.js';

// Which control each input name teaches (touch gestures and keys): the gesture card goes away once all four were used.
const GESTURE_OF = {
  left: 'move', right: 'move', rotate: 'rotate', rotL: 'rotate', rotR: 'rotate', hardDrop: 'drop', drop: 'drop', softDropStart: 'soft', down: 'soft',
};
const GESTURE_KINDS = ['move', 'rotate', 'drop']; // the card is done once these are known; the soft drop is a bonus
const WIDE = '(orientation: landscape) and (min-width: 640px)'; // keep in step with the @media (orientation: landscape) rules in styles.css
const PEND_H = 32; // height of the pending-stones strip above the board in versus (see styles.css .pend)

const $ = (sel) => document.querySelector(sel);

export class App {
  constructor() {
    this.data = loadData();
    this.events = new EventTarget();
    this.screens = {
      menu: $('#screen-menu'),
      game: $('#screen-game'),
      review: $('#screen-review'),
      lessons: $('#screen-lessons'),
      free: $('#screen-free'),
      vsmenu: $('#screen-vsmenu'),
    };
    this.guided = false; // true while the guided path runs a session (hides the free-play escape routes)
    this.tel = new PieceTracker(); // per-piece time and gestures for the usage log
    this.noteId = 0; // the coach note on screen (usage log: holds and "por qué" refer to it)
    this._hold = false;
    this.screen = 'menu';
    this.renderer = new Renderer($('#board'), $('#next'));
    this.fx = new Fx(); // burst particles of the pops (ui/fx.js)
    this.sfx = new Sfx(); // synthesized sound, unlocked by the first gesture (ui/sound.js)
    this.pv = { x: 0, y: 0, rot: 0, a: 0, c: 0 }; // the falling piece as drawn (reused: nothing is allocated per frame)
    this.bindSound();
    this.reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.wideQuery = window.matchMedia(WIDE);
    this.game = null;
    this.anim = null;
    this.texts = [];
    this.annotations = null;
    this.paused = false;
    this.dirty = true;
    this.last = performance.now();
    this.shownChain = 0;
    this.glideNow = 0;
    this.hooks = {
      coachEl: $('#coach'),
      hintBtn: $('#btn-hint'),
      visionBtn: $('#btn-vision'),
      liveBtn: $('#btn-live'),
      setCoach: (text, opts) => this.say(text, opts),
    };
    this.textOn = false;
    this.toastTimer = 0;
    this.ai = createAI();
    this.learnerStage = null; // guided stage being played (null outside the path)
    this.focus = null; // today's focus (a FOCI id) while a guided game runs
    this.coachHist = newHistory(); // what the quiet coach has said in this game
    this.hintedPieces = new Set();
    this.hold = false; // the game is frozen by a key moment
    this.priorBest = 0; // biggest chain of his earlier games, read when a game starts
    this.quietNext = -1; // move index whose coach line is replaced by the key-moment celebration
    this.targetNow = () => (this.mode === 'versus' ? 0 : learnerTarget(store, { stageId: this.guided ? this.learnerStage : null }));
    this.ai.setTargetProvider(this.targetNow);
    // the concepts he has met: in the guided path the ones up to the stage being played, everywhere else all of them
    this.allowedNow = () => allowedAtStage(this.guided ? this.learnerStage : this.reachedStage());
    this.ai.setAllowedProvider(() => [...this.allowedNow()]);
    this.visionShown = 2; // steps of a long chain shown so far (Visión reveals one at a time)
    this.visionKey = '';
    this.visionOn = false;
    this.live = false;
    this.hint = null;
    this.hintToken = 0;
    this.chipToken = 0;
    this.meta = { id: '', startIndex: 0, startBoard: null };
    this.review = new Review(this);
    // Drill mode (lessons): fixed pairs on a given board, driven by ui/lessons.js.
    this.mode = 'practice';
    this.frame = null; // study-board frame replacing the live view ({board, marks, annotations, caption})
    this.inputLocked = false;
    this.hidePiece = false;
    this.drillPairs = 0;
    this.hintProvider = null;
    this.undoGuard = null;
    this.onGameMenu = null;
    this.lessons = new Lessons(this);
    this.vs = new VersusUI(this);
    this.path = new PathUI(this);
    this.fixes = new FixesUI(this);
    this.speed = new SpeedUI(this);
    this.findchain = new FindChainUI(this);
    this.replay = new Replay(this);
    this.bindMenu();
    this.bindGameUi();
    this.input = attachInput({
      surface: $('#screen-game'),
      actions: this.actions(),
      canAct: () => this.canAct(),
      // A game is on the board with no sheet over it (a lock or pop animation still counts as play).
      inPlay: () => this.screen === 'game' && !this.paused && !this.inputLocked && !this.frame && !!this.game && !this.game.over,
      onUse: (name) => this.gesturesUsed(name),
    });
    new ResizeObserver(() => this.layout()).observe($('#board-wrap'));
    window.addEventListener('resize', () => this.layout());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.screen === 'game' && this.game && this.game.speed !== 'zen') this.setPaused(true);
    });
    this.reducedQuery.addEventListener?.('change', () => this.requestRender());
    this.renderRecord();
    this.renderPast();
    this.path.renderHome();
    store.onChange(({ source }) => { if (source === 'remote') this.onRemoteProgress(); });
    this.link = new LinkUI(); // progress sync: starts in the background, never blocks play
    requestAnimationFrame((t) => this.loop(t));
  }

  /** A key moment freezes the game: the usage log does not count that time as thinking. */
  get hold() { return this._hold; }

  set hold(v) {
    this._hold = !!v;
    this.tel.freeze('hold', this._hold);
  }

  /** Progress arrived from another device: reload the view-model and refresh what the menu shows. */
  onRemoteProgress() {
    this.data = loadData();
    this.sfx.muted = !!store.field('muted', false);
    this.paintMute();
    const form = $('#settings-form');
    form.elements.speed.value = this.data.settings.speed;
    form.elements.colors.value = String(this.data.settings.colors);
    if (document.activeElement !== form.elements.seed) form.elements.seed.value = this.data.settings.seed;
    const vf = $('#vs-form');
    vf.elements.level.value = String(this.data.vs.level);
    vf.elements.tempo.value = this.data.vs.tempo;
    vf.elements.vscolors.value = String(this.data.vs.colors);
    this.renderRecord();
    this.renderPast();
    this.lessons.refreshMenu();
    this.vs.renderStats();
    this.path.onRemote();
    if (this.screen === 'lessons' && !this.guided) {
      if (this.lessons.view === 'list') this.lessons.openList();
      else if (this.lessons.view === 'pattern') this.lessons.renderPatternStats();
    }
  }

  // ---------- screens ----------
  show(name) {
    if (name !== this.screen) {
      if (this.screen === 'lessons' && this.lessons) this.lessons.cardEnd();
      tlog('screen', { name, from: this.screen, guided: this.guided });
    }
    this.screen = name;
    for (const [k, el] of Object.entries(this.screens)) el.classList.toggle('is-active', k === name);
    if (name === 'game') {
      requestAnimationFrame(() => this.layout());
      this.syncLegend();
    }
    else if (name === 'menu') { this.path.renderHome(); this.lessons.refreshMenu(); this.vs.renderStats(); }
    else if (name === 'free') { this.renderRecord(); this.renderPast(); }
    this.path.onScreen(name);
    this.requestRender();
  }

  /** The first tap or key starts the audio (browsers need a gesture); the speaker button in the top bar mutes and is remembered. */
  bindSound() {
    const unlock = () => {
      this.sfx.unlock();
      if (this.sfx.ctx) for (const t of ['pointerdown', 'keydown']) document.removeEventListener(t, unlock, true);
    };
    for (const t of ['pointerdown', 'keydown']) document.addEventListener(t, unlock, true);
    const btn = $('#btn-mute');
    const paint = () => {
      btn.setAttribute('aria-pressed', String(this.sfx.muted));
      btn.setAttribute('aria-label', this.sfx.muted ? 'Sonido apagado' : 'Sonido prendido');
      btn.title = this.sfx.muted ? 'Prender el sonido' : 'Apagar el sonido';
      btn.dataset.muted = this.sfx.muted ? '1' : '';
    };
    btn.addEventListener('click', (e) => {
      if (e.detail > 0) e.currentTarget.blur();
      this.sfx.setMuted(!this.sfx.muted);
      paint();
      tlog('sound', { muted: this.sfx.muted });
    });
    this.paintMute = paint;
    paint();
  }

  bindMenu() {
    const form = $('#settings-form');
    const s = this.data.settings;
    form.elements.speed.value = s.speed;
    form.elements.colors.value = String(s.colors);
    form.elements.seed.value = s.seed;
    $('#btn-free').addEventListener('click', () => this.show('free'));
    $('#btn-vsmenu').addEventListener('click', () => { this.path.prepareVsForm(); this.show('vsmenu'); });
    $('#free-back').addEventListener('click', () => this.show('menu'));
    $('#vsm-back').addEventListener('click', () => this.show('menu'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const settings = {
        speed: form.elements.speed.value,
        colors: Number(form.elements.colors.value),
        seed: form.elements.seed.value.trim(),
      };
      this.start(settings);
    });
  }

  bindGameUi() {
    $('#btn-menu').addEventListener('click', () => {
      if (this.mode === 'drill') { this.onGameMenu?.(); return; }
      const decided = this.mode === 'versus' && this.vs.match.winner;
      if (this.game.pieces > 0 && !this.game.over && !decided && !window.confirm(this.guided ? '¿Salir de la sesión? Esta partida se pierde y retomás con Seguir.' : '¿Volver al inicio? Se pierde esta partida.')) return;
      this.toMenu();
    });
    $('#btn-pause').addEventListener('click', () => this.setPaused(!this.paused));
    $('#btn-finish').addEventListener('click', () => this.events.dispatchEvent(new CustomEvent('finish')));
    $('#ov-resume').addEventListener('click', () => this.setPaused(false));
    $('#ov-restart-p').addEventListener('click', () => this.restart());
    $('#ov-menu-p').addEventListener('click', () => this.toMenu());
    $('#ov-undo').addEventListener('click', () => this.undo());
    $('#ov-same').addEventListener('click', () => this.restart());
    $('#ov-review').addEventListener('click', () => this.openReview('game'));
    $('#ov-review-p').addEventListener('click', () => this.openReview('game'));
    this.hooks.hintBtn.addEventListener('click', () => this.requestHint());
    this.bindHold($('#coach-chip'));
    $('#hn-more').addEventListener('click', () => {
      const full = $('#hn-full');
      full.hidden = !full.hidden;
      if (!full.hidden) tlog('porque_open', { where: 'hint', note: this.noteId, gid: this.meta.id });
      $('#hn-more').textContent = full.hidden ? 'por qué' : 'cerrar';
    });
    $('#vn-next').addEventListener('click', () => this.revealVision(false));
    $('#vn-all').addEventListener('click', () => this.revealVision(true));
    $('#vn-replay').addEventListener('click', () => {
      const plan = this.game && visionPlan(this.game.board);
      if (plan) this.replay.open(planFrames(plan), { src: 'vision' });
    });
    $('#hn-replay').addEventListener('click', () => { if (this.hintPlan && this.hintPlan.plan) this.replay.open(planFrames(this.hintPlan.plan), { src: 'hint' }); });
    this.hooks.visionBtn.addEventListener('click', () => this.toggleVision());
    $('#hn-close').addEventListener('click', () => this.hideHintNote());
    $('#note-swap').addEventListener('click', () => this.swapNotes());
    $('#chip-more').addEventListener('click', () => this.toggleChipMore());
    $('#chip-prev').addEventListener('click', () => this.previewWhy());
    $('#chip-best').addEventListener('click', () => this.toggleWhyBetter());
    this.hooks.liveBtn.addEventListener('click', () => { this.setLive(!this.live); tlog('coach', { on: this.live, gid: this.meta.id, i: this.game ? this.game.pieceIndex : 0 }); });
    $('#btn-undo').addEventListener('click', (e) => { if (e.detail > 0) e.currentTarget.blur(); this.undo(); });
    for (const id of ['#goal-banner', '#drill-banner']) {
      $(id).addEventListener('click', (e) => {
        const open = $(id).getAttribute('aria-expanded') !== 'true';
        $(id).setAttribute('aria-expanded', String(open));
        e.currentTarget.blur();
      });
    }
    $('#ov-new').addEventListener('click', () => this.start({ ...this.data.settings, seed: '' }, true));
    $('#ov-menu').addEventListener('click', () => this.toMenu());
  }

  toMenu() {
    if (this.game && this.screen === 'game' && this.mode !== 'drill' && !this.game.over && !(this.mode === 'versus' && this.vs.match.winner)) {
      tlog('quit', {
        gid: this.meta.id, mode: this.mode, i: this.game.pieceIndex, pieces: this.game.pieces, guided: this.guided, speed: this.game.speed, board: encodeBoard(this.game.board),
      });
    }
    this.persistGame();
    this.vs.deactivate();
    $('#ov-vs').hidden = true;
    this.cancelAnim();
    this.setPaused(false);
    $('#ov-over').hidden = true;
    const form = $('#settings-form');
    form.elements.seed.value = this.data.settings.seed;
    if (this.guided) this.path.exit();
    else this.show('menu');
  }

  // ---------- game lifecycle ----------
  start(settings, keepStoredSeed = false) {
    const seed = settings.seed !== '' ? normalizeSeed(settings.seed) : randomSeed();
    if (!keepStoredSeed) this.data.settings = { ...settings };
    this.persistGame();
    this.data.games++;
    saveData(this.data);
    this.setMode('practice');
    this.game = new Game({ seed, numColors: settings.colors, speed: settings.speed });
    this.meta = { id: this.newId(), startIndex: 0, startBoard: null };
    this.afterNewGame();
    this.show('game');
    document.activeElement?.blur?.();
    this.logStart('free');
    this.events.dispatchEvent(new CustomEvent('start', { detail: { seed, settings } }));
  }

  /** A game of the guided path: the stage decides speed and colours; no seed, no choices. */
  startGuided({
    speed, colors, coach, title, extra = false, submode = null, timeLimit = 0, seed = 0, test = false,
  }) {
    this.persistGame();
    this.data.games++;
    saveData(this.data);
    this.setMode('practice');
    this.game = new Game({ seed: seed || randomSeed(), numColors: colors, speed });
    this.meta = { id: this.newId(), startIndex: 0, startBoard: null };
    this.afterNewGame();
    // At speed the coach is silent, hints are off and the key moment waits for the end of the game (path/speedrules.js).
    const support = supportAt(speed);
    // Extra practice after the day's session is not a test: the coach stays on even at speed (he can switch it off).
    this.setLive(coach && (support.coach || extra));
    this.setHints(support.hints);
    this.syncConceptCopy();
    if (extra && coach) this.hooks.liveBtn.disabled = false;
    $('#btn-undo').disabled = !support.undo;
    // "Prueba de hoy": a test, so the coach is silent, there are no hints and no undo at any speed.
    this.testGame = !!test;
    if (test) {
      this.setLive(false);
      this.setHints(false);
      $('#btn-undo').disabled = true;
    }
    $('#mode-name').textContent = title;
    // "Jugar con el coach": the coach answers every placement (coach/mentor.js) and an easy "Terminar" ends the game.
    this.coachGame = submode === 'coach';
    $('#btn-finish').hidden = !this.coachGame;
    // "Contrarreloj": a clock on the whole game (timeLeft, in ms), counted only while the game runs.
    this.timeLeft = timeLimit > 0 ? timeLimit : null;
    this.timeUpFired = false;
    this.show('game');
    document.activeElement?.blur?.();
    this.logStart(extra ? 'extra' : 'guided');
    this.events.dispatchEvent(new CustomEvent('start', { detail: { seed: this.game.seed, settings: { speed, colors }, guided: true } }));
  }

  /** The usage log's `game_start`: everything needed to rebuild the game from its seed and moves. */
  logStart(source, extra = {}) {
    const g = this.game;
    const ctx = this.guided && this.path ? this.path.ctx : null;
    const step = ctx ? ctx.step : null;
    tlog('game_start', {
      gid: this.meta.id,
      source,
      mode: this.mode,
      seed: g.seed,
      colors: g.numColors,
      speed: g.speed,
      guided: !!this.guided,
      stage: step ? step.stage : null,
      rung: step ? step.phase : null,
      focus: step ? step.focus || null : null,
      submode: step ? step.submode || null : null,
      goal: step ? step.goal : null,
      T: this.targetNow(),
      coach: !!this.live,
      hints: !this.noHints,
      startIndex: this.meta.startIndex,
      startBoard: encodeBoard(this.meta.startBoard),
      ...extra,
    });
  }

  restart() {
    this.persistGame();
    this.data.games++;
    saveData(this.data);
    this.game.reset();
    this.meta = { ...this.meta, id: this.newId() };
    this.afterNewGame();
    this.logStart('restart');
    this.events.dispatchEvent(new CustomEvent('start', { detail: { seed: this.game.seed, settings: this.data.settings } }));
  }

  /** With a clock running (any speed but zen) the notes band is read-only: nothing to tap while pieces fall. */
  syncClock() {
    const on = !!this.game && this.mode !== 'drill' && this.game.speed !== 'zen';
    $('#screen-game').dataset.clock = on ? '1' : '0';
    return on;
  }

  afterNewGame() {
    this.syncClock();
    $('#btn-undo').disabled = false;
    this.cancelAnim();
    this.setPaused(false);
    $('#ov-over').hidden = true;
    this.shownChain = 0;
    this.annotations = null;
    this.coachHist = newHistory();
    this.hintedPieces = new Set(); // pieces he asked a hint for in this game (many hints = practice, see path/goals.js)
    this.priorBest = store.max('bestChain');
    this.clearHint();
    this.hideChip();
    this.hideHintNote();
    this.setLive(this.game.speed === 'zen');
    this.say('');
    this.tel.undos = 0;
    this.tel.ready();
    this.updateStats();
    this.updateVision();
    this.requestRender();
  }

  /** The "Pista" button: off (with a tiny label) in the timed games of the guided path. */
  setHints(on) {
    this.noHints = !on;
    const b = this.hooks.hintBtn;
    b.disabled = !on;
    b.classList.toggle('is-off', !on);
    const small = b.querySelector('small');
    if (small) small.textContent = on ? 'dónde va' : 'sin pista';
    // The chain overlay and the coach switch are aids too: off while the game is timed.
    this.hooks.visionBtn.disabled = !on;
    this.hooks.liveBtn.disabled = !on;
    if (!on && this.visionOn) this.toggleVision(false);
  }

  /** 'practice' (free play) or 'drill' (fixed pairs from a lesson). */
  setMode(mode) {
    this.setHints(true);
    this.coachGame = false;
    this.testGame = false;
    this.timeLeft = null;
    $('#btn-finish').hidden = true;
    if (mode !== 'versus') this.vs.deactivate();
    this.mode = mode;
    $('#screen-game').dataset.mode = mode;
    $('#cpu-panel').hidden = mode !== 'versus';
    $('#pend-you').hidden = mode !== 'versus';
    $('#drill-banner').hidden = mode !== 'drill';
    this.setMenuLabel(this.guided ? 'Salir de la sesión' : mode === 'drill' ? 'Volver' : 'Volver al inicio');
    $('#mode-name').textContent = mode === 'drill' ? 'Ejercicio' : 'Práctica';
    for (const id of ['#goal-banner', '#drill-banner']) $(id).setAttribute('aria-expanded', 'false');
    $('#screen-game').dataset.sub = '';
    $('#goal-banner').hidden = true;
    if (mode === 'practice' || mode === 'versus') {
      this.hooks.hintBtn.disabled = false;
      this.hooks.visionBtn.disabled = false;
      $('#ov-vs').hidden = true;
      this.hintProvider = null;
      this.undoGuard = null;
      this.onGameMenu = null;
      this.inputLocked = false;
      this.hidePiece = false;
      this.showFrame(null);
      $('#ov-drill').hidden = true;
      $('#next-box').hidden = false;
    }
  }

  /** The back button is an icon: its label is only for assistive tech and the tooltip. */
  setMenuLabel(text) {
    const b = $('#btn-menu');
    b.setAttribute('aria-label', text);
    b.title = text;
  }

  // ---------- the toast: one short line over the top of the board ----------
  /** One short line for ~3 s. `sticky` keeps the full text until replaced (study-board captions). */
  say(text, { sticky = false } = {}) {
    clearTimeout(this.toastTimer);
    const el = $('#coach-text');
    $('#coach-chip').hidden = true;
    if (!text) {
      this.textOn = false;
      el.textContent = '';
      this.syncCoach();
      return;
    }
    let t = text;
    if (!sticky) {
      t = text.split(/(?<=[.!?…])\s/)[0];
    }
    el.textContent = t;
    this.textOn = true;
    $('#coach').classList.toggle('long', sticky);
    this.syncCoach();
    // Lines stay until the next placement; only versus (where the board keeps moving) lets them fade.
    if (!sticky && this.mode === 'versus') this.toastTimer = setTimeout(() => this.say(''), 9000);
  }

  /**
   * Press and hold a note (>= 250 ms; hover on a mouse; the ? key) to see on the board what it says:
   * the better placement as a ghost and a ring on the bolita it is about. Release puts the board back.
   * The note sits outside the game surface; its pointer events are stopped anyway so nothing rotates or moves.
   */
  bindHold(node) {
    let timer = 0;
    const stop = (e) => e.stopPropagation();
    const on = (ms) => { clearTimeout(timer); timer = setTimeout(() => this.setHold(true), ms); };
    const off = () => { clearTimeout(timer); this.setHold(false); };
    node.addEventListener('pointerdown', (e) => {
      stop(e);
      if (e.target.closest('button')) return;
      on(250);
    });
    node.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') on(150); });
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) node.addEventListener(t, (e) => { stop(e); off(); });
    node.addEventListener('pointermove', stop);
    node.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => { if (e.key === '?' && !e.repeat && !$('#coach-chip').hidden) this.setHold(true); });
    window.addEventListener('keyup', (e) => { if (e.key === '?') this.setHold(false); });
    window.addEventListener('blur', off);
  }

  setHold(on) {
    const want = !!(on && this.revealData && !$('#coach-chip').hidden && !this.syncClock());
    if (want === !!this.holding) return;
    this.holding = want;
    if (want) this.holdAt = performance.now();
    else if (this.holdAt) { tlog('note_hold', { note: this.noteId, gid: this.meta.id, ms: Math.round(performance.now() - this.holdAt) }); this.holdAt = 0; }
    $('#coach-chip').classList.toggle('holding', want);
    this.requestRender();
  }

  /** The hint study note over the top of the board: stays until the piece is placed. */
  showHintNote(doText, whyText, plan = null, principle = null) {
    this.syncClock();
    $('#hn-do').textContent = doText;
    const full = principle ? `${principle.full} ${principle.here}` : '';
    $('#hn-full').textContent = full;
    const fresh = principle ? this.notePrinciple(principle.id) : false;
    $('#hn-full').hidden = !fresh;
    $('#hn-more').hidden = !full;
    $('#hn-more').textContent = fresh ? 'cerrar' : 'por qué';
    $('#hn-why').textContent = whyText || '';
    $('#hn-why').hidden = !whyText;
    $('#hn-replay').hidden = !(plan && this.mode !== 'versus');
    $('#hint-note').hidden = false;
    this.noteId++;
    tlog('note_shown', {
      note: this.noteId, kind: 'hint', gid: this.meta.id, i: this.game ? this.game.pieceIndex : 0, principle: principle ? principle.id : null, text: doText,
    });
    this.noteFront = 'hint';
    this.syncNotes();
  }

  /** First time a principle shows up it opens by itself (a new idea); later only the short form. Merge-safe set in the path progress. */
  notePrinciple(id) {
    const p = this.path && this.path.p;
    if (!p || p.has('principlesSeen', id)) return false;
    p.add('principlesSeen', id);
    return true;
  }

  showVisionNote(det, board) {
    const n = visionNote(det, board, { shown: this.visionShown, target: this.targetNow(), allowed: this.allowedNow() });
    $('#vn-legend').textContent = n.legend;
    $('#vn-legend').hidden = !n.legend;
    $('#vn-result').textContent = n.result;
    const partial = n.total > 2 && this.visionShown < n.total;
    $('#vn-actions').hidden = n.total < 2;
    $('#vn-next').hidden = !partial;
    $('#vn-all').hidden = !partial;
    $('#vn-replay').hidden = this.mode === 'versus';
    const was = !$('#vision-note').hidden;
    $('#vision-note').hidden = false;
    if (!was) this.noteFront = 'vision';
    this.syncNotes();
  }

  /** Reveal one more step of a long chain (or all of them) on the Visión overlay. */
  revealVision(all = false) {
    this.visionShown = all ? 99 : this.visionShown + 1;
    this.updateVision();
  }

  /** One-time explanation of the dashed landing outline, the first time it ever shows. */
  noteGhost() {
    if (this.speed.s || this.findchain.s || store.field('ghostNoteSeen', false) || !$('#legend').hidden || !$('#vision-note').hidden || this.mode === 'versus') return;
    store.set('ghostNoteSeen', true);
    this.say('Las bolitas punteadas te muestran dónde va a caer tu pieza.');
  }

  hideHintNote() {
    $('#hint-note').hidden = true;
    this.hintPlan = null;
    this.syncNotes();
  }

  syncCoach() {
    $('#coach').classList.toggle('on', this.textOn || !$('#coach-chip').hidden);
    $('#coach-text').hidden = !this.textOn;
    if (this.textOn || !$('#coach-chip').hidden) this.noteFront = 'coach';
    this.syncNotes();
  }

  /** The notes band shows one message at a time (newest in front); a tiny button swaps when several are live. */
  syncNotes() {
    const items = [
      ['coach', $('#coach'), $('#coach').classList.contains('on')],
      ['vision', $('#vision-note'), !$('#vision-note').hidden],
      ['hint', $('#hint-note'), !$('#hint-note').hidden],
    ];
    const live = items.filter((i) => i[2]);
    if (!live.some((i) => i[0] === this.noteFront)) this.noteFront = live.length ? live[live.length - 1][0] : null;
    for (const [id, el] of items) el.classList.toggle('behind', id !== this.noteFront);
    $('#note-swap').hidden = live.length < 2;
  }

  swapNotes() {
    const live = ['coach', 'vision', 'hint'].filter((id) => (id === 'coach' ? $('#coach').classList.contains('on') : !$(`#${id}-note`).hidden));
    if (live.length < 2) return;
    this.noteFront = live[(live.indexOf(this.noteFront) + 1) % live.length];
    this.syncNotes();
  }

  /**
   * The gesture card is for learning the controls, not for every drill: it shows in the first two games and goes away for
   * good as soon as he has used each gesture once (move, rotate, drop). Stored in the synced progress.
   */
  legendWanted() {
    if (store.field('gestureLegendSeen', false)) return false;
    const used = store.path.setIds('gesturesUsed');
    if (GESTURE_KINDS.every((k) => used.includes(k))) return false;
    return this.legendGame === this.game || store.path.setIds('legendShown').length < 2;
  }

  syncLegend() {
    const wanted = this.legendWanted();
    if (wanted && this.legendGame !== this.game) {
      this.legendGame = this.game;
      store.path.add('legendShown', this.newId());
    }
    $('#legend').hidden = !wanted || this.legendDismissed === this.game;
    // Pista, Visión and Coach are off in timed games: the legend must not offer them
    const lgTools = $('#legend .lg-tools');
    if (lgTools) lgTools.hidden = !!this.noHints || this.mode === 'versus';
  }

  /**
   * A real gesture or key: remember which control he has now used. The card steps aside for the rest of this game at his
   * first input (it covers the board); it comes back next game until he has used move, rotate and drop, up to two games.
   */
  gesturesUsed(name) {
    const kind = GESTURE_OF[name];
    if (kind && !store.path.has('gesturesUsed', kind)) store.path.add('gesturesUsed', kind);
    this.legendDismissed = this.game;
    $('#legend').hidden = true;
    if (!this.legendWanted()) store.set('gestureLegendSeen', true);
  }

  /** Start a drill on a fixed board and pair list: {board, pairs, title, goalText, incoming, attempt, quiet?}. */
  startFixed(d) {
    this.persistGame();
    this.setMode('drill');
    this.game = new Game({
      seed: 1, numColors: 4, speed: 'zen', sequence: createFixedSequence(d.pairs), board: d.board,
    });
    this.meta = { id: this.newId(), startIndex: 0, startBoard: null };
    this.drillPairs = d.pairs.length;
    this.coachHist = newHistory();
    this.inputLocked = false;
    this.hidePiece = false;
    this.showFrame(null);
    this.cancelAnim();
    this.setPaused(false);
    $('#ov-over').hidden = true;
    $('#ov-drill').hidden = true;
    this.shownChain = 0;
    this.annotations = null;
    this.clearHint();
    this.hideChip();
    this.hideHintNote();
    this.setLive(false);
    this.syncClock();
    $('#mode-name').textContent = d.title;
    $('#drill-goal').textContent = d.goalText;
    $('#drill-attempt').textContent = `Intento ${d.attempt ?? 1}`;
    this.tel.undos = 0;
    this.tel.ready();
    if (!this.speed.s && !d.quiet) { // quiet: a board shown only to read (no piece is played, so no game to rebuild)
      this.logStart('drill', {
        board: encodeBoard(d.board), pairs: encodePairs(d.pairs), title: d.title, attempt: d.attempt ?? 1,
      });
    }
    const inc = $('#drill-incoming');
    inc.hidden = !d.incoming;
    if (d.incoming) inc.textContent = `Piedras: ${d.incoming}`;
    this.say('');
    this.updateStats();
    this.updateVision();
    this.show('game');
    document.activeElement?.blur?.();
  }

  /** Replace the live view with a study-board frame, or pass null to go back to the game. */
  showFrame(frame, { bar = true } = {}) {
    this.frame = frame;
    this.tel.freeze('frame', !!frame);
    $('#frame-bar').hidden = !frame || !bar;
    $('#replay-bar').hidden = !frame || bar;
    $('#tools').hidden = !!frame;
    if (frame) {
      this.annotations = null;
      this.hint = null;
      this.say(frame.caption || '', { sticky: true });
    } else this.say('');
    this.requestRender();
  }

  setPaused(p) {
    if (!this.game || (p && this.game.over)) return;
    if (p !== this.paused) tlog('pause', { on: p, gid: this.meta.id, i: this.game.pieceIndex, mode: this.mode });
    this.paused = p;
    this.tel.freeze('paused', p);
    $('#ov-pause').hidden = !p;
    const pb = $('#btn-pause');
    pb.dataset.paused = p ? '1' : '';
    pb.setAttribute('aria-label', p ? 'Seguir' : 'Pausar');
    pb.title = p ? 'Seguir (P)' : 'Pausar (P)';
    if (p) $('#ov-resume').focus();
    this.requestRender();
  }

  canAct() {
    return this.screen === 'game' && !this.paused && !this.hold && !this.anim && this.game && !this.game.over
      && !this.inputLocked && !this.frame && !(this.mode === 'versus' && this.vs.blocksInput());
  }

  getMoveLog() {
    return this.game ? this.game.moveLog : [];
  }

  setAnnotations(a) {
    this.annotations = a;
    this.requestRender();
  }

  requestRender() {
    this.dirty = true;
  }

  actions() {
    return {
      move: (dx) => { if (this.canAct() && this.game.move(dx)) { this.tel.count('mv'); this.clearHint(); this.requestRender(); } },
      moveTo: (col) => { if (this.canAct() && this.game.moveTo(col)) { this.tel.count('mv'); this.clearHint(); this.requestRender(); } },
      rotate: (dir) => { if (this.canAct() && this.game.rotate(dir)) { this.tel.count('rot'); this.sfx.rotate(); this.clearHint(); this.requestRender(); } },
      /** One row of a held soft drop; never locks on its own (the floor timer in input.js does). */
      softStep: () => {
        if (!this.canAct()) return 'idle';
        const g = this.game;
        if (g.resting) return 'floor';
        g.softDrop();
        this.tel.count('soft');
        this.requestRender();
        return 'moved';
      },
      softDrop: () => {
        if (!this.canAct()) return;
        const { moved, result } = this.game.softDrop();
        if (moved) this.tel.count('soft');
        if (result) this.begin(result);
        else if (moved) this.requestRender();
      },
      hardDrop: () => {
        if (!this.canAct()) return;
        this.tel.count('drop');
        this.begin(this.game.hardDrop());
      },
      undo: () => this.undo(),
      hint: () => this.requestHint(),
      vision: () => { if (this.screen === 'game' && !this.paused) this.toggleVision(); },
      pause: () => {
        const ok = this.mode === 'practice' || (this.mode === 'versus' && this.vs.tempo === 'realtime');
        if (this.screen === 'game' && ok) this.setPaused(!this.paused);
      },
    };
  }

  undo() {
    if (this.screen !== 'game' || this.paused || !this.game || this.frame || this.mode === 'versus') return;
    if (this.guided && (this.testGame || !supportAt(this.game.speed).undo)) return;
    if (this.undoGuard && !this.undoGuard()) return;
    this.cancelAnim();
    if (this.game.undo()) {
      $('#ov-over').hidden = true;
      this.shownChain = this.game.lastChain;
      this.annotations = null;
      this.clearHint();
      this.hideChip();
      this.hideHintNote();
      this.updateStats();
      this.updateVision();
      this.tel.undo();
      this.tel.ready();
      tlog('undo', { gid: this.meta.id, i: this.game.pieceIndex, mode: this.mode });
      this.events.dispatchEvent(new CustomEvent('undo'));
    }
    this.requestRender();
  }

  // ---------- animation of a lock result ----------
  get motion() { return this.reducedQuery.matches ? 0.5 : 1; }

  begin(r) {
    this.texts = [];
    this.annotations = null;
    this.clearHint();
    this.hideChip();
    this.say('');
    const followed = this.hintPlan;
    this.hideHintNote();
    if (this.mode === 'versus') this.vs.onPlayerLock(r);
    // The falling piece was drawn `glide` rows below its row: the drop continues from there (drawing only).
    const glide = this.glideNow;
    this.glideNow = 0;
    const frames = buildFrames(r, this.reducedQuery.matches, glide);
    this.sfx.land(frames.length && frames[0].type === 'drop' ? frames[0].dur * frames[0].move * this.motion : 0);
    const entry = this.game.moveLog[this.game.moveLog.length - 1];
    this.events.dispatchEvent(new CustomEvent('move', { detail: { result: r, entry } }));
    // The hint is the best move by definition (same analysis as the live grade): never grade it down.
    const followedHint = followed && followed.index === entry.index
      && samePlacement(entry.pair, followed, { col: entry.col, rot: entry.rot })
      && this.mode !== 'versus' && this.mode !== 'drill';
    this.logMove(entry, !!followedHint);
    // The hint is the best move by definition: it never gets a grade of its own. The quiet coach decides in analyzeLast
    // (the same analysis gives the same answer); with the coach off, following a hint says nothing.
    if (followedHint && !this.live) { /* silent */ } else this.analyzeLast(entry);
    if (this.mode === 'practice' && (this.data.bestChain < this.game.maxChain || this.data.bestScore < this.game.score)) {
      this.data.bestChain = Math.max(this.data.bestChain, this.game.maxChain);
      this.data.bestScore = Math.max(this.data.bestScore, this.game.score);
      saveData(this.data);
    }
    if (frames.length === 0) {
      this.anim = null;
      this.finish(r);
      return;
    }
    this.anim = { r, frames, i: 0, t: 0 };
    this.enterFrame();
  }

  /** The usage log's `move`: one per locked piece (the grade the live coach computes follows as a `grade` event). */
  logMove(entry, followedHint) {
    const stats = this.tel.take();
    if (this.speed.s) return; // the "¿Dónde va?" drill logs its own answers
    tlog('move', {
      gid: this.meta.id,
      mode: this.mode,
      i: entry.index,
      pair: [entry.pair.axis, entry.pair.child],
      col: entry.col,
      rot: entry.rot,
      ms: stats.ms,
      g: stats.g,
      chain: entry.chain,
      score: entry.score,
      popped: entry.popped,
      lone: entry.chain === 1,
      hint: this.hintedPieces.has(entry.index),
      followed: followedHint,
      T: this.targetNow(),
    });
  }

  enterFrame() {
    const { frames, i } = this.anim;
    const f = frames[i];
    const rd = this.renderer;
    if (f.type === 'pop') {
      this.shownChain = f.step.chain;
      this.setStat('#s-chain', f.step.chain);
      this.popEffects(f);
      const { x, y } = stepCenter(rd, f.step);
      const total = this.anim.r.chainResult;
      if (f.step.chain >= 2 && this.allowedNow().has('chain')) this.texts.push({ text: `¡Cadena x${f.step.chain}!`, x, y, age: 0, dur: 1000, size: 0.5 + Math.min(f.step.chain, 8) * 0.03, pop: true });
      if (f.step.chain >= 2 && f.step.chain === total.chain && this.allowedNow().has('chain')) {
        const attack = this.mode === 'versus' ? this.anim.r.attack : undefined;
        this.texts.push({ text: chainPayoff(total.score, attack, this.allowedNow()), x, y: y + rd.cell * 1.3, age: 0, dur: 1800, size: 0.36 });
      }
      this.texts.push({ text: `+${f.step.score}`, x, y: y + rd.cell * 0.65, age: 0, dur: 900, size: 0.4, color: TONES.suave });
    } else if (f.type === 'banner') {
      this.texts.push({ text: '¡Todo limpio!', x: rd.cell * 3, y: rd.cell * 6, age: 0, dur: 1100, size: 0.7, color: TONES.ok, pop: true });
    } else if (f.type === 'garbage') {
      this.sfx.stones();
      this.shake(2, f.dur * this.motion * 0.65);
    }
    this.requestRender();
  }

  /**
   * What a pop adds besides the squash the renderer draws: the sound (a tone higher per link), a few sparks per bolita that burst
   * when the squash ends, the chain counter popping bigger per link, and a short shake on chains of 3 or more. All drawing and
   * sound: no state of the game is touched, and reduced motion skips the sparks, the bump and the shake.
   */
  popEffects(f) {
    this.sfx.pop(f.step.chain);
    if (this.reducedQuery.matches) return;
    const rd = this.renderer;
    const delay = f.dur * 0.45 * this.motion;
    for (const i of f.cells) {
      const [cx, cy] = rd.cellCenter(i % 6, (i / 6) | 0);
      this.fx.burst(cx, cy, f.step.before[i], rd.cell, delay);
    }
    const el = $('#s-chain');
    el.style.setProperty('--k', String(Math.min(1.9, 1.2 + f.step.chain * 0.1)));
    el.classList.remove('bump');
    void el.offsetWidth; // restart the animation for each link
    el.classList.add('bump');
    if (f.step.chain >= 3) this.shake(f.step.chain, delay);
  }

  /** A short shake of the board (CSS animation on the canvas), started `delay` ms from now. */
  shake(strength, delay = 0) {
    if (this.reducedQuery.matches) return;
    const el = $('#board');
    clearTimeout(this.shakeTimer);
    this.shakeTimer = setTimeout(() => {
      el.style.setProperty('--sh', `${Math.min(6, 1.5 + strength * 0.8)}px`);
      el.classList.remove('shake');
      void el.offsetWidth;
      el.classList.add('shake');
    }, delay);
  }

  advance(dt) {
    const a = this.anim;
    a.t += dt;
    let f = a.frames[a.i];
    const scale = this.motion;
    while (a.t >= f.dur * scale) {
      a.t -= f.dur * scale;
      a.i++;
      if (a.i >= a.frames.length) {
        const r = a.r;
        this.anim = null;
        this.finish(r);
        return;
      }
      this.enterFrame();
      f = a.frames[a.i];
    }
    this.requestRender();
  }

  cancelAnim() {
    this.anim = null;
    this.texts = [];
    this.fx.clear();
    clearTimeout(this.shakeTimer);
  }

  finish(r) {
    this.tel.ready();
    this.shownChain = r.chainResult.chain;
    this.updateStats();
    this.updateVision();
    if (this.game.over && this.mode === 'practice') this.showOver();
    if (this.mode === 'versus') this.vs.onPlayerSettled();
    this.events.dispatchEvent(new CustomEvent('settled', { detail: { result: r } }));
    this.requestRender();
  }

  showOver() {
    const g = this.game;
    if (this.guided) {
      // The guided path shows its own result sheet: no free-play options after a game.
      this.persistGame();
      this.events.dispatchEvent(new CustomEvent('gameover', { detail: { moveLog: g.moveLog, score: g.score, maxChain: g.maxChain } }));
      return;
    }
    tlog('game_end', {
      gid: this.meta.id, free: true, reason: 'over', pieces: g.pieces, best: g.maxChain, score: g.score, lone: g.moveLog.filter((m) => m.chain === 1).length, hints: this.hintedPieces.size, board: encodeBoard(g.board),
    });
    tlog('sheet_shown', { name: 'Fin de la partida', gid: this.meta.id });
    $('#o-score').textContent = g.score;
    $('#o-chain').textContent = g.maxChain ? `x${g.maxChain}` : '-';
    $('#o-pieces').textContent = g.pieces;
    $('#o-seed').textContent = g.seed;
    $('#o-record').textContent = this.recordText();
    $('#ov-over').hidden = false;
    $('#ov-undo').focus();
    this.persistGame();
    this.events.dispatchEvent(new CustomEvent('gameover', { detail: { moveLog: g.moveLog, score: g.score, maxChain: g.maxChain } }));
  }

  // ---------- vision, hint, live coach ----------
  toggleVision(on = !this.visionOn) {
    if (on && (this.vs.coachLocked() || this.noHints)) return;
    if (on !== this.visionOn) tlog('vision', { on, gid: this.meta.id, i: this.game ? this.game.pieceIndex : 0 });
    this.visionOn = on;
    this.hooks.visionBtn.setAttribute('aria-pressed', String(on));
    $('#vision-sub').textContent = on ? 'prendida' : this.allowedNow().has('chain') ? 'ver cadena' : 'ver grupos';
    if (!on) {
      this.annotations = null;
      $('#vision-note').hidden = true;
      this.syncNotes();
      this.requestRender();
      return;
    }
    this.updateVision(true);
  }

  updateVision(announce = false) {
    if (!this.visionOn || !this.game || this.anim) return;
    const board = this.game.board;
    const det = detectChains(board);
    const key = board.join('');
    if (key !== this.visionKey) { this.visionKey = key; this.visionShown = 2; }
    this.annotations = annotationsFor(det);
    if (this.annotations && det.best.chain > 2 && this.visionShown < det.best.chain) {
      this.annotations.numbers = new Map([...this.annotations.numbers].filter(([, step]) => step <= this.visionShown));
    }
    this.showVisionNote(det, board);
    this.requestRender();
  }

  clearHint() {
    this.hintToken++;
    if (this.hint) {
      this.hint = null;
      this.requestRender();
    }
  }

  async requestHint() {
    if (!this.canAct() || this.vs.coachLocked() || this.noHints) return;
    if (this.hintProvider) {
      const h = this.hintProvider();
      this.hint = h.cells ? { cells: h.cells, style: 'hint' } : null;
      tlog('hint', { gid: this.meta.id, i: this.game.pieceIndex, drill: true, shown: !!h.cells });
      if (h.cells) this.showHintNote(h.text, '');
      else this.say(h.text);
      this.requestRender();
      return;
    }
    const g = this.game;
    const token = ++this.hintToken;
    const board = g.board.slice();
    const pairs = [g.pair, ...g.nextPairs(2)];
    const at = g.pieceIndex;
    const t0 = performance.now();
    this.hooks.hintBtn.disabled = true;
    this.say('Pensando la mejor jugada…');
    try {
      const r = await this.ai.hint({ board, pairs });
      if (token !== this.hintToken || g !== this.game || g.pieceIndex !== at) return;
      this.hint = { cells: placementCells(board, pairs[0], r.best.col, r.best.rot), style: 'hint' };
      this.say('');
      this.hintPlan = { index: at, col: r.best.col, rot: r.best.rot, plan: r.plan };
      this.hintedPieces.add(at);
      tlog('hint', {
        gid: this.meta.id, i: at, col: r.best.col, rot: r.best.rot, chain: r.best.chain, principle: r.principle ? r.principle.id : null, plan: !!r.plan, ms: Math.round(performance.now() - t0),
      });
      this.showHintNote(`Pista: ${r.principle ? r.principle.short : r.reason}`, '', r.plan, r.principle);
      this.requestRender();
    } catch {
      if (token === this.hintToken) this.say('No pude calcular la pista. Probá de nuevo.');
    } finally {
      this.hooks.hintBtn.disabled = false;
    }
  }

  /** Labels that name an idea (Visión sub-label, the chain counters) follow the concepts he has met. */
  syncConceptCopy() {
    const chain = this.allowedNow().has('chain');
    if (!this.visionOn) $('#vision-sub').textContent = chain ? 'ver cadena' : 'ver grupos';
    for (const id of ['#s-chain', '#s-max']) $(id).parentElement.hidden = !chain;
  }

  /** The stage he has reached on the path (free play never names an idea he has not met), or null when unknown. */
  reachedStage() {
    try {
      const pos = position(store.path);
      return pos.endless ? 10 : pos.stage.id;
    } catch { return null; }
  }

  /** Today's focus as a tiny chip in the top bar (null clears it). */
  setFocus(id) {
    this.focus = FOCI[id] ? id : null;
    const chip = $('#focus-chip');
    chip.innerHTML = '';
    chip.hidden = !this.focus;
    if (!this.focus) return;
    chip.append(focusIcon(this.focus, 18), Object.assign(document.createElement('span'), { textContent: FOCI[this.focus].short }));
    chip.title = `Hoy mirá esto: ${FOCI[this.focus].line}`;
  }

  setLive(on) {
    this.live = on;
    this.hooks.liveBtn.setAttribute('aria-pressed', String(on));
    $('#live-sub').textContent = on ? 'prendido' : 'apagado';
    if (!on) this.hideChip();
  }

  async analyzeLast(entry) {
    if (!this.live || (this.mode === 'versus' && this.vs.coachLocked())) return;
    const g = this.game;
    const token = ++this.chipToken;
    const n = g.moveLog.length;
    const pairs = [entry.pair, g.sequence.pairAt(entry.index + 1), g.sequence.pairAt(entry.index + 2)];
    try {
      const r = await this.ai.analyzeMove({
        board: entry.boardBefore, pairs, col: entry.col, rot: entry.rot, index: entry.index,
      });
      if (token !== this.chipToken || g !== this.game || g.moveLog.length !== n || !this.live) return;
      if (this.mode === 'versus') { this.showChip(r); return; }
      // The quiet coach: silent unless this move deserves a word (see coach/policy.js).
      const earlier = g.moveLog.reduce((m, x) => (x.index < entry.index ? Math.max(m, x.chain || 0) : m), 0);
      const known = this.path && this.path.p ? this.path.p.setIds('principlesSeen') : [];
      // The coach game answers every move (mentor.js); every other game keeps the quiet coach (policy.js).
      const d = this.coachGame
        ? { say: mentorSay({ analysis: r, chain: entry.chain, pair: entry.pair, allowed: this.allowedNow(), known }), history: this.coachHist }
        : decide(this.coachHist, {
          analysis: r, chain: entry.chain, focus: this.focus, target: this.targetNow(), priorBest: this.priorBest, firedBefore: earlier, allowed: this.allowedNow(), known,
        });
      this.coachHist = d.history;
      tlog('grade', {
        gid: this.meta.id,
        i: entry.index,
        grade: r.grade,
        loss: r.loss,
        principle: r.principle ? r.principle.id : null,
        longer: r.longer || 0,
        best: r.best,
        bestChain: r.bestChain,
        tag: r.tag ? r.tag.text : null,
        said: d.say ? d.say.kind : null,
        code: d.say ? d.say.code || null : null,
      });
      this.revealData = null;
      // The hold reveal exists only when it shows something: the steps of a chain he left ready, or the board of a move.
      if (d.say && d.say.kind === 'praise' && d.say.reveal && entry.chain === 0) {
        const rv = chainReveal({ board: g.board.slice(), placed: placementCells(entry.boardBefore, entry.pair, entry.col, entry.rot) });
        this.revealData = rv && rv.annotations ? rv : null;
      }
      if (d.say && this.quietNext !== entry.index) {
        if (d.say.kind !== 'praise') {
          this.revealData = revealFor({
            board: entry.boardBefore,
            pair: entry.pair,
            best: { col: r.best.col, rot: r.best.rot },
            tag: d.say.tag,
            user: { col: entry.col, rot: entry.rot },
            popped: d.say.code === 'wasted' && entry.chain > 0,
          });
        }
        this.showChip({
          purpose: d.say.purpose || null,
          grade: TONE[d.say.kind], headline: d.say.text, why: d.say.why, tag: d.say.tag, bestCol: d.say.bestCol, kind: d.say.kind, fresh: d.say.fresh,
        });
        tlog('note_shown', {
          note: this.noteId, kind: d.say.kind, gid: this.meta.id, i: entry.index, principle: d.say.principle || null, text: d.say.text, grade: TONE[d.say.kind], why: !!d.say.why, reveal: !!this.revealData, inline: $('#coach').classList.contains('why-inline'),
        });
        if (d.say.principle) this.notePrinciple(d.say.principle);
      }
    } catch { /* the chip is optional */ }
  }

  showChip(r) {
    const chip = $('#coach-chip');
    this.syncClock();
    this.noteId++;
    chip.dataset.grade = r.grade;
    $('#chip-text').textContent = r.headline;
    // What the move does for him (coach/purpose.js): a short one shows right here with its highlights on the board;
    // a long one, the chain preview and "Ver la mejor" wait behind "por qué".
    const pu = r.purpose && r.purpose.text ? r.purpose : null;
    this.whyData = pu ? { pu, better: false } : null;
    const lay = pu ? whyLayout(pu) : { inline: false, hasMore: false };
    const why = pu ? pu.text : (r.why && r.why !== r.headline ? r.why : '');
    setChipText($('#chip-why'), why);
    $('#chip-why').hidden = !why;
    $('#coach').classList.toggle('why-inline', !!why && lay.inline);
    // The board shows what the line means only while he presses and holds the note (see bindHold).
    this.setHold(false);
    this.tags = null;
    // Only a move worth redoing mentions the swipe-up undo (and never where undo does not exist).
    clearTimeout(this.toastTimer);
    this.textOn = false;
    chip.hidden = false;
    this.syncCoach();
    this.chipData = r;
    this.fitChip(pu ? lay.hasMore : !!why);
    this.syncWhy();
    const hold = $('#chip-hold');
    const taught = store.path.setIds('holdHint').length;
    hold.hidden = !(this.revealData && taught < 3);
    if (!hold.hidden) store.path.add('holdHint', this.newId());
    if (this.mode === 'versus') this.toastTimer = setTimeout(() => this.hideChip(), 9000);
  }

  /** The live note is one short line; "por qué" shows the longer sentence, closed by default. */
  fitChip(hasWhy) {
    $('#coach').classList.remove('open');
    const more = $('#chip-more');
    more.hidden = !hasWhy;
    more.textContent = 'por qué';
    more.setAttribute('aria-expanded', 'false');
  }

  toggleChipMore() {
    const open = $('#coach').classList.toggle('open');
    if (open) tlog('porque_open', { where: 'chip', note: this.noteId, gid: this.meta.id });
    const more = $('#chip-more');
    more.textContent = open ? 'cerrar' : 'por qué';
    more.setAttribute('aria-expanded', String(open));
    if (!open && this.whyData) this.whyData.better = false;
    this.syncWhy();
  }

  /**
   * The purpose of the move on the board and in the note: the balls its text talks about glow, the trigger of a ready chain is
   * ghosted in its colour, and "por qué" offers the chain preview and the better move. Overlays never change the game; they show
   * while the note is up (and only with no clock running: nothing here is tappable under a falling piece).
   */
  syncWhy() {
    const w = this.whyData;
    const chip = $('#coach-chip');
    const acts = $('#chip-acts');
    const live = !!w && !chip.hidden && !this.syncClock();
    const open = $('#coach').classList.contains('open');
    const shown = live && (open || $('#coach').classList.contains('why-inline'));
    if (live && open) {
      const v = w.better && w.pu.better ? w.pu.better : w.pu;
      const planFor = v.plan ? v : null;
      $('#chip-prev').hidden = !planFor;
      if (planFor) $('#chip-prev').textContent = w.better ? v.previewLabel : w.pu.previewLabel;
      $('#chip-best').hidden = !w.pu.better;
      $('#chip-best').textContent = w.better ? 'Ver la mía' : 'Ver la mejor';
      setChipText($('#chip-why'), w.better && w.pu.better ? w.pu.better.text : w.pu.text);
      acts.hidden = $('#chip-prev').hidden && $('#chip-best').hidden;
    } else acts.hidden = true;
    if (!shown) this.whyView = null;
    else if (w.better && w.pu.better) {
      const b = w.pu.better;
      this.whyView = { board: b.board, marks: b.marks, ghost: b.ghost, picture: true };
    } else this.whyView = { marks: w.pu.marks, ghost: w.pu.ghost, picture: false };
    this.requestRender();
  }

  toggleWhyBetter() {
    if (!this.whyData || !this.whyData.pu.better) return;
    this.whyData.better = !this.whyData.better;
    tlog('why_view', { note: this.noteId, gid: this.meta.id, what: this.whyData.better ? 'best' : 'mine' });
    this.syncWhy();
  }

  /** The short animated preview of the chain the shown move fires or leaves ready (same frames as "Mirá cómo explotaría"). */
  previewWhy() {
    const w = this.whyData;
    if (!w || this.replay.active) return;
    const v = w.better && w.pu.better ? w.pu.better : w.pu;
    if (!v.plan) return;
    const frames = planFrames(v.plan).map((f, k, all) => (k === all.length - 1 ? f : { ...f, auto: k === 0 ? 1600 : 1400 }));
    tlog('why_view', { note: this.noteId, gid: this.meta.id, what: 'preview' });
    this.replay.open(frames, { src: 'why' });
  }

  hideChip() {
    $('#coach').classList.remove('open', 'why-inline');
    this.whyData = null;
    this.whyView = null;
    $('#chip-acts').hidden = true;
    this.chipToken++;
    this.holding = false;
    this.revealData = null;
    $('#coach-chip').classList.remove('holding');
    if (!$('#coach-chip').hidden) clearTimeout(this.toastTimer);
    $('#coach-chip').hidden = true;
    this.chipData = null;
    if (this.tags) { this.tags = null; this.requestRender(); }
    this.syncCoach();
  }

  // ---------- records and review ----------
  newId() {
    return `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  }

  makeRecord() {
    const g = this.game;
    const m = this.meta;
    return {
      id: m.id,
      date: Date.now(),
      seed: g.seed,
      numColors: g.numColors,
      speed: g.speed,
      startIndex: m.startIndex,
      startBoard: m.startBoard,
      score: g.score,
      maxChain: g.maxChain,
      pieces: g.pieces,
      moves: movesFromGame(g).map((mv) => ({ ...mv, index: m.startIndex + mv.index })),
      saved: true,
    };
  }

  persistGame() {
    if (!this.game || this.mode !== 'practice' || this.game.pieces < 3) return;
    const rec = this.makeRecord();
    if (this.lastSavedKey === `${rec.id}:${rec.pieces}`) return;
    this.lastSavedKey = `${rec.id}:${rec.pieces}`;
    saveGameRecord(rec);
  }

  openReview(returnTo) {
    if (!this.game) return;
    this.persistGame();
    const rec = this.makeRecord();
    if (this.mode === 'versus') rec.saved = false; // match reviews are not kept in the past-games list
    const key = `${rec.id}:${rec.pieces}`;
    if (this.analysisCache && this.analysisCache.key === key) rec.analysis = this.analysisCache.results;
    this.review.open(rec, returnTo, (results) => { this.analysisCache = { key, results }; });
  }

  leaveReview(returnTo) {
    this.show(returnTo);
    if (returnTo === 'game') requestAnimationFrame(() => this.layout());
  }

  startFromPosition(record, i) {
    const m = record.moves[i];
    this.persistGame();
    this.review.stopPlay();
    const speed = this.data.settings.speed;
    this.setMode('practice');
    this.game = new Game({
      seed: record.seed,
      numColors: record.numColors,
      speed,
      sequence: offsetSequence(record.seed, record.numColors, m.index),
      board: m.board,
    });
    this.meta = { id: this.newId(), startIndex: m.index, startBoard: m.board };
    this.data.games++;
    saveData(this.data);
    this.afterNewGame();
    this.show('game');
    this.logStart('position');
    this.events.dispatchEvent(new CustomEvent('start', { detail: { seed: record.seed, settings: this.data.settings, fromPosition: true } }));
  }

  renderPast() {
    const games = loadGames();
    $('#past').hidden = games.length === 0;
    const fmt = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const ul = $('#past-list');
    ul.innerHTML = '';
    games.forEach((rec, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'past-item';
      b.textContent = `${fmt.format(new Date(rec.date))} · ${rec.pieces} piezas · cadena ${rec.maxChain ? `x${rec.maxChain}` : '-'}`;
      b.addEventListener('click', () => this.review.open(games[i], 'free'));
      li.append(b);
      ul.append(li);
    });
  }

  // ---------- DOM ----------
  setStat(sel, v) {
    $(sel).textContent = v;
  }

  recordText() {
    const d = this.data;
    return `Mejor cadena: ${d.bestChain ? `x${d.bestChain}` : '-'} · Mejor puntaje: ${d.bestScore} · Partidas: ${d.games}`;
  }

  renderRecord() {
    $('#record').textContent = this.data.games ? this.recordText() : '';
  }

  updateStats() {
    const g = this.game;
    this.setStat('#s-score', g.score);
    this.setStat('#s-chain', this.shownChain);
    this.setStat('#s-max', g.maxChain);
  }

  /** Wide screens (a desktop, a tablet or a phone on its side): board in the middle, numbers and next pairs beside it. */
  isWide() { return this.wideQuery.matches; }

  /** Phones keep the numbers and the next pairs in the header band; wide screens move them to the gutters beside the board. */
  placeHud(wide) {
    const stats = $('#stats');
    const nb = $('#next-box');
    // against the machine the right gutter belongs to its board, so the next pairs go under the numbers on the left
    const [statsHome, nbHome] = wide ? [$('.gut-l'), this.mode === 'versus' ? $('.gut-l') : $('.gut-r')] : [$('.hud-l'), null];
    if (stats.parentElement !== statsHome) statsHome.append(stats);
    if (wide) { if (nb.parentElement !== nbHome) nbHome.append(nb); } else if (nb.parentElement !== $('.hud')) $('.hud').insertBefore(nb, $('.hud-r'));
  }

  layout() {
    if (this.screen !== 'game') return;
    const wide = this.isWide();
    this.placeHud(wide);
    const scr = $('#screen-game');
    // The next pairs scale with the screen, not with the board: big enough to read at a glance, and the header band is as tall as they are.
    let ns;
    if (wide) ns = Math.floor(Math.max(22, Math.min(52, scr.clientHeight * (this.mode === 'versus' ? 0.055 : 0.07), $('#next-box').parentElement.clientWidth / 2.3)));
    else ns = Math.floor(Math.max(28, Math.min(50, scr.clientWidth * 0.105, scr.clientHeight * 0.048)));
    scr.style.setProperty('--hud-h', wide ? '' : `${Math.max(84, Math.ceil(ns * NEXT_ROW_H) + 4)}px`);
    const wrap = $('#board-wrap');
    const w = wrap.clientWidth;
    const h = wrap.clientHeight - (this.mode === 'versus' ? PEND_H : 0);
    if (!w || !h) return;
    this.renderer.nextSize = ns;
    this.renderer.nextRow = !wide;
    this.renderer.resize(w, h);
    if (this.mode === 'versus') {
      $('#pend-you').style.width = `${this.renderer.cell * 6}px`;
      this.vs.layout();
    }
    this.requestRender();
  }

  // ---------- loop ----------
  buildView() {
    const g = this.game;
    if (this.frame) return this.replay.active ? this.replay.view(this.frame) : { board: this.frame.board, texts: [], annotations: this.frame.annotations, marks: this.frame.marks, tags: this.frame.tags };
    const view = {
      board: g.board, texts: this.texts, annotations: this.annotations, fx: this.fx.alive ? this.fx : null,
    };
    if (this.guided && this.mode === 'practice' && supportAt(g.speed).dangerCue && colHeight(g.board, DEATH_X) >= DANGER_FROM) view.danger = true;
    if (this.hint && !this.anim) view.marks = [this.hint];
    if (this.tags && !this.anim) view.tags = this.tags;
    const wv = this.whyView;
    if (wv && !this.anim && !this.holding) {
      if (wv.picture) view.board = wv.board; // the better move written on the position as it was
      view.marks = [...(view.marks || []), ...wv.marks];
      if (wv.ghost) view.annotations = { ...(view.annotations || {}), trigger: wv.ghost };
    }
    if (this.holding && this.revealData && !this.anim) {
      if (this.revealData.board) { view.board = this.revealData.board; view.marks = []; } // a lone pop: the board as it was
      view.marks = [...(view.marks || []), ...this.revealData.marks];
      view.tags = [...(view.tags || []), ...this.revealData.tags];
      if (this.revealData.annotations) view.annotations = this.revealData.annotations;
    }
    const a = this.anim;
    if (a) return frameView(a, this.motion, view);
    if (!g.over && !(this.mode === 'drill' && g.pieceIndex >= this.drillPairs) && !this.hidePiece) {
      view.piece = this.glidePiece(g);
      const gh = g.ghost;
      if (gh && gh.y !== g.piece.y) { view.ghost = gh; this.noteGhost(); }
      if (this.holding && this.revealData && this.revealData.board) { delete view.piece; delete view.ghost; }
      if (wv && wv.picture && !this.holding) { delete view.piece; delete view.ghost; }
    }
    return view;
  }

  /**
   * The falling pair as drawn: between two gravity steps it glides down instead of jumping a row. Only the drawing moves; the
   * game keeps its own whole-row y (input, locking and the log never see the fraction). Resting pieces, zen and reduced
   * motion draw the plain cell position.
   */
  glidePiece(g) {
    const p = g.piece;
    const pv = this.pv;
    let frac = 0;
    if (g.speed !== 'zen' && !this.reducedQuery.matches && !g.resting) frac = Math.min(0.999, g.fallAcc / SPEEDS[g.speed].fall);
    pv.x = p.x; pv.y = p.y - frac; pv.rot = p.rot; pv.a = p.a; pv.c = p.c;
    pv.squash = 0;
    this.glideNow = frac;
    return pv;
  }

  loop(now) {
    const dt = Math.min(64, now - this.last);
    this.last = now;
    if (this.screen === 'game' && this.game) {
      if (this.mode === 'versus') this.vs.update(dt);
      if (this.replay.active) this.replay.update(dt);
      if (!this.paused && !this.frame && !this.hold) {
        this.input.update(dt);
        this.tickClock(dt);
        if (this.anim) this.advance(dt);
        else if (!this.game.over && !this.inputLocked && !(this.mode === 'versus' && this.vs.match.winner)) {
          // Input off = the game is over or answered (result sheet, verdict): gravity must not place one more piece behind it.
          const r = this.game.tick(dt);
          if (r) this.begin(r);
          else if (this.game.speed !== 'zen') this.requestRender();
        }
        if (this.texts.length) {
          for (const t of this.texts) t.age += dt;
          this.texts = this.texts.filter((t) => t.age < t.dur);
          this.requestRender();
        }
        if (this.fx.alive) {
          this.fx.update(dt);
          this.requestRender();
        }
      }
      if (this.dirty) {
        this.dirty = false;
        this.renderer.reduced = this.reducedQuery.matches;
        const view = this.buildView();
        for (const t of this.texts) t.t = t.age / t.dur;
        this.renderer.render(view);
        this.renderNextFor();
      }
      if (this.mode === 'versus') this.vs.render();
    }
    requestAnimationFrame((t) => this.loop(t));
  }

  /** "Contrarreloj": count the clock down while the game runs; the path ends the game on 'timeup'. */
  tickClock(dt) {
    if (this.timeLeft === null || this.timeUpFired || this.game.over || this.inputLocked) return;
    this.timeLeft -= dt;
    const sec = Math.max(0, Math.ceil(this.timeLeft / 1000));
    if (sec !== this.timeShown) {
      this.timeShown = sec;
      this.events.dispatchEvent(new Event('tick'));
    }
    if (this.timeLeft <= 0) {
      this.timeUpFired = true;
      this.events.dispatchEvent(new Event('timeup'));
    }
  }

  renderNextFor() {
    const g = this.game;
    if (g.over) return;
    // While a lock result is animating, g.pair is already the next piece, which is correct.
    let next = g.nextPairs(2);
    if (this.mode === 'drill') next = next.slice(0, Math.max(0, this.drillPairs - g.pieceIndex - 1));
    $('#next-box').hidden = this.mode === 'drill' && next.length === 0;
    this.renderer.renderNext(next);
  }
}

