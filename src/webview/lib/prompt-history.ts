/** The prompts the user sent before, to bring back with the Up and Down keys in the empty message box. */

export const HISTORY_LIMIT = 100;

/** Where the user is in the history: how far back, and what was in the box before they started browsing. */
export type Browsing = { index: number; draft: string };

/** The history with a sent prompt added. A prompt sent again moves to the end instead of being listed twice. */
export function remember(history: readonly string[], text: string): string[] {
  const body = text.trim();
  if (!body) return [...history];
  return [...history.filter((h) => h !== body), body].slice(-HISTORY_LIMIT);
}

/**
 * One step through the history: "older" goes back, "newer" comes forward and, past the newest, returns to what
 * was in the box before browsing started. Null means there is nowhere to go (so the key does its usual work).
 */
export function browse(
  history: readonly string[],
  browsing: Browsing | null,
  direction: "older" | "newer",
  current: string,
): { text: string; browsing: Browsing | null } | null {
  if (direction === "older") {
    if (history.length === 0) return null;
    const index = browsing ? Math.min(browsing.index + 1, history.length - 1) : 0;
    return {
      text: history[history.length - 1 - index]!,
      browsing: { index, draft: browsing ? browsing.draft : current },
    };
  }
  if (!browsing) return null;
  if (browsing.index === 0) return { text: browsing.draft, browsing: null };
  const index = browsing.index - 1;
  return {
    text: history[history.length - 1 - index]!,
    browsing: { index, draft: browsing.draft },
  };
}

/** A history read back from storage, which may be anything: only strings are kept, and no more than the limit. */
export function readHistory(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string" && v.trim() !== "")
    .slice(-HISTORY_LIMIT);
}
