# Racimo — MVP

## Objective

A single-player trainer for the falling-pairs chain puzzle genre (the rules of the
Super Famicom classic the user plays at a friend's house, "Tsu" competitive rules),
playable on desktop (keyboard) and phone (touch gestures). Its real job is teaching:
seeing chains, building them on purpose, protecting the trigger, clearing garbage,
and deciding when to fire.

## Problem / why

The user played the real game once and only manages "join 4 of the same". He wants
to practise alone, at his own pace, and learn to *see* patterns while playing.
Speed is irrelevant; understanding is the point.

## Constraints

- Original game: own name (Racimo), own art, no characters/art/music/names from the
  commercial series. Same mechanics are fine.
- Rules: Tsu. 6x12 visible + hidden row 13; 4+ orthogonal same-colour pops; chain
  power 0,8,16,32,64,96,128,160,192,224,256,…(+32) up to 999 cap; colour bonus
  0,3,6,12,24; group bonus 4:0 5:2 6:3 7:4 8:5 9:6 10:7 11+:10;
  step score = 10 × popped × clamp(CP+CB+GB, 1, 999); soft drop +1/row;
  nuisance = floor((score+carry)/70); all-clear = +30 nuisance on next attack;
  offsetting; garbage max 30 per drop (full rows + random columns); garbage cleared
  when orthogonally adjacent to a pop (visible rows only); row 13 never pops;
  pieces above row 13 vanish; death when column 3 row 12 is occupied after resolve;
  4 colours out of 5, first two pairs use only 3 colours; seeded PRNG (replays).
- Rotation with wall/floor kicks and quick-turn (double rotate in a 1-wide well).
- Static site, ES modules, no build step, no runtime deps. Node 22+ `node --test`.
- Pure core (no DOM) so the AI/coach can run it in a Web Worker and in tests.
- UI copy in Spanish (Argentine voseo, the user's other apps use it); code,
  identifiers and comments in English.
- Phone first-class: the user's phone is a Samsung S20+ (portrait).
- Data only in localStorage (no server, no accounts).

## Design direction

"Coach's study board": the memorable thing is the chain vision — annotations
drawn over the board like a chess-study diagram (numbers on each piece for the
chain step it pops in, a marker ring around the trigger cell, ghost of the best
move). Everything else stays quiet. Pieces are glossy round cells, one colour each
plus a small distinct glyph per colour (helps pattern reading and colour-blind
play). Garbage = grey stones. Avoid templated looks (cream+terracotta, black+acid
accent, SaaS cards, ALL-CAPS eyebrows).

## Architecture

```
public/
  index.html, manifest.webmanifest, sw.js, icons
  src/core/     board, piece, rules (gravity, pop, chain, score, garbage), rng, game
  src/ai/       chain detection, evaluator, search, worker entry
  src/coach/    live feedback, move analysis, lessons + drills
  src/ui/       renderer (canvas), input (keyboard, touch), screens, storage
test/           node --test suites for core, ai, coach (drills solvable)
server.mjs      tiny static server (dev + prod), Dockerfile
```

## Learning design

1. Think time: Zen mode (no gravity, piece waits), unlimited undo, seeded replays.
2. See: "Visión de cadena" overlay shows the board's best potential chain: trigger
   cell ring + step numbers on every piece that would pop.
3. Feedback while playing (optional chips): "sumaste a un grupo de 3", "reventaste
   4 sin cadena: desperdicio", "tapaste el disparador", "columna 3 peligrosa".
4. Hint on demand: best placement as a ghost + one-line reason.
5. Post-game review: every move graded (excelente / bien / imprecisión / error)
   by eval loss vs best; tap a move to compare yours vs best with the reason.
   Summary: max chain, biggest missed chance, 3 worst moves, one concrete tip.
6. Lessons: short explanation + drills with fixed pairs and a goal (connect without
   popping, 2-chain, stairs, sandwich, key/trigger, GTR opener, clearing garbage,
   fire vs keep building). Every drill must be proven solvable by a test.
7. Versus CPU: levels from gentle to strong, adjustable speed, garbage + offset +
   all clear. Review available after the match too.

## TDD

Mode: off (no project/session config). Source: none. Runner: `node --test test/*.test.mjs`.
Ordinary functional checks per task.

## Tasks

Route per task: delegated direct (writer trigger: 2+ non-trivial files).

- [x] T01 Core engine (Tsu rules) + tests. (delegated; 2b7a0ae; 28/28 tests)
- [x] T02 Playable practice mode: canvas renderer, keyboard + touch gestures, Zen /
      gravity speeds, undo, ghost, 2 next previews, stats, PWA, mobile layout,
      static server + Dockerfile. (delegated; f35239d; smoke 412x915 touch + 1280x800 ok)
- [x] T03 AI: chain detection, evaluator, search in a Web Worker; hint; chain vision. (delegated; 29f9a09, 7dec823; self-play potential 10-15, ~65 ms/search on the Pi)
- [x] T04 Coach: live feedback chips + post-game review with graded moves. (delegated; 1b3f86c, 7dec823)
- [x] T05 Lessons and drills (solvability tests). (delegated; 8be43b3, aba358b; 8 lessons, 23 drills, pattern trainer; 63/63 tests)
      Follow-up: lesson 3 uses search boards, not the textbook staircase; canonical stairs verified by parent: rows top-first `.23...|.23...|123...|1123..` = 3-chain, trigger colour 1 on col 1.
- [x] T06 Versus CPU (levels, speed, garbage, offset, all clear, review after match). (delegated; 6f09eb5, 25be789, 2506d7f; L3 beat L1 6/6)
      Reopened and fixed: uncancelled garbage lands after chains too (db303df; 80/80; L3 beat L1 5/6).
- [x] T07 Deploy: public repo becodeb/racimo, Coolify becode (Becode/production), https so the PWA installs; smoke in production. (inline; Coolify app nuqeysgcbcm08qpswrfarpzn, branch feat/mvp, no auto-deploy; health_check_host 127.0.0.1 because localhost resolves to IPv6 in Alpine; prod SW active, manifest standalone, 0 console errors)
- [x] T08 Progress sync: anonymous profile on the server (JSON files on a /data volume), link/code to use it on another device, offline-first client, merge rules (union of completed items, max of bests, deduped history). Tests. (delegated; af46234..f23f2dc; 107/107; prod API create/get/pair ok; Coolify volume /data)
- [x] T09 Guided path ("Tu camino"): replace the free menu with one home and one "Seguir" button; stages with checkpoints; daily session composer; skill metrics from analysed games; free modes move to "Más" and unlock along the path. Tests for stage rules and session composition. (delegated; 0c58b53, 21e6d6d; 130/130; prod racimo-v7, 0 console errors)
      Parent fix: flaky 413 test (EPIPE race) fixed by draining oversized uploads before answering (9a89c38; 0/25 failures).
      Gaps: stages 6-9 not played in a browser; stage 3+ warm-up UI not smoke-tested; no real-phone test yet; rate limit keys on last X-Forwarded-For (a Cloudflare edge IP behind the proxy).

- [x] T10 Controller-like gestures and a cleaner game screen (user feedback 2026-12-14: board off to the side looks bad, too much text and too many buttons, moving is clumsy). Whole screen is the gesture area: swipe left/right = one column per step, tap anywhere = rotate once, quick swipe down = hard drop, swipe down and hold = fast soft drop until the finger lifts, swipe up = undo. Board bigger and centred, small side info that is still gesture area, no bottom control bar; the side buttons (Pista, Visión, Coach...) become a small row at the bottom. Short coach text. Pure gesture recognizer with tests. (delegated; 462dd05, 92ea19e, bed23b0; 149/149; CDP touch smoke on practice/drill/versus; 412x915 practice cell 54 / board 324 wide, versus cell 49)
      Gaps: not tried on a real S20+; versus board ~25 px left of centre; versus left gutter shows bare numbers.

- [x] T11 Fix: home stuck empty on his phone ("Seguir" dead). Cause: Cloudflare rewrites JS/CSS Cache-Control to max-age=14400, so builds mixed after a deploy, plus a 49-module import waterfall. Ported michis' scheme: BUILD hash, assets under /v/<BUILD>/ immutable, other BUILD no-store, modulepreload of the whole graph, generated SW precache list, network-first navigation, boot watchdog with retry. (delegated; d4e7a63, 4b4f33d; 153/153; prod throttled 300 ms latency: first visit 2-3.4 s, second 0.34 s, Seguir opens the welcome, 0 errors)

- [x] T12 Readable coaching (user feedback 2026-12-15): hint never truncated, best-move feedback, notes stay until next placement in a reserved band above the board, Visión legend and "+" on needed bolitas, self-explaining bottom buttons; lesson "¿Qué vale más?" (stage 2) with core-computed numbers and the chain payoff line. (delegated; 6bebcf2, 689064c, 5846683; 157/157)

- [x] T13 Natural-language move feedback: what was wrong with HIS move and what the better one gets, concrete colours/columns, no jargon (user feedback 2026-12-15). (delegated; 44fd327, 3322066, cd1211e; 167/167; real sentences reviewed by parent)
- [ ] T14 Progressive chain understanding (user feedback 2026-12-15: "past some length I just follow the hints without understanding"). Principle: never suggest what he can't yet see; decompose long chains into steps he can read; grow one step at a time.
      a) Level-capped coach: in the guided path the AI values potential chains only up to his current target (stage target; later best fired + 1) and prefers taught shapes; hints, grades and Visión use the same target. Free practice uses the adaptive target too (no new options).
      b) Every hint shows the plan: which chain the move builds toward and a "Mirá cómo explotaría" step-by-step replay, advanced by tap, one plain caption per step explaining why the next group falls into place.
      c) Visión reveals long chains progressively (first steps + "siguiente paso"), never a wall of numbers.
      d) Lessons "Alargá un paso": start from a working chain of N and add the step that makes N+1 (2→3, 3→4, 4→5), each new step explained.
      Parts a-c done (delegated; 5b535d6, 6d02a3a, 0635593, 971fd1c; 179/179; self-play T=3 fires repeated 3-chains; one analysis path fixes the hint-graded-as-imprecise bug). d, e pending (after T15).
      e) New exercise "Leé la cadena": tap the group that explodes at step 1, 2, 3…; starts at 2 steps and grows with success; joins the warm-up and the stage 3+ checkpoints (understanding, not only playing).

- [x] T15 Keep his attention (user feedback 2026-12-15: "past a point I get tired of doing what the game wants, everything turns orange and I stop caring"; result sheet has too much text; recaps yes but not every game). Principle: the coach speaks rarely and only about what matters, praises more than it criticises, and turns key moments into small challenges instead of text.
      a) Visual result sheet: big outcome, icons and numbers (pieces, lone pops as dots vs the limit, best chain), checkpoint progress as dots, at most one short line.
      b) Quiet coach: no grade on most moves; speaks on (1) good moves (first of a kind, streaks), (2) mistakes about today's focus, (3) big mistakes (trigger covered, chain broken, death risk). Rate-limited; never a run of orange.
      c) One focus per session ("Hoy mirá esto: …"), shown visually at the start, picked from the stage and his weakest metric; the coach's comments centre on it.
      d) "Momento clave": at most one per game, the game pauses on a real opportunity or a big risk and asks him to find the move (small challenge, skippable), then celebrates or shows it.
      e) Occasional recap "La que se te escapó": only when a game had a clearly missed chance and not in the last two sessions; it's a "¿qué harías acá?" mini challenge, not text. Otherwise no review step.
      f) Follow-ups from user feedback: plain colour words, no emojis, notes say only the idea (no position words), press-and-hold/hover on a note shows it on the board (ghost "mejor acá", rings, chain step badges), every critique carries a named principle (coach/principles.js) or stays silent, end sheet never vanishes (no SW auto-reload, early-tap guard, deferred remote redraw), goal banner open with no gap.
      Done (delegated; 9a04315, 0bdaa59, 19ad226, 36777dd, 8563272, 1037a62; 225/225). Gaps: recap/momento clave have no hold (they already show the board), versus chip and drill sheets not converted, 360x780 not re-checked.

- [x] T17 Never grade a longer chain as a mistake (user screenshot 2026-12-15: split yellow/green set up a 4-chain fired by the next violet pair; coach said "hoja sola"). Cause: the level cap T also shaped grading (T=2: his move 38 vs best 53; uncapped 84.6 vs 98.5). The cap only shapes hints; grading uses the uncapped value, a move whose potential chain is longer than T is praised with hold-to-see steps. Repro: ~/.cache/racimo-work/violet.mjs.
      Done (delegated; 09df6d0; regression test in test/target.test.mjs; uncapped re-grade when the capped verdict is not best, `longer = N` praise + hold steps).
- [x] T18 Speed ladder (user 2026-12-15: "it is so slow it will be nothing like the real game"). Stages 1-4 are all 'zen'. Each skill: learn slow, then the checkpoint requires it at rising speed up to real game speed; short timed drills ("¿dónde va?" in ~2 s) for recognition; coach silent at speed, key moments after the game.
      Done (delegated; d2e76c9, ea3c775, b5f2783, 9f6c178, 350a6e8; undo off at speed inline). Model: each rung is a checkpoint phase (zen/slow need 1 pass of last 3, normal/fast 2 of 3); stages 1-7 climb zen→slow→normal, 8-9 end at fast (180 ms/row). At speed: no chips, hints, Visión or undo; danger cue on the column-3 cell; key moment offered after the game. "¿Dónde va?" drill (warm-up from stage 2, also in Más): 100 sparse idea positions (coach/ideas.js, tools/gen-speed-bank.mjs), 4 s down to 2.5 s, misses walkthrough. 257/257 tests. Unverified: real-finger gestures at speed, phone analysis time, a real stage 9 fast match.
- [~] T19 Self playtest (user 2026-12-15: "play it yourself: is it fun, do you learn, does it saturate, is it clear, too much text"). Play the guided path at phone size end to end, log findings, fix them.
      Round 1 (stage 1, harness ~/.cache/racimo-work/play.mjs): 13 findings fixed (delegated; 46f360e, 45d5af6) + tag pill overlap fixed inline. Hinted games (>3 pieces with Pista) count as practice. Unverified: real-finger flick recording for the gesture card (synthetic pointer hold verified). Next round: stages 2-3 after T18.

- [x] T20 Usage log (user 2026-12-15: "record everything I do so you can see whether it is useful as you intended or whether I'm using the app wrong"). Client logs his actions (game seed + every move with timing, hints and whether followed, coach notes shown, holds, "por qué", undo, key moments, recaps, drill answers, sheets and time on them, quits) to a local queue flushed to POST /api/profiles/:id/events; server appends JSONL per profile/day under DATA_DIR/events; GET /api/admin/events gated by ADMIN_TOKEN env (disabled when unset). tools/usage-report.mjs fetches it, replays games with the engine (seed + moves are deterministic) and reports: time played, hint reliance and follow rate, time per move by speed, notes read (hold/por qué) vs shown, mistakes by principle, missed chains, drill accuracy, ladder progress, where he quits.
      Done (delegated; 872ad1c, 21b6bea, db34043; 283/283). Report verified against a local server (replayed boards match). ADMIN_TOKEN set in Coolify 2026-12-15 (token in ~/.credentials/racimo-admin.env as RACIMO_ADMIN_TOKEN); admin reader verified.

- [x] T21 Sign in with name + PIN (user 2026-12-15: "sync my progress automatically between my devices, without entering the code every time"; chose name + PIN). Evidence: usage log shows his installed phone app and his PC on two different profiles. Once per device: pick a player name + 4-digit PIN (claim on the current profile), or "Entrar" with them on another device (merges local progress into the account profile via linkWithId). Never asks again on that device; if storage is wiped, sign in again without the other device. Server: scrypt-hashed PIN, unique normalized name, lockout after repeated failures, rate limits. Also: sync on visible/focus and right after each game, navigator.storage.persist(). Pairing code and link stay as alternatives.
      Done (delegated; ad6bb17, a81587d, 71cd4e0, ec5ce6e; CF-Connecting-IP for rate limits inline; 308/308). Browser-verified with 3 contexts (claim, login merge, reload, lockout). Unverified: guided-stage merge, Cambiar PIN / Salir in a browser, real phone. Also shipped with it: desktop keys (bf0c49b) ArrowUp rotates, Space drops.

- [x] T22 Fixes from his first real day (usage log 2026-12-15 + feedback). Log: stage 1 passed (slow 1/5 passed, normal 2/2), 0 hints, median 4.1 s/move slow and 3.7 s normal; "¿Dónde va?" 8 answers, 8 timeouts (0 placed); sheets read ~1.5 s; report replay mismatched 3/5 final boards.
      a) Holding down (key or finger) on the floor must lock the piece after the lock delay in every mode, zen included; he had to press Space every time (game, drill, recap).
      b) "Reflejos" was not understood: first-time explainer by showing (one solved example animated), clearer prompts, the first positions untimed, adaptive time (more time after timeouts).
      c) Recap/key moment accepted only the coach's move; building a longer chain was rejected. Accept every placement graded excelente/bien uncapped (same verdict as T17), say "También vale" and optionally show the coach's alternative.
      d) After timed games: "Cómo jugué", a quick visual score of how well he played (good moves out of total, compared with last time) plus up to 3 key moments to tap and see (first part of T16). Coach stays silent during timed play.
      e) Fix the usage report replay mismatch.
      f) "Seguir jugando" after the daily session (user 2026-12-15): endless extra games at his rung speed, focus on his weakest principle, coach ON even at speed (quiet, non-blocking, toggleable; no hints/undo at speed), never checkpoint tries, logged as source 'extra', each ends with "Cómo jugué". He can ask in chat for a review of how he is playing at any time (usage report).
      Done (delegated; f164872, 55767ea, fb0b787, d294e7c, eb4c816; e landed inside db56998; 338/338). Replay mismatch cause: gravity kept ticking behind the result sheet, so an extra piece locked after game_end; fixed + report ignores late moves; his real log now rebuilds 6/6. Unverified: real-finger gestures, phone analysis time.
- [ ] T16 Fading support (user question 2026-12-15: "will I play without the coach?"). Practice games: quiet coach with "por qué". Checkpoint tries: coach silent during play (it's the test), "Cómo jugué" right after. Every game ends with an optional "Cómo jugué": up to 3 key moments marked on the board ("mejor acá" + principle). Per-principle fading: once a principle hasn't been broken for several games, the coach stops commenting it (except big mistakes); new or weak principles get more comments.

## Guided path design (user request 2026-12-14: less free, guided, synced progress)

Deliberate practice: one skill at a time, a measurable goal, immediate feedback, retry of the mistake, then the same skill under harder conditions (speed, opponent), until it transfers to the real game (real time vs a CPU).

Daily session (~10-15 min), composed by the app:
1. Calentamiento: 3 "Encontrá la cadena" puzzles at his level (adaptive by recent success).
2. Paso del día: the next unseen lesson cards/drills of the current stage.
3. Partida con objetivo: one game with the stage goal, coach on, stage speed.
4. Repaso corto: his 2 worst moves of that game; retry from that position until he finds a good one.
Remedial injection: if a metric is weak (e.g. many lone pops), the session adds the matching drill.

Stages (checkpoint = pass the goal in 2 of the last 3 tries):
1. Ver los grupos: 30 Zen pieces with <= 2 lone pops.
2. Primera cadena: fire a 2-chain you built.
3. Escalera: fire a 3-chain.
4. Sándwich y disparador: fire a 4-chain without covering the trigger.
5. Plegado: fire a 5-chain.
6. Piedras: beat CPU level 1, turn based.
7. Disparar o armar: beat CPU level 2, turn based.
8. Con reloj: fire a 5-chain at Lenta, then at Normal.
9. Tiempo real: beat CPU 2, then CPU 3, in real time (the real game's conditions).
Then: endless adaptive sessions raising the chain target.

Metrics per analysed game: lone-pop rate, average grade, max chain fired, max potential reached, trigger covered count. "Tus números" shows their trend.
Free modes (práctica, lecciones, contra la máquina, encontrá la cadena) live under "Más" and unlock as the path reaches them.

## Acceptance

- All `node --test test/*.test.mjs` green.
- Playable start to finish on desktop keyboard and on a 412x915 touch viewport.
- Hint, vision and review produce sensible output on real games.
- Every drill solvable (tested).

## Delivery

User authorized (2026-12-14): public repo becodeb/racimo, hosting on coolify.becode.com.ar. Deploys from `feat/mvp` by API (no auto-deploy).

## Next

He plays the path on his phone and PC; collect feedback (gestures on a real S20+, stage difficulty, coach wording).

## Progress

- T01/T02 done 2026-12-14. Gaps: SW only on https/localhost; Dockerfile not built; quick turn is instant.
- Engram mirror pending (ambiguous_project from ~/projects cwd).

## Learning plan (2026-12-15, user: "I have to understand it; make me learn the easiest and most efficient way")
Principles, in order: understand before speed; check understanding by prediction, not by reading; feedback on the board right after the action; ideas he failed come back spaced over days; mix ideas once learned; short daily sessions; then speed and versus for transfer to the real game; he sees his own trend ("Cómo jugué").
Daily scheduled review (trigger trig_01TTJQDn12TzNxjrB8CkFmsH, 10:23 ART) reads the usage log and turns findings into tasks.
- [x] T26 Curriculum: one new idea per stage, nothing named before its lesson (user 2026-12-15: "stage 1 and 2 feel the same; stage 2 explains chains but stage 1 already made me use them"). Audit: stage identity only gates foci, T and warm-ups; key moment (keymoment.js), recap, praise (policy.js), BIG notes, principles, Visión/hint copy and welcome card 1 all name chains/trigger in stage 1 (T=2). Plan: path/concepts.js allowedAtStage (cumulative); stage 1 = short intro (groups only, T=0, one zen rung, ~12 pieces, group-based key moment); 2 chain; 3 stairs; 4 sandwich; 5 trigger; 6 fold ("Plegado", no GTR jargon); 7 stones + fire-or-build (valor card moves here); 8 speed; 9 real time; versus stages differ by question, not only CPU level. Every coach line, key moment, recap, drill idea filtered by allowed concepts; unit test per stage. Plus "Probar lo que viene" in "Seguir jugando": next stage's lesson + practice, never counting. His progress (stage 2) must keep working.
      Done (delegated; efd603a, 2f143fb, c6170d7; 353/353). path/concepts.js + coach/gate.js filter every line; additive curriculum-v2 migration (old 4->4,5; 5->6; 6->7-1..3; 7->7-4..6). Played stages 1-3 in browser, no leaks. Deviations: stage 1 has no key moment (none instead of group-based); versus question is copy only; free-play 'Cadena' stat labels not gated. Stages 4-9 only unit-tested.
      Priority note (user 2026-12-15): he is the only user; optimise for his learning from stage 2 on, skip polishing stage 1 (already passed); migrations may be rough (redoing a stage is acceptable).
- [x] T27 CPU rivals with distinct strategies (user 2026-12-15: "la máquina tiene que jugar distinto, con distintas estrategias o al menos distinta dificultad"). Apurada (7-1..3, fires every 2+, stone pressure), Paciente (7-4..6, builds long, fires 5+), Contragolpe (9-1, counters right after you send), Fuerte (9-2). Difficulty ramps per rung. Intro blurb + loss tip, concept-gated. Free versus can pick rivals. Route: delegated writer. Checks: npm test, CPU-vs-CPU style table, beatability win rates, browser screenshots.
      Done (delegated; bd856e6, 745ff8e, a868e7c, 5d862da; 361/361). public/src/versus/rivals.js, resolveCpu style layer; per-rung noise/slip/pace. Sim (tools/sim-rivals.mjs): Apurada avg chain 2.39, 13.7 fires/100; Paciente 4.00/5.3; Contragolpe 4.17/4.6. Stand-in wins zen ~70-80%, Normal ~30-45%. Unverified: real-time feel, Contragolpe counter not visible in stats.
- [x] T28 Learning that reaches him during timed play (user 2026-12-17: "the falling piece covers the por qué during a game; I don't feel I learn from the exercises; in timed drills the per-round instruction is so small I can't read it before losing"). Data 2026-12-17: stage 2.2 slow passed, 2.3 normal 0/2; 81% good moves; notes read 1 of 15; 0 key moments, 0 recaps; drill setup2 33% right; top broken principle guardar (4).
  a. Timed games: no tappable note over the board. The chip/note lives outside the board area (never under the falling piece) or is collected for after the game; nothing to tap while pieces fall.
  b. After a timed game: Cómo jugué opens by itself with his 1-2 worst moves of the stage's idea, the why in big plain text, and "Probala de nuevo": the same position untimed until he finds a good move.
  c. ¿Dónde va?: big, high-contrast instruction shown first, clock starts only after it (tap or short delay); colour words as coloured chips.
  d. Missed positions come back as the next session's warm-up (start of T24).
  Route: delegated writer. Checks: npm test, browser screenshots at 412x915 of a slow game with a note, the drill prompt, and the after-game retry.
      Done (delegated; c4bde8a, 4f41c4a, 4be0c65, 46385d0; 373/373). Notes in a strip below the board, read-only while a clock runs; drill card waits for Listo (1.5 s on repeat ideas); auto Cómo jugué with Probala de nuevo; fixes/fixesDone merge-safe, Para repasar warm-up (max 2). Report: WEAK MOVES section. Unverified: real phone, desktop layout of the strip.
- [x] T29 Fun and feel (user 2026-12-17: "it's boring; make it more fun and animated, not frame by frame as they fall; at least when I tap Seguir with everything done; maybe play against a bot; think it again").
  a. Smooth motion everywhere: the falling pair glides between rows (interpolated, not row jumps), pops squash and burst into particles, gravity after pops slides, chain counter grows per link with rising pitch, stones drop visibly, a small shake on big chains. Respect prefers-reduced-motion.
  b. Sound: synthesized WebAudio effects (land, rotate, pop with pitch rising per chain link, stones, win/lose), no asset files, one mute toggle, saved.
  c. FIRST (user 2026-12-17, refines c): "Seguir jugando" after the day's session asks one choice: "Jugar con el coach" (recommended, first) or "Contra la máquina". Coach game: no clock (zen), undo on, hints on, the coach explains live while he plays (why a move was weak, why another is better, tappable por qué that nothing covers), so he learns strategy in the moment, not afterwards; he says he can't play fast yet and wants to keep learning. Never counts toward rungs. Contra la máquina: ladder of rivals (beat one to unlock the next, streak shown). Contrarreloj and Probar lo que viene stay as secondary entries.
  Route: delegated writer, after T28 lands (same UI files). Checks: npm test, browser recording/screenshots, frame-time check on the Pi headless.
      Done (delegated; 776fdb8, ee3483f, 56e0775; 396/396). Chooser: Jugar con el coach (zen, undo, hints, live why), rival ladder (turns default), Contrarreloj 2 min with record, Probar lo que viene; submode logged, report section SEGUIR JUGANDO. Glide/particles/shake (draw-only, replay unchanged), WebAudio with saved mute. Frame on Pi headless: rAF median 16.7 ms p95 33 ms. Unverified: sound by ear, real phone. Follow-up: coach por qué text repeats itself (two sentences say the same).
- [x] T30 The why explains purpose, shown on the board (user 2026-12-17, screenshot: praise por qué says only "Es la jugada que elegiría el entrenador"; "explain why it's good, what it's for; show me moves on the same board"). Every por qué (good or weak) says what the move does for him in plain words, derived from the real board effect (group sizes built, chain left ready and its length, the trigger and its colour, connections, what got covered or wasted), never a tautology and never repeating itself. On the board: highlight the groups it built, ghost the trigger with its colour, and offer a short animated preview of the chain it sets up (reuse the existing replay); for a weak move, the same for the better move side by side or toggled. Concept-gated. Route: delegated writer. Checks: npm test, a test that no why text is a tautology/duplicate sentence, browser screenshots in the coach game.
      Done (delegated; 379fc0d, 6b18040, 4a1b28d; 407/407). coach/purpose.js from board effect; near-best says what the best added ("La mejor además..."); weak adds "Otra jugada..."; whys <=70 chars shown directly (whyLayout, SHORT_MAX); glow marks, trigger ghost, self-advancing chain preview, Ver la mejor/Ver la mía. Gaps: generic fallback "un poco mejor armado" remains for some near-best moves; #rv-reasons still old texts.
- [x] T31 Desktop controls (user 2026-12-17: Space pressed the last clicked button; clicking the board to refocus rotated the piece; clunky). dff428e: Space drops during play and blurs a focused button; mouse clicks blur buttons; mouse pointer never starts gestures; last arrow wins; DAS 150, ARR 33. Route: inline (one file + 2 lines). 5 new tests.
- [x] T23 "Leé la cadena" first (was T14 e): before firing, he taps the groups in the order they will pop (1, 2, 3…); wrong order shows the fall step by step. Used in lessons, warm-ups and as a check that a rung was passed by understanding.
      Review 2026-12-18 (data 2026-12-17, 36 min, 9 games): stage 2 Normal passed; coach zen game 77 pieces, 4% weak moves, 27 undos, 12 hints, notes read ~50% (vs timed extra 22% weak, 2 quits). Gap: missed ready chains 19 of 32, setup2 drill 33% (2 timeouts), guardar 13 of 35 weak moves. Scope now (lean T23): untimed "Encontrá la cadena" positions with a ready chain: first tap the groups in pop order, then place the trigger; wrong shows the fall step by step; preview after. In the daily warm-up from stage 2 and as a Seguir entry. Route: delegated writer.
      Done (delegated; b3aac17, b9ec967, f9eff6b, 20be0f7; inline fix: one chain-reading step per session, the old pattern warm-up no longer runs from stage 2; 417/417). Bank tools/gen-chain-bank.mjs (50: 20x2, 20x3, 10x4), coach/findchain.js, session step after Para repasar (3 positions), Seguir entry (5). Report: FIND THE CHAIN. Unverified: 3/4 chains on screen, real phone.
- [x] T32 Daily review 2026-12-18 data (50 min, 410 pieces): coach game 197 pieces in 33 min (16% weak, 44 undos, 16 hints, 69% of hints followed); rival ladder finished in one sitting (Apurada, Paciente, Contragolpe first try, Fuerte after 3 losses, all by turns); Cómo jugué -> Probala de nuevo 2 shown, 2 solved; guardar mistakes 13 -> 0; missed ready chains 59% -> 40%; speed drills still weak (fire2 50% with 2 timeouts, setup2 0/2). Encontrá la cadena shipped after this session.
  a. Rival ladder keeps going after Fuerte: the same four again in real time at Lento, then Experta (level 4) by turns and in real time; progress and streak saved merge-safe; the ladder screen shows the next row unlocked.
  b. Report: the notes "read" metric counts whys shown inline (T30 short whys need no tap) separately from opened ones, so it stops reading as ignored.
  c. Proposal (wait one more day of data with Encontrá la cadena): setup2/fire2 at speed stay below 50%; if still so, serve failed drill ideas untimed first with the chain preview.
  Route: delegated writer for a and b.
      a and b done (delegated; acb3a05, 1d348bb; 418/418): RIVAL_LADDER 10 rungs in 3 rows (turns, real time Lento, Experta turns/real time), tempo per rung (toggle removed); note_shown logs inline, report shows inline vs opened. c open (proposal).
      Review 2026-12-21 (data 2026-12-20, 20 min, 131 pieces): stage 3.1 Sin reloj passed (26 moves: 8 excelente, 8 bien, 9 imprecisión, 1 error); coach game 46 pieces, 9% weak, 10 undos, 4 hints all followed; beat Torre (49% weak in that game); Encontrá la cadena 3/3 pop order right first try, fired 3/3, but median 20 s to fire; drills fire2 2/2, fire3 2/2, setup3 2/4, no timeouts; missed ready chains 3/8; Prueba de hoy shipped after he played (no PRUEBAS data yet). Decision: c closed as not needed now (speed drills climbed from below 50% to 6/8 with no timeouts); reopen if setup drills fall below 50% again. Reading is right but slow: the timed chain-reading test (T35 b) is the next measure; no code change today.
- [x] T33 Layout and look (user 2026-12-19: "the UI is ugly; improve gameplay; put the next piece somewhere else because my finger covers it, and make it bigger; use the screen, everything as big as possible, don't waste space"). Phone first (412x915 and 360x780), then desktop. Board as large as the screen allows (drop the side stats column and the side next-piece box); next and next-next pieces big, centered above the board where the thumb never goes; score/chain compact in the top bar; objective line folded into the top bar; notes strip and tools bar compact; a visual pass with a deliberate palette and type (frontend-design skill). Route: delegated writer. Checks: npm test, before/after screenshots at both phone sizes and desktop, cell size before vs after.
      Done (delegated; 146a597, e86e97b, b7e723f; 425/425). Dark table for the game, paper for reading screens; header band with next pairs centred above the board (next ball 15.6 -> 40 px at 412); side columns gone; wide layout puts next/stats/tools in gutters. Board cell barely changed on portrait phones (54 -> 55 px at 412): height binds (13 rows), so side gutters remain empty. Unverified: real phone, Android fonts.
- [x] T34 More distinct rivals (same message): new rivals with their own strategy (not just strength), added to the ladder after row 1 or interleaved, each with blurb and loss tip. Route: delegated writer after T33 (ladder screen shared).
      Done (delegated; 1f35d63, 38e36f5; 432/432). Row 2 'Más rivales, por turnos': Torre (one tall side), Avara (hoards, fires 6+), Espejo (answers your stones with a matched chain), Llovizna (only 2-chains), Caótica (noisy, sure fires). Sim: stand-in wins 50-70%; Espejo's answer timing not distinct from Contragolpe in aggregate. No real-time rungs for the new ones.
- [x] T35 Daily test in Seguir (user 2026-12-20: "in Seguir, keep trying things on me like different speeds, to see if I improve and understand the strategies; I always want the free coach mode too; check how I do the exercises"). A "Prueba de hoy" entry in the Seguir chooser (coach game stays first and untouched). Rotates by day: (a) speed check: the same seeded start played 15 pieces at Sin reloj, Lento and Normal, coach silent, then a card comparing % good moves and missed ready chains per speed; (b) chain reading against the clock: Encontrá la cadena positions with a time bar vs untimed, comparing accuracy; (c) idea check: positions built for the current stage's idea, untimed, no hints. Results saved merge-safe with a history so the card shows the last result of the same test; never counts toward rungs. Report section PRUEBAS with per-test history. Route: delegated writer.
      Done (delegated; df910fb, 007bb16; 443/443). path/daily.js rotation by local date; speed check (same seed, 15 pieces x3 speeds), chain reading untimed vs timed (budget ms x (n+1), a guess to tune), idea check (6 speed-bank positions of the stage); tests log merge-safe with antes; report PRUEBAS. Unverified with real play.
- [ ] T24 Spaced review of failed ideas: positions he missed (Reflejos, recap, Cómo jugué moments) come back after 1, 3 and 7 days in warm-ups until answered right twice.
- [ ] T25 Understanding-aware gating: a rung needs the game goal plus a short prediction check of that stage's idea; repeated mistakes on one principle become the next session's focus with a 1-minute mini lesson shown on the board.
