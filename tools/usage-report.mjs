// Usage report: what he did in the app and whether it works as intended.
//
//   ADMIN_TOKEN=... node tools/usage-report.mjs [--base https://racimo.becode.com.ar] [--profile id] [--since 2026-12-15]
//   node tools/usage-report.mjs --dir /path/to/DATA_DIR [--profile id]      (read the JSONL files directly)
//
// Other options: --no-analysis (skip the offline grading of every move), --tz America/Argentina/Buenos_Aires.
// It fetches the usage log (see public/src/telemetry/log.js), rebuilds every game from its seed and moves with the
// engine, grades each move offline with the same analysis as the live coach, and prints a short plain-text report.

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Game } from '../public/src/core/game.js';
import { createFixedSequence } from '../public/src/core/rng.js';
import { offsetSequence } from '../public/src/coach/review.js';
import { Match } from '../public/src/versus/match.js';
import { handle } from '../public/src/ai/handlers.js';
import { PRINCIPLES } from '../public/src/coach/principles.js';
import { decodeBoard, decodePairs, encodeBoard } from '../public/src/telemetry/codec.js';

// ---------------------------------------------------------------- args and loading

export function parseArgs(argv) {
  const a = {
    base: 'https://racimo.becode.com.ar', profile: '', since: 0, dir: '', analysis: true, tz: 'America/Argentina/Buenos_Aires',
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--base') a.base = argv[++i];
    else if (k === '--profile') a.profile = argv[++i];
    else if (k === '--since') { const v = argv[++i]; a.since = /^\d+$/.test(v) && v.length > 9 ? Number(v) : Date.parse(v); }
    else if (k === '--dir') a.dir = argv[++i];
    else if (k === '--no-analysis') a.analysis = false;
    else if (k === '--tz') a.tz = argv[++i];
    else if (k === '--help' || k === '-h') a.help = true;
    else throw new Error(`Unknown option ${k}`);
  }
  if (Number.isNaN(a.since)) throw new Error('--since needs a date such as 2026-12-15');
  return a;
}

async function api(base, token, path) {
  const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 404) throw new Error('The server answered 404: ADMIN_TOKEN is not set there, or the token header was refused.');
  if (res.status === 401) throw new Error('Wrong ADMIN_TOKEN.');
  if (!res.ok) throw new Error(`The server answered ${res.status}`);
  return res.json();
}

async function fetchEvents(base, token, profile, since) {
  const seen = new Set();
  const out = [];
  let from = since;
  for (let page = 0; page < 200; page++) {
    const r = await api(base, token, `/api/admin/events?profile=${profile}&since=${from}&limit=20000`);
    let fresh = 0;
    for (const e of r.events) if (!seen.has(e.id)) { seen.add(e.id); out.push(e); fresh++; }
    if (!r.more || !fresh) break;
    from = r.events[r.events.length - 1].t;
  }
  return out.sort((a, b) => a.t - b.t);
}

function readDir(dir, profile, since) {
  const root = join(dir, 'events');
  const ids = profile ? [profile] : (existsSync(root) ? readdirSync(root) : []);
  const byProfile = {};
  for (const id of ids) {
    const d = join(root, id);
    if (!existsSync(d)) continue;
    const evs = [];
    for (const f of readdirSync(d).sort()) {
      for (const line of readFileSync(join(d, f), 'utf8').split('\n')) {
        if (!line) continue;
        try { const e = JSON.parse(line); if (e.t >= since) evs.push(e); } catch { /* torn line */ }
      }
    }
    byProfile[id] = evs.sort((a, b) => a.t - b.t);
  }
  return byProfile;
}

// ---------------------------------------------------------------- small helpers

const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');
const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;
const mins = (ms) => `${Math.round(ms / 60000)} min`;
const group = (list, keyFn) => {
  const m = new Map();
  for (const x of list) { const k = keyFn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return m;
};
const byKey = (a, b) => (String(a[0]) < String(b[0]) ? -1 : 1);
// "Seguir jugando" games carry a submode (coach | rival | timeattack | preview; older ones: extra): they are practice, never a rung.
const where = (s) => (s.submode || s.source === 'extra' ? `seguir ${s.submode || 'extra'}` : s.stage ? `etapa ${s.stage}${s.rung ? `.${s.rung}` : ''}` : (s.source === 'versus' ? 'versus' : s.mode === 'drill' ? 'ejercicio' : 'libre'));
const GRADES = ['excelente', 'bien', 'imprecision', 'error'];

// ---------------------------------------------------------------- rebuilding games

function buildGame(start) {
  const colors = start.colors || 4;
  if (start.mode === 'drill') {
    return new Game({
      seed: 1, numColors: 4, speed: 'zen', sequence: createFixedSequence(decodePairs(start.pairs || [])), board: decodeBoard(start.board),
    });
  }
  const opts = { seed: start.seed, numColors: colors, speed: start.speed };
  if (start.startIndex || start.startBoard) {
    opts.sequence = offsetSequence(start.seed, colors, start.startIndex || 0);
    if (start.startBoard) opts.board = decodeBoard(start.startBoard);
  }
  return new Game(opts);
}

/** Rebuild one game: its moves with the board before each, and whether the final board equals the one he saw. */
export function rebuild(start, evs) {
  const versus = start.mode === 'versus';
  const match = versus ? new Match({
    seed: start.seed, numColors: start.colors || 4, tempo: start.tempo || 'turns', speed: start.speed,
  }) : null;
  const game = versus ? match.you : buildGame(start);
  const moves = [];
  const issues = [];
  // The game he saw ended at its first end event (game_end, vs_result or quit). Builds before 2026-12-15 kept the
  // gravity running behind the result sheet, so a timed game logged a few more moves after its end: they were never
  // part of the game he played, and the board logged at the end does not include them.
  const endAt = evs.findIndex((e) => e.board && (e.type === 'game_end' || e.type === 'quit' || e.type === 'vs_result'));
  let late = 0;
  for (const [k, e] of evs.entries()) {
    if (endAt >= 0 && k > endAt && e.type !== 'game_end' && e.type !== 'quit' && e.type !== 'vs_result') { if (e.type === 'move') late++; continue; }
    if (e.type === 'move') {
      if (game.over) { issues.push(`move ${e.i} after the end`); continue; }
      const before = game.board.slice();
      const pairs = [game.pair, ...game.nextPairs(2)];
      if (game.pair.axis !== e.pair[0] || game.pair.child !== e.pair[1]) issues.push(`piece ${e.i}: pair differs from the log`);
      let r;
      if (versus) r = match.place('you', e.col, e.rot);
      else { game.placeAt(e.col, e.rot); r = game.lock(); }
      if (r.chainResult.chain !== e.chain) issues.push(`piece ${e.i}: chain ${r.chainResult.chain} here, ${e.chain} live`);
      moves.push({
        e, before, pairs, r,
      });
    } else if (e.type === 'undo') {
      if (!versus && game.undo()) moves.pop();
    } else if (e.type === 'vs_cpu' && versus && !match.winner) {
      match.place('cpu', e.col, e.rot);
    }
  }
  const end = endAt >= 0 ? evs[endAt] : null;
  const live = end ? end.board : null;
  const here = encodeBoard(game.board);
  return {
    game, moves, issues, late, checked: !!live, same: live === here, final: here,
  };
}

async function gradeMoves(moves, mode) {
  for (const m of moves) {
    m.a = await handle('analyzeMove', {
      board: m.before, pairs: m.pairs, col: m.e.col, rot: m.e.rot, index: m.e.i, target: m.e.T || 0, goal: mode === 'versus' ? 'versus' : undefined,
    });
  }
}

// ---------------------------------------------------------------- the report

function activity(events, tz) {
  const day = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
  const days = new Map();
  const get = (d) => { if (!days.has(d)) days.set(d, { sessions: 0, ms: 0, games: 0, pieces: 0 }); return days.get(d); };
  let prev = null;
  for (const e of events) {
    const d = get(day(e.t));
    if (!prev || e.t - prev.t > 10 * 60 * 1000) d.sessions++;
    else d.ms += Math.min(e.t - prev.t, 2 * 60 * 1000); // idle gaps over two minutes are not play
    if (e.type === 'game_start' && e.mode !== 'drill') d.games++;
    if (e.type === 'move' && e.mode !== 'drill') d.pieces++;
    prev = e;
  }
  return [...days.entries()].sort(byKey);
}

function notesSection(events) {
  const live = new Map();
  const notes = [];
  for (const e of events) {
    if (e.type === 'note_shown') { const n = { e, read: false, hold: 0, porque: false }; live.set(`${e.gid}|${e.note}`, n); notes.push(n); }
    else if (e.type === 'note_hold' || e.type === 'porque_open') {
      const n = live.get(`${e.gid}|${e.note}`);
      if (!n || e.t - n.e.t > 15000) continue;
      if (e.type === 'note_hold' && e.ms >= 250) { n.read = true; n.hold = Math.max(n.hold, e.ms); }
      if (e.type === 'porque_open') { n.read = true; n.porque = true; }
    }
  }
  const lines = [];
  for (const [kind, list] of [...group(notes, (n) => n.e.kind)].sort(byKey)) {
    // A short why shown right in the note (e.inline, T30) needs no tap: it is counted as seen, not as ignored. Only the notes
    // that hide something behind a tap (hold / por que) are measured for being opened.
    const inline = list.filter((n) => n.e.inline);
    const tap = list.filter((n) => !n.e.inline);
    const holds = tap.filter((n) => n.hold).map((n) => n.hold);
    lines.push(`  ${kind.padEnd(8)} shown ${String(list.length).padStart(3)}  inline ${String(inline.length).padStart(3)}  opened ${String(tap.filter((n) => n.read).length).padStart(3)}/${String(tap.length).padEnd(3)} ${pct(tap.filter((n) => n.read).length, tap.length).padStart(4)}  (hold ${tap.filter((n) => n.hold).length}, por que ${tap.filter((n) => n.porque).length}${holds.length ? `, median hold ${secs(median(holds))}` : ''})`);
  }
  return lines;
}

/** One finished "Prueba de hoy" as a line of the PRUEBAS history (the numbers of its `test_result` event). */
export function testLine(e) {
  const day = String(e.day || '').padEnd(10);
  if (e.test === 'speed') {
    return `  ${day}  ${[['zen', 'Sin reloj'], ['slow', 'Lento'], ['normal', 'Normal']].map(([k, label]) => `${label} ${pct(e[`${k}_good`], e[`${k}_total`])} good, ${e[`${k}_missed`]} missed chains`).join('  |  ')}`;
  }
  if (e.test === 'chain') {
    return `  ${day}  untimed ${e.untimed_good}/${e.untimed_n} in ${secs(e.untimed_ms || 0)}  |  timed ${e.timed_good}/${e.timed_n} in ${secs(e.timed_ms || 0)}`;
  }
  return `  ${day}  first try ${e.good}/${e.n}`;
}

function testsSection(events) {
  const started = events.filter((e) => e.type === 'test_start');
  const results = events.filter((e) => e.type === 'test_result');
  const out = [];
  for (const test of ['speed', 'chain', 'idea']) {
    const done = results.filter((e) => e.test === test);
    const begun = started.filter((e) => e.test === test);
    if (!begun.length && !done.length) continue;
    out.push(`  ${test}: started ${begun.length}, finished ${done.length}${begun.length > done.length ? ` (${begun.length - done.length} left halfway)` : ''}`);
    out.push(...done.map((e) => `  ${testLine(e)}`));
  }
  return out;
}

function draw(lines, title, body) {
  lines.push('', title);
  if (!body.length) lines.push('  -');
  else lines.push(...body);
}

export async function buildReport(profile, events, { analysis = true, tz = 'America/Argentina/Buenos_Aires' } = {}) {
  const lines = [];
  const first = events[0];
  const last = events[events.length - 1];
  const stamp = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
  lines.push(`PROFILE ${profile.slice(0, 6)}...  ${events.length} events  ${first ? stamp(first.t) : '-'} .. ${last ? stamp(last.t) : '-'} (UTC)`);

  const starts = events.filter((e) => e.type === 'game_start');
  const byGid = group(events.filter((e) => e.gid), (e) => e.gid);
  const games = [];
  for (const s of starts) {
    const evs = (byGid.get(s.gid) || []).filter((e) => e.type === 'move' || e.type === 'undo' || e.type === 'vs_cpu' || e.type === 'game_end' || e.type === 'quit' || e.type === 'vs_result');
    const end = evs.find((e) => e.type === 'game_end' || e.type === 'vs_result');
    const quit = evs.find((e) => e.type === 'quit');
    let rb = null;
    try { rb = rebuild(s, evs); } catch (err) { rb = { moves: [], issues: [`rebuild failed: ${err.message}`], checked: false, same: false }; }
    if (analysis && rb.moves.length && s.mode !== 'drill') await gradeMoves(rb.moves, s.mode);
    games.push({
      s, end, quit, rb, key: where(s),
    });
  }
  const played = games.filter((g) => g.s.mode !== 'drill');
  const checked = games.filter((g) => g.rb.checked);
  const bad = checked.filter((g) => !g.rb.same);
  const issues = games.reduce((n, g) => n + g.rb.issues.length, 0);
  lines.push(`GAMES ${played.length} played, ${games.length - played.length} exercises. Rebuilt from seed+moves: ${checked.length - bad.length}/${checked.length} final boards match${bad.length ? ` (${bad.length} DIFFER)` : ''}${issues ? `, ${issues} replay warnings` : ''}.`);
  const late = games.reduce((n, g) => n + (g.rb.late || 0), 0);
  if (late) lines.push(`  (${late} moves were logged after their game ended and are ignored: older builds kept the gravity on behind the result sheet)`);

  draw(lines, 'TIME (per day)', activity(events, tz).map(([d, v]) => `  ${d}  ${v.sessions} sessions  ${mins(v.ms).padStart(7)}  ${v.games} games  ${v.pieces} pieces`));

  // games by stage, rung and speed
  const rows = [];
  for (const [k, list] of [...group(played, (g) => `${g.key} ${g.s.speed}${g.s.guided ? '' : ''}`)].sort(byKey)) {
    const ended = list.filter((g) => g.end);
    const passed = ended.filter((g) => g.end.passed || g.end.winner === 'you').length;
    const practice = ended.filter((g) => g.end.practice).length; // many hints make a checkpoint game practice (path/goals.js)
    const quit = list.filter((g) => g.quit).length;
    rows.push(`  ${k.padEnd(18)} ${String(list.length).padStart(3)} games  ${passed} passed  ${ended.length - passed - practice} failed  ${practice} as practice  ${quit} quit  ${list.length - ended.length - quit} left open`);
  }
  draw(lines, 'GAMES by stage and speed', rows);

  // "Seguir jugando": what he chooses after the day's session and how each kind goes
  const undoByGid = group(events.filter((e) => e.type === 'undo' && e.gid), (e) => e.gid);
  const seguir = [];
  for (const [k, list] of [...group(played.filter((g) => g.s.submode || g.s.source === 'extra'), (g) => g.s.submode || 'extra')].sort(byKey)) {
    const ended = list.filter((g) => g.end);
    const mv = list.flatMap((g) => g.rb.moves);
    const weak = mv.filter((m) => m.a && (m.a.grade === 'imprecision' || m.a.grade === 'error')).length;
    const graded = mv.filter((m) => m.a).length;
    const bits = [`${String(list.length).padStart(3)} games  ${mv.length} pieces  ${ended.length} finished  ${list.filter((g) => g.quit).length} quit`];
    bits.push(`hints ${mv.filter((m) => m.e.hint).length}  undos ${sum(list.map((g) => (undoByGid.get(g.s.gid) || []).length))}`);
    if (graded) bits.push(`weak moves ${pct(weak, graded)}`);
    if (k === 'rival') bits.push(`won ${ended.filter((g) => g.end.winner === 'you').length}  lost ${ended.filter((g) => g.end.winner && g.end.winner !== 'you').length}  (${[...new Set(list.map((g) => g.s.rival || 'fuerte'))].join(', ')})`);
    if (k === 'timeattack') bits.push(`best score ${Math.max(0, ...ended.map((g) => g.end.score || 0))}`);
    seguir.push(`  ${k.padEnd(10)} ${bits.join('  ')}`);
  }
  draw(lines, 'SEGUIR JUGANDO (extra games after the session; never count toward a rung)', seguir);

  // hints
  const moves = played.flatMap((g) => g.rb.moves.map((m) => ({ ...m, g })));
  const free = moves.filter((m) => m.g.s.mode !== 'versus');
  const hinted = free.filter((m) => m.e.hint);
  const followed = hinted.filter((m) => m.e.followed);
  const gradeOf = (m) => (m.a ? m.a.grade : null);
  const dist = (list) => {
    const n = list.filter((m) => gradeOf(m)).length;
    return GRADES.map((g) => `${g} ${pct(list.filter((m) => gradeOf(m) === g).length, n)}`).join('  ');
  };
  const hintGames = played.filter((g) => g.rb.moves.some((m) => m.e.hint));
  draw(lines, 'HINTS', [
    `  ${hinted.length} of ${free.length} moves had a hint (${pct(hinted.length, free.length)}); ${hintGames.length}/${played.length} games used one`,
    `  followed: ${followed.length}/${hinted.length} (${pct(followed.length, hinted.length)})`,
    ...(analysis ? [`  grades without hint: ${dist(free.filter((m) => !m.e.hint))}`, `  grades with hint:    ${dist(hinted)}`] : []),
  ]);

  // time per move by speed
  draw(lines, 'TIME PER MOVE (median)', [...group(free, (m) => m.g.s.speed)].sort(byKey).map(([sp, list]) => {
    const g = list.map((m) => m.e.g || {});
    const avg = (k) => (sum(g.map((x) => x[k] || 0)) / list.length).toFixed(1);
    return `  ${sp.padEnd(7)} ${secs(median(list.map((m) => m.e.ms))).padStart(6)}  (${list.length} moves; per piece: ${avg('mv')} moves, ${avg('rot')} turns, ${avg('soft')} soft, ${avg('drop')} drops)`;
  }));

  if (analysis) {
    draw(lines, 'MOVES graded offline (per stage and speed)', [...group(free, (m) => `${m.g.key} ${m.g.s.speed}`)].sort(byKey).map(([k, list]) => {
      const n = list.length;
      return `  ${k.padEnd(18)} ${String(n).padStart(4)}  ${GRADES.map((g) => `${g.slice(0, 4)} ${list.filter((m) => gradeOf(m) === g).length}`).join('  ')}`;
    }));

    const broken = free.filter((m) => m.a && (m.a.grade === 'imprecision' || m.a.grade === 'error'));
    const pr = [...group(broken, (m) => (m.a.principle ? m.a.principle.id : '(none)'))].sort((a, b) => b[1].length - a[1].length);
    draw(lines, `PRINCIPLES BROKEN (${broken.length} weak moves of ${free.length})`, pr.slice(0, 6).map(([id, list]) => `  ${String(list.length).padStart(3)}  ${id.padEnd(11)} ${PRINCIPLES[id] ? PRINCIPLES[id].short : ''}`));

    const chances = free.filter((m) => m.a && m.a.bestChain >= 2);
    const missed = chances.filter((m) => m.e.chain < m.a.bestChain);
    draw(lines, 'MISSED READY CHAINS', [
      `  ${missed.length} of ${chances.length} moves where the best move fired a chain of 2+ (he fired less)`,
      ...missed.slice(0, 5).map((m) => `  ${m.g.key} piece ${m.e.i}: best x${m.a.bestChain}, he made x${m.e.chain}${m.e.hint ? ' (after a hint)' : ''}`),
    ]);
  }

  draw(lines, 'NOTES shown (inline = why readable without a tap) vs opened (hold or por que within 15 s, of the rest)', notesSection(events));

  const km = events.filter((e) => e.type === 'key_moment');
  const kmOf = (s) => km.filter((e) => e.state === s);
  draw(lines, 'KEY MOMENTS', km.length ? [
    `  offered ${kmOf('offered').length}  accepted ${kmOf('accepted').length}  skipped ${kmOf('skipped').length}  found ${kmOf('result').filter((e) => e.found).length}  missed ${kmOf('result').filter((e) => !e.found).length}`,
    `  median time to decide ${secs(median([...kmOf('accepted'), ...kmOf('skipped')].map((e) => e.ms)))}, to play ${secs(median(kmOf('result').map((e) => e.ms)))}`,
  ] : []);

  const rc = events.filter((e) => e.type === 'recap');
  const rcOf = (s) => rc.filter((e) => e.state === s);
  const rp = events.filter((e) => e.type === 'replay');
  draw(lines, 'RECAPS and REPLAYS', rc.length || rp.length ? [
    `  recap: offered ${rcOf('offered').length}  opened ${rcOf('opened').length}  answered ${rcOf('answered').length} (good ${rcOf('answered').filter((e) => e.good).length})`,
    ...[...group(rp, (e) => e.src || '?')].sort(byKey).map(([src, l]) => `  replay ${src.padEnd(7)} ${l.length}x  saw ${pct(sum(l.map((e) => e.seen)), sum(l.map((e) => e.n)))} of the steps  median ${secs(median(l.map((e) => e.ms)))}`),
  ] : []);

  // "Cómo jugué" after a timed game: weak moves shown, retried ("Probala de nuevo"), solved; and the next session's warm-up
  const fx = events.filter((e) => e.type === 'fix');
  const fxOf = (state, src) => fx.filter((e) => e.state === state && (!src || e.src === src));
  const solvedIds = (src) => new Set(fxOf('solved', src).map((e) => e.id));
  draw(lines, 'WEAK MOVES (Como jugue -> Probala de nuevo)', fx.length ? [
    `  after a game: shown ${fxOf('shown', 'game').length}  retried ${fxOf('retried', 'game').length}  skipped ${fxOf('skipped', 'game').length}  solved ${fxOf('solved', 'game').length} (${solvedIds('game').size} positions)`,
    `  next-session warm-up: started ${fx.filter((e) => e.state === 'redo_start').length}  shown ${fxOf('shown', 'redo').length}  solved ${fxOf('solved', 'redo').length}`,
    `  median attempts to solve ${median(fxOf('solved').map((e) => e.attempts))}, median time ${secs(median(fxOf('solved').map((e) => e.ms)))}`,
  ] : []);

  // "Encontrá la cadena": read a ready chain (tap the groups in pop order), then fire it. Each `shown` opens one position.
  const fcEvents = events.filter((e) => e.type === 'findchain');
  const fcPos = [];
  for (const e of fcEvents) {
    if (e.state === 'shown') fcPos.push({ n: e.n, src: e.src || 'session', right: 0, wrong: 0, wrongPieces: 0, fired: null, gaveUp: null });
    else if (fcPos.length) {
      const c = fcPos[fcPos.length - 1];
      if (e.state === 'order_right') c.right++;
      else if (e.state === 'order_wrong') c.wrong++;
      else if (e.state === 'place_wrong') c.wrongPieces++;
      else if (e.state === 'fired') c.fired = e;
      else if (e.state === 'gave_up') c.gaveUp = e.at;
    }
  }
  const fcLine = (label, l) => `  ${label.padEnd(10)} ${String(l.length).padStart(3)} shown  order right at the first try ${pct(l.filter((c) => !c.wrong && c.gaveUp !== 'order').length, l.length).padStart(4)}  fired ${pct(l.filter((c) => c.fired).length, l.length).padStart(4)} (first piece ${pct(l.filter((c) => c.fired && c.fired.tries === 1).length, l.length)})  gave up ${l.filter((c) => c.gaveUp).length}`;
  draw(lines, 'FIND THE CHAIN (Encontrá la cadena)', fcPos.length ? [
    ...[...group(fcPos, (c) => c.src)].sort(byKey).map(([src, l]) => fcLine(src, l)),
    ...[...group(fcPos, (c) => c.n)].sort(byKey).map(([n, l]) => fcLine(`chain ${n}`, l)),
    `  taps: ${fcEvents.filter((e) => e.state === 'order_right').length} right, ${fcEvents.filter((e) => e.state === 'order_wrong').length} wrong (fall shown)  wrong pieces ${fcEvents.filter((e) => e.state === 'place_wrong').length}  gave up at the order ${fcEvents.filter((e) => e.state === 'gave_up' && e.at === 'order').length}, at the piece ${fcEvents.filter((e) => e.state === 'gave_up' && e.at === 'place').length}`,
    `  median time to fire ${secs(median(fcPos.filter((c) => c.fired).map((c) => c.fired.ms)))}, hinted ${fcPos.filter((c) => c.fired && c.fired.hinted).length} of ${fcPos.filter((c) => c.fired).length}`,
  ] : []);

  draw(lines, 'PRUEBAS (Prueba de hoy in Seguir; never count toward a rung)', testsSection(events));

  const sa = events.filter((e) => e.type === 'speed_ask');
  const sd = events.filter((e) => e.type === 'drill' && e.kind === 'speed');
  const ld = events.filter((e) => e.type === 'drill' && e.kind !== 'speed');
  const drillLines = [];
  for (const [idea, l] of [...group(sd, (e) => e.idea || '?')].sort(byKey)) {
    drillLines.push(`  ${idea.padEnd(8)} ${String(l.length).padStart(3)} answers  ${pct(l.filter((e) => e.ok).length, l.length).padStart(4)} right  ${l.filter((e) => e.timeout).length} timeouts  median ${secs(median(l.map((e) => e.ms)))}`);
  }
  for (const [kind, l] of [...group(ld, (e) => e.kind)].sort(byKey)) {
    const won = l.filter((e) => e.status === 'won');
    drillLines.push(`  ${kind.padEnd(8)} ${String(l.length).padStart(3)} finished  ${won.length} solved  first try ${won.filter((e) => e.attempt === 1).length}  with hint ${l.filter((e) => e.hinted).length}  used Solucion ${l.filter((e) => e.solution).length}`);
  }
  if (sa.length) drillLines.push(`  instruction card before the clock: ${sa.length}x, tapped Listo ${sa.filter((e) => e.tapped).length}, auto ${sa.filter((e) => !e.tapped).length}, median read ${secs(median(sa.filter((e) => e.tapped).map((e) => e.ms)))}`);
  draw(lines, 'DRILLS', drillLines);

  const quits = events.filter((e) => e.type === 'quit');
  const exits = events.filter((e) => e.type === 'session_exit');
  const quitLines = [];
  for (const [k, l] of [...group(quits, (e) => `${e.guided ? 'path' : 'free'} ${e.mode} ${e.speed}`)].sort(byKey)) {
    quitLines.push(`  ${k.padEnd(22)} ${l.length}x, at piece ${l.map((e) => e.pieces).join(',')}`);
  }
  for (const [k, l] of [...group(exits, (e) => e.step || e.screen)].sort(byKey)) quitLines.push(`  left the session at step ${k}: ${l.length}x`);
  const open = played.filter((g) => !g.end && !g.quit && g.rb.moves.length).length;
  if (open) quitLines.push(`  ${open} games just stopped (app closed or abandoned without a quit)`);
  draw(lines, 'WHERE HE QUITS', quitLines);

  const undos = events.filter((e) => e.type === 'undo' && e.mode !== 'drill');
  const undoGames = new Set(undos.map((e) => e.gid));
  draw(lines, 'UNDO', [`  ${undos.length} undos in ${undoGames.size} games (${(100 * undos.length / Math.max(1, free.length)).toFixed(1)} per 100 moves)`]);

  const cards = events.filter((e) => e.type === 'lesson_card');
  const sheets = events.filter((e) => e.type === 'sheet_closed');
  const toggles = events.filter((e) => e.type === 'vision' || e.type === 'coach');
  draw(lines, 'READING and TOOLS', [
    ...(cards.length ? [`  lesson cards ${cards.length}, median ${secs(median(cards.map((e) => e.ms)))} each`] : []),
    ...[...group(sheets, (e) => e.name)].sort((a, b) => b[1].length - a[1].length).slice(0, 5).map(([n, l]) => `  sheet "${n.slice(0, 28)}" ${l.length}x, median ${secs(median(l.map((e) => e.ms)))}, button ${[...group(l, (e) => e.button || '-')].sort((a, b) => b[1].length - a[1].length)[0][0]}`),
    `  Vision toggled ${toggles.filter((e) => e.type === 'vision').length}x, Coach ${toggles.filter((e) => e.type === 'coach').length}x, pauses ${events.filter((e) => e.type === 'pause' && e.on).length}`,
    ...(events.some((e) => e.type === 'js_error') ? [`  JS ERRORS ${events.filter((e) => e.type === 'js_error').length}: ${events.find((e) => e.type === 'js_error').msg}`] : []),
  ]);

  return lines.join('\n');
}

// ---------------------------------------------------------------- main

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('usage: ADMIN_TOKEN=... node tools/usage-report.mjs [--base URL] [--profile id] [--since 2026-12-15] [--dir DATA_DIR] [--no-analysis]');
    return;
  }
  let byProfile;
  if (args.dir) {
    byProfile = readDir(args.dir, args.profile, args.since);
  } else {
    const token = process.env.ADMIN_TOKEN;
    if (!token) throw new Error('Set ADMIN_TOKEN (or use --dir with a local DATA_DIR).');
    let ids = args.profile ? [args.profile] : (await api(args.base, token, '/api/admin/events')).profiles.map((p) => p.id);
    ids = [...new Set(ids)];
    byProfile = {};
    for (const id of ids) byProfile[id] = await fetchEvents(args.base, token, id, args.since);
  }
  const ids = Object.keys(byProfile);
  if (!ids.length) { console.log('No events yet.'); return; }
  for (const id of ids) {
    console.log(await buildReport(id, byProfile[id], { analysis: args.analysis, tz: args.tz }));
    console.log('');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
