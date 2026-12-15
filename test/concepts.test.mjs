// T26: the coach never names an idea before the stage that teaches it (gate, policy, key moment, recap, copy, real analyses).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../public/src/progress/store.js';
import { newBoard, createPairSequence, applyPlacement } from '../public/src/core/index.js';
import { handle, ANALYSIS } from '../public/src/ai/handlers.js';
import { PRINCIPLES } from '../public/src/coach/principles.js';
import { decide, newHistory } from '../public/src/coach/policy.js';
import { gateExplain, principleView, gateHintReason } from '../public/src/coach/gate.js';
import { visionCaption, visionNote, chainPayoff } from '../public/src/coach/text.js';
import { bestMoves } from '../public/src/ai/search.js';
import { detectChains } from '../public/src/ai/chains.js';
import { CONCEPT_STAGE, allowedAtStage, named } from '../public/src/path/concepts.js';
import { keyMomentWanted } from '../public/src/path/keymoment.js';
import { missedChance } from '../public/src/path/recap.js';
import { oneLine, resultView } from '../public/src/path/result.js';
import { weakPoint } from '../public/src/path/progress.js';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}
const makeStore = () => {
  const clock = { t: 5000000 };
  const store = createStore({ storage: memoryStorage(), now: () => clock.t });
  return { store, p: store.path, clock };
};

/** Concept ids that `text` names beyond what stage `stage` has taught. */
const leaks = (text, stage) => named(text).filter((c) => CONCEPT_STAGE[c] > stage);

// ---------- the coach, per stage ----------

const ALL_CODES = ['isolated', 'covered', 'wasted', 'lowered', 'col3', 'death', 'bestfire', 'early', 'bestlong', 'bumpy', 'other'];
const SAMPLE = {
  isolated: 'Quedó una bolita sola.',
  covered: 'Tapaste el lugar donde iba la pieza que disparaba tu cadena de 3. Sin tapar el disparador.',
  wasted: 'Reventaste 4 bolitas rojas: no armaron cadena y sumaron solo 40 puntos. En una cadena valen mucho más.',
  lowered: 'La cadena que tenías lista de 3 bajó a 2 con esa pieza.',
  col3: 'La columna 3 está muy alta.',
  death: 'Esa pieza te hace perder.',
  bestfire: 'Había una cadena lista para disparar y la dejaste pasar.',
  early: 'Disparaste una cadena de 2, pero todavía no estaba en su mejor momento.',
  bestlong: 'Esa pieza no te acerca a ninguna cadena.',
  bumpy: 'Quedó desparejo.',
  other: 'Había una jugada mejor.',
};

test('gate: every reason, tag and principle of the coach is filtered by the stage, whatever the move', () => {
  for (let stage = 1; stage <= 9; stage++) {
    const allowed = allowedAtStage(stage);
    for (const pid of Object.keys(PRINCIPLES)) {
      const pr = { id: pid, ...PRINCIPLES[pid], here: 'Con la mejor se armaba un escalón. La marcada tapa el lugar del disparador de tu cadena.' };
      const v = principleView(pr, allowed);
      if (v) assert.deepEqual(leaks(`${v.short} ${v.full} ${v.here}`, stage), [], `principle ${pid} at stage ${stage}`);
    }
    const ex = {
      grade: 'imprecision',
      headline: SAMPLE.covered,
      summary: SAMPLE.covered,
      tag: { x: 1, y: 1, text: 'tapa el disparador' },
      principle: { id: 'disparador', ...PRINCIPLES.disparador, here: 'x' },
      reasons: ALL_CODES.map((code) => ({
        code, kind: 'bad', problem: SAMPLE[code], better: '', text: SAMPLE[code], short: SAMPLE[code], tiny: SAMPLE[code],
      })),
    };
    const g = gateExplain(ex, allowed);
    assert.ok(g.reasons.length >= 1, 'something is always left to say');
    for (const r of g.reasons) assert.deepEqual(leaks(`${r.text} ${r.problem} ${r.tiny || ''}`, stage), [], `reason ${r.code} at stage ${stage}`);
    assert.deepEqual(leaks(`${g.headline} ${g.summary} ${g.tag ? g.tag.text : ''}`, stage), [], `headline at stage ${stage}`);
    assert.equal(g.grade, ex.grade, 'the grade never changes');
    for (const r of ['Dispara una cadena de 3 y suma 400 puntos.', 'Mantiene tu cadena de 3 lista y no tapa el disparador.']) {
      assert.deepEqual(leaks(gateHintReason(r, allowed), stage), []);
    }
  }
  // without a stage everything passes through untouched
  const ex = { grade: 'error', headline: 'h', summary: 's', reasons: [{ code: 'covered', text: SAMPLE.covered, problem: 'p' }], principle: null, tag: null };
  assert.deepEqual(gateExplain(ex, null), ex);
});
test('gate: stage 1 says "grupo suelto" in plain words (no chain), stage 2 says nothing about the trigger', () => {
  const wasted = { code: 'wasted', kind: 'bad', problem: 'x', better: 'y', text: SAMPLE.wasted, short: 'x', tiny: 'x' };
  const base = { grade: 'imprecision', headline: SAMPLE.wasted, summary: 'x', tag: null, principle: { id: 'guardar', ...PRINCIPLES.guardar, here: 'Esas bolitas explotaron solas, sin cadena.' }, reasons: [wasted] };
  const one = gateExplain(base, allowedAtStage(1));
  assert.match(one.reasons[0].text, /grupo suelto/);
  assert.equal(one.principle.id, 'guardar');
  assert.deepEqual(leaks(`${one.principle.short} ${one.principle.full} ${one.principle.here}`, 1), []);
  assert.equal(principleView({ id: 'disparador', ...PRINCIPLES.disparador, here: '' }, allowedAtStage(2)), null);
  assert.equal(principleView({ id: 'escalones', ...PRINCIPLES.escalones, here: '' }, allowedAtStage(2)), null);
  assert.equal(principleView({ id: 'escalones', ...PRINCIPLES.escalones, here: '' }, allowedAtStage(3)).id, 'escalones');
  assert.equal(principleView({ id: 'disparador', ...PRINCIPLES.disparador, here: '' }, allowedAtStage(5)).id, 'disparador');
});
test('policy: before chains, only groups are praised; with chains the first chain is', () => {
  const a = { grade: 'excelente', reasons: [{ code: 'fired', kind: 'good', text: 'Disparaste en buen momento: cadena de 2' }], potentialBefore: 0, potentialAfter: 2, longer: 0 };
  const quiet = decide(newHistory(), { analysis: a, chain: 2, allowed: allowedAtStage(1) });
  assert.equal(quiet.say, null, 'no word about chains at stage 1');
  const praised = decide(newHistory(), { analysis: a, chain: 2, allowed: allowedAtStage(2) });
  assert.match(praised.say.text, /cadena/i);
  const j = { grade: 'excelente', reasons: [{ code: 'joined3', kind: 'good', text: 'Juntaste' }], potentialBefore: 0, potentialAfter: 0 };
  assert.match(decide(newHistory(), { analysis: j, allowed: allowedAtStage(1) }).say.text, /3 del mismo color/);
});
test('key moment and recap: a chain moment waits for the chain stage; the recap only offers what he can read', () => {
  const base = { pieces: 8, bestChain: 3, target: 3 };
  assert.equal(keyMomentWanted({ ...base, allowed: allowedAtStage(1) }), false);
  assert.equal(keyMomentWanted({ ...base, allowed: allowedAtStage(2) }), true);
  const moves = [{ chain: 0 }];
  const an = [{ bestChain: 3, grade: 'error', reasons: [{ kind: 'bad', code: 'covered' }], loss: 20 }];
  assert.equal(missedChance(moves, an, 3, allowedAtStage(1)), null, 'no chain, no trigger yet');
  assert.equal(missedChance(moves, an, 3, allowedAtStage(2)).kind, 'chain');
  const only = [{ bestChain: 0, grade: 'error', reasons: [{ kind: 'bad', code: 'covered' }], loss: 20 }];
  assert.equal(missedChance(moves, only, 2, allowedAtStage(3)), null, 'covering the trigger is not a mistake before the trigger stage');
  assert.equal(missedChance(moves, only, 2, allowedAtStage(5)).kind, 'big');
});
test('copy: vision, payoff, result lines and the weak point never run ahead of the lesson', () => {
  const det = { best: { chain: 3, needed: 1, col: 2, color: 1 } };
  const board = newBoard();
  assert.deepEqual(leaks(visionCaption(det, board, allowedAtStage(1)), 1), []);
  assert.deepEqual(leaks(visionNote(det, board, { target: 2, allowed: allowedAtStage(1) }).result, 1), []);
  assert.deepEqual(leaks(visionNote(det, board, { target: 2, allowed: allowedAtStage(2) }).legend, 2), []);
  assert.deepEqual(leaks(chainPayoff(5000, undefined, allowedAtStage(6)), 6), [], 'stones are stage 7');
  assert.match(chainPayoff(5000, undefined, allowedAtStage(7)), /piedras/);
  assert.match(chainPayoff(5000), /piedras/);
  const cur = { chain: 3, pot: 3, pieces: 30, lone: 0, covered: 4, isolated: 0 };
  for (let stage = 1; stage <= 9; stage++) {
    const allowed = allowedAtStage(stage);
    for (const focus of ['lone', 'join', 'stairs', 'trigger']) {
      const line = oneLine({ focus, cur, prev: null, prevBestChain: 0, allowed });
      assert.deepEqual(leaks(line || '', stage), [], `result line, focus ${focus}, stage ${stage}`);
    }
    const weak = weakPoint([{ ...cur, grade: 200 }, { ...cur, grade: 200 }], allowed);
    assert.deepEqual(leaks(weak.text, stage), [], `weak point at stage ${stage}`);
  }
  const view = resultView({
    goal: { type: 'lonePopsAtMost', pieces: 12, max: 1 }, passed: true, moves: [{ chain: 2 }, { chain: 0 }], allowed: allowedAtStage(1),
  });
  assert.equal(view.tiles.some((t) => t.id === 'chain'), false, 'no chain tile before chains');
});
test('engine: real analyses at each early stage never name a concept he has not met', async () => {
  for (const stage of [1, 2, 3, 4]) {
    const allowed = [...allowedAtStage(stage)];
    const seq = createPairSequence(7 + stage, 4);
    let board = newBoard();
    for (let i = 0; i < 8; i++) {
      const pairs = [seq.pairAt(i), seq.pairAt(i + 1), seq.pairAt(i + 2)];
      const col = (i * 3) % 6;
      const r = await handle('analyzeMove', {
        board, pairs, col, rot: i % 4, index: i, goal: 'build', target: [1, 2, 3, 4][stage - 1], allowed, ...ANALYSIS,
      });
      const texts = [r.headline, r.summary, ...r.reasons.flatMap((x) => [x.text, x.problem, x.tiny || '']), r.tag ? r.tag.text : '', r.principle ? `${r.principle.short} ${r.principle.full} ${r.principle.here}` : ''];
      for (const t of texts) assert.deepEqual(leaks(t || '', stage), [], `stage ${stage} piece ${i}: "${t}"`);
      if (stage === 1) assert.equal(r.longer, 0, 'no "armaste una de N" before chains');
      const h = await handle('hint', { board, pairs, goal: 'build', target: [1, 2, 3, 4][stage - 1], allowed });
      assert.deepEqual(leaks(h.reason, stage), [], `hint reason at stage ${stage}`);
      if (h.principle) assert.deepEqual(leaks(`${h.principle.short} ${h.principle.full} ${h.principle.here}`, stage), []);
      if (stage === 1) assert.equal(h.plan, null, 'no chain replay before chains');
      const v = await handle('vision', { board, allowed });
      assert.deepEqual(leaks(v.caption, stage), []);
      const best = bestMoves(board, pairs, { depth: 2, beam: 8, target: 2 }).best;
      board = applyPlacement(board, pairs[0], best.col, best.rot).board;
      if (detectChains(board).chain > 6) break;
    }
  }
});

// ---------- "Probar lo que viene" ----------
