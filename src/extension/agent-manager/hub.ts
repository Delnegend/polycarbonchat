import * as vscode from "vscode";

import type * as acp from "@agentclientprotocol/sdk/unstable";
import { attentionSound, noticeFor, type Notice, type SoundKind } from "../../shared/attention";
import type {
  AgentState,
  HostToWebview,
  SessionEvent,
  SessionEventBody,
} from "../../shared/protocol";
import { appendEvent, titleFromEvents } from "../../shared/session";
import { taskUpdateOf } from "../../shared/tasks";

import type { AgentConnection } from "../agent-connection";
import type { BrowserBridge } from "../browser/bridge";
import type { Asks } from "./asks";
import { mcpServersFor } from "../mcp-servers";
import { filterModelOptions, modelFilterFor } from "./model-options";
import type { Runtime, SessionRecord } from "./types";

/** How many chats' early commands are kept at once. Ids that never turn up as chats (subagents) must not pile up. */
const MAX_EARLY_CHATS = 20;

/**
 * What every part of the manager shares: the agents and open chats, the way to tell the chat view about them, and
 * the log. The parts (`Connections`, `Sessions`, `Prompting` and the rest) each own one job and reach the others
 * through this, so none of them needs to know how the others are built.
 */
export class Hub {
  readonly runtimes = new Map<string, Runtime>();
  readonly sessions = new Map<string, SessionRecord>();
  /** Subagent session id -> the chat it belongs to. Their traffic arrives under their own ids. */
  readonly children = new Map<string, string>();
  /** Chats with a message of the user still being answered. */
  readonly prompting = new Set<string>();
  /** Chat id -> the task standing for the turn its agent started on its own. */
  readonly ownTurns = new Map<string, string>();

  private readonly emitter = new vscode.EventEmitter<HostToWebview>();
  readonly onMessage = this.emitter.event;
  /** Called when the agent needs the user, so the chat can be brought into view. */
  onAttention: (() => void) | undefined;
  /** Called at the moments a user is probably waiting for: a turn is over, an answer is needed, something broke. */
  onSound: ((kind: SoundKind) => void) | undefined;
  /** Called with the desktop notification that goes with a sound, when there is one. */
  onNotice: ((notice: Notice) => void) | undefined;

  /**
   * Slash commands an agent announced for a chat the host did not know yet. Some agents say them ahead of the answer
   * that creates the chat, or right behind it, so they arrive before the chat is registered and, thrown away, would
   * leave the chat with no commands to suggest. Kept (only the latest per chat, and only a few chats) until
   * `releaseEarly`.
   */
  private readonly earlyCommands = new Map<string, acp.AvailableCommand[]>();

  /** Gives agents the browser tools, when the user has turned them on. */
  browser: BrowserBridge | null = null;
  /** Lets agents ask each other, when the user has turned that on. */
  asks: Asks | null = null;

  constructor(
    readonly context: vscode.ExtensionContext,
    readonly log: vscode.LogOutputChannel,
  ) {}

  /** The extra tools (MCP servers) to give an agent when a chat is opened with it: the user's own, then the browser and the other agents. None unless something is turned on. */
  async mcpServers(conn: AgentConnection): Promise<acp.McpServer[]> {
    const setting = vscode.workspace.getConfiguration("polycarbonchat").get<unknown>("mcpServers");
    return [
      ...mcpServersFor(Array.isArray(setting) ? setting : [], conn.capabilities),
      ...((await this.browser?.servers(conn.capabilities)) ?? []),
      ...((await this.asks?.servers(conn)) ?? []),
    ];
  }

  /** Tells the chat view something. */
  fire(message: HostToWebview): void {
    this.emitter.fire(message);
  }

  dispose(): void {
    this.emitter.dispose();
  }

  runtime(agentId: string): Runtime {
    const runtime = this.runtimes.get(agentId);
    if (!runtime)
      throw new Error(`Unknown agent "${agentId}". Check the polycarbonchat.agents setting.`);
    return runtime;
  }

  requireSession(sessionId: string): SessionRecord {
    const record = this.sessions.get(sessionId);
    if (!record) throw new Error("This session is no longer open.");
    return record;
  }

  setState(runtime: Runtime, patch: Partial<AgentState>): void {
    if (runtime.removed.signal.aborted) return;
    runtime.state = { ...runtime.state, ...patch };
    this.fire({ type: "agent", agent: runtime.state });
  }

  /**
   * Turns the report of a turn the agent started on its own into the start and end of a turn. False when the update
   * is something else. One that crosses a message of the user is dropped: the message's own turn covers it.
   */
  noteOwnTurn(sessionId: string, update: acp.SessionUpdate): boolean {
    const task = taskUpdateOf(update);
    if (task?.kind === "spawned" && task.turn) {
      if (!this.prompting.has(sessionId)) {
        this.ownTurns.set(sessionId, task.task.id);
        this.push(sessionId, { type: "turn_start" });
      }
      return true;
    }
    if (task?.kind !== "ended" || this.ownTurns.get(sessionId) !== task.id) return false;
    this.ownTurns.delete(sessionId);
    const stopReason =
      task.state === "completed" ? "end_turn" : task.state === "stopped" ? "cancelled" : task.state;
    this.push(sessionId, { type: "turn_end", stopReason: stopReason as acp.StopReason });
    return true;
  }

  /** The chat a session id belongs to: itself, or the chat a subagent was started from. */
  chatOf(sessionId: string): string | undefined {
    return this.sessions.has(sessionId) ? sessionId : this.children.get(sessionId);
  }

  dropChildren(chatId: string): void {
    for (const [child, chat] of this.children) if (chat === chatId) this.children.delete(child);
  }

  /** Records an event in the chat it belongs to. Subagent updates are tagged so the chat keeps them apart. */
  push(sessionId: string, body: SessionEventBody): void {
    const chatId = this.chatOf(sessionId);
    const record = chatId ? this.sessions.get(chatId) : undefined;
    if (!chatId || !record) {
      this.holdEarly(sessionId, body);
      return;
    }
    if (
      body.type === "ready" ||
      (body.type === "update" && body.update.sessionUpdate === "config_option_update")
    ) {
      const config = this.runtimes.get(record.meta.agentId)?.config;
      const keep = config && modelFilterFor(config);
      if (keep) {
        if (body.type === "ready" && body.configOptions) {
          body = { ...body, configOptions: filterModelOptions(body.configOptions, keep) };
        } else if (body.type === "update" && body.update.sessionUpdate === "config_option_update") {
          const configOptions = filterModelOptions(body.update.configOptions, keep);
          body = { ...body, update: { ...body.update, configOptions } };
        }
      }
    }
    const tagged =
      body.type === "update" && sessionId !== chatId ? { ...body, subagentId: sessionId } : body;
    const event = { ...tagged, at: Date.now() } as SessionEvent;
    appendEvent(record.events, event);
    this.fire({ type: "session/events", sessionId: chatId, events: [event] });
    // An unused chat has nobody waiting on it, and neither has the end of an answer meant for another agent.
    const forAgent = record.advising && body.type === "turn_end";
    const sound = record.fresh || forAgent ? null : attentionSound(body);
    if (sound) {
      this.onSound?.(sound);
      this.onNotice?.(
        noticeFor(
          sound,
          titleFromEvents(record.events) ?? record.meta.title ?? undefined,
          body,
          record.events,
        ),
      );
    }
  }

  private holdEarly(sessionId: string, body: SessionEventBody): void {
    if (body.type !== "update" || body.update.sessionUpdate !== "available_commands_update") return;
    this.earlyCommands.delete(sessionId); // so the oldest is the one that has waited longest
    this.earlyCommands.set(sessionId, body.update.availableCommands);
    if (this.earlyCommands.size > MAX_EARLY_CHATS) {
      const oldest = this.earlyCommands.keys().next().value;
      if (oldest !== undefined) this.earlyCommands.delete(oldest);
    }
  }

  /** Gives a chat that has just been registered the commands its agent announced before that. */
  releaseEarly(sessionId: string): void {
    const availableCommands = this.earlyCommands.get(sessionId);
    if (!availableCommands) return;
    this.earlyCommands.delete(sessionId);
    this.push(sessionId, {
      type: "update",
      update: { sessionUpdate: "available_commands_update", availableCommands },
    });
  }

  /** The running agent behind a chat. Throws when the agent is not running. */
  connFor(sessionId: string): AgentConnection {
    const record = this.sessions.get(sessionId);
    const conn = record ? this.runtimes.get(record.meta.agentId)?.conn : null;
    if (!conn) throw new Error("The agent is not running.");
    return conn;
  }
}
