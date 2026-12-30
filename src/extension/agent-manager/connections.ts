import * as acp from "@agentclientprotocol/sdk/unstable";
import * as vscode from "vscode";

import { AgentConnection, AgentStartError, type ClientHandlers } from "../agent-connection";
import { agentLaunch } from "../agent-launch";
import { harnessFor } from "../harnesses";
import { TerminalManager } from "../terminals";
import { getContext, readTextFile, writeTextFile } from "../workspace";
import type { BlankChats } from "./blank-chats";
import { AUTH_REQUIRED, errorMessage } from "./errors";
import type { Hub } from "./hub";
import type { Elicitations } from "./elicitations";
import type { Permissions } from "./permissions";
import type { Questions } from "./questions";
import type { Runtime } from "./types";

/** Starting, restarting and signing in to the agent processes, and handing them what they ask of the editor. */
export class Connections {
  private readonly terminals: TerminalManager;

  constructor(
    private readonly hub: Hub,
    private readonly blanks: BlankChats,
    private readonly permissions: Permissions,
    private readonly elicitations: Elicitations,
    private readonly questions: Questions,
  ) {
    this.terminals = new TerminalManager(
      () => getContext().cwd,
      (sessionId, terminal, append) =>
        this.hub.push(sessionId, { type: "terminal", terminal, append }),
    );
  }

  /** What an agent may ask of the editor (files, terminals, permission), and how it tells us what it is doing. */
  private handlersFor(runtime: Runtime, signal: AbortSignal): ClientHandlers {
    const { hub } = this;
    return {
      onUpdate: (sessionId, update) => {
        if (signal.aborted) return;
        this.blanks.noteUpdate(sessionId, update.sessionUpdate);
        // A subagent is announced on its parent, which may itself be a subagent.
        if (update.sessionUpdate === "subagent_update") {
          const chat = hub.chatOf(sessionId);
          if (chat) hub.children.set(update.sessionId, chat);
        }
        if (hub.noteOwnTurn(sessionId, update)) return;
        hub.push(sessionId, { type: "update", update });
        if (update.sessionUpdate === "session_info_update") {
          const record = hub.sessions.get(sessionId);
          if (record && update.title !== undefined) {
            record.meta = {
              ...record.meta,
              title: update.title,
              updatedAt: update.updatedAt ?? record.meta.updatedAt,
            };
            hub.fire({ type: "session/meta", meta: record.meta });
          }
        }
      },
      requestPermission: (request, signal) => this.permissions.request(request, signal),
      createElicitation: (request, signal) => this.elicitations.create(request, signal),
      completeElicitation: (id) => this.elicitations.noteComplete(id),
      readTextFile,
      writeTextFile: async (request) => {
        if (hub.sessions.get(hub.chatOf(request.sessionId) ?? "")?.advising) {
          throw new Error("This chat is answering another agent, so it cannot change files.");
        }
        return writeTextFile(request);
      },
      createTerminal: async (request) => {
        signal.throwIfAborted();
        return this.terminals.create(request, runtime);
      },
      terminalOutput: async (request) => this.terminals.output(request.terminalId),
      releaseTerminal: async (request) => this.terminals.release(request.terminalId),
      waitForTerminalExit: (request) => this.terminals.waitForExit(request.terminalId),
      killTerminal: async (request) => this.terminals.kill(request.terminalId),
      onExit: (reason) => {
        if (signal.aborted) return;
        runtime.conn = null;
        this.blanks.dropWarm(runtime.config.id);
        hub.setState(runtime, { status: "error", error: reason });
        for (const [id, record] of hub.sessions) {
          if (record.meta.agentId !== runtime.config.id) continue;
          this.questions.resolveAll(id);
          this.loseTasks(id);
          hub.push(id, { type: "error", message: reason });
        }
      },
      log: (line) => hub.log.info(`[${runtime.config.id}] ${line}`),
    };
  }

  /** The agent's process ended, so nothing it had running for a chat is left. */
  private loseTasks(sessionId: string): void {
    this.hub.ownTurns.delete(sessionId);
    this.hub.push(sessionId, { type: "tasks_lost" });
  }

  async start(agentId: string): Promise<AgentConnection> {
    const runtime = this.hub.runtime(agentId);
    if (runtime.starting) return runtime.starting.promise;
    if (runtime.conn) return runtime.conn;
    const cancel = new AbortController();
    const signal = AbortSignal.any([runtime.removed.signal, cancel.signal]);
    const promise = this.startRuntime(runtime, signal).finally(() => {
      if (runtime.starting?.cancel === cancel) runtime.starting = null;
    });
    runtime.starting = { promise, cancel };
    return promise;
  }

  private async startRuntime(runtime: Runtime, signal: AbortSignal): Promise<AgentConnection> {
    const { hub } = this;
    const config = (runtime.config = runtime.configured);
    const harness = harnessFor({ config });
    hub.setState(runtime, { status: "starting", error: undefined, editing: harness?.editing });
    try {
      const version = String(hub.context.extension.packageJSON.version ?? "0.0.0");
      const conn = await AgentConnection.start(
        await agentLaunch(config, hub.context.extensionPath),
        getContext().cwd,
        this.handlersFor(runtime, signal),
        version,
        {
          // Read as the agent starts: it is told once, so changing the setting applies when the agent restarts.
          promptSuggestions:
            vscode.workspace.getConfiguration("polycarbonchat").get("promptSuggestions") !== false,
          clientMeta: harness?.clientMeta,
          signal,
        },
      );
      runtime.conn = conn;
      hub.setState(runtime, {
        info: conn.init.agentInfo,
        capabilities: conn.capabilities,
        authMethods: conn.init.authMethods,
      });
      // "Ready" should mean usable, so find out now whether the agent is signed in.
      const signedIn = await this.checkSignedIn(runtime, conn);
      signal.throwIfAborted();
      hub.setState(runtime, { status: signedIn ? "ready" : "auth_required", error: undefined });
      return conn;
    } catch (error) {
      if (runtime.removed.signal.aborted) throw new Error("This agent is no longer configured.");
      if (signal.aborted) throw new Error("The agent was restarted during startup.");
      const message = errorMessage(error);
      hub.log.error(`Could not start ${runtime.config.id}: ${message}`);
      hub.setState(runtime, { status: "error", error: message });
      throw error instanceof AgentStartError ? error : new Error(message);
    }
  }

  /**
   * ACP has no "am I signed in?" call; the reliable signal is whether the agent will open a session.
   * An agent that offers no sign-in methods needs no check.
   */
  private async checkSignedIn(runtime: Runtime, conn: AgentConnection): Promise<boolean> {
    if (!conn.init.authMethods?.length) return true;
    try {
      // Not wasted: the next new chat takes this chat over instead of opening another.
      await this.blanks.ensureBlank(conn, runtime.config.id, getContext().cwd);
      return true;
    } catch (error) {
      if (error instanceof acp.RequestError && error.code === AUTH_REQUIRED) return false;
      // Some other failure says nothing about sign-in; let the first real chat report it.
      this.hub.log.warn(`Sign-in check for ${runtime.config.id} failed: ${errorMessage(error)}`);
      return true;
    }
  }

  async restart(agentId: string): Promise<void> {
    const runtime = this.hub.runtime(agentId);
    const starting = runtime.starting;
    this.blanks.dropWarm(agentId);
    runtime.conn?.dispose();
    runtime.conn = null;
    for (const [id, record] of this.hub.sessions) {
      if (record.meta.agentId !== agentId) continue;
      if (this.hub.ownTurns.has(id))
        this.hub.push(id, { type: "turn_end", stopReason: "cancelled" });
      this.loseTasks(id);
    }
    if (starting) {
      starting.cancel.abort();
      await starting.promise.catch(() => undefined);
      runtime.removed.signal.throwIfAborted();
      // Another restart may have already started the new process.
      if (runtime.starting || runtime.conn) {
        await this.start(agentId);
        return;
      }
    }
    this.hub.setState(runtime, { status: "idle", error: undefined });
    await this.start(agentId);
  }

  stop(runtime: Runtime): void {
    runtime.conn?.dispose();
    runtime.removed.abort();
    this.terminals.releaseOwner(runtime);
  }

  /** Notes that the agent wants the user to sign in, when that is what an error says. */
  noteAuth(runtime: Runtime, error: unknown): void {
    if (
      !runtime.removed.signal.aborted &&
      error instanceof acp.RequestError &&
      error.code === AUTH_REQUIRED
    ) {
      this.hub.setState(runtime, { status: "auth_required", error: undefined });
    }
  }

  async authenticate(agentId: string, methodId: string): Promise<void> {
    const runtime = this.hub.runtime(agentId);
    const conn = await this.start(agentId);
    const method = runtime.state.authMethods?.find((m) => m.id === methodId);
    if (method && "type" in method && method.type === "terminal") {
      // The user finishes signing in inside the terminal; "Check again" on the start page re-checks.
      const terminal = vscode.window.createTerminal({
        name: `${runtime.config.name} login`,
        shellPath: conn.config.command,
        shellArgs: [...(conn.config.args ?? []), ...(method.args ?? [])],
        env: { ...conn.config.env, ...method.env },
      });
      terminal.show();
      return;
    }
    await conn.agent.request(acp.methods.agent.authenticate, { methodId });
    const signedIn = await this.checkSignedIn(runtime, conn);
    this.hub.setState(runtime, { status: signedIn ? "ready" : "auth_required" });
    if (!signedIn) throw new Error("Sign-in did not complete. Try again.");
  }

  /** Stops every agent process and the terminals they opened. */
  dispose(): void {
    for (const runtime of this.hub.runtimes.values()) this.stop(runtime);
    this.terminals.dispose();
  }
}
