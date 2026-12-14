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
- [ ] T06 Versus CPU (levels, speed, garbage, offset, all clear, review after match).
- [ ] T07 Serve on LAN, browser smoke test on phone-size and desktop viewports.

## Acceptance

- All `node --test test/*.test.mjs` green.
- Playable start to finish on desktop keyboard and on a 412x915 touch viewport.
- Hint, vision and review produce sensible output on real games.
- Every drill solvable (tested).

## Delivery

Strategy: ask-on-risk. Work-unit commits on `feat/mvp`; no remote yet (push/deploy are
the user's call).

## Progress

- T01/T02 done 2026-12-14. Gaps: SW only on https/localhost; Dockerfile not built; quick turn is instant.
- Engram mirror pending (ambiguous_project from ~/projects cwd).
