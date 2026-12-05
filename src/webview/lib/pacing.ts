/**
 * Streamed text arrives in lumps (a sentence, a paragraph, sometimes a whole answer at once). Showing each lump
 * the moment it lands reads as jerky, so the reveal is paced: a steady floor speed, speeding up with the amount
 * waiting so it never falls far behind, and easing off as it catches up.
 */

/** Characters per second, however little is waiting. */
export const PACE_FLOOR = 80;
/** Extra characters per second for each character waiting: the backlog drains in roughly a third of a second. */
export const PACE_PER_WAITING = 3;
/** After the stream ends, anything still waiting is flushed this many times faster. */
export const PACE_FLUSH = 4;

/** How many characters to reveal in `seconds`, given how many are waiting. Never more than are waiting. */
export function paceStep(waiting: number, seconds: number, live: boolean): number {
  if (waiting <= 0) return 0;
  const rate = (PACE_FLOOR + waiting * PACE_PER_WAITING) * (live ? 1 : PACE_FLUSH);
  return Math.min(waiting, Math.max(0, rate * seconds));
}

const WORD_END = /[\s.,!?;:)\]]/;

/**
 * Moves a cut point on to the end of the word it is in (looking a few characters ahead), so a word, or a
 * piece of Markdown like **bold**, rarely shows up half written.
 */
export function snapToWord(text: string, at: number): number {
  const end = Math.floor(at);
  if (end >= text.length) return text.length;
  if (end <= 0) return 0;
  const limit = Math.min(text.length, end + 12);
  for (let i = end; i < limit; i++) {
    if (WORD_END.test(text[i]!)) return i + 1;
  }
  return end;
}
