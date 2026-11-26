import type { CSSProperties } from "react";

/** Bowlby One caps average about 0.7em a letter; a little extra keeps wide letters (M, W) safe. */
const EM_PER_CHAR = 0.78;

/**
 * Font size for a big uppercase display headline that shrinks when the longest word would not
 * fit on one line, so a name like "Extraordinarily" never splits mid-word on a phone.
 * `maxVw`/`maxRem` are the size for ordinary titles; `boxPx` is the widest the text box gets and
 * `insetRem` the horizontal padding between the screen edge and the text on a phone.
 */
export function fitDisplay(text: string, { maxVw, maxRem, boxPx, insetRem = 2.5 }: { maxVw: number; maxRem: number; boxPx: number; insetRem?: number }): CSSProperties {
  const longest = Math.max(1, ...text.split(/\s+/).map((w) => w.length));
  const k = (longest * EM_PER_CHAR).toFixed(2);
  return {
    fontSize: `max(1.5rem, min(${maxVw}vw, ${maxRem}rem, calc((100vw - ${insetRem}rem) / ${k}), ${Math.floor(boxPx / (longest * EM_PER_CHAR))}px))`,
  };
}
