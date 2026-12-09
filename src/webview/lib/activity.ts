import type { SessionState } from "@shared/session";

/** What a chat is doing, for a glance at the list of chats: waiting on the user, working, or neither. */
export type Activity = "needs-you" | "working" | "idle";

export function chatActivity(state: SessionState | undefined): Activity {
  if (!state) return "idle";
  const asking =
    state.permissions.length > 0 ||
    state.elicitations.length > 0 ||
    Object.values(state.subagents).some((s) => s.work === "requires_action");
  if (asking) return "needs-you";
  return state.running ? "working" : "idle";
}
