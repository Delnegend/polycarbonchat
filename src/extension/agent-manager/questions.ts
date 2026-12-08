import type { Elicitations } from "./elicitations";
import type { Hub } from "./hub";
import type { Permissions } from "./permissions";
import type { SessionRecord } from "./types";

/** Every kind of question an agent can have waiting in a chat, so a chat's questions can be dealt with together. */
export class Questions {
  constructor(
    private readonly hub: Hub,
    private readonly permissions: Permissions,
    private readonly elicitations: Elicitations,
  ) {}

  /** Answers everything waiting in a chat with "cancelled" (the turn was stopped, or the chat closed). */
  resolveAll(sessionId: string): void {
    this.permissions.resolveAll(sessionId);
    this.elicitations.resolveAll(sessionId);
  }

  resolveEverywhere(): void {
    for (const id of this.hub.sessions.keys()) this.resolveAll(id);
  }

  /** Whether an agent is waiting for this chat's user. */
  static isWaiting(record: SessionRecord): boolean {
    return record.pending.size > 0 || record.elicitations.size > 0;
  }
}
