import test from 'node:test';
import assert from 'node:assert/strict';
import { splitColors } from '../public/src/coach/colorwords.js';

test('colour words become chips, in both genders and numbers', () => {
  assert.deepEqual(splitColors('El azul quedó solo.'), [{ text: 'El ' }, { text: 'azul', color: 'blue' }, { text: ' quedó solo.' }]);
  const got = splitColors('Las rojas, los verdes y la amarilla; dos azules, un violeta.').filter((p) => p.color).map((p) => `${p.text}:${p.color}`);
  assert.deepEqual(got, ['rojas:red', 'verdes:green', 'amarilla:yellow', 'azules:blue', 'violeta:purple']);
});

test('text without colours stays one piece and substrings are not colours', () => {
  assert.deepEqual(splitColors('Hacé explotar la cadena'), [{ text: 'Hacé explotar la cadena' }]);
  assert.deepEqual(splitColors('rojizo azulejo'), [{ text: 'rojizo azulejo' }]);
  assert.deepEqual(splitColors(''), []);
});
