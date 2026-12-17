// Quiet coaching policy. Pure: decides, after each move, whether the live coach speaks and what it says.
//
// The old coach graded every move, so most moves ended in an orange badge and he stopped caring. Now the default is
// silence, and the coach speaks only when it is worth his attention:
//   praise     the best move that built or advanced a chain, first-of-a-kind moments, a streak of good moves
//              (at most once every PRAISE_GAP moves)
//   focus      a mistake about today's focus (at most one critique every CRITIQUE_GAP moves)
//   big        a mistake that matters whatever the focus: death risk, a ready chain broken, a missed ready chain,
//              a wasted pop while a chain was ready (skips the gap, never two moves in a row)
// Anything else is silent, even when the move was not the best.
//
// history is a plain object (newHistory); decide() never mutates it, it returns the next one.

export const PRAISE_GAP = 3; // at most one praise every 3 moves
export const CRITIQUE_GAP = 4; // at most one focus critique every 4 moves
export const MILD_LOSS = 6; // a 'bien' move that lost at least this much still teaches its principle (once a game)
export const STREAK = 3; // good moves in a row that earn a "3 buenas seguidas"
export const STREAK_GAP = 8; // ...and that line is said at most once every 8 moves, or it becomes noise

/** What each session focus is about: the explain.js reason codes that count as a mistake against it. */
export const FOCI = {
  lone: {
    id: 'lone', short: 'Sueltos', line: 'no revientes grupos sueltos', codes: ['wasted'],
  },
  trigger: {
    id: 'trigger', short: 'Disparador', line: 'guardá el disparador', codes: ['covered', 'lowered'],
  },
  join: {
    id: 'join', short: 'Colores juntos', line: 'juntá cada color con su color', codes: ['isolated'],
  },
  stairs: {
    id: 'stairs', short: 'Escalera', line: 'armá la escalera', codes: ['bestlong'],
  },
};
export const FOCUS_IDS = Object.keys(FOCI);

/** Reasons that are a big mistake regardless of today's focus (grade must also be imprecision or error). */
const BIG = ['death', 'col3', 'covered', 'lowered', 'bestfire'];

export function newHistory() {
  return {
    n: 0, lastPraise: -99, lastStreak: -99, lastCritique: -99, streak: 0, skipped: null, seen: {}, taught: {}, firstSaid: false,
  };
}

const severe = (a) => a.grade === 'imprecision' || a.grade === 'error';

/** The mistake worth a critique in this analysis: {kind: 'big'|'focus', reason} or null. */
export function critiqueOf(a, focus, taught = {}) {
  if (!severe(a)) {
    // a mild loss with a clear principle: say it once per game, so the move is never just "mejor" with no why
    if (a.grade === 'bien' && a.principle && (a.loss || 0) >= MILD_LOSS && !taught[a.principle.id]) {
      return { kind: 'focus', reason: { code: 'principle', tiny: a.principle.short, text: a.principle.full }, mild: true };
    }
    return null;
  }
  const bad = a.reasons.filter((r) => r.kind === 'bad');
  const ready = (a.potentialBefore || 0) >= 2; // a chain was ready on the board before the move
  const big = bad.find((r) => BIG.includes(r.code))
    || bad.find((r) => r.code === 'wasted' && (ready || (a.bestChain || 0) >= 2));
  if (big) return { kind: 'big', reason: big };
  const codes = focus && FOCI[focus] ? FOCI[focus].codes : [];
  const f = bad.find((r) => codes.includes(r.code));
  return f ? { kind: 'focus', reason: f } : null;
}

const goodText = (a, code) => (a.reasons.find((r) => r.kind === 'good' && r.code === code) || {}).text || '';

/** The praise worth saying for this move, or null. `first` entries bypass the praise gap. */
function praiseOf(a, chain, target, h, priorBest, chainOk = true) {
  const best = a.grade === 'excelente';
  const pb = a.potentialBefore || 0;
  const pa = a.potentialAfter || 0;
  if (!chainOk) {
    // before he has met chains the coach only praises groups
    const j = goodText(a, 'joined3');
    return best && j && !h.seen.join3 ? { text: 'Juntaste 3 del mismo color.', first: 'join3' } : null;
  }
  // A chain longer than the level target left ready: always worth saying, first time louder (never a mistake).
  if (a.longer && chain === 0) {
    return h.seen.longer ? { text: `Cadena de ${a.longer} lista.`, first: null, ready: true } : { text: `¡Armaste una de ${a.longer}!`, first: 'longer', ready: true };
  }
  if (best && chain >= 2 && !h.seen.chain) {
    return { text: priorBest >= 2 ? `¡Cadena de ${chain}, armada por vos!` : `¡Tu primera cadena de ${chain}!`, first: 'chain' };
  }
  if (best && chain >= Math.max(3, target) && !h.seen.chainT) {
    return { text: `¡Cadena de ${chain}! Era la meta.`, first: 'chainT' };
  }
  if (best && pa >= 2 && pa > pb && !h.seen.step) {
    return { text: `Mejor jugada. Cadena de ${pa} lista.`, first: 'step', ready: true };
  }
  const j3 = goodText(a, 'joined3');
  if (best && j3 && !h.seen.join3) return { text: 'Juntaste 3 del mismo color.', first: 'join3' };
  if (best && (chain >= 2 || (pa >= 2 && pa > pb))) {
    if (goodText(a, 'keeps') || goodText(a, 'fired')) {
      return { text: chain >= 2 ? `Mejor jugada. Cadena de ${chain}.` : `Mejor jugada. Cadena de ${pa} lista.`, first: null, ready: chain < 2 };
    }
  }
  return null;
}

/**
 * decide(history, {analysis, chain, focus, target}) -> {say: null | {kind, text, code?}, history}
 *   analysis: the analyzeMove result of the move (grade, reasons, potentialBefore/After, bestChain)
 *   chain:    chain the move fired; focus: a FOCI id or null; target: the learner's target chain length
 *   firedBefore: biggest chain he fired earlier in THIS game (it counts as his: never announced as a first twice)
 *   allowed: Set of the concepts he has met (path/concepts.js); without chains only groups are praised
 *   priorBest: biggest chain he fired in earlier games (the "first chain" line only says "tu primera" when it is 0)
 */
export function decide(history, {
  analysis, chain = 0, focus = null, target = 2, priorBest = 0, known = [], firedBefore = 0, allowed = null,
}) {
  const h = { ...history, seen: { ...history.seen }, taught: { ...(history.taught || {}) } };
  h.n++;
  // A chain he already fired earlier in this game (even one whose note never got said) is not a "first" any more.
  if (firedBefore >= 2) h.seen.chain = true;
  if (firedBefore >= Math.max(3, target)) h.seen.chainT = true;
  if (!analysis) return { say: null, history: h };
  const a = analysis;
  const good = a.grade === 'excelente' || a.grade === 'bien';
  h.streak = good ? h.streak + 1 : 0;

  // 1. a mistake worth saying
  const c = critiqueOf(a, focus, h.taught);
  if (c) {
    const consecutive = h.lastCritique === h.n - 1;
    const gapOk = c.kind === 'big' || h.n - h.lastCritique >= CRITIQUE_GAP
      || (h.skipped === c.reason.code && h.n - h.lastCritique >= CRITIQUE_GAP - 1);
    // Every critique carries a named principle. A focus note with none stays silent; a big one falls back to its own reason.
    const pr = a.principle || null;
    if (!pr && c.kind === 'focus') return { say: null, history: h };
    if (!consecutive && gapOk) {
      h.lastCritique = h.n;
      h.skipped = null;
      if (pr) h.taught = { ...h.taught, [pr.id]: true };
      const line = pr ? pr.short : (c.reason.tiny || c.reason.problem || c.reason.text);
      const pu = a.purpose && a.purpose.text ? a.purpose : null; // what the move does on the real board (coach/purpose.js)
      const why = pu ? pu.text : pr ? `${pr.full} ${pr.here}`.trim() : c.reason.text;
      return {
        say: {
          kind: c.kind,
          text: line,
          why,
          tag: a.tag || null,
          bestCol: a.bestCol,
          code: c.reason.code,
          principle: pr ? pr.id : null,
          fresh: !!pr && !known.includes(pr.id),
          purpose: pu,
        },
        history: h,
      };
    }
    h.skipped = c.reason.code; // the limiter held it back: if it repeats, it can speak next time
    return { say: null, history: h };
  }

  // 2. praise
  const p = praiseOf(a, chain, target, h, priorBest, !allowed || allowed.has('chain'));
  if (p && p.first) h.seen[p.first] = true;
  if (chain >= 2) h.seen.chain = true;
  if (chain >= Math.max(3, target)) h.seen.chainT = true;
  const gapOk = h.n - h.lastPraise >= PRAISE_GAP;
  if (p && (gapOk || p.first === 'chain' || p.first === 'chainT' || p.first === 'longer')) {
    h.lastPraise = h.n;
    if (p.first === 'chain') h.firstSaid = true;
    const pu = a.purpose && a.purpose.text ? a.purpose : null;
    return { say: { kind: 'praise', text: p.text, reveal: !!p.ready, ...(pu ? { why: pu.text, purpose: pu } : {}) }, history: h };
  }
  if (h.streak >= STREAK && gapOk && h.n - h.lastStreak >= STREAK_GAP) {
    h.streak = 0;
    h.lastPraise = h.n;
    h.lastStreak = h.n;
    return { say: { kind: 'praise', text: `${STREAK} buenas seguidas.`, reveal: false }, history: h };
  }
  return { say: null, history: h };
}

/** Grade-dot tone for the chip: praise is green, a focus note is neutral, only a big mistake is amber. */
export const TONE = { praise: 'excelente', focus: 'note', big: 'imprecision' };
