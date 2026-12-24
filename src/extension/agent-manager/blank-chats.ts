import * as acp from "@agentclientprotocol/sdk/unstable";

import { type AgentConnection, sessionPages } from "../agent-connection";
import { AUTH_REQUIRED, errorMessage } from "./errors";
import type { Hub } from "./hub";

/** What an agent replays when it loads a chat that has something in it. */
const REPLAYED_CONTENT = new Set([
  "user_message_chunk",
  "agent_message_chunk",
  "agent_thought_chunk",
  "tool_call",
  "tool_call_update",
]);

/** Where the unused chat kept for each agent and folder is remembered, so it survives a restart. */
const BLANKS_KEY = "blankChats";

type WarmChat = { cwd: string; tools: string; response: acp.NewSessionResponse };

/**
 * The empty chat kept for each agent. Opening a chat can write it into the agent's history for good, and some agents
 * cannot delete one, so an unused chat is held ready (and remembered across restarts) for the next time one is
 * needed, instead of a new one being made each time.
 */
export class BlankChats {
  /** The empty chat held ready for each agent: it answers the sign-in check, and the next new chat takes it over. */
  private readonly warm = new Map<string, WarmChat>();
  /** Chats being opened for an agent, one at a time, so two callers never open two. */
  private readonly opening = new Map<string, Promise<unknown>>();
  /** For a chat being loaded: how many messages and tool calls the agent has replayed so far. */
  private readonly replaying = new Map<string, number>();

  constructor(private readonly hub: Hub) {}

  /** Counts what an agent replays while a chat is being reopened (see `reopen`). */
  noteUpdate(sessionId: string, kind: string): void {
    const replayed = this.replaying.get(sessionId);
    if (replayed !== undefined && REPLAYED_CONTENT.has(kind)) {
      this.replaying.set(sessionId, replayed + 1);
    }
  }

  /** Lets go of the empty chat held ready for an agent, without deleting it (it was taken over, or the agent ended). */
  dropWarm(agentId: string): void {
    this.warm.delete(agentId);
  }

  /**
   * Stops holding a chat ready once it is opened, closed or deleted some other way. The agent may let go of a
   * closed chat (Claude Code's adapter does), and handing that one out as the next new chat leaves a chat that
   * refuses every change and prompt with "Resource not found".
   */
  release(sessionId: string): void {
    for (const [agentId, held] of this.warm) {
      if (held.response.sessionId === sessionId) this.warm.delete(agentId);
    }
  }

  /** Starts discarding every chat held ready, and forgets them. Used when VS Code closes. */
  discardWarm(): Promise<void>[] {
    const jobs: Promise<void>[] = [];
    for (const [agentId, warm] of this.warm) {
      const conn = this.hub.runtimes.get(agentId)?.conn;
      if (conn) jobs.push(this.discardRemote(conn, warm.response.sessionId));
    }
    this.warm.clear();
    return jobs;
  }

  /**
   * Lets go of an empty chat. An agent that can delete chats gets it deleted. One that cannot has written it to
   * its history already and would keep it for good, so it is not abandoned: it stays remembered as the agent's
   * empty chat (`blanks`) and is taken up again the next time one is needed. Closing it only frees the agent's
   * memory; it can be reopened.
   */
  async discardRemote(conn: AgentConnection, sessionId: string): Promise<void> {
    const caps = conn.capabilities.sessionCapabilities;
    this.release(sessionId);
    try {
      if (caps?.delete) {
        await conn.agent.request(acp.methods.agent.session.delete, { sessionId });
        this.forget(sessionId);
      } else if (caps?.close) {
        await conn.agent.request(acp.methods.agent.session.close, { sessionId });
      }
    } catch (error) {
      this.hub.log.warn(`Could not discard chat ${sessionId}: ${errorMessage(error)}`);
    }
  }

  private key(agentId: string, cwd: string, purpose = "chat"): string {
    return `${agentId}\0${cwd}\0${purpose}`;
  }

  private blanks(): Record<string, string> {
    return this.hub.context.globalState.get<Record<string, string>>(BLANKS_KEY) ?? {};
  }

  private remember(key: string, sessionId: string): void {
    void this.hub.context.globalState.update(BLANKS_KEY, { ...this.blanks(), [key]: sessionId });
  }

  /** Forgets an empty chat, because it was deleted or has been used. */
  forget(sessionId: string): void {
    const kept = Object.entries(this.blanks());
    const left = kept.filter(([, id]) => id !== sessionId);
    if (left.length !== kept.length) {
      void this.hub.context.globalState.update(BLANKS_KEY, Object.fromEntries(left));
    }
  }

  isBlank(sessionId: string): boolean {
    return Object.values(this.blanks()).includes(sessionId);
  }

  /**
   * Whether the agent lists a chat with a title. Agents that name chats give an unused one no title, but some
   * (Oh My Pi) give none to any chat, so this proves nothing there. Null when the agent cannot list its chats.
   */
  private async hasTitle(
    conn: AgentConnection,
    sessionId: string,
    cwd: string,
  ): Promise<boolean | null> {
    if (!conn.capabilities.sessionCapabilities?.list) return null;
    try {
      for await (const sessions of sessionPages(conn, cwd)) {
        const found = sessions.find((s) => s.sessionId === sessionId);
        if (found) return Boolean(found.title?.trim());
      }
    } catch {
      // Not knowing is not a reason to fail.
    }
    return null;
  }

  /**
   * Reopens a chat PolycarbonChat kept empty, and says whether it has been written in since (in another tool). Loading a
   * chat makes the agent replay what is in it, so an empty one replays nothing: that is a sure sign. An agent that
   * can only resume cannot tell us, and a title is the only hint. Null if it cannot be reopened.
   */
  private async reopen(
    conn: AgentConnection,
    sessionId: string,
    cwd: string,
    mcpServers: acp.McpServer[],
  ): Promise<{ response: acp.NewSessionResponse; used: boolean } | null> {
    const params = { sessionId, cwd, mcpServers };
    try {
      if (conn.capabilities.loadSession) {
        this.replaying.set(sessionId, 0);
        let loaded: acp.LoadSessionResponse | null | undefined;
        let replayed = 0;
        try {
          loaded = await conn.agent.request(acp.methods.agent.session.load, params);
        } finally {
          replayed = this.replaying.get(sessionId) ?? 0;
          this.replaying.delete(sessionId);
        }
        return {
          response: { sessionId, modes: loaded?.modes, configOptions: loaded?.configOptions },
          used: replayed > 0,
        };
      }
      if (conn.capabilities.sessionCapabilities?.resume) {
        const resumed: acp.ResumeSessionResponse | undefined = await conn.agent.request(
          acp.methods.agent.session.resume,
          params,
        );
        const titled = await this.hasTitle(conn, sessionId, cwd);
        return {
          response: { sessionId, modes: resumed?.modes, configOptions: resumed?.configOptions },
          used: titled === true,
        };
      }
    } catch (error) {
      if (error instanceof acp.RequestError && error.code === AUTH_REQUIRED) throw error;
      this.hub.log.info(
        `The empty chat ${sessionId} could not be reopened: ${errorMessage(error)}`,
      );
    }
    return null;
  }

  /** An empty chat for this purpose: the one kept from before if it can be reopened, otherwise a new one. */
  async openBlank(
    conn: AgentConnection,
    agentId: string,
    cwd: string,
    purpose: string,
    mcpServers?: acp.McpServer[],
  ): Promise<acp.NewSessionResponse> {
    mcpServers ??= await this.hub.mcpServers(conn);
    const key = this.key(agentId, cwd, purpose);
    const kept = this.blanks()[key];
    if (kept) {
      const reopened = await this.reopen(conn, kept, cwd, mcpServers);
      if (reopened && !reopened.used) return reopened.response;
      // Written in since, or gone: it is a real chat now (or nothing), so it is no longer ours to reuse.
      this.forget(kept);
    }
    const created = await conn.agent.request(acp.methods.agent.session.new, {
      cwd,
      mcpServers,
    });
    this.remember(key, created.sessionId);
    return created;
  }

  /**
   * The empty chat held ready for an agent. Whoever needs one gets this one, so the agent is never asked to
   * start a second chat while an unused one exists. Calls for the same agent are made one after another.
   */
  ensureBlank(conn: AgentConnection, agentId: string, cwd: string): Promise<WarmChat> {
    const run = (this.opening.get(agentId) ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        const checkConnection = () => {
          if (this.hub.runtimes.get(agentId)?.conn !== conn) {
            throw new Error("The agent stopped before it opened the chat. Try again.");
          }
        };
        const mcpServers = await this.hub.mcpServers(conn);
        checkConnection();
        // The held chat was opened with some tools. A different set (a setting changed) needs a fresh chat.
        const tools = JSON.stringify(mcpServers);
        const held = this.warm.get(agentId);
        if (held?.cwd === cwd && held.tools === tools) return held;
        if (held) {
          this.warm.delete(agentId);
          if (held.cwd !== cwd) {
            // Let the other folder's blank go. It can be reused there later.
            void this.discardRemote(conn, held.response.sessionId);
          } else if (
            !conn.capabilities.loadSession &&
            !conn.capabilities.sessionCapabilities?.resume
          ) {
            // This agent cannot reopen the blank with the updated tools.
            await this.discardRemote(conn, held.response.sessionId);
          }
        }
        const response = await this.openBlank(conn, agentId, cwd, "chat", mcpServers);
        checkConnection();
        const entry = { cwd, tools, response };
        this.warm.set(agentId, entry);
        return entry;
      });
    this.opening.set(agentId, run);
    return run.finally(() => {
      if (this.opening.get(agentId) === run) this.opening.delete(agentId);
    });
  }
}
