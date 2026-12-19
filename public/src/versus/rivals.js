// CPU rivals: a recognisable playing style on top of a base level, each matched to the question its stage asks.
// Pure data (only the concept gate is imported) so the worker, the UI and the tests share it. cpu.js merges a rival over its level
// (resolveCpu); `style` replaces the level's search/fire rule, `rungs` ramp the difficulty with the stage rung
// (zen = by turns is the gentlest, then slow, normal, fast).
//
// The copy never names an idea before its stage (concepts.js). The first three rivals live in stage 7 or later, where chains
// and stones are already taught; the five of the ladder's second row (T34) are read earlier, so their copy only names chains.
//
// fire rule fields (see cpu.js chooseMove):
//   min      fire chains of at least this size
//   threat   also fire any chain of 2+ when this many stones are queued against it
//   high     also fire any chain of 2+ when one of its columns is this tall
//   counter  also fire any chain of 2+ the moment stones are queued against it
//   small    (T34) among the chains it would fire, take the smallest first
//   match    (T34) fire only to answer queued stones, with the chain that sends about as many back (and when `high`)
//   sure     (T34) never fumbles a firing move: the noise only touches the moves that do not fire
// other style fields:
//   target   chain length the search values (build goal); longer chains add nothing, so it stays at small chains
//   lean     {side, look}: with nothing to fire, among its best `look` quiet moves it stacks the one that leans most to `side`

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
  {
    id: 'torre',
    name: 'Torre',
    blurb: 'Apila alto de un solo lado y deja el otro casi vacío.',
    tip: 'Tiene una torre y casi nada al lado: mandale cadenas seguidas y se llena.',
    level: 2,
    style: {
      depth: 2, beam: 12, goal: 'build', fire: { min: 4, high: 9 }, lean: { side: 'left', look: 10 }, disrupt: 0,
    },
    rungs: {
      zen: { noise: 0.4, slip: 12, delay: 2300 },
      slow: { noise: 0.25, slip: 7, delay: 1800 },
      normal: { noise: 0.08, delay: 1400 },
      fast: { noise: 0.05, delay: 1000 },
    },
  },
  {
    id: 'avara',
    name: 'Avara',
    blurb: 'Junta y junta, y no dispara hasta tener una cadena enorme.',
    tip: 'Apurala: mandale una cadena chica enseguida, antes de que arme la grande.',
    level: 2,
    style: {
      depth: 3, beam: 14, goal: 'build', fire: { min: 6, high: 11 }, disrupt: 0,
    },
    rungs: {
      zen: { noise: 0.3, slip: 12, delay: 2300 },
      slow: { noise: 0.18, slip: 7, delay: 1800 },
      normal: { noise: 0.06, delay: 1400 },
      fast: { noise: 0.04, delay: 1000 },
    },
  },
  {
    id: 'espejo',
    name: 'Espejo',
    blurb: 'Te contesta apenas disparás, con una cadena parecida a la tuya.',
    tip: 'Disparale justo después de que dispare ella: se queda sin nada para contestar.',
    level: 2,
    style: {
      depth: 3, beam: 14, goal: 'build', target: 3, fire: { match: true, high: 10 }, disrupt: 0,
    },
    rungs: {
      zen: { noise: 0.3, slip: 12, delay: 2300 },
      slow: { noise: 0.18, slip: 7, delay: 1800 },
      normal: { noise: 0.06, delay: 1400 },
      fast: { noise: 0.04, delay: 1000 },
    },
  },
  {
    id: 'llovizna',
    name: 'Llovizna',
    blurb: 'Dispara cadenas de 2 una tras otra, sin parar.',
    tip: 'Hacé una cadena grande: una sola vale más que un montón de chiquitas.',
    level: 1,
    style: {
      depth: 2, beam: 8, goal: 'build', target: 2, fire: { min: 2, small: true }, disrupt: 0,
    },
    rungs: {
      zen: { noise: 0.4, slip: 12, delay: 2300 },
      slow: { noise: 0.25, slip: 7, delay: 1800 },
      normal: { noise: 0.06, delay: 1300 },
      fast: { noise: 0.04, delay: 1000 },
    },
  },
  {
    id: 'caotica',
    name: 'Caótica',
    blurb: 'Juega medio al azar, pero cuando dispara no falla.',
    tip: 'Cuando se desordena es tu momento: armá mientras ella improvisa.',
    level: 3,
    style: {
      depth: 3, beam: 16, goal: 'build', fire: { min: 3, sure: true }, disrupt: 0,
    },
    rungs: {
      zen: { noise: 0.6, slip: 20, delay: 2300 },
      slow: { noise: 0.5, slip: 14, delay: 1800 },
      normal: { noise: 0.4, slip: 10, delay: 1300 },
      fast: { noise: 0.35, slip: 8, delay: 1000 },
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
