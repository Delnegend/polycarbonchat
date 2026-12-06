import type { SessionEventBody } from "./protocol";

/** The sounds Cairn can make: the agent finished, it needs an answer, or something went wrong. */
export type SoundKind = "done" | "input" | "error";

/**
 * Which sound, if any, an event deserves, because it is a moment the user is probably waiting for. A turn the user
 * stopped themselves makes no sound, and neither does anything that is just progress.
 */
export function attentionSound(event: SessionEventBody): SoundKind | null {
  switch (event.type) {
    case "permission_request":
      return "input";
    case "error":
      return "error";
    case "turn_end":
      if (event.stopReason === "end_turn") return "done";
      // Stopped by the user: they know. Stopped by the agent for any other reason (output limit, a refusal): not fine.
      return event.stopReason === "cancelled" ? null : "error";
    default:
      return null;
  }
}
