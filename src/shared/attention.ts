import type { SessionEvent, SessionEventBody } from "./protocol";
import { STOP_REASON_TEXT } from "./session";

/** The sounds PolycarbonChat can make: the agent finished, it needs an answer, or something went wrong. */
export const SOUND_KINDS = ["done", "input", "error"] as const;
export type SoundKind = (typeof SOUND_KINDS)[number];

export function isSoundKind(value: unknown): value is SoundKind {
  return typeof value === "string" && (SOUND_KINDS as readonly string[]).includes(value);
}

/**
 * Which sound, if any, an event deserves, because it is a moment the user is probably waiting for. A turn the user
 * stopped themselves makes no sound, and neither does anything that is just progress.
 */
export function attentionSound(event: SessionEventBody): SoundKind | null {
  switch (event.type) {
    case "permission_request":
    case "elicitation_request":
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

/** What a desktop notification says. */
export type Notice = { kind: SoundKind; title: string; body: string };

/** The longest a notification's title and text are kept: past it a system cuts them itself, unevenly. */
const MAX_TITLE = 100;
const MAX_BODY = 200;

/** Whether something that arrived over a command is a notice. Its text is cut to the length notifications keep. */
export function isNotice(value: unknown): value is Notice {
  if (typeof value !== "object" || value === null) return false;
  const notice = value as Record<string, unknown>;
  return (
    isSoundKind(notice.kind) &&
    typeof notice.title === "string" &&
    notice.title.length <= MAX_TITLE + 1 &&
    typeof notice.body === "string" &&
    notice.body.length <= MAX_BODY + 1
  );
}

/** The first line with something in it, on one line and no longer than `max`, ending with "..." when cut. */
function shortText(text: string | undefined, max: number): string {
  const line = (text ?? "").split("\n").find((l) => l.trim()) ?? "";
  const plain = line.replace(/\s+/g, " ").trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}\u2026` : plain;
}

/** What the agent last said in a chat, from its events. Those are folded, so the last piece is the whole message. */
function lastReply(events: readonly SessionEvent[]): string | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (
      event.type === "update" &&
      !event.subagentId &&
      event.update.sessionUpdate === "agent_message_chunk" &&
      event.update.content.type === "text"
    ) {
      return event.update.content.text;
    }
  }
  return undefined;
}

/**
 * The notification for a moment the user is waiting for: which chat it is, and what happened (a few words of the
 * agent's last reply, the command it asks to run, or what went wrong), so it can be read at a glance and decided on
 * without opening the chat. `event` is the event that caused it, and `events` the chat's history, which includes it.
 */
export function noticeFor(
  kind: SoundKind,
  chat: string | undefined,
  event: SessionEventBody,
  events: readonly SessionEvent[],
): Notice {
  const name = shortText(chat, MAX_TITLE - 24) || "New chat";
  switch (kind) {
    case "done":
      return {
        kind,
        title: `Done: ${name}`,
        body: shortText(lastReply(events), MAX_BODY) || "The agent has finished.",
      };
    case "input":
      return {
        kind,
        title: `Needs your answer: ${name}`,
        body:
          (event.type === "permission_request"
            ? shortText(event.toolCall.title ?? undefined, MAX_BODY)
            : event.type === "elicitation_request"
              ? shortText(event.request.message, MAX_BODY)
              : "") || "The agent is asking for permission.",
      };
    case "error": {
      const what =
        event.type === "error"
          ? shortText(event.message, MAX_BODY)
          : event.type === "turn_end"
            ? (STOP_REASON_TEXT[event.stopReason] ?? `The agent stopped: ${event.stopReason}.`)
            : "";
      return { kind, title: `Problem: ${name}`, body: what || "Something went wrong." };
    }
  }
}
