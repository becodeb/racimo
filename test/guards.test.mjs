import test from 'node:test';
import assert from 'node:assert/strict';
import { tapReady, showUpdateChip, canRefreshHome } from '../public/src/ui/guards.js';

test('taps right after a sheet opens are ignored', () => {
  assert.equal(tapReady(1000, 1100), false);
  assert.equal(tapReady(1000, 1400), true);
});
test('update chip never shows over a sheet or a session', () => {
  const ok = { pending: true, screen: 'menu', sheetOpen: false, running: false };
  assert.equal(showUpdateChip(ok), true);
  assert.equal(showUpdateChip({ ...ok, sheetOpen: true }), false);
  assert.equal(showUpdateChip({ ...ok, running: true }), false);
  assert.equal(showUpdateChip({ ...ok, pending: false }), false);
});
test('remote refresh waits while a sheet is open', () => {
  assert.equal(canRefreshHome({ screen: 'menu', sheetOpen: true, running: false }), false);
  assert.equal(canRefreshHome({ screen: 'menu', sheetOpen: false, running: false }), true);
});
