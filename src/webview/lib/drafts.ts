/** Unsent text, kept for each chat, so switching chats or reloading the window does not lose it. */

export type Drafts = Record<string, string>;

/** How many chats' drafts are kept. The oldest go first. */
export const DRAFT_LIMIT = 50;

/** The drafts with one chat's text changed. An empty text removes the draft; the most recent is kept last. */
export function withDraft(drafts: Drafts, key: string, text: string): Drafts {
  const { [key]: _old, ...rest } = drafts;
  if (text.trim() === "") return rest;
  const next = { ...rest, [key]: text };
  const keys = Object.keys(next);
  if (keys.length <= DRAFT_LIMIT) return next;
  return Object.fromEntries(keys.slice(keys.length - DRAFT_LIMIT).map((k) => [k, next[k]!]));
}

/** Drafts read back from storage, which may be anything. */
export function readDrafts(value: unknown): Drafts {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].trim() !== "",
  );
  return Object.fromEntries(entries.slice(-DRAFT_LIMIT));
}
