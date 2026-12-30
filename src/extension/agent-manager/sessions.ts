import * as acp from "@agentclientprotocol/sdk/unstable";

import { canFork, eventsToFork, forkTitle } from "../../shared/fork";
import type { SessionEvent, SessionMeta } from "../../shared/protocol";
import { titleFromEvents } from "../../shared/session";
import { forkChat, sessionPages } from "../agent-connection";
import { harnessFor } from "../harnesses";
import { getContext } from "../workspace";
import type { BlankChats } from "./blank-chats";
import type { Connections } from "./connections";
import { errorMessage } from "./errors";
import type { Hub } from "./hub";
import { Questions } from "./questions";
import type { Recaps } from "./recaps";
import type { SessionConfig } from "./session-config";
import type { SessionRecord } from "./types";

/** The chats: opening a new one, reopening an old one, listing what an agent remembers, closing and deleting. */
export class Sessions {
  /** What each agent last listed as its history. */
  private readonly remote = new Map<string, SessionMeta[]>();
  /** The forks being made, by the chat they are made from: asking again meanwhile is the same fork. */
  private readonly forking = new Map<string, Promise<string>>();
  /** A record is registered before its replay starts; other open callers must still wait for it. */
  private readonly opening = new Map<string, Promise<void>>();

  constructor(
    private readonly hub: Hub,
    private readonly connections: Connections,
    private readonly blanks: BlankChats,
    private readonly questions: Questions,
    private readonly config: SessionConfig,
    private readonly recaps: Recaps,
  ) {}

  snapshot(sessionId: string): { meta: SessionMeta; events: SessionEvent[] } | null {
    const record = this.hub.sessions.get(sessionId);
    return record ? { meta: record.meta, events: record.events } : null;
  }

  private register(meta: SessionMeta, events: SessionEvent[] = []): SessionRecord {
    const record: SessionRecord = {
      meta,
      fresh: false,
      events,
      pending: new Map(),
      elicitations: new Map(),
    };
    this.hub.sessions.set(meta.sessionId, record);
    this.hub.fire({ type: "session/snapshot", meta, events });
    // Commands the agent announced before this chat was known are only now deliverable.
    this.hub.releaseEarly(meta.sessionId);
    return record;
  }

  /** Lists a chat that was opened for another agent's question, on the user's usual model for that agent. */
  async adopt(meta: Omit<SessionMeta, "live">, response: acp.NewSessionResponse): Promise<void> {
    this.register({ ...meta, live: true });
    this.hub.push(meta.sessionId, {
      type: "ready",
      modes: response.modes,
      configOptions: response.configOptions,
    });
    this.hub.push(meta.sessionId, {
      type: "update",
      update: { sessionUpdate: "session_info_update", title: meta.title },
    });
    await this.config.applyDefaults(meta.sessionId, meta.agentId, response.configOptions);
  }

  /**
   * Starts a new chat that is a copy of this one. The agent forks its own conversation (so it carries on from the
   * same place), and the chat shows the same history. The new chat is brought into view.
   */
  fork(sessionId: string): Promise<string> {
    // Forking takes the agent a moment, and a second click in that moment must not make a second copy.
    const running = this.forking.get(sessionId);
    if (running) return running;
    const started = this.makeFork(sessionId).finally(() => this.forking.delete(sessionId));
    this.forking.set(sessionId, started);
    return started;
  }

  /** What the chat shows as its title: the last one the agent gave it, or the one it was opened with. */
  private titleOf(record: SessionRecord): string | undefined {
    return titleFromEvents(record.events) ?? record.meta.title ?? undefined;
  }

  private async makeFork(sessionId: string): Promise<string> {
    const { hub } = this;
    const source = hub.requireSession(sessionId);
    const runtime = hub.runtime(source.meta.agentId);
    const conn = runtime.conn;
    if (!conn) throw new Error("The agent is not running. Restart it and try again.");
    if (!canFork(conn.capabilities)) {
      throw new Error(`${runtime.config.name} cannot fork a chat.`);
    }
    try {
      const response = await forkChat(conn, {
        sessionId,
        cwd: source.meta.cwd,
        mcpServers: await hub.mcpServers(conn),
      });
      runtime.removed.signal.throwIfAborted();
      const taken = [...hub.sessions.values()].flatMap((r) => this.titleOf(r) ?? []);
      const title = forkTitle(this.titleOf(source), taken);
      const meta = { ...source.meta, sessionId: response.sessionId, title, live: true };
      this.register(meta, eventsToFork(source.events));
      // The copied history carries the old chat's title, so the new title is said again after it. Without this
      // every fork would look like the chat it came from.
      hub.push(response.sessionId, {
        type: "update",
        update: { sessionUpdate: "session_info_update", title },
      });
      hub.push(response.sessionId, {
        type: "ready",
        modes: response.modes,
        configOptions: response.configOptions,
      });
      hub.fire({ type: "session/focus", sessionId: response.sessionId });
      return response.sessionId;
    } catch (error) {
      this.connections.noteAuth(runtime, error);
      throw error;
    }
  }

  async newSession(agentId: string): Promise<string> {
    const { hub } = this;
    const runtime = hub.runtime(agentId);
    const conn = await this.connections.start(agentId);
    const cwd = getContext().cwd;
    try {
      runtime.removed.signal.throwIfAborted();
      // A new chat that is already open and still empty is the new chat. There is no point in a second one.
      for (const [id, open] of hub.sessions) {
        if (open.fresh && open.meta.agentId === agentId && open.meta.cwd === cwd) return id;
      }
      const { response } = await this.blanks.ensureBlank(conn, agentId, cwd);
      runtime.removed.signal.throwIfAborted();
      this.blanks.dropWarm(agentId);
      const record = this.register({ sessionId: response.sessionId, agentId, cwd, live: true });
      record.fresh = true;
      hub.push(response.sessionId, {
        type: "ready",
        modes: response.modes,
        configOptions: response.configOptions,
      });
      await this.config.applyDefaults(response.sessionId, agentId, response.configOptions);
      runtime.removed.signal.throwIfAborted();
      return response.sessionId;
    } catch (error) {
      this.connections.noteAuth(runtime, error);
      throw error;
    }
  }

  openSession(agentId: string, sessionId: string, folder?: string): Promise<void> {
    const running = this.opening.get(sessionId);
    if (running) return running;
    if (this.hub.sessions.has(sessionId)) return Promise.resolve();
    // Install the promise before agent startup or registration can notify another caller.
    const started = Promise.resolve()
      .then(() => this.loadSession(agentId, sessionId, folder))
      .finally(() => this.opening.delete(sessionId));
    this.opening.set(sessionId, started);
    return started;
  }

  private async loadSession(agentId: string, sessionId: string, folder?: string): Promise<void> {
    const { hub } = this;
    const runtime = hub.runtime(agentId);
    const conn = await this.connections.start(agentId);
    runtime.removed.signal.throwIfAborted();
    // Opened as a chat of its own, it is no longer the one held ready for the next new chat.
    this.blanks.release(sessionId);
    const known = this.remote.get(agentId)?.find((s) => s.sessionId === sessionId);
    const cwd = known?.cwd ?? folder ?? getContext().cwd;
    const record = this.register({ ...known, sessionId, agentId, cwd, live: true });
    try {
      const params = { sessionId, cwd, mcpServers: await hub.mcpServers(conn) };
      let response: acp.LoadSessionResponse | acp.ResumeSessionResponse | undefined;
      if (conn.capabilities.loadSession) {
        response = (await conn.agent.request(acp.methods.agent.session.load, params)) ?? undefined;
      } else if (conn.capabilities.sessionCapabilities?.resume) {
        response = await conn.agent.request(acp.methods.agent.session.resume, params);
      } else {
        throw new Error(`${runtime.config.name} cannot reopen earlier sessions.`);
      }
      if (hub.sessions.get(sessionId) !== record)
        throw new Error("This session is no longer open.");
      hub.push(sessionId, {
        type: "ready",
        modes: response?.modes,
        configOptions: response?.configOptions,
      });
      // The recap of where the chat stood, for someone coming back to it. Not waited for.
      void this.recaps.check(sessionId);
    } catch (error) {
      if (hub.sessions.get(sessionId) === record) {
        hub.sessions.delete(sessionId);
        hub.dropChildren(sessionId);
        hub.fire({ type: "session/removed", sessionId });
      }
      this.connections.noteAuth(runtime, error);
      throw error;
    }
  }

  /**
   * Lists what an agent remembers. This never starts an agent or raises an error: history is
   * a convenience, so an agent that is off or not signed in simply has nothing to show.
   */
  async listSessions(agentId: string): Promise<void> {
    const { hub } = this;
    const runtime = hub.runtimes.get(agentId);
    const conn = runtime?.conn;
    const none = () => hub.fire({ type: "sessions", agentId, sessions: [] });
    if (!runtime || !conn?.capabilities.sessionCapabilities?.list) return none();
    let all: SessionMeta[] = [];
    try {
      for await (const sessions of sessionPages(conn, getContext().cwd)) {
        for (const s of sessions) {
          // The empty chat PolycarbonChat keeps ready is not history: nothing was ever said in it.
          if (this.blanks.isBlank(s.sessionId)) continue;
          all.push({
            sessionId: s.sessionId,
            agentId,
            cwd: s.cwd,
            title: s.title,
            updatedAt: s.updatedAt,
            live: hub.sessions.has(s.sessionId),
          });
        }
      }
    } catch (error) {
      if (runtime.removed.signal.aborted) return;
      this.connections.noteAuth(runtime, error);
      hub.log.warn(`Could not list sessions for ${agentId}: ${errorMessage(error)}`);
      return none();
    }
    // Some agents omit titles or list chats nobody wrote in; see `harnesses`.
    const identity = { config: runtime.config, info: conn.init.agentInfo };
    all = (await harnessFor(identity)?.filterHistory?.(all, identity)) ?? all;
    if (runtime.removed.signal.aborted) return;
    all.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
    this.remote.set(agentId, all);
    hub.fire({ type: "sessions", agentId, sessions: all });
  }

  /** Removing an agent closes its local chats without asking it to delete any history. */
  forgetAgent(agentId: string): void {
    this.blanks.dropWarm(agentId);
    this.remote.delete(agentId);
    for (const [sessionId, record] of this.hub.sessions) {
      if (record.meta.agentId === agentId) this.removeLocal(sessionId);
    }
    this.hub.fire({ type: "sessions", agentId, sessions: [] });
  }

  /** Unused chats need to be opened by the new process before they can accept a prompt. */
  forgetFreshChats(agentId: string): void {
    for (const [sessionId, record] of this.hub.sessions) {
      if (record.meta.agentId === agentId && record.fresh) this.removeLocal(sessionId);
    }
  }

  private removeLocal(sessionId: string): void {
    const { hub } = this;
    this.questions.resolveAll(sessionId);
    hub.sessions.delete(sessionId);
    hub.dropChildren(sessionId);
    hub.fire({ type: "session/removed", sessionId });
  }

  async closeSession(sessionId: string): Promise<void> {
    const { hub } = this;
    const record = hub.sessions.get(sessionId);
    if (!record) return;
    this.questions.resolveAll(sessionId);
    this.blanks.release(sessionId);
    const conn = hub.runtimes.get(record.meta.agentId)?.conn;
    if (conn?.capabilities.sessionCapabilities?.close) {
      await conn.agent
        .request(acp.methods.agent.session.close, { sessionId })
        .catch(() => undefined);
    }
    if (hub.sessions.get(sessionId) !== record) return;
    this.removeLocal(sessionId);
  }

  /** Drops a chat that was opened for the start screen and never used, so empty chats do not pile up. */
  async discardIfEmpty(sessionId: string): Promise<void> {
    const { hub } = this;
    const record = hub.sessions.get(sessionId);
    if (!record?.fresh || Questions.isWaiting(record)) return;
    const conn = hub.runtimes.get(record.meta.agentId)?.conn;
    this.removeLocal(sessionId);
    if (conn) await this.blanks.discardRemote(conn, sessionId);
  }

  async deleteSession(agentId: string, sessionId: string): Promise<void> {
    const belongs =
      this.hub.sessions.get(sessionId)?.meta.agentId === agentId ||
      this.remote.get(agentId)?.some((s) => s.sessionId === sessionId);
    if (!belongs) throw new Error("This chat is not in the agent's history or open chats.");
    const conn = this.hub.runtimes.get(agentId)?.conn;
    if (!conn?.capabilities.sessionCapabilities?.delete) {
      throw new Error("The agent is not available to delete this chat.");
    }
    await conn.agent.request(acp.methods.agent.session.delete, { sessionId });
    if (this.hub.sessions.get(sessionId)?.meta.agentId === agentId) {
      await this.closeSession(sessionId);
    }
    this.remote.set(
      agentId,
      (this.remote.get(agentId) ?? []).filter((s) => s.sessionId !== sessionId),
    );
    this.hub.fire({
      type: "sessions",
      agentId,
      sessions: this.remote.get(agentId) ?? [],
    });
  }

  /** Starts discarding the open chats that were never used. Used when VS Code closes. */
  discardUnused(): Promise<void>[] {
    const jobs: Promise<void>[] = [];
    for (const [id, record] of this.hub.sessions) {
      const conn = this.hub.runtimes.get(record.meta.agentId)?.conn;
      if (conn && record.fresh && !Questions.isWaiting(record)) {
        jobs.push(this.blanks.discardRemote(conn, id));
      }
    }
    return jobs;
  }
}
