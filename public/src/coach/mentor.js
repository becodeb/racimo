// The coach game's live voice (pure). In the guided games the coach is quiet on purpose (policy.js); in "Jugar con el coach"
// it is the point: after EVERY placement it says whether the move was good and, when it was weak, why and what was better,
// so he learns strategy while he plays. Same output shape as policy.decide(), so the note strip and the hold-to-see board
// work unchanged. Text is already gated by the concepts he has met (coach/gate.js ran in the worker); the sentences never say
// where a move goes, because the board shows it (hold the note, or tap "por qué").

import { plainWhere, putPlain } from './text.js';

const isGood = (g) => g === 'excelente' || g === 'bien';
const join = (...parts) => parts.map((p) => plainWhere(p)).filter(Boolean).join(' ');

/**
 * mentorSay({analysis, chain, pair, allowed, known}) -> {kind: 'praise'|'focus'|'big', text, why, tag, bestCol, code, principle, fresh, reveal}
 *   analysis: the analyzeMove result of the move (grade, reasons, principle, best {col, rot}, loss, longer)
 *   chain:    the chain the move fired; pair: the pair that was placed (for the colours of the better placement)
 * Never null: a coach game answers every move.
 */
export function mentorSay({
  analysis: a, chain = 0, pair = null, allowed = null, known = [],
}) {
  const chainOk = !allowed || allowed.has('chain');
  const lead = (kind) => (a.reasons || []).find((r) => r.kind === kind);
  const pr = a.principle || null;
  const fresh = !!pr && !known.includes(pr.id);
  const betterText = pair && a.best ? `Era mejor poner ${putPlain(pair, a.best.rot)}.` : '';
  // What the move does for him, from the real board (coach/purpose.js); the older wording only when there is none.
  const pu = a.purpose && a.purpose.text ? a.purpose : null;
  const withPurpose = (say) => (pu ? { ...say, why: pu.text, purpose: pu } : say);

  if (a.longer && chain === 0) {
    return withPurpose({
      kind: 'praise', text: `¡Armaste una de ${a.longer}!`, why: '', tag: null, bestCol: a.bestCol, code: 'longer', principle: null, fresh: false, reveal: true,
    });
  }
  if (a.grade === 'excelente') {
    const good = lead('good');
    const fired = chainOk && chain >= 2 ? `¡Cadena de ${chain}! ` : '';
    const base = a.loss === 0 || a.loss === undefined ? 'Muy bien: era la mejor jugada.' : 'Muy bien: casi la mejor jugada.';
    return withPurpose({
      kind: 'praise', text: `${fired}${base}`, why: good ? join(good.text) : '', tag: null, bestCol: a.bestCol, code: 'best', principle: null, fresh: false, reveal: !chain,
    });
  }
  if (a.grade === 'bien') {
    const good = lead('good');
    const better = pr ? join(pr.full, pr.here) : '';
    return withPurpose({
      kind: pr ? 'focus' : 'praise',
      text: pr ? 'Bien, pero había una un poco mejor.' : 'Bien jugado.',
      why: pr ? join(better, betterText) : (good ? join(good.text) : ''),
      tag: pr ? a.tag || null : null,
      bestCol: a.bestCol,
      code: pr ? 'mild' : 'ok',
      principle: pr ? pr.id : null,
      fresh,
      reveal: false,
    });
  }
  // imprecisión or error: what happened, the idea behind it, and what was better
  const bad = lead('bad');
  const line = pr ? pr.short : bad ? (bad.tiny || bad.problem || bad.text) : 'Había una jugada mejor.';
  const why = pr
    ? join(bad ? bad.problem : '', pr.full, bad ? '' : pr.here, betterText)
    : join(bad && (bad.text || bad.problem), betterText);
  return withPurpose({
    kind: 'big', text: line, why, tag: a.tag || null, bestCol: a.bestCol, code: bad ? bad.code : 'other', principle: pr ? pr.id : null, fresh, reveal: false,
  });
}

export { isGood };
