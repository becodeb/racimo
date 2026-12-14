# Racimo

A trainer for the falling-pairs chain puzzle genre (competitive "Tsu" rules), built to learn
how to see, build and fire chains. Original game: own name and art.

- Chain vision, hints and a live coach powered by a beam-search AI running in a Web Worker.
- Post-game review with graded moves and "play from here".
- Lessons with drills proven solvable by tests, and generated "find the chain" puzzles.
- Versus the CPU (4 levels, turn-based or real time) with Tsu garbage and offsetting.

Static ES modules, no build step, no runtime dependencies.

```sh
npm test          # node --test test/*.test.mjs
npm start         # http://localhost:3000
```

Feature document and progress: `odd/tasks/mvp.md`.
