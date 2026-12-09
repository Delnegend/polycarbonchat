import type { Attachment, SessionEvent } from "@shared/protocol";

/** A message the user wrote while the agent was still working, to be sent when it has finished. */
export type QueuedMessage = { id: string; text: string; attachments: Attachment[] };

/** How many messages one chat can have waiting. */
export const QUEUE_LIMIT = 10;

/**
 * Whether the events leave the agent's turn finished in the ordinary way, which is when the next waiting message is
 * sent. A turn the user stopped, or that ended in an error, is not: what was waiting then stays waiting, for the user
 * to send or remove. Only the events' last word counts: a new message after the end means a new turn is under way.
 */
export function endedCleanly(events: readonly SessionEvent[]): boolean {
  let ended: "clean" | "stopped" | null = null;
  for (const event of events) {
    if (event.type === "turn_end") ended = event.stopReason === "cancelled" ? "stopped" : "clean";
    else if (event.type === "error") ended = "stopped";
    else if (event.type === "user_prompt") ended = null;
  }
  return ended === "clean";
}

/** The queue with a message added, or the same queue if it is full. */
export function enqueue(queue: readonly QueuedMessage[], message: QueuedMessage): QueuedMessage[] {
  return queue.length >= QUEUE_LIMIT ? [...queue] : [...queue, message];
}
