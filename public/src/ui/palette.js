// The colours the canvases and the SVG icons draw with. The stylesheet repeats them as custom properties
// (canvas cannot read those cheaply); test/layout.test.mjs checks that both say the same.

export const COLORS = {
  1: { name: 'rojo', base: '#f0484f', light: '#ffb0b0', dark: '#a31f2c', glyph: 'diamond', ink: 'rgba(255,255,255,.95)' },
  2: { name: 'verde', base: '#35b36a', light: '#a5f2c2', dark: '#17693c', glyph: 'triangle', ink: 'rgba(255,255,255,.95)' },
  3: { name: 'azul', base: '#3d84f5', light: '#b5d1ff', dark: '#1c4bab', glyph: 'ring', ink: 'rgba(255,255,255,.95)' },
  4: { name: 'amarillo', base: '#f6bd2a', light: '#ffeaa6', dark: '#ad7300', glyph: 'star', ink: 'rgba(74,44,0,.88)' },
  5: { name: 'violeta', base: '#a25be8', light: '#dfc0ff', dark: '#602fa0', glyph: 'square', ink: 'rgba(255,255,255,.95)' },
};

export const TONES = {
  fondo: '#10353d',
  pozo: '#0a252c',
  linea: '#3c7580',
  crema: '#f7f0de',
  suave: '#afcccd',
  carbon: '#0b2a31',
  ok: '#6fe0a5',
  mal: '#ff9d86',
};

export const FONT = '"Gabarito", system-ui, sans-serif';
