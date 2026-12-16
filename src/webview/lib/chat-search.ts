import type { SessionState, TimelineItem } from "@shared/session";

import { toolView } from "./tools";

/** One place the search text was found: the step, and which of the matches in that step it is (counting from 0). */
export type SearchHit = { itemId: string; occurrence: number };

/** Where each match of a text starts, ignoring capital letters. Matches do not overlap. */
export function matchStarts(text: string, needle: string): number[] {
  if (!needle) return [];
  const haystack = text.toLowerCase();
  const wanted = needle.toLowerCase();
  const starts: number[] = [];
  for (
    let at = haystack.indexOf(wanted);
    at !== -1;
    at = haystack.indexOf(wanted, at + wanted.length)
  ) {
    starts.push(at);
  }
  return starts;
}

/** The words of one step that the search looks through: what the chat would show if the step were opened. */
export function searchableText(
  item: TimelineItem,
  terminals: SessionState["terminals"],
  cwd: string | undefined,
): string {
  switch (item.kind) {
    case "user":
      return [item.text, ...item.attachments.map((a) => a.name)].join("\n");
    case "assistant":
    case "thought":
    case "recap":
      return item.text;
    case "reminder":
      return item.title ? `${item.title}\n${item.text}` : item.text;
    case "error":
      return item.message;
    case "notice":
      return [item.title, item.description].filter(Boolean).join("\n");
    case "tool": {
      const view = toolView(item, cwd);
      const terminal = view.terminalId ? terminals[view.terminalId] : undefined;
      // A command is the row's own subject, and also shown again inside: it is one place to find, not two.
      const command = terminal?.command ?? view.command;
      return [
        view.verb,
        view.subject,
        command === view.subject ? undefined : command,
        terminal ? terminal.output : view.text,
        ...view.diffs.map((d) => d.path),
      ]
        .filter(Boolean)
        .join("\n");
    }
    default:
      return "";
  }
}

/**
 * Every place the chat has the text, in the order of the chat, including steps that are folded away. Work done
 * inside a helper (subagent) is not searched. A blank search finds nothing.
 */
export function findInChat(
  session: Pick<SessionState, "items" | "terminals">,
  query: string,
  cwd: string | undefined,
): SearchHit[] {
  const needle = query.trim();
  if (!needle) return [];
  return session.items.flatMap((item) =>
    matchStarts(searchableText(item, session.terminals, cwd), needle).map(
      (_, occurrence): SearchHit => ({ itemId: item.id, occurrence }),
    ),
  );
}

/** The hit to show after stepping from `current` (or from nowhere) in a direction, going round at the ends. */
export function stepHit(count: number, current: number | null, direction: 1 | -1): number {
  if (count <= 0) return 0;
  if (current === null) return direction === 1 ? 0 : count - 1;
  return (current + direction + count) % count;
}
