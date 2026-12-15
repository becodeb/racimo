// Goal evaluation and per-game skill metrics. Pure: input is a plain game result, no DOM, no store.
//
// result = {
//   kind: 'practice' | 'versus',
//   speed,                      // game speed ('zen' | 'slow' | 'normal' | 'fast')
//   fresh,                      // true when the game started from an empty board (not from a reviewed position)
//   moves: [{chain}],           // one entry per placed piece, in order
//   analysis: [...] | null,     // analyzeGame results (reasons per move), needed by keepTrigger and the metrics
//   won, level, tempo,          // versus only
// }

/** A guided game where he asked for more hints than this is practice, not a checkpoint try. Practice has no limit. */
export const HINT_LIMIT = 3;
export const countsAsTry = (hintsUsed) => hintsUsed <= HINT_LIMIT;

const GRADE_POINTS = { excelente: 3, bien: 2, imprecision: 1, error: 0 };

export const plural = (n, one, many) => (n === 1 ? one : many);

/** Pops that resolved in a single step: a group blown up with no chain behind it. */
export function lonePops(moves, limit = Infinity) {
  let n = 0;
  for (let i = 0; i < moves.length && i < limit; i++) if (moves[i].chain === 1) n++;
  return n;
}

const hasReason = (a, code) => !!a && Array.isArray(a.reasons) && a.reasons.some((r) => r.code === code);

/** Index of the first move that fired a chain of at least n, or -1. */
export function firstChainAtLeast(moves, n) {
  return moves.findIndex((m) => m.chain >= n);
}

/**
 * evaluateGoal(goal, result) -> {passed, unverified?, text}
 * `unverified` means the goal could not be judged (analysis missing): the caller must not count a try.
 */
export function evaluateGoal(goal, r) {
  switch (goal.type) {
    case 'lonePopsAtMost': {
      if (goal.speed && r.speed !== goal.speed) {
        return { passed: false, text: 'Esta partida no fue en la velocidad del objetivo.' };
      }
      const placed = r.moves.length;
      const lone = lonePops(r.moves, goal.pieces);
      if (placed < goal.pieces) {
        return { passed: false, text: `La partida terminó en la pieza ${placed}: hacía falta llegar a ${goal.pieces}. Reventadas sueltas hasta ahí: ${lone}.` };
      }
      const passed = lone <= goal.max;
      return {
        passed,
        text: `Reventaste ${lone} ${plural(lone, 'grupo suelto', 'grupos sueltos')} en ${goal.pieces} piezas (el máximo era ${goal.max}).`,
      };
    }
    case 'fireChainAtLeast': {
      if (goal.speed && r.speed !== goal.speed) {
        return { passed: false, text: 'Esta partida no fue en la velocidad del objetivo.' };
      }
      const at = firstChainAtLeast(r.moves, goal.n);
      if (at < 0) {
        const best = r.moves.reduce((m, x) => Math.max(m, x.chain), 0);
        return { passed: false, text: best >= 2 ? `Tu mayor cadena fue de ${best} y el objetivo era ${goal.n}.` : `No disparaste ninguna cadena (el objetivo era de ${goal.n}).` };
      }
      if (goal.selfBuilt && !r.fresh) {
        return { passed: false, text: 'La cadena tiene que salir de un tablero que armaste vos desde el principio.' };
      }
      if (goal.keepTrigger) {
        if (!r.analysis || r.analysis.length < at) return { passed: false, unverified: true, text: 'No pude revisar si tapaste el disparador.' };
        const covered = r.analysis.findIndex((a, i) => i < at && hasReason(a, 'covered'));
        if (covered >= 0) {
          return { passed: false, text: `Disparaste una cadena de ${r.moves[at].chain}, pero tapaste el disparador en la jugada ${covered + 1}.` };
        }
      }
      return { passed: true, text: `Disparaste una cadena de ${r.moves[at].chain}.` };
    }
    case 'beatCpu': {
      const ok = r.kind === 'versus' && r.won === true && r.level === goal.level && r.tempo === goal.tempo
        && (!goal.speed || r.speed === goal.speed);
      return { passed: ok, text: ok ? 'Le ganaste a la máquina.' : 'La máquina ganó esta vez.' };
    }
    default:
      return { passed: false, unverified: true, text: 'Objetivo desconocido.' };
  }
}

/**
 * Skill metrics of one analysed game (one entry of the path log "metrics"):
 *   lone     single-step pops in the whole game      pieces   placed pieces
 *   grade    average grade x100 (0..300)             chain    biggest chain fired
 *   pot      biggest chain the board ever had ready  covered  moves that covered the trigger
 *   isolated moves that left loose bolitas
 */
export function metricsFromGame({ moves, analysis }) {
  const results = analysis || [];
  let gradeSum = 0;
  let graded = 0;
  let pot = 0;
  let covered = 0;
  let isolated = 0;
  for (const a of results) {
    if (!a) continue;
    if (a.grade in GRADE_POINTS) { gradeSum += GRADE_POINTS[a.grade]; graded++; }
    pot = Math.max(pot, a.potentialAfter || 0);
    if (hasReason(a, 'covered')) covered++;
    if (hasReason(a, 'isolated')) isolated++;
  }
  return {
    pieces: moves.length,
    lone: lonePops(moves),
    grade: graded ? Math.round((gradeSum / graded) * 100) : 0,
    chain: moves.reduce((m, x) => Math.max(m, x.chain), 0),
    pot,
    covered,
    isolated,
  };
}

/** Lone pops normalised to 30 pieces, so games of different length compare. */
export const lonePer30 = (m) => (m.pieces > 0 ? (m.lone * 30) / m.pieces : 0);
