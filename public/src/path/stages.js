// The guided path as data: nine stages (plus an endless tail), each with a one-sentence "why",
// the lessons it teaches, and one or more phases. A phase is one measurable game goal.
//
// Goal types (evaluated in goals.js from the game record and its analysis):
//   {type: 'lonePopsAtMost', pieces, max}              single-step pops (chain 1) in the first `pieces` pieces
//   {type: 'fireChainAtLeast', n, selfBuilt?, keepTrigger?, speed?}
//                                                      a chain of n or more, built on a fresh board (selfBuilt),
//                                                      with no "tapaste el disparador" move before it (keepTrigger)
//   {type: 'beatCpu', level, tempo}                    win a versus match ('turns' | 'realtime')
// A phase passes its checkpoint with the goal met in 2 of the last 3 tries (see progress.js).
// `game` is what the session runner starts: mode 'practice' (speed, maxPieces) or 'versus' (level, tempo);
// colours are always 4, the stage decides everything (no seed, no colour or speed choice inside the path).

export const GOAL_TYPES = ['lonePopsAtMost', 'fireChainAtLeast', 'beatCpu'];
export const CHECKPOINT = { need: 2, of: 3 };

const practice = (speed, extra = {}) => ({ mode: 'practice', speed, ...extra });
const versus = (level, tempo) => ({ mode: 'versus', level, tempo, speed: 'zen' });

export const STAGES = [
  {
    id: 1,
    title: 'Ver los grupos',
    why: 'Antes de armar cadenas hay que mirar los grupos: cuáles están cerca de juntarse y cuáles conviene dejar en paz.',
    lessons: ['juntar'],
    coach: true,
    phases: [{
      id: 1,
      goal: { type: 'lonePopsAtMost', pieces: 30, max: 2 },
      game: practice('zen', { maxPieces: 30 }),
      goalText: 'Poné 30 piezas y reventá, como mucho, 2 grupos sueltos (los que explotan sin hacer cadena).',
    }],
  },
  {
    id: 2,
    title: 'Primera cadena',
    why: 'Una cadena es un grupo que, al explotar, hace caer otro que también explota. Armá una a propósito.',
    lessons: ['cadena', 'valor'],
    coach: true,
    phases: [{
      id: 1,
      goal: { type: 'fireChainAtLeast', n: 2, selfBuilt: true },
      game: practice('zen', { maxPieces: 60 }),
      goalText: 'Armá y disparate una cadena de 2.',
    }],
  },
  {
    id: 3,
    title: 'Escalera',
    why: 'La escalera es la forma más simple de que cada grupo apoye al siguiente.',
    lessons: ['escalera'],
    coach: true,
    phases: [{
      id: 1,
      goal: { type: 'fireChainAtLeast', n: 3, selfBuilt: true },
      game: practice('zen', { maxPieces: 60 }),
      goalText: 'Armá y disparate una cadena de 3.',
    }],
  },
  {
    id: 4,
    title: 'Sándwich y disparador',
    why: 'El disparador es la bolita que empieza todo: si la tapás, la cadena se pierde.',
    lessons: ['sandwich', 'disparador'],
    coach: true,
    phases: [{
      id: 1,
      goal: { type: 'fireChainAtLeast', n: 4, selfBuilt: true, keepTrigger: true },
      game: practice('zen', { maxPieces: 60 }),
      goalText: 'Disparate una cadena de 4 sin haber tapado el disparador antes.',
    }],
  },
  {
    id: 5,
    title: 'Plegado',
    why: 'El plegado apila la cadena en poco lugar, para que crezca sin tapar el disparador.',
    lessons: ['gtr'],
    coach: true,
    phases: [{
      id: 1,
      goal: { type: 'fireChainAtLeast', n: 5, selfBuilt: true },
      game: practice('zen', { maxPieces: 60 }),
      goalText: 'Armá y disparate una cadena de 5.',
    }],
  },
  {
    id: 6,
    title: 'Piedras',
    why: 'Las cadenas del otro te mandan piedras. Aprendé a pararlas con una cadena tuya y a sacarlas de tu tablero.',
    lessons: ['piedras'],
    coach: false,
    phases: [{
      id: 1,
      goal: { type: 'beatCpu', level: 1, tempo: 'turns' },
      game: versus(1, 'turns'),
      goalText: 'Ganale a la máquina Tranquila, por turnos.',
    }],
  },
  {
    id: 7,
    title: 'Disparar o armar',
    why: 'Decidir cuándo disparar y cuándo seguir armando es la mitad del juego.',
    lessons: ['disparar'],
    coach: false,
    phases: [{
      id: 1,
      goal: { type: 'beatCpu', level: 2, tempo: 'turns' },
      game: versus(2, 'turns'),
      goalText: 'Ganale a la máquina Media, por turnos.',
    }],
  },
  {
    id: 8,
    title: 'Con reloj',
    why: 'Ahora las piezas caen solas: lo mismo que ya sabés, pero con tiempo.',
    lessons: [],
    coach: false,
    phases: [
      {
        id: 1,
        goal: { type: 'fireChainAtLeast', n: 5, selfBuilt: true, speed: 'slow' },
        game: practice('slow', { maxPieces: 80 }),
        goalText: 'Disparate una cadena de 5 en velocidad Lenta.',
      },
      {
        id: 2,
        goal: { type: 'fireChainAtLeast', n: 5, selfBuilt: true, speed: 'normal' },
        game: practice('normal', { maxPieces: 80 }),
        goalText: 'Disparate una cadena de 5 en velocidad Normal.',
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
        goal: { type: 'beatCpu', level: 2, tempo: 'realtime' },
        game: versus(2, 'realtime'),
        goalText: 'Ganale a la máquina Media, en tiempo real.',
      },
      {
        id: 2,
        goal: { type: 'beatCpu', level: 3, tempo: 'realtime' },
        game: versus(3, 'realtime'),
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
