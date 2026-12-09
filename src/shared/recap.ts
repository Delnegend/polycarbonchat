/**
 * Claude Code writes a short "recap" of where a chat stands into the chat's own file, when its user comes back to it:
 * a line of JSON with `type: "system"` and `subtype: "away_summary"`. The protocol has no way to carry it and the ACP
 * adapter drops it, so the extension reads it from the file. This is the one place that knows what such a line looks
 * like, so that when Claude changes it, it is one place to fix, and `recapFormatChanged` says so.
 */

/** A recap, as shown in the chat. */
export type Recap = {
  /** The id of the line in Claude's file: the same recap is never shown twice. */
  id: string;
  text: string;
  /** When Claude wrote it, as an ISO date, if the line says. */
  when: string | null;
};

/** The hint Claude Code ends some recaps with. Only this exact one is taken off. */
const TERMINAL_HINT = /\s*\(turn off recaps in \/config\)\s*$/;

/** The longest recap that is kept (they are two or three sentences). */
export const MAX_RECAP_LENGTH = 4000;

/** The recap in one line of Claude's file, or null when the line is anything else (or is a recap in a shape not known). */
export function parseRecapLine(line: string): Recap | null {
  if (!line.includes("away_summary")) return null;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const entry = value as Record<string, unknown>;
  if (entry.type !== "system" || entry.subtype !== "away_summary") return null;
  // What a helper (a "sidechain") wrote is not the chat's own.
  if (entry.isSidechain === true) return null;
  if (typeof entry.uuid !== "string" || entry.uuid === "") return null;
  if (typeof entry.content !== "string") return null;
  // Claude Code adds a hint to some, about its own settings screen, which means nothing in the chat.
  const text = entry.content.replace(TERMINAL_HINT, "").trim();
  if (!text) return null;
  const when =
    typeof entry.timestamp === "string" && !Number.isNaN(Date.parse(entry.timestamp))
      ? entry.timestamp
      : null;
  return { id: entry.uuid, text: text.slice(0, MAX_RECAP_LENGTH), when };
}

/** The last recap in a text of Claude's file, which is the one that says where the chat stands now. */
export function latestRecap(text: string): Recap | null {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const recap = parseRecapLine(lines[i]!);
    if (recap) return recap;
  }
  return null;
}

/**
 * Whether a text of Claude's file holds lines that mark themselves as recaps, as Claude writes them (`"subtype":
 * "away_summary"`, with the quotes a line of JSON has, which a message that only talks about recaps does not), none
 * of which can be read. That means Claude changed what a recap looks like, and recaps stop showing until this is fixed.
 */
export function recapFormatChanged(text: string): boolean {
  const marked = /"subtype"\s*:\s*"away_summary"/;
  let any = false;
  for (const line of text.split("\n")) {
    if (!marked.test(line)) continue;
    any = true;
    if (parseRecapLine(line)) return false;
  }
  return any;
}
