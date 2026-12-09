import { harnessFor } from "../harnesses";
import { errorMessage } from "./errors";
import type { Hub } from "./hub";
import type { Sessions } from "./sessions";

/**
 * Going back to an earlier message of the user to say it differently. How that is done depends on the agent (see
 * `Harness.editing`): some can take the message and everything after it out of the same chat, some can open a new chat
 * as it was before the message. Agents that can do neither have no edit.
 */
export class Editing {
  constructor(
    private readonly hub: Hub,
    private readonly sessions: Sessions,
  ) {}

  /** Takes the message at this position, and everything after it, out of the chat. The chats are told it happened. */
  async rewind(sessionId: string, cursorId: string, userIndex: number): Promise<void> {
    const record = this.hub.sessions.get(sessionId);
    if (!record) throw new Error("This session is no longer open.");
    const runtime = this.hub.runtime(record.meta.agentId);
    const harness = harnessFor({ config: runtime.config });
    const conn = runtime.conn;
    if (!conn) throw new Error("The agent is not running. Restart it and try again.");
    if (harness?.editing !== "rewind" || !harness.rewind) {
      throw new Error(`${runtime.config.name} cannot go back to an earlier message.`);
    }
    try {
      await harness.rewind(conn, sessionId, cursorId);
    } catch (error) {
      this.hub.log.warn(`Rewind of ${sessionId} failed: ${errorMessage(error)}`);
      throw error;
    }
    this.hub.push(sessionId, { type: "rewound", userIndex });
  }

  /** Opens a new chat as it was before a message of the user, and brings it into view. Returns its id. */
  async forkBefore(sessionId: string, fromEnd: number, text: string): Promise<string> {
    const { hub } = this;
    const source = hub.sessions.get(sessionId);
    if (!source) throw new Error("This session is no longer open.");
    const runtime = hub.runtime(source.meta.agentId);
    const harness = harnessFor({ config: runtime.config });
    if (harness?.editing !== "fork" || !harness.forkBefore) {
      throw new Error(`${runtime.config.name} cannot go back to an earlier message.`);
    }
    const id = await harness.forkBefore(
      { config: runtime.config, info: runtime.conn?.init.agentInfo },
      { sessionId, fromEnd, text },
    );
    await this.sessions.openSession(source.meta.agentId, id, source.meta.cwd);
    hub.fire({ type: "session/focus", sessionId: id });
    return id;
  }
}
