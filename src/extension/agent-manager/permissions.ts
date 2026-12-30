import * as acp from "@agentclientprotocol/sdk/unstable";

import type { Hub } from "./hub";

const cancelled: acp.RequestPermissionResponse = { outcome: { outcome: "cancelled" } };

/** What a chat that answers another agent is refused without asking: changing files, or leaving read-only mode. */
const CHANGES = new Set<acp.ToolKind>(["edit", "delete", "move", "switch_mode"]);

/** The questions an agent asks before it acts ("may I run this?"), waiting in their chats for the user's answer. */
export class Permissions {
  private counter = 0;

  constructor(private readonly hub: Hub) {}

  request(
    request: acp.RequestPermissionRequest,
    signal: AbortSignal,
  ): Promise<acp.RequestPermissionResponse> {
    const chatId = this.hub.chatOf(request.sessionId);
    const record = chatId ? this.hub.sessions.get(chatId) : undefined;
    if (!record) return Promise.resolve(cancelled);
    const { kind, rawInput } = request.toolCall;
    if (record.advising && kind && CHANGES.has(kind)) {
      record.advising.refused = true;
      const plan = (rawInput as { plan?: unknown } | null | undefined)?.plan;
      if (kind === "switch_mode" && typeof plan === "string") record.advising.plan = plan;
      const reject = request.options.find((o) => o.kind === "reject_once");
      return Promise.resolve(
        reject ? { outcome: { outcome: "selected", optionId: reject.optionId } } : cancelled,
      );
    }
    const requestId = `perm-${++this.counter}`;
    return new Promise((resolve) => {
      const finish = (response: acp.RequestPermissionResponse) => {
        if (!record.pending.delete(requestId)) return;
        this.hub.push(request.sessionId, { type: "permission_resolved", requestId });
        resolve(response);
      };
      record.pending.set(requestId, finish);
      signal.addEventListener("abort", () => finish(cancelled), { once: true });
      this.hub.push(request.sessionId, {
        type: "permission_request",
        requestId,
        toolCall: request.toolCall,
        options: request.options,
      });
      this.hub.onAttention?.();
    });
  }

  respond(sessionId: string, requestId: string, optionId: string | null): void {
    const finish = this.hub.sessions.get(sessionId)?.pending.get(requestId);
    finish?.(optionId ? { outcome: { outcome: "selected", optionId } } : cancelled);
  }

  /** Answers every waiting question in a chat with "cancelled". */
  resolveAll(sessionId: string): void {
    const record = this.hub.sessions.get(sessionId);
    if (!record) return;
    for (const finish of record.pending.values()) finish(cancelled);
  }

  resolveEverywhere(): void {
    for (const id of this.hub.sessions.keys()) this.resolveAll(id);
  }
}
