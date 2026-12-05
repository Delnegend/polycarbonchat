import type { TerminalSnapshot } from "./protocol";

/**
 * How much of a command's output the chat keeps and shows (in characters). A build can print megabytes, and the
 * chat only has room to show the end of it, so keeping more would only make every update and every reopened
 * chat bigger. The agent itself can still read far more (see `terminals.ts` in the extension).
 */
export const TERMINAL_VIEW_LIMIT = 64 * 1024;

/**
 * Applies a terminal update to the output the chat already holds. Most updates are `append` ones that carry only
 * the text printed since the last update, so a long-running command costs what it prints, not its whole output
 * every time. Anything else replaces what is held.
 */
export function mergeTerminal(
  held: TerminalSnapshot | undefined,
  update: TerminalSnapshot,
  append: boolean | undefined,
): TerminalSnapshot {
  const joined = append && held ? held.output + update.output : update.output;
  if (joined.length <= TERMINAL_VIEW_LIMIT) {
    return {
      ...update,
      output: joined,
      truncated: update.truncated || (!!append && !!held?.truncated),
    };
  }
  let output = joined.slice(-TERMINAL_VIEW_LIMIT);
  // Do not start on the second half of an emoji.
  const first = output.charCodeAt(0);
  if (first >= 0xdc00 && first <= 0xdfff) output = output.slice(1);
  return { ...update, output, truncated: true };
}
