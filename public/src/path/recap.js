import { reasonAllowed } from './concepts.js';

// Occasional recap "La que se te escapó". Pure.
// After a game, only when it had a clearly missed chance and no recap was shown in the last two sessions, he gets
// one "¿Qué harías acá?" mini challenge from that position. Otherwise there is no review step at all.

/**
 * missedChance(moves, analysis, target) -> {index, kind: 'chain'|'big', loss} | null
 *   chain: a chain of at least T was available (the best placement fires it) and he did not take one
 *   big:   a big-loss mistake (error grade with a big reason: death, covered, lowered, missed ready chain)
 * The biggest loss wins. analysis[i] is the analyzeMove result of moves[i] (bestChain, grade, reasons, loss).
 */
export function missedChance(moves, analysis, target, allowed = null) {
  if (!analysis) return null;
  const chainOk = !allowed || allowed.has('chain');
  const BIG = ['death', 'col3', 'covered', 'lowered', 'bestfire'].filter((c) => reasonAllowed(c, allowed));
  let pick = null;
  analysis.forEach((a, i) => {
    if (!a || !moves[i]) return;
    const fired = moves[i].chain || 0;
    let kind = null;
    if (chainOk && (a.bestChain || 0) >= Math.max(2, target) && fired < Math.max(2, target) && a.grade !== 'excelente') kind = 'chain';
    else if (a.grade === 'error' && a.reasons.some((r) => r.kind === 'bad' && BIG.includes(r.code))) kind = 'big';
    if (!kind) return;
    const loss = Number.isFinite(a.loss) ? a.loss : 999;
    if (!pick || loss > pick.loss) pick = { index: i, kind, loss };
  });
  return pick;
}

/**
 * recapEligible({missed, recaps, recentSids}) -> boolean
 *   recaps      entries of the path log "recaps" ({sid}); recentSids: ids of the last two previous sessions
 */
export function recapEligible({ missed, recaps = [], recentSids = [] }) {
  if (!missed) return false;
  const recent = new Set(recentSids.slice(0, 2));
  return !recaps.some((r) => recent.has(r.sid));
}
