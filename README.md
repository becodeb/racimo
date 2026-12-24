# Racimo

A trainer for the falling-pairs chain puzzle genre (competitive "Tsu" rules), built to learn
how to see, build and fire chains. Original game: own name and art.

- Chain vision, hints and a live coach powered by a beam-search AI running in a Web Worker.
- Post-game review with graded moves and "play from here".
- A path of nine stages with a short session a day: a new step, a speed drill, "find the chain" and a game.
- Lessons with drills proven solvable by tests.
- Versus the CPU: a ladder of rivals, turn-based and real time, with Tsu garbage and offsetting.

The interface is one dark world with one main action per screen. The home is a bunch of nine grapes, one per stage, over
the buttons to play; everything else is one tap away in "Más formas de practicar" and "Vos". While playing there is the
board, the score, the next pairs, one note at a time and, when the game allows help, three tools. Sound, coach, controls and
leaving are in the pause sheet (P or Escape). Layout and colour rules are pinned by `test/layout.test.mjs`.

Static ES modules, no build step, no runtime dependencies.

```sh
npm test          # node --test test/*.test.mjs
npm start         # http://localhost:3000
```

Feature documents and progress: `odd/tasks/mvp.md` and `odd/tasks/simple-ui.md`.
