import type * as acp from "@agentclientprotocol/sdk/unstable";

import type { SessionEvent } from "./protocol";

/**
 * The history a forked chat starts with: the whole conversation so far, so the new chat reads the same as the one
 * it came from and the agent carries on from the same place.
 *
 * The settings the old chat started with (`ready`) are kept, because they say which mode and model each message was
 * sent in. Left out are the things that belong to the moment and not to the conversation: permission questions,
 * questions in the shape of a form, errors, the agent's guess at what the user will say next, and the positions
 * it announced.
 */
export function eventsToFork(events: readonly SessionEvent[]): SessionEvent[] {
  return events.filter(
    (e) =>
      e.type !== "permission_request" &&
      e.type !== "permission_resolved" &&
      e.type !== "elicitation_request" &&
      e.type !== "elicitation_resolved" &&
      e.type !== "error" &&
      // The new chat holds none of the old chat's positions: asking the agent for one would be refused.
      !(
        e.type === "update" &&
        (e.update.sessionUpdate === "prompt_suggestions_update" ||
          e.update.sessionUpdate === "cursor_update")
      ),
  );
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

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The title for a new fork. Forks of one chat all start with its words, so they are told apart by an ending: the
 * first is "Fix the login (fork)", the next "Fix the login (fork 2)". A fork of a fork carries on that count rather
 * than piling endings up, and `taken` (the titles of the chats already open) says which numbers are used.
 */
export function forkTitle(source: string | null | undefined, taken: readonly string[]): string {
  const base = (source?.trim() || "New chat").replace(FORK_SUFFIX, "");
  const pattern = new RegExp(`^${escapeRegExp(base)}${FORK_SUFFIX.source}`);
  let highest = 0;
  for (const title of taken) {
    const found = pattern.exec(title);
    if (found) highest = Math.max(highest, found[1] ? Number(found[1]) : 1);
  }
  return highest === 0 ? `${base} (fork)` : `${base} (fork ${highest + 1})`;
}
