/**
 * The names and pins the user gives to chats. Agents keep the history, so these are kept by the extension, under
 * the agent's id and the chat's id together.
 */

export type Marks = {
  /** Keys (see `markKey`) of the chats the user pinned, oldest first. */
  pinned: string[];
  /** A name the user gave a chat in place of the one the agent made up, by key. */
  names: Record<string, string>;
};

export const NO_MARKS: Marks = { pinned: [], names: {} };

export const MAX_NAME_LENGTH = 120;
/** The most chats that can be pinned, and the most that can be named. The oldest give way. */
export const MAX_PINNED = 100;
export const MAX_NAMED = 500;

/** The key of a chat. Two lists joined by a character that may be in an id could mix two chats up, so this is JSON. */
export const markKey = (agentId: string, sessionId: string): string =>
  JSON.stringify([agentId, sessionId]);

/** A name as it is kept: on one line, with the spaces tidied, and not too long. Null if nothing is left of it. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return name ? name.slice(0, MAX_NAME_LENGTH).trim() : null;
}

/** The marks with a chat pinned or unpinned. */
export function withPinned(marks: Marks, key: string, pinned: boolean): Marks {
  const rest = marks.pinned.filter((k) => k !== key);
  return { ...marks, pinned: pinned ? [...rest, key].slice(-MAX_PINNED) : rest };
}

/** The marks with a chat named, or with its name taken away when the name is empty or null. */
export function withName(marks: Marks, key: string, name: unknown): Marks {
  const { [key]: _old, ...rest } = marks.names;
  const clean = cleanName(name);
  if (!clean) return { ...marks, names: rest };
  const next = { ...rest, [key]: clean };
  const keys = Object.keys(next);
  const kept =
    keys.length > MAX_NAMED
      ? Object.fromEntries(keys.slice(-MAX_NAMED).map((k) => [k, next[k]!]))
      : next;
  return { ...marks, names: kept };
}

/** Marks read back from storage, which may be anything. */
export function readMarks(value: unknown): Marks {
  if (!value || typeof value !== "object") return { pinned: [], names: {} };
  const stored = value as { pinned?: unknown; names?: unknown };
  const pinned = Array.isArray(stored.pinned)
    ? [...new Set(stored.pinned.filter((k): k is string => typeof k === "string"))].slice(
        -MAX_PINNED,
      )
    : [];
  const names: Record<string, string> = {};
  if (stored.names && typeof stored.names === "object" && !Array.isArray(stored.names)) {
    for (const [key, raw] of Object.entries(stored.names)) {
      const name = cleanName(raw);
      if (name) names[key] = name;
    }
  }
  return { pinned, names };
}
