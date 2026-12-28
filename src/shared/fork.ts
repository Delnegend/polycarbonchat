import type * as acp from "@agentclientprotocol/sdk/unstable";

import type { SessionEvent } from "./protocol";
import { taskUpdateOf } from "./tasks";

/**
 * The history a forked chat starts with: the whole conversation so far, so the new chat reads the same as the one
 * it came from and the agent carries on from the same place.
 *
 * The settings the old chat started with (`ready`) are kept, because they say which mode and model each message was
 * sent in. Left out are the things that belong to the moment and not to the conversation: permission questions,
 * questions in the shape of a form, the agent's guess at what the user will say next, and the positions it
 * announced. A failure that ended a turn becomes a turn boundary without the original error message.
 */
export function eventsToFork(events: readonly SessionEvent[]): SessionEvent[] {
  const history: SessionEvent[] = [];
  let running = false;
  for (const event of events) {
    if (event.type === "error") {
      if (running) history.push({ type: "turn_end", stopReason: "end_turn", at: event.at });
      running = false;
      continue;
    }
    if (
      event.type === "permission_request" ||
      event.type === "permission_resolved" ||
      event.type === "elicitation_request" ||
      event.type === "elicitation_resolved" ||
      // Background work stays with the chat that started it.
      event.type === "tasks_lost" ||
      (event.type === "update" && taskUpdateOf(event.update)) ||
      (event.type === "update" &&
        (event.update.sessionUpdate === "prompt_suggestions_update" ||
          event.update.sessionUpdate === "cursor_update"))
    ) {
      continue;
    }
    if (event.type === "user_prompt" || event.type === "turn_start") running = true;
    if (event.type === "turn_end" || event.type === "rewound") running = false;
    history.push(event);
  }
  return history;
}

/**
 * Whether an agent can fork a chat into a new one. Forking is still experimental in the protocol, so the SDK's
 * standard types do not know this capability or the `session/fork` call (see `forkChat` in the host).
 */
export function canFork(capabilities: acp.AgentCapabilities | undefined): boolean {
  const caps = capabilities?.sessionCapabilities as { fork?: unknown } | null | undefined;
  return !!caps?.fork;
}

/** The ending a fork's title carries: "(fork)", then "(fork 2)", "(fork 3)" and so on. */
const FORK_SUFFIX = / \(fork(?: (\d+))?\)$/;

/**
 * The title for a new fork. Forks of one chat all start with its words, so they are told apart by an ending: the
 * first is "Fix the login (fork)", the next "Fix the login (fork 2)". A fork of a fork carries on that count rather
 * than piling endings up, and `taken` (the titles of the chats already open) says which numbers are used.
 */
export function forkTitle(source: string | null | undefined, taken: readonly string[]): string {
  const base = (source?.trim() || "New chat").replace(FORK_SUFFIX, "");
  let highest = 0;
  for (const title of taken) {
    const found = FORK_SUFFIX.exec(title);
    if (found && title.slice(0, found.index) === base) {
      highest = Math.max(highest, found[1] ? Number(found[1]) : 1);
    }
  }
  return highest === 0 ? `${base} (fork)` : `${base} (fork ${highest + 1})`;
}
