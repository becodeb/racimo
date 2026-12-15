import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/src/core/game.js';
import { handle } from '../public/src/ai/handlers.js';
import { decide, newHistory } from '../public/src/coach/policy.js';
import { resultView } from '../public/src/path/result.js';
import { keyTitle, KEY_ASK } from '../public/src/path/keymoment.js';
import { goalShort } from '../public/src/path/result.js';
import { STAGES } from '../public/src/path/stages.js';

const BAD = /undefined|null|NaN|\[object/;
const OLD_COLOURS = /\b(grana|granas|hoja|hojas|miel|mieles|uva|uvas|mar|mares)\b/i;
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}]/u;

function strings(x, out = [], key = '') {
  if (typeof x === 'string') out.push([key, x]);
  else if (Array.isArray(x)) x.forEach((y, i) => strings(y, out, `${key}[${i}]`));
  else if (x && typeof x === 'object') for (const k of Object.keys(x)) { if (k !== 'top' && k !== 'board') strings(x[k], out, `${key}.${k}`); }
  return out;
}

test('copy: analysis, coach lines, result and key-moment texts never contain undefined/null/NaN, old colour names or emojis', async () => {
  const g = new Game({ seed: 7, numColors: 4, speed: 'zen' });
  let h = newHistory();
  const said = [];
  const results = [];
  for (let i = 0; i < 24 && !g.over; i++) {
    const col = (i * 5 + 1) % 6;
    const rot = [0, 1, 3, 0][i % 4];
    g.placeAt(Math.min(col, rot === 1 ? 4 : col), rot === 3 && col === 0 ? 0 : rot);
    g.hardDrop();
    const e = g.moveLog[g.moveLog.length - 1];
    const pairs = [e.pair, g.sequence.pairAt(e.index + 1), g.sequence.pairAt(e.index + 2)];
    const r = await handle('analyzeMove', { board: e.boardBefore, pairs, col: e.col, rot: e.rot, index: e.index });
    results.push({ r, e });
    const d = decide(h, { analysis: r, chain: e.chain, focus: ['lone', 'join', 'trigger', 'stairs'][i % 4], target: 2 });
    h = d.history;
    if (d.say) said.push(d.say);
  }
  const all = [];
  for (const { r } of results) strings(r, all);
  for (const s of said) strings(s, all);
  strings(keyTitle(3), all); strings(KEY_ASK, all);
  for (const st of STAGES) for (const ph of st.phases) { all.push(['goal', goalShort(ph.goal)]); all.push(['goalText', ph.goalText]); }
  for (const goal of [{ type: 'lonePopsAtMost', pieces: 20, max: 1 }, { type: 'fireChainAtLeast', n: 3 }, { type: 'beatCpu', level: 1, tempo: 'turns' }]) {
    const v = resultView({
      goal, passed: false, moves: [{ chain: 1 }, { chain: 0 }], goalPieces: 20, status: { last: [false], of: 3, need: 2 }, focus: 'join', cur: { pieces: 2, lone: 1, chain: 0, covered: 0, isolated: 1, pot: 0, grade: 100 }, prev: null, prevBestChain: 0,
    });
    strings(v, all);
  }
  assert.ok(all.length > 50);
  for (const [k, s] of all) {
    assert.ok(!BAD.test(s), `${k}: "${s}"`);
    assert.ok(!OLD_COLOURS.test(s), `${k}: old colour name in "${s}"`);
    assert.ok(!EMOJI.test(s), `${k}: emoji in "${s}"`);
  }
  for (const s of said) {
    if (s.kind !== 'praise') assert.ok(s.text.length <= 64, `one short line: "${s.text}" (${s.text.length})`);
    if (s.tag) assert.ok(s.tag.x >= 0 && s.tag.x < 6 && s.tag.y >= 0 && s.tag.y < 13 && s.tag.text.split(' ').length <= 3, JSON.stringify(s.tag));
  }
});
