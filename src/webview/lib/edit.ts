import type { EditKind } from "@shared/protocol";
import type { TimelineItem } from "@shared/session";

/** What asking the host to take a message back means for each way an agent can do it. */
export type EditPlan =
  | {
      kind: "rewind";
      /** The position the agent announced just before the message. */
      cursorId: string;
      /** How many of the user's messages come before this one. */
      userIndex: number;
    }
  | {
      kind: "fork";
      /** How many of the user's messages come after this one. */
      fromEnd: number;
      text: string;
    };

/**
 * How a message of the user can be edited and sent again, or null when it cannot (the edit button is not shown). It
 * depends on what the agent can do (`editing`):
 *
 * - "rewind" takes the message and all after it out of this chat. It needs the position the agent announced for the
 *   message (the first message has none), the agent saying it can go back to it, and the agent not being at work.
 * - "fork" opens a new chat as it was before the message, which needs a message with words (the host finds it again by
 *   them) and works with the agent busy, since this chat is left alone.
 */
export function planEdit(
  editing: EditKind | undefined,
  items: readonly TimelineItem[],
  itemId: string,
  running: boolean,
): EditPlan | null {
  if (!editing) return null;
  const users = items.flatMap((i) => (i.kind === "user" ? [i] : []));
  const index = users.findIndex((u) => u.id === itemId);
  const item = users[index];
  if (!item) return null;
  if (editing === "rewind") {
    if (running || !item.cursor?.rewind) return null;
    return { kind: "rewind", cursorId: item.cursor.id, userIndex: index };
  }
  if (!item.text.trim()) return null;
  return { kind: "fork", fromEnd: users.length - 1 - index, text: item.text };
}

/**
 * Why an edit cannot start right now, in words for the user, or null when it can. It never replaces what the user is
 * in the middle of writing, or what they attached.
 */
export function editBlocked(
  plan: EditPlan,
  draft: string,
  attachments: number,
  pending: boolean,
): string | null {
  if (pending) return "An edit is already being made.";
  // A new chat has an empty box of its own, so only the attachments (which every chat shares) are in the way.
  if ((plan.kind === "rewind" && draft.trim() !== "") || attachments > 0) {
    return "Send or clear what is in the message box first.";
  }
  return null;
}
