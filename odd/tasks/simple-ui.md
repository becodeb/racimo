# Racimo: simpler, more comfortable, better looking

## Objective

One screen to decide, one tap to play, fewer things on screen while playing, and one visual identity for the whole app.
User request (2026-12-24): analyse the project, find the potential improvements, make it simpler, more comfortable and
prettier, simplify the interface.

## Problem (audit 2026-12-24, 21 screens at 412x915 with a stage 3 profile)

Clutter
- Home is two screens tall. Six of its nine route rows only say "Etapa N"; numbers, "Más", account and controls follow.
- The coach game (what he plays most) is two taps away, behind a chooser. "Seguir", "Seguir jugando" and "Otra sesión" compete.
- The same thing is offered in several places: "Encontrá la cadena" opens the old trainer from "Más" and "Lecciones" and the
  new one from the chooser; "Contra la máquina" is a form in "Más" and a ladder in the chooser, and the form shows as locked
  rivals the ladder shows as beaten.
- Game header: four controls (back, sound, pause, Terminar), three numbers, a banner that repeats them ("mejor x0") or says
  nothing ("Jugás con el coach: sin apuro"). Three ways to leave.
- Tools row: four buttons with sublabels; it stays, all disabled, in timed games and takes board height.
- Result sheet: up to four stacked buttons. Rival ladder: 14 boxes, most of them "cerrada". Session bar: truncated labels.

Defects
- "por qué" and "Mirá cómo explotaría" are white on mint, close to unreadable: `#screen-game button` overrides `.note-act`.
- The banner text is clipped against the header. Back buttons of Lecciones/Práctica libre are not aligned to the left edge.
- Notes at 0.70 to 0.80 rem: too small to read while playing.

Look
- Two unrelated worlds: pale paper screens and a dark game with a white board. System fonts, so it looks different per device.

## Design plan

Concept: *racimo* is a bunch of grapes. The path has nine stages and a bunch of 4 + 3 + 2 has nine grapes: the home is the
bunch, and each stage passed fills one. That is the one bold element; everything else stays quiet.

- Ground: petrol, the only hue no ball uses, so the balls are always the brightest thing on screen. One world for every screen.
  `--fondo #10353d`, `--panel #18464f`, `--linea #2f6470`, `--pozo #0a252c` (the board well), `--crema #f7f0de` (text and
  the primary key), `--suave #a9c7c8` (secondary text). Right `#6fe0a5`, wrong `#ff9d86`. Values may be tuned for contrast.
- Primary action is a cream key with dark text. Exactly one per screen or sheet.
- Balls: same five hues, glyphs kept, brighter so they glow on the dark well.
- Type: Gabarito (OFL, variable, self-hosted latin woff2), one family, weights 500/700/800. No serif, no italics, no caps labels.
- Minimum text size 0.85rem in game, 0.9rem elsewhere. Touch targets at least 44 px.
- Motion: one moment, the grape of a stage that was just passed fills in. Existing game motion stays.

Home (fits 412x915 and 360x740 without scrolling once welcomed)

    Racimo                               (person icon)
                o o o o
                 o o o
                  o o
            Escalera
            Dispará una cadena de 3
            [Sin reloj] [Lento] [Normal]
    [ primary: Sesión de hoy | Jugar con el coach ]
    [ Con el coach / Otra sesión ] [ Contra la máquina ]
    [ Más formas de practicar ]

- Before today's session the primary is the session and the coach game is secondary; after it they swap. The chooser is gone.
- "Más formas de practicar" (sheet): Prueba de hoy, Encontrá la cadena (new one only), ¿Dónde va?, Contrarreloj, Probar lo que
  viene, Lecciones, Práctica libre. Entries not open yet are left out, with one line saying more opens along the path.
- Person icon opens "Vos": numbers, account and other devices, controls help.
- The versus form is removed (the ladder replaces it). Práctica libre keeps speed; colours and seed fold under "Opciones".

Game

    [back]  score        next pairs        best chain  [pause]
    goal line (only when the game has a goal or a clock)
                         board
    note
    [Deshacer]      [Pista]      [Ver cadenas]

- Pause opens one sheet: Seguir, Terminar (coach game), Sonido, Coach (where it can be toggled), Controles, Inicio.
- No tools row when the tools are off (timed games): the board takes that height.
- One note at a time, readable size; the newest wins (no swap button).

## Constraints

- Learning logic, AI, scoring, progress data, sync, telemetry event names and fields do not change. His progress keeps working.
- Concepts stay gated by stage (path/concepts.js): nothing is named before its lesson.
- No build step, no runtime dependencies. UI copy in Argentine Spanish; code and comments in English.
- Keyboard, gestures, focus rings, reduced motion and aria labels keep working.

## Settings

TDD: off (no project or session configuration). Runner: `node --test test/*.test.mjs` (443/443 on the base, ~100 s).
Receipt-driven development: off (global). Branch: `feat/simple-ui` from `feat/mvp`. Delivery: ask-on-risk; no pull request
planned so far (this repository deploys from a branch). Deploying is the user's decision.
Screenshots: scratch harness `shots.mjs` (phone 412x915, small 360x740, desktop 1366x768).

## Tasks

- [x] S1 One visual world: tokens, Gabarito, dark well and brighter balls in the renderer, buttons, inputs, sheets.
- [x] S2 Home: bunch, direct play, "Más formas de practicar", "Vos"; remove the chooser, the versus form and the duplicates.
- [ ] S3 Game: header, pause sheet, tools, one readable note, contrast defect, no tools row when off.
- [ ] S4 Sheets and secondary screens: rival ladder, result, session bar, focus card, lessons, práctica libre, repaso.
- [ ] S5 Dead code and CSS removed, three sizes checked, README and this document updated.

Route for all: delegated writer (2+ non-trivial files), one writer at a time, each task closes with a commit.

Acceptance
- All tests green (updated only where they pin removed UI).
- Home without scroll at both phone sizes; coach game one tap away; no control offered twice.
- Board cell not smaller than before in any mode (412x915: coach 55 px, timed larger).
- Text contrast at least 4.5:1; no console errors at the three sizes.

## Progress

Route: S1 and S2 by one delegated writer.

- S1 `666c582`: one token layer, Gabarito self-hosted with its licence, dark well, ball colours shared by the canvas and the
  icons (`ui/palette.js`), app icons and theme colour. `test/layout.test.mjs` now pins one world, colours in step between
  stylesheet and canvas, and contrast of at least 4.5:1.
- S2 `0594d82`: bunch, stage and goal, one primary, "Más formas de practicar", "Vos"; chooser, versus form and pattern trainer
  entries removed.

Evidence (2026-12-24)
- `node --test test/*.test.mjs`: 445 pass, 0 fail.
- `shots.mjs` at 412x915, 360x740 and 1366x768: no console errors; the home does not scroll (also checked at 780x360). One
  desktop run printed a 429: the local limit on new profiles after many runs; clean after restarting the server.
- States looked at: new, before and after the session, session half way, stage just passed, all nine passed.
- Contrast: text on ground 11.6, secondary on ground 7.7, on panel 6.1, on keys 4.8, primary key 13.3, lowest pair 4.6
  (dark on violet).

Notes for the next tasks
- The guided pattern warm-up can no longer be composed: it needs stage 3 or later and stops where "Encontrá la cadena"
  starts, stage 2. Its code in `ui/lessons.js` and `ui/path.js` is a candidate for S5.
- The free `drill` telemetry kind `pattern` has no entry any more; the event and its fields are unchanged.
- Header, tools, notes, rival ladder and locked text (dimmed with opacity) still have the old layout.

Next: S3.
