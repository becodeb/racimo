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
