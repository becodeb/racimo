// Colour words in a line of copy ("el azul quedó solo") as pieces, so the UI can draw them as coloured chips (pure, no DOM).

const WORDS = [
  ['red', /^roj[oa]s?$/i],
  ['green', /^verdes?$/i],
  ['blue', /^azul(es)?$/i],
  ['yellow', /^amarill[oa]s?$/i],
  ['purple', /^violetas?$/i],
];
const SPLIT = /(\broj[oa]s?\b|\bverdes?\b|\bazul(?:es)?\b|\bamarill[oa]s?\b|\bvioletas?\b)/i;

/** splitColors(text) -> [{text, color?}] with `color` ('red'|'green'|'blue'|'yellow'|'purple') on the colour words. */
export function splitColors(text) {
  return String(text || '').split(SPLIT).filter((t) => t !== '').map((t) => {
    const hit = WORDS.find(([, re]) => re.test(t));
    return hit ? { text: t, color: hit[0] } : { text: t };
  });
}
