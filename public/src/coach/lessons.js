// Lesson curriculum: short explanation cards (each with a mini board diagram) and drills.
// Copy is Spanish (Argentine voseo, "bolitas", colour words rojo/verde/azul/amarillo/violeta).
// Boards are text rows, top first: '.' empty, 1 rojo, 2 verde, 3 azul, 4 amarillo, 5 violeta, G stone.
// Card diagram fields: board, rows (minimum rows drawn), show ('vision' draws the best chain with
// its trigger and step numbers; 'fire' drops `fire.pair` at (col, rot) and numbers the resulting
// chain), rings: [[x, y]] extra highlighted cells, table: [[label, value]] instead of a diagram.

import { chainAtLeast, noPopAndGroupsOf3, clearGarbage, keepChainAndFire } from './drills.js';
import {
  stepScore, nuisanceFrom, parseBoard, W, groupBonus,
} from '../core/index.js';
import { detectChains } from '../ai/chains.js';
import { annotationsFor } from '../ai/preview.js';
import { resolveTracked } from '../ai/tracked.js';
import { placementCells } from '../ai/util.js';

/** Score of a chain of `n` single-colour groups of 4 (the typical textbook chain). */
export function chainScore(n) {
  let total = 0;
  for (let k = 1; k <= n; k++) total += stepScore(k, 4, 1, 0);
  return total;
}

/** Stones sent by a chain of `n` single-colour groups of 4 (no carry, no offsetting). */
export const stonesFor = (n) => nuisanceFrom(chainScore(n), 0).nuisance;

/**
 * Score of a chain described step by step: [{popped, colors?, groups?: [sizes]}] (colors defaults to 1,
 * groups to a single group of `popped`). Uses the core's step scoring, so the lesson never hardcodes a number.
 */
export function chainOf(steps) {
  return steps.reduce((sum, st, i) => {
    const sizes = st.groups || [st.popped];
    return sum + stepScore(i + 1, st.popped, st.colors || 1, sizes.reduce((a, n) => a + groupBonus(n), 0));
  }, 0);
}

const four = { popped: 4 };
const stonesOf = (steps) => nuisanceFrom(chainOf(steps), 0).nuisance;
const stoneText = (n) => `${fmt(n)} ${n === 1 ? 'piedra' : 'piedras'}`;
const worth = (steps) => `${fmt(chainOf(steps))} puntos · ${stoneText(stonesOf(steps))}`;

/** Every number the "¿Qué vale más?" lesson shows, from the core scoring. */
export const VALUE_FACTS = {
  lone: [four],
  chain3: [four, four, four],
  chain5: [four, four, four, four, four],
  threeAtOnce: [{ popped: 12, colors: 3, groups: [4, 4, 4] }],
  fiveFirst: [{ popped: 5, groups: [5] }, four, four],
  fiveLast: [four, four, { popped: 5, groups: [5] }],
  chain4: [four, four, four, four],
  chain4Double: [four, four, four, { popped: 8, colors: 2, groups: [4, 4] }],
};

const fmt = (n) => new Intl.NumberFormat('es-AR').format(n);

/** The 2-step opener from the community guides, in the engine-verified form (see test/lessons.test.mjs). */
export const GTR_BOARD = ['21....', '221...', '113...'];
const SANDWICH = ['.1....', '222...', '1113..'];
// The textbook staircases (rows top first). Each column holds, at the bottom, one bolita of the previous
// colour and on top three of the next; the trigger is a red bolita on column 1 (verified in test/lessons.test.mjs).
const STAIRS_3 = ['.23...', '.23...', '123...', '1123..'];
const STAIRS_4 = ['.234..', '.234..', '1234..', '11234.'];
// The same 3-step staircase with its last step not built yet (a blue bolita is missing on the floor of column 4).
const STAIRS_3_OPEN = ['.23...', '.23...', '123...', '112...'];

const V = VALUE_FACTS;
const drill = (lessonId, n, d) => ({ id: `${lessonId}-${n}`, ...d });

const tableRows = [1, 2, 3, 4, 5, 6, 7].map((n) => [`Cadena de ${n}`, `${fmt(stonesFor(n))} ${stonesFor(n) === 1 ? 'piedra' : 'piedras'}`]);

export const LESSONS = [
  {
    id: 'juntar',
    title: 'Juntar sin reventar',
    summary: 'Armá grupos de 3 y no los exploten de a uno.',
    cards: [
      {
        text: 'Cuatro bolitas del mismo color juntas explotan. Pero un grupo suelto da pocos puntos y te gasta las bolitas.',
        board: ['1.....', '1.....', '1.....'],
        show: 'fire',
        fire: { pair: [1, 3], col: 0, rot: 0 },
      },
      {
        text: 'Mejor armá grupos de 3 y dejalos esperando, uno al lado del otro. Un grupo de 3 es un cartucho cargado.',
        board: ['1.2.3.', '1.2.3.', '1.2.3.'],
      },
      {
        text: 'Subí todo parejo y cuidá la columna 3. Si se llena la celda de la cruz, perdés.',
        board: ['..1...', '..2...', '..1...', '..2...', '..1...', '..2...', '..1...', '..2...', '..1...'],
        rows: 12,
        rings: [[2, 11]],
      },
    ],
    drills: [
      drill('juntar', 1, {
        title: 'Tres grupos de 3',
        goalText: 'Soltá las 2 piezas sin que explote nada y dejá 3 grupos de 3 bolitas.',
        board: ['12....', '12.3..'],
        pairs: [{ axis: 1, child: 2 }, { axis: 3, child: 3 }],
        goal: noPopAndGroupsOf3(3),
        learned: 'Una sola pieza puede completar dos grupos de 3 a la vez.',
      }),
      drill('juntar', 2, {
        title: 'No los revientes',
        goalText: 'Ya hay 2 grupos de 3. Soltá las 2 piezas sin reventar nada y dejá un tercer grupo de 3.',
        board: ['12....', '12.3..', '12.3..'],
        pairs: [{ axis: 1, child: 3 }, { axis: 2, child: 3 }],
        goal: noPopAndGroupsOf3(3),
        learned: 'Una bolita del mismo color arriba de un grupo de 3 lo revienta: apoyala en otro lado.',
      }),
      drill('juntar', 3, {
        title: 'Columna 3 baja',
        goalText: 'La columna 3 ya está alta. Soltá las 4 piezas sin llenarla, sin reventar nada y dejá un grupo de 3.',
        board: ['..1...', '..2...', '..1...', '..2...', '..1...', '..2...', '..1...', '..2...', '..1...'],
        pairs: [{ axis: 3, child: 4 }, { axis: 4, child: 3 }, { axis: 3, child: 4 }, { axis: 4, child: 3 }],
        goal: noPopAndGroupsOf3(1),
        learned: 'Con la columna 3 alta, las piezas van a los costados.',
      }),
    ],
  },
  {
    id: 'cadena',
    title: 'Tu primera cadena',
    summary: 'Qué pasa cuando lo que cae completa otro grupo.',
    cards: [
      {
        text: 'Cuando un grupo explota, lo que estaba arriba cae. Si al caer completa otro grupo de 4, explota también: eso es una cadena.',
        board: ['..1...', '212...', '212...'],
        show: 'fire',
        fire: { pair: [2, 1], col: 1, rot: 2 },
      },
      {
        text: 'Los números dicen en qué paso explota cada bolita: primero los 1, después los 2. El anillo marca la pieza que dispara.',
        board: ['1.1...', '2.2...', '2.1...'],
        show: 'fire',
        fire: { pair: [1, 2], col: 1, rot: 0 },
      },
      {
        text: `Dos explosiones sueltas dan ${fmt(2 * stepScore(1, 4, 1, 0))} puntos. Una cadena de 2 con las mismas bolitas da ${fmt(chainScore(2))}. Cada paso vale más que el anterior.`,
        board: ['33....', '123...', '122...'],
        show: 'fire',
        fire: { pair: [3, 2], col: 2, rot: 0 },
      },
    ],
    drills: [
      drill('cadena', 1, {
        title: 'Dos pasos',
        goalText: 'Hacé una cadena de 2 con esta pieza.',
        board: ['..1...', '212...', '212...'],
        pairs: [{ axis: 2, child: 1 }],
        goal: chainAtLeast(2),
        learned: 'Lo que cae después de una explosión puede completar el siguiente grupo.',
      }),
      drill('cadena', 2, {
        title: 'Buscá dónde dispara',
        goalText: 'Hay una cadena de 2 escondida. Disparala con esta pieza.',
        board: ['1.1...', '2.2...', '2.1...'],
        pairs: [{ axis: 1, child: 2 }],
        goal: chainAtLeast(2),
        learned: 'La pieza correcta no siempre va al lado del grupo más grande.',
      }),
      drill('cadena', 3, {
        title: 'Una pieza de relleno',
        goalText: 'Hay una cadena de 2. Poné la primera pieza donde no moleste y disparala con la segunda.',
        board: ['33....', '123...', '122...'],
        pairs: [{ axis: 4, child: 4 }, { axis: 3, child: 2 }],
        goal: chainAtLeast(2),
        learned: 'No toda pieza tiene que ir pegada a las demás: a veces conviene apartarla.',
      }),
    ],
  },
  {
    id: 'valor',
    title: '¿Qué vale más?',
    summary: 'Cadena larga, grupos a la vez o grupos de 5: cuánto manda cada cosa.',
    cards: [
      {
        text: `Cada paso de la cadena vale casi el doble que el anterior. Una fila de piedras son 6: la cadena de 5 casi llena un tablero entero.`,
        table: [
          ['Un grupo suelto de 4', worth(V.lone)],
          ['Cadena de 3', worth(V.chain3)],
          ['Cadena de 5', worth(V.chain5)],
        ],
      },
      {
        text: 'Las mismas 12 bolitas rinden más en cadena que reventadas juntas. Reventar todo de golpe no es lo que más manda.',
        table: [
          ['3 grupos de 4 a la vez', stoneText(stonesOf(V.threeAtOnce))],
          ['Cadena de 3 con esas 12 bolitas', stoneText(stonesOf(V.chain3))],
        ],
      },
      {
        text: 'Un grupo de 5 en vez de 4 suma poco, y un poco más si va en el último paso. Dos colores juntos al final de la cadena rinden mucho, pero alargar la cadena rinde más. Armá la cadena más larga que puedas, sin romperla.',
        table: [
          ['Cadena de 3', stoneText(stonesOf(V.chain3))],
          ['Con un grupo de 5 en el primer paso', stoneText(stonesOf(V.fiveFirst))],
          ['Con un grupo de 5 en el último paso', stoneText(stonesOf(V.fiveLast))],
          ['Cadena de 4', stoneText(stonesOf(V.chain4))],
          ['Cadena de 4 con dos colores al final', stoneText(stonesOf(V.chain4Double))],
          ['Cadena de 5', stoneText(stonesOf(V.chain5))],
        ],
      },
    ],
    drills: [
      drill('valor', 1, {
        title: 'Primero el escalón',
        goalText: 'Tenés una pieza con un azul y un amarillo. Podés reventar dos grupos a la vez, pero falta el azul del último escalón. Hacé una cadena de 3.',
        board: ['.23...', '.23.43', '123.43', '112.43'],
        pairs: [{ axis: 3, child: 4 }, { axis: 1, child: 1 }],
        goal: chainAtLeast(3),
        learned: 'Reventar de más no suma: la bolita que completa el escalón vale más que dos grupos sueltos.',
      }),
      drill('valor', 2, {
        title: 'Dos grupos o la cadena',
        goalText: 'Con esta pieza podés reventar dos grupos a la vez, pero hay una cadena de 3 esperando. Disparala.',
        board: ['.23...', '.23.41', '123.41', '112341'],
        pairs: [{ axis: 4, child: 1 }],
        goal: chainAtLeast(3),
        learned: 'La cadena larga manda más piedras que dos grupos a la vez: no la cambies por una explosión.',
      }),
    ],
  },
  {
    id: 'escalera',
    title: 'Escalera',
    summary: 'Grupos en columnas vecinas, cada uno un escalón más arriba.',
    cards: [
      {
        text: 'Una escalera son grupos en columnas vecinas, cada uno un escalón más arriba. Mirá los números: explotan en orden, 1, 2 y 3.',
        board: STAIRS_3,
        show: 'vision',
      },
      {
        text: 'Cada columna tiene abajo una bolita del color anterior y arriba tres del color siguiente. Cuando un grupo explota, la columna de al lado baja una fila y sus tres bolitas quedan tocando a la de abajo de la siguiente. Se juntan 4 y vuelve a explotar.',
        board: STAIRS_3,
        show: 'fire',
        fire: { pair: [1, 4], col: 0, rot: 0 },
      },
      {
        text: `Sumá una columna más con el mismo dibujo y la escalera es de 4: ${fmt(chainScore(4))} puntos contra ${fmt(chainScore(3))} de la de 3.`,
        board: STAIRS_4,
        show: 'vision',
      },
      {
        text: 'Para armarla pensá al revés: primero el último escalón y al final la pieza que dispara. Acá falta una bolita azul en el piso, a la derecha.',
        board: STAIRS_3_OPEN,
        show: 'vision',
      },
    ],
    drills: [
      drill('escalera', 1, {
        title: 'Tres escalones',
        goalText: 'Hacé una cadena de 3 con esta pieza: el rojo es la pieza que dispara.',
        board: STAIRS_3,
        pairs: [{ axis: 4, child: 1 }],
        goal: chainAtLeast(3),
        learned: 'En una escalera, la pieza que dispara va arriba de la primera columna: de ahí arranca todo.',
      }),
      drill('escalera', 2, {
        title: 'Escalera de 4',
        goalText: 'Hacé una cadena de 4 con esta pieza.',
        board: STAIRS_4,
        pairs: [{ axis: 5, child: 1 }],
        goal: chainAtLeast(4),
        learned: 'Una columna más con el mismo dibujo suma un paso: siempre se leen en orden.',
      }),
      drill('escalera', 3, {
        title: 'Sin tapar la escalera',
        goalText: 'Hacé una cadena de 3. La primera pieza no tiene que tapar nada.',
        board: STAIRS_3,
        pairs: [{ axis: 4, child: 4 }, { axis: 1, child: 1 }],
        goal: chainAtLeast(3),
        learned: 'Antes de soltar, fijate qué bolitas forman la cadena y no las tapes.',
      }),
      drill('escalera', 4, {
        title: 'Armá el último escalón',
        goalText: 'Falta la bolita azul del último escalón. Ponela en el piso de la columna 4 y después dispará con la segunda pieza.',
        board: STAIRS_3_OPEN,
        pairs: [{ axis: 3, child: 4 }, { axis: 1, child: 1 }],
        goal: chainAtLeast(3),
        learned: 'Primero el último escalón, al final la pieza que dispara: así se arma una escalera.',
      }),
    ],
  },
  {
    id: 'sandwich',
    title: 'Sándwich',
    summary: 'Un color atrapado entre otro: al explotar el del medio, las mitades se juntan.',
    cards: [
      {
        text: 'Un sándwich es un color encerrado entre dos bolitas de otro. Mirá los rojos: uno abajo, uno arriba y un verde en el medio.',
        board: SANDWICH,
      },
      {
        text: 'Cuando explotan los verdes, el rojo de arriba cae sobre el de abajo y se juntan los 4. Dos pasos con solo 8 bolitas.',
        board: SANDWICH,
        show: 'vision',
      },
    ],
    drills: [
      drill('sandwich', 1, {
        title: 'Reventá el medio',
        goalText: 'Disparale al sándwich: cadena de 2.',
        board: SANDWICH,
        pairs: [{ axis: 3, child: 2 }],
        goal: chainAtLeast(2),
        learned: 'Se revienta el color del medio y las dos mitades del otro se juntan.',
      }),
      drill('sandwich', 2, {
        title: 'Pieza de relleno',
        goalText: 'Poné la primera pieza sin tapar el lugar libre y hacé la cadena con la segunda.',
        board: SANDWICH,
        pairs: [{ axis: 3, child: 3 }, { axis: 2, child: 3 }],
        goal: chainAtLeast(2),
        learned: 'El lugar libre al lado del grupo del medio tiene que seguir libre.',
      }),
      drill('sandwich', 3, {
        title: 'Con otros colores',
        goalText: 'Es el mismo sándwich con otros colores. Disparalo con la segunda pieza.',
        board: ['.2....', '333...', '2221..'],
        pairs: [{ axis: 4, child: 4 }, { axis: 3, child: 1 }],
        goal: chainAtLeast(2),
        learned: 'El truco no depende de los colores: buscá el del medio y su lugar libre.',
      }),
    ],
  },
  {
    id: 'disparador',
    title: 'Disparador y llave',
    summary: 'El disparador es la última pieza: protegelo y disparalo cuando quieras.',
    cards: [
      {
        text: 'El disparador es la bolita que arranca todo. Va al lado del primer grupo que explota: el anillo lo marca.',
        board: SANDWICH,
        show: 'vision',
      },
      {
        text: 'No lo tapes. Si apoyás algo arriba de la columna 1, la cadena sigue armada pero ya no hay dónde poner el disparador.',
        board: ['4.....', '21....', '221...', '113...'],
        show: 'vision',
        noChain: true,
      },
      {
        text: 'Tampoco pongas el color del disparador pegado al grupo de abajo: explota antes de tiempo. Armá del otro lado y disparalo cuando quieras.',
        board: SANDWICH,
        show: 'vision',
      },
    ],
    drills: [
      drill('disparador', 1, {
        title: 'No lo tapes',
        goalText: 'Poné la primera pieza sin tapar el disparador y después hacé la cadena de 2.',
        board: SANDWICH,
        pairs: [{ axis: 4, child: 4 }, { axis: 2, child: 4 }],
        goal: keepChainAndFire(2),
        learned: 'Apoyá lo que sobra del otro lado y dejá el lugar del disparador libre.',
      }),
      drill('disparador', 2, {
        title: 'No dispares antes',
        goalText: 'La primera pieza trae un verde: no la apoyes donde explote todo antes de tiempo. Después dispará.',
        board: SANDWICH,
        pairs: [{ axis: 2, child: 4 }, { axis: 2, child: 3 }],
        goal: keepChainAndFire(2),
        learned: 'El color del disparador es una llave: usalo solo cuando quieras disparar.',
      }),
      drill('disparador', 3, {
        title: 'Escalera guardada',
        goalText: 'Tenés una cadena de 3 lista. Guardala mientras ponés las otras piezas y dispará al final.',
        board: STAIRS_3,
        pairs: [{ axis: 4, child: 5 }, { axis: 5, child: 4 }, { axis: 1, child: 1 }],
        goal: keepChainAndFire(3),
        learned: 'Una cadena lista se puede guardar: mientras la cuides, cada pieza que sumás es ganancia.',
      }),
    ],
  },
  {
    id: 'gtr',
    title: 'Plegado',
    summary: 'Un arranque que dobla la cadena sobre sí misma.',
    cards: [
      {
        text: 'El plegado es una forma de arrancar en las columnas 1 a 3 que dobla la cadena sobre sí misma. Esta es la versión chica, de 2 pasos.',
        board: GTR_BOARD,
        show: 'vision',
      },
      {
        text: 'El disparador es un verde arriba de la columna 1. Al explotar los verdes, el rojo de arriba cae y se junta con los de abajo: ese doblez es el paso 2.',
        board: GTR_BOARD,
        show: 'vision',
      },
      {
        text: 'Se arma de abajo hacia arriba y deja libres las columnas 4 a 6 para seguir sumando cadena.',
        board: GTR_BOARD,
      },
    ],
    drills: [
      drill('gtr', 1, {
        title: 'Disparala',
        goalText: 'El plegado está armado. Disparala con el verde.',
        board: GTR_BOARD,
        pairs: [{ axis: 3, child: 2 }],
        goal: chainAtLeast(2),
        learned: 'El rojo de arriba cae sobre los de abajo: ese doblez es el segundo paso.',
      }),
      drill('gtr', 2, {
        title: 'Armala vos',
        goalText: 'Armá el resto del plegado con las 2 primeras piezas y dispará con la tercera.',
        board: ['..1...', '113...'],
        pairs: [{ axis: 2, child: 2 }, { axis: 2, child: 1 }, { axis: 2, child: 3 }],
        goal: chainAtLeast(2),
        learned: 'Se arma de abajo hacia arriba: los verdes encima de los rojos, y el disparador al final.',
      }),
      drill('gtr', 3, {
        title: 'Del otro lado',
        goalText: 'Poné la primera pieza en el costado derecho sin tocar el plegado y dispará con la segunda.',
        board: GTR_BOARD,
        pairs: [{ axis: 4, child: 5 }, { axis: 2, child: 3 }],
        goal: keepChainAndFire(2),
        learned: 'El plegado ocupa 3 columnas: el resto del tablero queda libre para otras piezas.',
      }),
    ],
  },
  {
    id: 'piedras',
    title: 'Romper piedras',
    summary: 'Las piedras grises solo se rompen cuando explota algo pegado a ellas.',
    cards: [
      {
        text: 'Las piedras grises no se juntan con nada. Solo se rompen cuando explota un grupo que las toca.',
        board: ['1G....', '1G....', '1G....'],
        show: 'fire',
        fire: { pair: [1, 3], col: 0, rot: 0 },
      },
      {
        text: 'Las piedras que te mandaron caen después de cada pieza que ponés. Si hacés una cadena, primero se descuentan de las que venían y lo que sobra igual te cae.',
        board: ['......', 'GGGGGG', 'GGGGGG'],
      },
      {
        text: 'Una cadena larga manda muchas piedras y una explosión sola casi ninguna. Por eso conviene armar.',
        board: ['111..1', 'GGGGGG'],
      },
    ],
    drills: [
      drill('piedras', 1, {
        title: 'Piedras al costado',
        goalText: 'Sacá las 3 piedras con una explosión.',
        board: ['1G....', '1G....', '1G....'],
        pairs: [{ axis: 3, child: 1 }],
        goal: clearGarbage(3),
        learned: 'Una piedra se rompe cuando el grupo que explota está pegado a ella.',
      }),
      drill('piedras', 2, {
        title: 'Piso de piedras',
        goalText: 'Sacá 4 piedras con una sola explosión.',
        board: ['111...', 'GGGGGG'],
        pairs: [{ axis: 2, child: 1 }],
        goal: clearGarbage(4),
        learned: 'Un grupo apoyado sobre las piedras rompe todas las que toca.',
      }),
      drill('piedras', 3, {
        title: 'Todo el piso',
        goalText: 'Sacá las 6 piedras con una sola pieza.',
        board: ['111..1', 'GGGGGG'],
        pairs: [{ axis: 1, child: 1 }],
        goal: clearGarbage(6),
        learned: 'Cuanto más ancho el grupo, más piedras rompe.',
      }),
    ],
  },
  {
    id: 'disparar',
    title: '¿Disparar o seguir armando?',
    summary: 'Cuánto manda cada cadena y cuándo conviene soltarla.',
    cards: [
      {
        text: 'Cada paso suma más que el anterior, así que una cadena larga manda muchísimas piedras. Esto es lo que manda una cadena de grupos de 4:',
        table: tableRows,
      },
      {
        text: 'Las cadenas chicas y rápidas molestan al rival. Una grande lo gana. Seguí armando mientras tengas lugar y tu disparador esté a salvo.',
        board: STAIRS_3,
        show: 'vision',
      },
      {
        text: 'Disparar ya conviene si las piedras que vienen te taparían el disparador o te llenarían el tablero. Una cadena lista que no podés usar no vale nada.',
        board: ['..1...', '..2...', 'GGGGGG', 'GGGGGG'],
      },
    ],
    drills: [
      drill('disparar', 1, {
        title: 'Vienen piedras',
        goalText: 'Te van a caer 18 piedras. Disparala ahora: cadena de 3.',
        board: STAIRS_3,
        pairs: [{ axis: 4, child: 1 }],
        goal: chainAtLeast(3),
        incoming: 18,
        learned: 'Con piedras en camino, una cadena a tiempo las cancela antes de que caigan.',
      }),
      drill('disparar', 2, {
        title: 'Guardá y disparala',
        goalText: 'Tenés una cadena de 2 lista. Apoyá la pieza de relleno sin tocarla y disparala.',
        board: SANDWICH,
        pairs: [{ axis: 5, child: 4 }, { axis: 2, child: 3 }],
        goal: keepChainAndFire(2),
        learned: 'Mientras tengas lugar, podés sumar piezas sin perder la cadena que ya tenés.',
      }),
    ],
  },
];

export const lessonById = (id) => LESSONS.find((l) => l.id === id);
export const allDrills = () => LESSONS.flatMap((l) => l.drills.map((d) => ({ ...d, lessonId: l.id })));

/** What a card diagram draws: {board, annotations}. Pure, so tests can check it. */
export function cardView(card) {
  const board = parseBoard(card.board);
  let view = { board, annotations: null };
  if (card.show === 'vision') {
    view = { board, annotations: annotationsFor(detectChains(board)) };
  } else if (card.show === 'fire') {
    const [axis, child] = card.fire.pair;
    const cells = placementCells(board, { axis, child }, card.fire.col, card.fire.rot);
    const dropped = board.slice();
    for (const c of cells) dropped[c.y * W + c.x] = c.v;
    const tracked = resolveTracked(dropped);
    const numbers = new Map();
    tracked.stepOf.forEach((step, i) => { if (step > 0) numbers.set(i, step); });
    view = { board: dropped, annotations: { numbers, ring: cells[0].y * W + cells[0].x } };
  }
  if (card.rings) {
    const rings = card.rings.map(([x, y]) => y * W + x);
    view.annotations = { ...(view.annotations || {}), rings };
  }
  return view;
}
