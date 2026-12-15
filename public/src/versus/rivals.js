// CPU rivals: a recognisable playing style on top of a base level, each matched to the question its stage asks.
// Pure data (only the concept gate is imported) so the worker, the UI and the tests share it. cpu.js merges a rival over its level
// (resolveCpu); `style` replaces the level's search/fire rule, `rungs` ramp the difficulty with the stage rung
// (zen = by turns is the gentlest, then slow, normal, fast).
//
// The copy never names an idea before its stage (concepts.js): all three rivals live in stage 7 or later,
// where chains and stones are already taught.
//
// fire rule fields (see cpu.js chooseMove):
//   min      fire chains of at least this size
//   threat   also fire any chain of 2+ when this many stones are queued against it
//   high     also fire any chain of 2+ when one of its columns is this tall
//   counter  also fire any chain of 2+ the moment stones are queued against it

export const RIVALS = [
  {
    id: 'apurada',
    name: 'Apurada',
    blurb: 'Dispara apenas puede, aunque la cadena sea chica.',
    tip: 'Mantené el tablero limpio y frená sus piedras con cadenas chicas tuyas.',
    level: 1,
    style: {
      depth: 2, beam: 8, goal: 'build', fire: { min: 2 }, disrupt: 0,
    },
    rungs: {
      zen: { noise: 0.55, slip: 12, delay: 2500 },
      slow: { noise: 0.3, slip: 7, delay: 2000 },
      normal: { noise: 0.1, delay: 1500 },
      fast: { noise: 0.05, delay: 1100 },
    },
  },
  {
    id: 'paciente',
    name: 'Paciente',
    blurb: 'Arma una cadena larga y la dispara tarde.',
    tip: 'Si la ves armando, disparale primero o armá una más larga que la suya.',
    level: 2,
    style: {
      depth: 2, beam: 12, goal: 'build', fire: { min: 5, threat: 8, high: 10 }, disrupt: 0,
    },
    rungs: {
      zen: { noise: 0.5, slip: 12, delay: 2500 },
      slow: { noise: 0.28, slip: 7, delay: 1900 },
      normal: { noise: 0.08, delay: 1400 },
      fast: { noise: 0.05, delay: 1000 },
    },
  },
  {
    id: 'contragolpe',
    name: 'Contragolpe',
    blurb: 'Guarda una cadena lista y te contesta cuando le tirás piedras.',
    tip: 'Mandale piedras cuando acaba de disparar, o con una cadena más grande que la suya.',
    level: 2,
    style: {
      depth: 2, beam: 12, goal: 'build', fire: { min: 6, high: 10, counter: true }, disrupt: 0,
    },
    rungs: {
      zen: { noise: 0.45, slip: 12, delay: 2200 },
      slow: { noise: 0.25, slip: 7, delay: 1700 },
      normal: { noise: 0.06, delay: 1300 },
      fast: { noise: 0.04, delay: 1000 },
    },
  },
];

import { allows } from '../path/concepts.js';

export const rivalInfo = (id) => RIVALS.find((r) => r.id === id) || null;
export const RIVAL_IDS = RIVALS.map((r) => r.id);

/** What the learner may read about a rival at a stage: {name, blurb, tip}, each text empty when it would name a later idea. */
export function rivalCopy(id, allowed = null) {
  const r = rivalInfo(id);
  if (!r) return null;
  const ok = (t) => (allows(t, allowed) ? t : '');
  return { name: r.name, blurb: ok(r.blurb), tip: ok(r.tip) };
}
