import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');

test('the notes band sits below the board and "por qué" never floats over it', () => {
  assert.match(css, /\.notes \{[^}]*grid-row: 2;/);
  assert.match(css, /grid-template-rows: minmax\(0, 1fr\) var\(--notes-h\);/);
  assert.match(css, /\.stage > \.gut, \.stage > \.board-wrap \{ grid-row: 1; \}/);
  assert.doesNotMatch(css, /\.coach\.open \{[^}]*position: absolute/);
  assert.doesNotMatch(css, /\.notes:has\(\.coach\.open\) \{ overflow: visible/);
});

test('with a clock running nothing in the band is tappable', () => {
  const rule = css.match(/#screen-game\[data-clock="1"\] :is\(([^)]*)\) \{ display: none !important; \}/);
  assert.ok(rule, 'clock rule exists');
  for (const id of ['#chip-more', '#hn-more', '#hn-close', '#note-swap']) assert.ok(rule[1].includes(id), id);
});

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const read = (f) => readFileSync(new URL(`../public/src/ui/${f}`, import.meta.url), 'utf8');

test('phones: the numbers and the next pairs live in the header band, never in a side column', () => {
  const hud = html.match(/<header class="topbar hud">([\s\S]*?)<\/header>/);
  assert.ok(hud, 'game header is the hud band');
  assert.ok(hud[1].includes('id="stats"') && hud[1].includes('id="next-box"') && hud[1].includes('id="btn-pause"'));
  assert.ok(hud[1].indexOf('id="stats"') < hud[1].indexOf('id="next-box"') && hud[1].indexOf('id="next-box"') < hud[1].indexOf('id="btn-pause"'), 'left numbers, middle next pairs, right controls');
  assert.match(html, /<aside class="gut gut-l"[^>]*><\/aside>/, 'the left gutter starts empty');
  assert.doesNotMatch(css, /--gut: 3\.5rem/);
  assert.match(css, /\.stage \{\s*--gut: 0px;/);
});

test('the wide-screen query is the same in the script and the stylesheet', () => {
  const q = read('app.js').match(/const WIDE = '([^']+)'/);
  assert.ok(q, 'app.js declares WIDE');
  assert.equal(read('versus.js').match(/const DESKTOP = '([^']+)'/)[1], q[1]);
  assert.ok(css.includes(`@media ${q[1]} {`), 'the gutters layout uses the same query');
});

test('wide screens put the helpers in the left gutter and keep the phone row for short landscape', () => {
  assert.match(css, /@media \(orientation: landscape\) and \(min-width: 640px\) and \(min-height: 560px\) \{[^@]*\.tools \{ position: absolute;/);
});

test('the next pairs are drawn as a row of big balls above the board on phones', async () => {
  const { Renderer, NEXT_ROW_W, NEXT_ROW_H } = await import('../public/src/ui/renderer.js');
  const calls = [];
  const ctx = new Proxy({}, { get: (_, k) => (k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : (...a) => { calls.push([k, a]); } ), set: () => true });
  const rd = new Renderer(null, null);
  rd.nextCtx = ctx;
  rd.nextCell = 40;
  rd.nextRow = true;
  rd.renderNext([{ axis: 1, child: 2 }, { axis: 3, child: 4 }]);
  const balls = calls.filter(([k]) => k === 'arc').map(([, a]) => a);
  assert.equal(balls.length >= 4, true);
  const radii = balls.map((a) => a[2]).filter((r) => r > 10);
  assert.ok(Math.max(...radii) >= 40 * 0.46, 'the next pair is drawn at about the ball size, not a thumbnail');
  assert.ok(NEXT_ROW_W > NEXT_ROW_H, 'a row is wider than tall');
});

test('the game is played on a dark table; sheets and overlays switch back to paper', () => {
  assert.match(css, /#screen-game \{[^}]*background: var\(--noche\);[^}]*--tinta: var\(--tiza\);/);
  assert.match(css, /#screen-game \.overlay \{[^}]*--tablero: #fcfdf8;/);
  assert.match(css, /--scrim: rgba\(7, 14, 18, 0\.74\)/);
});

test('one radius scale and key-style buttons; touch targets stay at 44px', () => {
  for (const t of ['--r-s', '--r-m', '--r-l']) assert.ok(css.includes(`${t}:`), t);
  assert.match(css, /button \{[^}]*min-height: 44px;/);
  assert.match(css, /\.tools button \{[^}]*min-height: 44px;/);
  assert.match(css, /\.icon-btn \{[^}]*min-height: 40px/, 'icon buttons keep their size');
  assert.doesNotMatch(css, /--font-num: ui-monospace/, 'numbers are set in the interface face, not a code face');
});

test('reduced motion switches off transitions and animations everywhere', () => {
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\* \{ transition: none !important; animation: none !important; \}/);
});
