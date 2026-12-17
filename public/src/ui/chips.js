// Copy with its colour words drawn as coloured chips (the split itself is pure: coach/colorwords.js).
import { splitColors } from '../coach/colorwords.js';

/** A DocumentFragment: plain text and <span class="cchip c-blue">azul</span>. */
export function colorChips(text) {
  const frag = document.createDocumentFragment();
  for (const part of splitColors(text)) {
    if (!part.color) { frag.append(part.text); continue; }
    const chip = document.createElement('span');
    chip.className = `cchip c-${part.color}`;
    chip.textContent = part.text;
    frag.append(chip);
  }
  return frag;
}

/** Replace the content of `node` with `text`, colour words as chips. */
export function setChipText(node, text) {
  node.replaceChildren(colorChips(text));
}
