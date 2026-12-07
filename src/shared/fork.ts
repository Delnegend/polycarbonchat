import type * as acp from "@agentclientprotocol/sdk";

import type { SessionEvent } from "./protocol";

/**
 * The history a forked chat starts with: the whole conversation so far, so the new chat reads the same as the one
 * it came from and the agent carries on from the same place.
 *
 * The settings the old chat started with (`ready`) are kept, because they say which mode and model each message was
 * sent in. Left out are the things that belong to the moment and not to the conversation: permission questions and
 * errors.
 */
export function eventsToFork(events: readonly SessionEvent[]): SessionEvent[] {
  return events.filter(
    (e) =>
      e.type !== "permission_request" && e.type !== "permission_resolved" && e.type !== "error",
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
