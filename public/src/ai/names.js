// Colour names as shown in the UI palette (renderer COLORS), plus Spanish text helpers.

export const COLOR_NAMES = { 1: 'rojo', 2: 'verde', 3: 'azul', 4: 'amarillo', 5: 'violeta' };
export const colorName = (v) => COLOR_NAMES[v] || 'gris';
const ADJ = { rojo: ['roja', 'rojas'], verde: ['verde', 'verdes'], azul: ['azul', 'azules'], amarillo: ['amarilla', 'amarillas'], violeta: ['violeta', 'violetas'] };
/** Colour as an adjective of "bolita": roja / rojas, azul / azules. */
export const colorAdj = (v, n = 1) => (ADJ[colorName(v)] || ['gris', 'grises'])[n === 1 ? 0 : 1];
