// T27: CPU rivals (Apurada, Paciente, Contragolpe): distinct styles on top of the level table, matched to the
// stage that asks their question, safe for saved checkpoints and for the concept gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBoard, W } from '../public/src/core/index.js';
import { LEVELS, chooseMove, resolveCpu } from '../public/src/versus/cpu.js';
import { RIVALS, rivalInfo, rivalCopy } from '../public/src/versus/rivals.js';
import { playMatch, cpuController } from '../public/src/versus/match.js';
import { STAGES, stageById } from '../public/src/path/stages.js';
import { allowedAtStage, named } from '../public/src/path/concepts.js';
import { evaluateGoal } from '../public/src/path/goals.js';
import { createStore } from '../public/src/progress/store.js';
import { position, phaseDone } from '../public/src/path/progress.js';

// A ready 2-chain next to a 3-chain staircase (same fixture as versus.test.mjs).
function twoAndStairs() {
  const b = parseBoard(['.23...', '.23...', '123...', '1123..']);
  [4, 4].forEach((v, y) => { b[y * W + 4] = v; });
  [5, 5, 5, 4].forEach((v, y) => { b[y * W + 5] = v; });
  return b;
}
const PAIRS = [{ axis: 4, child: 5 }, { axis: 1, child: 2 }, { axis: 4, child: 4 }];
const CALM = { next: () => 0.999, int: () => 0 }; // never a mistake
const move = (rival, own = {}, board = twoAndStairs()) => chooseMove({
  level: 1, rival, rung: 'normal', board, pairs: PAIRS, own, opp: {}, rng: CALM,
});

test('rivals: the level table is untouched and a rival merges its style and rung over its base level', () => {
  assert.deepEqual(LEVELS.map((l) => l.name), ['Tranquila', 'Media', 'Fuerte', 'Experta']);
  assert.equal(resolveCpu({ level: 2 }), LEVELS[1], 'no rival: the plain level');
  const a = resolveCpu({ level: 1, rival: 'apurada', rung: 'zen' });
  assert.equal(a.rival, 'apurada');
  assert.equal(a.name, 'Apurada', 'the rival names itself, not its base level');
  assert.deepEqual(a.fire, { min: 2 });
  assert.equal(resolveCpu({ level: 1, rival: 'nope', rung: 'zen' }), LEVELS[0], 'an unknown rival is just the level');
});

test('rivals: difficulty ramps down the ladder: by turns is the gentlest, then Lento, then Normal', () => {
  for (const r of RIVALS) {
    const [zen, slow, normal] = ['zen', 'slow', 'normal'].map((rung) => resolveCpu({ level: r.level, rival: r.id, rung }));
    assert.ok(zen.noise > slow.noise && slow.noise > normal.noise, `${r.id} noise`);
    assert.ok(zen.delay > slow.delay && slow.delay > normal.delay, `${r.id} pace`);
  }
});

test('rivals: the firing rules differ on the same position', () => {
  // Apurada fires the ready 2-chain at once; Paciente and Contragolpe keep building.
  assert.equal(move('apurada').kind, 'fire');
  assert.equal(move('paciente').kind, 'build');
  assert.equal(move('contragolpe').kind, 'build');
  // Contragolpe answers the moment stones are queued against it; Paciente does not (until it is in trouble).
  assert.equal(move('contragolpe', { pending: 3 }).kind, 'fire');
  assert.equal(move('paciente', { pending: 3 }).kind, 'build');
  assert.equal(move('paciente', { pending: 9 }).kind, 'fire', 'a big wave of stones makes it fire');
});

test('rivals: deterministic per seed and the same through the headless controller', () => {
  const a = playMatch({ seed: 11, a: cpuController(2, 11), b: cpuController(1, 11, undefined, { rival: 'paciente', rung: 'slow' }), maxPieces: 25 });
  const b = playMatch({ seed: 11, a: cpuController(2, 11), b: cpuController(1, 11, undefined, { rival: 'paciente', rung: 'slow' }), maxPieces: 25 });
  assert.deepEqual(a.match.log, b.match.log);
});

test('rivals: measurably different styles (small headless simulation)', () => {
  const stats = {};
  for (const r of RIVALS) {
    let pieces = 0; let fires = 0; let sum = 0;
    for (const seed of [1, 2, 3]) {
      const res = playMatch({ seed, a: cpuController(2, seed), b: cpuController(1, seed, undefined, { rival: r.id, rung: 'normal' }), maxPieces: 30 });
      for (const e of res.match.log) {
        if (e.side !== 'cpu') continue;
        pieces++;
        if (e.chain >= 2) { fires++; sum += e.chain; }
      }
    }
    stats[r.id] = { avg: fires ? sum / fires : 0, per100: (100 * fires) / pieces };
  }
  assert.ok(stats.apurada.per100 > 2 * stats.paciente.per100, JSON.stringify(stats));
  assert.ok(stats.paciente.avg > stats.apurada.avg + 1, JSON.stringify(stats));
  assert.ok(stats.contragolpe.avg > stats.apurada.avg + 1, JSON.stringify(stats));
});

test('rivals: stages: stage 7 stones half is Apurada, fire-or-build half is Paciente, stage 9 rung 1 is Contragolpe, rung 2 is Fuerte', () => {
  assert.deepEqual(stageById(7).phases.map((p) => p.goal.rival), ['apurada', 'apurada', 'apurada', 'paciente', 'paciente', 'paciente']);
  assert.deepEqual(stageById(7).phases.map((p) => p.game.rival), stageById(7).phases.map((p) => p.goal.rival));
  const s9 = stageById(9).phases;
  assert.equal(s9[0].goal.rival, 'contragolpe');
  assert.equal(s9[0].game.rival, 'contragolpe');
  assert.equal(s9[1].goal.rival, undefined);
  assert.equal(s9[1].goal.level, 3);
  for (const ph of STAGES.flatMap((s) => s.phases)) if (ph.goal.rival) assert.ok(rivalInfo(ph.goal.rival), ph.goal.rival);
});

test('rivals: saved checkpoints stay valid: keys, levels and old goals (without a rival) judge the same', () => {
  // the ids of the phases did not change, so a checkpoint saved under "7-2" or "9-1" is still that rung
  assert.deepEqual(stageById(7).phases.map((p) => p.id), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(stageById(9).phases.map((p) => p.id), [1, 2]);
  assert.deepEqual(stageById(7).phases.map((p) => p.goal.level), [1, 1, 1, 2, 2, 2]);
  const store = createStore({
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, now: () => 1,
  });
  const p = store.path;
  for (const s of [1, 2, 3, 4, 5, 6]) { p.add('stagesDone', String(s)); for (const k of [1, 2, 3]) p.add('phasesDone', `${s}-${k}`); }
  p.add('phasesDone', '7-1');
  p.add('phasesDone', '7-2');
  assert.equal(phaseDone(p, 7, 2), true);
  assert.deepEqual([position(p).stage.id, position(p).phase.id], [7, 3]);
  // a game result never has to carry the rival: old and new goals judge by level, tempo and speed
  const result = { kind: 'versus', won: true, level: 1, tempo: 'turns', speed: 'zen', moves: [] };
  assert.equal(evaluateGoal({ type: 'beatCpu', level: 1, tempo: 'turns', speed: 'zen' }, result).passed, true);
  assert.equal(evaluateGoal({ type: 'beatCpu', level: 1, tempo: 'turns', speed: 'zen', rival: 'apurada' }, result).passed, true);
  assert.equal(evaluateGoal({ type: 'beatCpu', level: 1, tempo: 'turns', speed: 'zen', rival: 'apurada' }, { ...result, won: false }).passed, false);
});

test('rivals: copy is short, plain, free of position words and respects the concept gate', () => {
  for (const r of RIVALS) {
    const stage = STAGES.find((s) => s.phases.some((ph) => ph.goal.rival === r.id)).id;
    const c = rivalCopy(r.id, allowedAtStage(stage));
    assert.equal(c.blurb, r.blurb, `${r.id} blurb is allowed at stage ${stage}`);
    assert.equal(c.tip, r.tip, `${r.id} tip is allowed at stage ${stage}`);
    for (const t of [r.name, r.blurb, r.tip]) {
      assert.ok(t.length < 90, t);
      assert.doesNotMatch(t, /undefined|null|NaN|columna|izquierda|derecha|arriba|abajo|fila/i, t);
    }
    // every idea the copy names is met by that stage
    for (const c2 of named(`${r.blurb} ${r.tip}`)) assert.ok(allowedAtStage(stage).has(c2), `${r.id} names ${c2}`);
  }
  // before its lesson the text that names an idea is withheld, never shown
  assert.equal(rivalCopy('apurada', allowedAtStage(6)).blurb, rivalInfo('apurada').blurb, 'chains are taught by stage 2');
  assert.equal(rivalCopy('apurada', allowedAtStage(6)).tip, '', 'a tip that names stones (stage 7) is withheld at stage 6');
  assert.equal(rivalCopy('nope'), null);
});
