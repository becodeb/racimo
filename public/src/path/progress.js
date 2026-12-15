// Path progress, derived from the `path` bag of the progress store (merge-safe by construction):
//   set  stagesDone / phasesDone / cardsSeen / welcomed   union of ids (a monotonic "done")
//   log  checkpoints  {id, stage, phase, passed}          one entry per checkpoint try, union by id
//   log  metrics      {id (game id), stage, pieces, lone, grade, chain, pot, covered, isolated}
// Everything below takes `p`, the store.path API (has/add/log/upsert/newId), and never keeps state of its own,
// so two devices that merged their documents always agree on where the player is.

import {
  STAGES, ENDLESS, CHECKPOINT, stageById, phaseKey, stageOfLesson, phaseOf, phaseNeed, rungsOf,
} from './stages.js';
import { lonePer30 } from './goals.js';

const byNewest = (a, b) => (b.t - a.t) || (a.id < b.id ? 1 : -1);

// ---------- checkpoints ----------

/** Tries of one phase, newest first. */
export function tries(p, stageId, phaseId) {
  return p.log('checkpoints').filter((e) => e.stage === stageId && e.phase === phaseId).sort(byNewest);
}

/** {need, of, last: [bool newest first, up to 3], passes, done} for a list of tries (newest first). */
export function checkpointStatus(list, need = CHECKPOINT.need) {
  const last = list.slice(0, CHECKPOINT.of).map((e) => !!e.passed);
  const passes = last.filter(Boolean).length;
  return { need, of: CHECKPOINT.of, last, passes, done: passes >= need };
}

/** Checkpoint status of one phase (its own `need`: the rungs of the speed ladder ask for different cushions). */
export function phaseStatus(p, stageId, phaseId) {
  const stage = stageById(stageId);
  return checkpointStatus(tries(p, stageId, phaseId), phaseNeed(stage ? phaseOf(stage, phaseId) : null));
}

/** Done = the sticky fact in the set (survives the log cap and travels with the document) or the tries say so. */
export function phaseDone(p, stageId, phaseId) {
  return p.has('phasesDone', phaseKey(stageId, phaseId)) || phaseStatus(p, stageId, phaseId).done;
}

export function stageDone(p, stage) {
  if (stage.endless) return false;
  return p.has('stagesDone', String(stage.id)) || stage.phases.every((ph) => phaseDone(p, stage.id, ph.id));
}

/** Where the player is: the first stage (and phase) not done. After stage 9: the endless tail. */
export function position(p) {
  for (const stage of STAGES) {
    if (stageDone(p, stage)) continue;
    const phase = stage.phases.find((ph) => !phaseDone(p, stage.id, ph.id)) || stage.phases[stage.phases.length - 1];
    return { stage, phase, endless: false };
  }
  return { stage: ENDLESS, phase: ENDLESS.phases[0], endless: true };
}

/**
 * The speed ladder of a stage with where the player is on it: [{id, speed, label, state}] with state 'done' (that
 * rung passed), 'now' (the rung the next game is played at) or 'locked'. Empty for stages without a ladder.
 */
export function ladderState(p, stage) {
  const rungs = rungsOf(stage);
  const all = stageDone(p, stage);
  let now = true;
  return rungs.map((r) => {
    const done = all || phaseDone(p, stage.id, r.id);
    const state = done ? 'done' : now ? 'now' : 'locked';
    if (!done) now = false;
    return { ...r, state };
  });
}

/** Write the derived "done" facts into the sets, so they survive the log cap and travel with the document. */
export function settle(p) {
  for (const stage of STAGES) {
    for (const ph of stage.phases) {
      if (!p.has('phasesDone', phaseKey(stage.id, ph.id)) && phaseStatus(p, stage.id, ph.id).done) {
        p.add('phasesDone', phaseKey(stage.id, ph.id));
      }
    }
    if (!p.has('stagesDone', String(stage.id)) && stage.phases.every((ph) => p.has('phasesDone', phaseKey(stage.id, ph.id)))) {
      p.add('stagesDone', String(stage.id));
    }
  }
}

/**
 * Record one checkpoint try. Returns {phaseDone, stageDone, status}: the two flags are true only when this
 * try is the one that completed the phase / stage.
 */
export function recordTry(p, { stageId, phaseId, passed, id }) {
  const stage = stageById(stageId);
  const wasPhase = phaseDone(p, stageId, phaseId);
  const wasStage = stageDone(p, stage);
  p.upsert('checkpoints', { id: id || p.newId(), stage: stageId, phase: phaseId, passed: passed ? 1 : 0 });
  settle(p);
  const status = phaseStatus(p, stageId, phaseId);
  return {
    phaseDone: !wasPhase && phaseDone(p, stageId, phaseId),
    stageDone: !wasStage && stageDone(p, stage),
    status,
  };
}

// ---------- metrics ----------

/** Newest first. */
export function metricsList(p) {
  return p.log('metrics').slice().sort(byNewest);
}

export function recordMetrics(p, gameId, stageId, m) {
  return p.upsert('metrics', { id: gameId, stage: stageId, ...m });
}

const avg = (xs, f) => (xs.length ? xs.reduce((s, x) => s + f(x), 0) / xs.length : 0);

/** The player's weakest point over the last 5 games: {code, text} or null when there is no data. */
export function weakPoint(list) {
  const recent = list.slice(0, 5);
  if (!recent.length) return null;
  if (avg(recent, lonePer30) > 3) return { code: 'lone', text: 'Tu punto flojo: reventar grupos sueltos.' };
  if (avg(recent, (m) => m.covered) >= 2) return { code: 'covered', text: 'Tu punto flojo: tapar el disparador.' };
  if (avg(recent, (m) => m.isolated / Math.max(1, m.pieces)) >= 0.25) return { code: 'isolated', text: 'Tu punto flojo: dejar bolitas sueltas.' };
  if (avg(recent, (m) => m.grade) < 150) return { code: 'grade', text: 'Tu punto flojo: elegir la jugada que mejor te deja.' };
  return { code: 'none', text: 'Vas parejo: lo que sigue es alargar la cadena.' };
}

/** Series for the sparklines, oldest first, last `n` games. */
export function series(list, n = 10) {
  const recent = list.slice(0, n).reverse();
  return {
    lone: recent.map((m) => Math.round(lonePer30(m) * 10) / 10),
    grade: recent.map((m) => m.grade / 100),
    chain: recent.map((m) => m.chain),
    pot: recent.map((m) => m.pot),
  };
}

// ---------- the free modes under "Más" ----------

const lastPhaseReached = (p, pos, fn) => {
  const out = [];
  for (const s of STAGES) {
    for (const ph of s.phases) {
      if (s.id < pos.stage.id || (s.id === pos.stage.id && ph.id <= pos.phase.id) || pos.endless) out.push(fn(s, ph));
    }
  }
  return out;
};

/**
 * What "Más" offers right now:
 * { lessons: Set of reached lesson ids, practice, pattern, vs: {open, maxLevel, realtime}, lines: {mode: text} }
 */
export function freeModes(p, pos = position(p)) {
  const open = (id) => stageDone(p, stageById(id));
  const unlockLine = (id) => `Se abre al terminar la etapa ${id}: ${stageById(id).title}.`;
  const lessons = new Set();
  for (const s of STAGES) if (pos.endless || s.id <= pos.stage.id) for (const l of s.lessons) lessons.add(l);
  const levels = lastPhaseReached(p, pos, (s, ph) => (ph.goal.type === 'beatCpu' ? ph.goal.level : 0));
  const realtime = lastPhaseReached(p, pos, (s, ph) => (ph.goal.type === 'beatCpu' && ph.goal.tempo === 'realtime' ? 1 : 0));
  const modes = {
    lessons,
    practice: open(1),
    pattern: open(2),
    // "¿Dónde va?" is the session warm-up from stage 2 on, so it opens when the path reaches stage 2
    speed: pos.endless || pos.stage.id >= 2,
    vs: { open: open(6), maxLevel: Math.max(1, ...levels), realtime: realtime.some(Boolean) },
  };
  modes.lines = {
    practice: modes.practice ? '' : unlockLine(1),
    pattern: modes.pattern ? '' : unlockLine(2),
    speed: modes.speed ? '' : 'Se abre al llegar a la etapa 2: Primera cadena.',
    vs: modes.vs.open ? '' : unlockLine(6),
  };
  return modes;
}

/** "Se abre en la etapa N" for a lesson that is not reached yet. */
export function lessonLine(lessonId) {
  const s = stageOfLesson(lessonId);
  return s ? `Se abre en la etapa ${s.id}: ${s.title}.` : '';
}
