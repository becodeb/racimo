// The guided path as data: nine stages (plus an endless tail), one new idea each (see concepts.js), each with a one-sentence "why",
// the lessons it teaches, and one or more phases. A phase is one measurable game goal.
//
// Goal types (evaluated in goals.js from the game record and its analysis):
//   {type: 'lonePopsAtMost', pieces, max}              single-step pops (chain 1) in the first `pieces` pieces
//   {type: 'fireChainAtLeast', n, selfBuilt?, keepTrigger?, speed?}
//                                                      a chain of n or more, built on a fresh board (selfBuilt),
//                                                      with no "tapaste el disparador" move before it (keepTrigger)
//   {type: 'beatCpu', level, tempo, speed?, rival?}    win a versus match ('turns' | 'realtime'), at that rung; `rival` is
//                                                      the CPU's style (versus/rivals.js), it never changes how a try is judged
// A phase passes its checkpoint with the goal met in `need` of the last 3 tries (default 2, see progress.js).
//
// The speed ladder: stages 2-8 (and 9) walk a ladder of phases, one per rung of game speed (stage 1 is a single zen
// rung, stage 7 has two ladders: stones, then fire-or-build). Phase 1 of stages 2-7
// is the original zen game ("understand": coach on, hints allowed), so the checkpoint tries people already have
// are rung 1 and still count. A pass at a rung opens the next one; the stage is done when its last rung passes.
// The rung of a phase is its game speed (zen, slow, normal, fast), see RUNG_LABEL and rungsOf.
// `game` is what the session runner starts: mode 'practice' (speed, maxPieces) or 'versus' (level, tempo);
// colours are always 4, the stage decides everything (no seed, no colour or speed choice inside the path).

export const GOAL_TYPES = ['lonePopsAtMost', 'fireChainAtLeast', 'beatCpu'];
export const CHECKPOINT = { need: 2, of: 3 };

const practice = (speed, extra = {}) => ({ mode: 'practice', speed, ...extra });
const versus = (level, tempo, speed = 'zen', rival = undefined) => ({
  mode: 'versus', level, tempo, speed, ...(rival ? { rival } : {}),
});

/** Rungs of the ladder: how much a pass at each one is worth. Zen and slow are the learning rungs (one pass opens the
 * next); normal is the first speed that looks like the real game, so it asks for 2 of the last 3. */
export const RUNG_NEED = { zen: 1, slow: 1, normal: 2, fast: 2 };
export const RUNG_LABEL = { zen: 'Sin reloj', slow: 'Lento', normal: 'Normal', fast: 'Rápido' };
const RUNG_SUFFIX = { zen: '', slow: ' En velocidad Lenta.', normal: ' En velocidad Normal.', fast: ' En velocidad Rápida.' };

/** zen -> slow -> normal phases of one skill: the same goal, the same game, rising speed. */
const ladder = (goal, goalText, maxPieces, speeds = ['zen', 'slow', 'normal']) => speeds.map((speed, i) => ({
  id: i + 1,
  need: RUNG_NEED[speed],
  goal: { ...goal, speed },
  game: practice(speed, { maxPieces }),
  goalText: `${goalText}${RUNG_SUFFIX[speed]}`,
}));

/** The same ladder for a versus stage: by turns (no clock), then real time at Lento, then real time at Normal. */
const VS_RUNGS = [['zen', 'turns'], ['slow', 'realtime'], ['normal', 'realtime']];
const VS_SUFFIX = { zen: ', por turnos.', slow: ', en tiempo real y velocidad Lenta.', normal: ', en tiempo real y velocidad Normal.' };
const vsLadder = (level, name, offset = 0, question = '', rival = undefined) => VS_RUNGS.map(([speed, tempo], i) => ({
  id: offset + i + 1,
  need: RUNG_NEED[speed],
  goal: { type: 'beatCpu', level, tempo, speed, ...(rival ? { rival } : {}) },
  game: versus(level, tempo, speed, rival),
  question,
  goalText: `Ganale a la máquina ${name}${VS_SUFFIX[speed]}`,
}));

export const STAGES = [
  {
    id: 1,
    title: 'Ver los grupos',
    why: 'Antes de nada hay que mirar los grupos: cuáles están cerca de juntarse y cuáles conviene dejar en paz.',
    lessons: ['juntar'],
    coach: true,
    // A short intro: one rung without a clock. The speed ladder starts with the first idea that needs it (stage 2).
    phases: [{
      id: 1,
      need: RUNG_NEED.zen,
      goal: { type: 'lonePopsAtMost', pieces: 12, max: 1, speed: 'zen' },
      game: practice('zen', { maxPieces: 12 }),
      goalText: 'Poné 12 piezas y reventá, como mucho, 1 grupo suelto.',
    }],
  },
  {
    id: 2,
    title: 'Primera cadena',
    why: 'Una cadena es un grupo que, al explotar, hace caer otro que también explota. Armá una a propósito.',
    lessons: ['cadena'],
    coach: true,
    phases: ladder({ type: 'fireChainAtLeast', n: 2, selfBuilt: true }, 'Armá y disparate una cadena de 2.', 40),
  },
  {
    id: 3,
    title: 'Escalera',
    why: 'La escalera es la forma más simple de que cada grupo apoye al siguiente.',
    lessons: ['escalera'],
    coach: true,
    phases: ladder({ type: 'fireChainAtLeast', n: 3, selfBuilt: true }, 'Armá y disparate una cadena de 3.', 40),
  },
  {
    id: 4,
    title: 'Sándwich',
    why: 'Un sándwich es un color encerrado entre dos bolitas de otro: al reventar el del medio, las dos mitades se juntan.',
    lessons: ['sandwich'],
    coach: true,
    phases: ladder({ type: 'fireChainAtLeast', n: 4, selfBuilt: true }, 'Armá y disparate una cadena de 4.', 40),
  },
  {
    id: 5,
    title: 'Disparador',
    why: 'El disparador es la bolita que empieza todo: si la tapás, la cadena se pierde.',
    lessons: ['disparador'],
    coach: true,
    phases: ladder({ type: 'fireChainAtLeast', n: 4, selfBuilt: true, keepTrigger: true }, 'Disparate una cadena de 4 sin haber tapado el disparador antes.', 40),
  },
  {
    id: 6,
    title: 'Plegado',
    why: 'El plegado apila la cadena en poco lugar, para que crezca sin tapar el disparador.',
    lessons: ['gtr'],
    coach: true,
    phases: ladder({ type: 'fireChainAtLeast', n: 5, selfBuilt: true }, 'Armá y disparate una cadena de 5.', 40),
  },
  {
    id: 7,
    title: 'Piedras y decidir',
    why: 'Las cadenas del otro te mandan piedras. Aprendé a pararlas, a sacarlas de tu tablero y a decidir cuándo disparar y cuándo seguir armando.',
    lessons: ['piedras', 'valor', 'disparar'],
    coach: false,
    // Two questions, one ladder each: first "¿cómo me defiendo de las piedras?" (Apurada), then "¿disparo o sigo armando?" (Paciente).
    phases: [
      ...vsLadder(1, 'Apurada', 0, 'Mirá las piedras que vienen y frenalas con una cadena.', 'apurada'),
      ...vsLadder(2, 'Paciente', 3, 'Decidí cuándo disparar y cuándo seguir armando.', 'paciente'),
    ],
  },
  {
    id: 8,
    title: 'Con reloj',
    why: 'Lo mismo que ya sabés, cada vez más rápido: hasta la velocidad Rápida.',
    lessons: [],
    coach: false,
    phases: [
      {
        id: 1,
        need: RUNG_NEED.slow,
        goal: { type: 'fireChainAtLeast', n: 5, selfBuilt: true, speed: 'slow' },
        game: practice('slow', { maxPieces: 80 }),
        goalText: 'Disparate una cadena de 5 en velocidad Lenta.',
      },
      {
        id: 2,
        need: RUNG_NEED.normal,
        goal: { type: 'fireChainAtLeast', n: 5, selfBuilt: true, speed: 'normal' },
        game: practice('normal', { maxPieces: 80 }),
        goalText: 'Disparate una cadena de 5 en velocidad Normal.',
      },
      {
        id: 3,
        need: RUNG_NEED.fast,
        goal: { type: 'fireChainAtLeast', n: 5, selfBuilt: true, speed: 'fast' },
        game: practice('fast', { maxPieces: 80 }),
        goalText: 'Disparate una cadena de 5 en velocidad Rápida.',
      },
    ],
  },
  {
    id: 9,
    title: 'Tiempo real',
    why: 'Es el juego de verdad: la máquina y vos juegan a la vez y las piedras llegan en cualquier momento.',
    lessons: [],
    coach: false,
    phases: [
      {
        id: 1,
        goal: { type: 'beatCpu', level: 2, tempo: 'realtime', rival: 'contragolpe' },
        game: versus(2, 'realtime', 'normal', 'contragolpe'),
        goalText: 'Ganale a la máquina Contragolpe, en tiempo real.',
      },
      {
        id: 2,
        goal: { type: 'beatCpu', level: 3, tempo: 'realtime' },
        game: versus(3, 'realtime', 'fast'),
        goalText: 'Ganale a la máquina Fuerte, en tiempo real.',
      },
    ],
  },
];

/** After stage 9: sessions never end; the chain target follows what the player has fired lately. */
export const ENDLESS = {
  id: 10,
  endless: true,
  title: 'Cadenas más largas',
  why: 'Ya tenés las bases. Ahora el objetivo sube de a una cadena cada vez que lo cumplís.',
  lessons: [],
  coach: false,
  phases: [{
    id: 1,
    goal: { type: 'fireChainAtLeast', n: 6, selfBuilt: true, speed: 'normal', adaptive: true },
    game: practice('normal', { maxPieces: 100 }),
    goalText: 'Disparate una cadena de 6 en velocidad Normal.',
  }],
};

export const ALL_STAGES = [...STAGES, ENDLESS];
export const stageById = (id) => ALL_STAGES.find((s) => s.id === id) || null;
export const phaseOf = (stage, id) => stage.phases.find((p) => p.id === id) || null;
export const phaseKey = (stageId, phaseId) => `${stageId}-${phaseId}`;

/** Checkpoint need of a phase (tries that must pass among the last 3). */
export const phaseNeed = (phase) => (phase && phase.need) || CHECKPOINT.need;

/**
 * The ladder of a stage as [{id, speed, label}] (empty when the stage has a single phase, or is turn based).
 * The label is the rung's speed word; a game phase of a versus stage shows its speed too.
 */
export function rungsOf(stage) {
  if (!stage || stage.phases.length < 2) return [];
  return stage.phases.map((ph) => ({ id: ph.id, speed: ph.game.speed, label: RUNG_LABEL[ph.game.speed] || '' }));
}

/** First stage that teaches each lesson (for "when does this lesson open"). */
export function stageOfLesson(lessonId) {
  return STAGES.find((s) => s.lessons.includes(lessonId)) || null;
}

/** The goal with the adaptive target filled in (endless tail): one more than the best recent chain. */
export function resolveGoal(phase, { recentMaxChain = 0 } = {}) {
  const g = phase.goal;
  if (!g.adaptive) return g;
  return { ...g, n: Math.min(12, Math.max(6, recentMaxChain + 1)) };
}

export function goalText(phase, goal) {
  if (!phase.goal.adaptive) return phase.goalText;
  return `Disparate una cadena de ${goal.n} en velocidad Normal.`;
}
