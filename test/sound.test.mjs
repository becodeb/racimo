// T29b: synthesized sound. The pitch of a chain rises per link and every effect is a safe no-op without audio.
import test from 'node:test';
import assert from 'node:assert/strict';
import { popFreq, Sfx, POP_MAX_LINK } from '../public/src/ui/sound.js';

test('sound: pop pitch rises a whole tone per link and stops climbing at the cap', () => {
  for (let n = 1; n < POP_MAX_LINK; n++) assert.ok(popFreq(n + 1) > popFreq(n));
  assert.ok(Math.abs(popFreq(2) / popFreq(1) - 2 ** (2 / 12)) < 1e-9);
  assert.equal(popFreq(POP_MAX_LINK + 5), popFreq(POP_MAX_LINK));
});

test('sound: every effect is a silent no-op when muted or without WebAudio', () => {
  const s = new Sfx();
  s.muted = true;
  assert.doesNotThrow(() => {
    s.unlock(); s.land(10); s.rotate(); s.pop(3); s.stones(); s.win(); s.lose();
  });
  const t = new Sfx();
  t.muted = false;
  assert.doesNotThrow(() => { t.unlock(); t.rotate(); t.pop(2); t.win(); });
  assert.equal(t.ctx, null);
});
