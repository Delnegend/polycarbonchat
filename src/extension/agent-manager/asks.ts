import { randomUUID } from "node:crypto";

import * as acp from "@agentclientprotocol/sdk/unstable";

import { ASK_SERVER_NAME } from "../../shared/ask";
import { selectValues } from "../../shared/efforts";
import type { SessionEvent } from "../../shared/protocol";
import type { AgentConnection } from "../agent-connection";
import { ToolServer, type ToolResult } from "../tool-server";
import type { Connections } from "./connections";
import type { BlankChats } from "./blank-chats";
import { errorMessage } from "./errors";
import type { Hub } from "./hub";
import type { Prompting } from "./prompting";
import type { Sessions } from "./sessions";
import type { SessionRecord } from "./types";

/**
 * How long one tool call waits for the other agent. Agents give up on a tool after a while (often a minute), so a
 * longer answer is collected with a second call instead.
 */
const WAIT_MS = 45_000;
/** How many questions one agent can have being answered at once: each one costs the other agent's quota. */
const MAX_RUNNING = 3;
/** What agents call the mode in which they change nothing. */
const READ_ONLY_MODES = ["plan", "read-only"];
const TITLE_LENGTH = 60;

const INSTRUCTIONS =
  "These tools ask another coding agent set up in PolycarbonChat for its opinion, such as a review or a second look at a problem. Use them only when the user asks you to consult another agent. The other agent does not see your conversation, so put everything it needs in the question. It can read the workspace but cannot change anything.";

const PREAMBLE = (asker: string) =>
  `Another coding agent (${asker}) is asking for your opinion through PolycarbonChat. Read whatever you need, but do not change any file. Do not ask questions, write a plan or ask to leave read-only mode. Reply with your whole answer as an ordinary message: the other agent sees only what you reply.\n\n---\n\n`;

type Conversation = {
  id: string;
  /** The agent that is asked. */
  agentId: string;
  /** The agent that asks. */
  asker: string;
  /** The chats that may have asked. Once the user has stopped all of them, the question is stopped too. */
  from: Set<string>;
  /** The chat with the agent that is asked, once it is open. */
  chatId?: string;
  /** Puts that chat in the mode that changes nothing. */
  readOnly?: () => Promise<void>;
  running?: Promise<ToolResult>;
  last?: ToolResult;
  stopped: boolean;
  /** Ends the wait for an answer when the chat that was to give it is closed. */
  closed?: () => void;
};

const fail = (error: string): ToolResult => ({ ok: false, error });

/**
 * One agent asking another. An agent that is given these tools can put a question to any other configured agent: a
 * chat is opened with that one, in its read-only mode, where the user can follow along, and what it replies goes back.
 *
 * The tools are served like the browser's (`ToolServer`), under an address that names the asking agent. It cannot name
 * the asking chat: OpenCode keeps one address for each server name, whichever chat gave it last. The chats that may
 * have asked are therefore the agent's chats that are working at the time, which is normally just one.
 */
export class Asks {
  private server: ToolServer | null = null;
  private starting: Promise<ToolServer | null> | null = null;
  private readonly conversations = new Map<string, Conversation>();
  private counter = 0;

  constructor(
    private readonly hub: Hub,
    private readonly connections: Connections,
    private readonly blanks: BlankChats,
    private readonly sessions: Sessions,
    private readonly prompting: Prompting,
    private readonly options: { enabled: () => boolean; version?: string; waitMs?: number },
  ) {
    hub.onMessage((message) => {
      if (message.type === "session/removed") {
        for (const c of this.conversations.values()) {
          if (c.chatId === message.sessionId) c.closed?.();
        }
        this.release(message.sessionId);
      } else if (
        message.type === "session/events" &&
        message.events.some(
          (e) => e.type === "error" || (e.type === "turn_end" && e.stopReason === "cancelled"),
        )
      ) {
        this.release(message.sessionId);
      }
    });
  }

  /** The server to tell a new chat about, or none: switched off, nobody to ask, or the agent cannot use it. */
  async servers(conn: AgentConnection): Promise<acp.McpServer[]> {
    if (!this.options.enabled() || this.hub.runtimes.size < 2) return [];
    if (!conn.capabilities.mcpCapabilities?.http) return [];
    const server = await this.start();
    if (!server) return [];
    const url = `${server.url}/${encodeURIComponent(conn.config.id)}`;
    return [{ type: "http", name: ASK_SERVER_NAME, url, headers: [] }];
  }

  /** The user stopped a chat (or it is gone), so what only it was waiting for is stopped as well. */
  release(chatId: string): void {
    for (const c of this.conversations.values()) {
      if (!c.running || !c.from.delete(chatId) || c.from.size > 0) continue;
      c.stopped = true;
      if (c.chatId) {
        void this.prompting.cancel(c.chatId).catch((error) => {
          this.hub.log.warn(`Could not stop ${c.id}: ${errorMessage(error)}`);
        });
      }
    }
  }

  private start(): Promise<ToolServer | null> {
    this.starting ??= (async () => {
      const server = new ToolServer(
        {
          name: ASK_SERVER_NAME,
          instructions: INSTRUCTIONS,
          tools: (asker) => this.tools(asker),
          call: (tool, args, asker) =>
            tool === "ask_agent" ? this.ask(asker, args) : this.collect(asker, args),
        },
        this.options.version,
        (line) => this.hub.log.info(line),
      );
      try {
        await server.start();
      } catch (error) {
        this.hub.log.warn(`Could not start the tools for asking agents: ${errorMessage(error)}`);
        return null;
      }
      this.server = server;
      return server;
    })();
    return this.starting;
  }

  private others(asker: string): string {
    return [...this.hub.runtimes.values()]
      .filter((r) => r.config.id !== asker)
      .map((r) => `"${r.config.id}" (${r.config.name})`)
      .join(", ");
  }

  private tools(asker: string) {
    const conversation = {
      type: "string",
      description: "The conversation id an earlier answer gave, to carry on with it.",
    };
    return [
      {
        name: "ask_agent",
        description: `Ask another coding agent for its opinion and wait for the reply. It can read the workspace but cannot change it, and it does not see your conversation. Agents you can ask: ${this.others(asker) || "none"}.`,
        inputSchema: {
          type: "object",
          properties: {
            agent: {
              type: "string",
              description: "Which agent to ask. Not needed with `conversation`.",
            },
            question: {
              type: "string",
              description: "The whole question, with the context and file paths it needs.",
            },
            conversation,
          },
          required: ["question"],
          additionalProperties: false,
        },
      },
      {
        name: "get_answer",
        description:
          "Wait for a reply that was still being written when `ask_agent` or `get_answer` returned.",
        inputSchema: {
          type: "object",
          properties: { conversation },
          required: ["conversation"],
          additionalProperties: false,
        },
      },
    ];
  }

  /** The asking agent's chats that are at work. A chat that is itself answering a question cannot ask one. */
  private askingChats(asker: string): SessionRecord[] {
    const busy = new Set([...this.hub.prompting, ...this.hub.ownTurns.keys()]);
    return [...busy].flatMap((id) => {
      const record = this.hub.sessions.get(id);
      return record && record.meta.agentId === asker && !record.advising ? [record] : [];
    });
  }

  private conversationOf(asker: string, id: unknown): Conversation | undefined {
    const found = typeof id === "string" ? this.conversations.get(id) : undefined;
    return found?.asker === asker ? found : undefined;
  }

  private async ask(asker: string, args: Record<string, unknown>): Promise<ToolResult> {
    if (!this.options.enabled()) {
      return fail("Asking other agents is turned off (the polycarbonchat.askAgents setting).");
    }
    const question = typeof args.question === "string" ? args.question.trim() : "";
    if (!question) return fail("Say what to ask, in `question`.");
    const askers = this.askingChats(asker);
    if (askers.length === 0) {
      return fail("Only a chat that is at work in PolycarbonChat can ask another agent.");
    }
    const running = [...this.conversations.values()].filter((c) => c.asker === asker && c.running);
    if (running.length >= MAX_RUNNING) {
      return fail(`${MAX_RUNNING} questions are still being answered. Collect one first.`);
    }

    let c: Conversation;
    if (args.conversation !== undefined) {
      const found = this.conversationOf(asker, args.conversation);
      if (!found) return fail("There is no such conversation. Ask without `conversation`.");
      if (found.running)
        return fail("It has not answered the last question yet. Use get_answer first.");
      if (!found.chatId || !this.hub.sessions.has(found.chatId)) {
        return fail("That chat is closed. Ask without `conversation`.");
      }
      if (this.hub.prompting.has(found.chatId)) {
        return fail("That chat is busy with the user. Try again when it has finished.");
      }
      c = found;
    } else {
      const wanted = typeof args.agent === "string" ? args.agent.toLowerCase() : "";
      const runtime = [...this.hub.runtimes.values()].find(
        (r) =>
          r.config.id !== asker &&
          (r.config.id.toLowerCase() === wanted || r.config.name.toLowerCase() === wanted),
      );
      if (!runtime)
        return fail(`Pick one of these for \`agent\`: ${this.others(asker) || "none"}.`);
      const id = `ask-${++this.counter}`;
      c = { id, agentId: runtime.config.id, asker, from: new Set(), stopped: false };
      this.conversations.set(id, c);
    }

    c.stopped = false;
    c.last = undefined;
    c.from = new Set(askers.map((r) => r.meta.sessionId));
    c.running = this.answer(c, question, askers[0]!.meta.cwd).then((result) => {
      c.running = undefined;
      c.last = result;
      return result;
    });
    return this.wait(c);
  }

  private async collect(asker: string, args: Record<string, unknown>): Promise<ToolResult> {
    const c = this.conversationOf(asker, args.conversation);
    if (!c) return fail("There is no such conversation.");
    return c.running ? this.wait(c) : (c.last ?? fail("Nothing has been asked in it."));
  }

  /** The reply, or, when it takes too long for one call, how to come back for it. */
  private async wait(c: Conversation): Promise<ToolResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = new Promise<ToolResult>((resolve) => {
      timer = setTimeout(
        () =>
          resolve({
            ok: true,
            data: `Still working. Call get_answer with conversation "${c.id}" to keep waiting.`,
          }),
        this.options.waitMs ?? WAIT_MS,
      );
    });
    try {
      return await Promise.race([c.running!, later]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Puts the question in the other agent's chat (opening it first, if need be) and gives what it replied. */
  private async answer(c: Conversation, question: string, cwd: string): Promise<ToolResult> {
    const stopped = () => fail("The user stopped this before it was asked.");
    let record: SessionRecord | undefined;
    try {
      const first = !c.chatId;
      if (first) await this.open(c, cwd, question);
      record = this.hub.sessions.get(c.chatId!);
      if (!record) return fail("That chat is closed.");
      if (c.stopped) return stopped();
      await c.readOnly!();
      if (c.stopped) return stopped();

      const advising: NonNullable<SessionRecord["advising"]> = {};
      record.advising = advising;
      const messageId = randomUUID();
      const asker = this.hub.runtimes.get(c.asker)?.config.name ?? c.asker;
      const closed = new Promise<void>((resolve) => (c.closed = resolve));
      await Promise.race([
        this.prompting.prompt(
          c.chatId!,
          messageId,
          first ? PREAMBLE(asker) + question : question,
          [],
        ),
        closed,
      ]);
      if (this.hub.sessions.get(c.chatId!) !== record) return fail("The user closed that chat.");
      return this.reply(c, record.events, messageId, advising);
    } catch (error) {
      return fail(errorMessage(error));
    } finally {
      if (record) record.advising = undefined;
      c.closed = undefined;
    }
  }

  /** What the agent said since the question, and how its turn ended. */
  private reply(
    c: Conversation,
    events: readonly SessionEvent[],
    messageId: string,
    { plan, refused }: NonNullable<SessionRecord["advising"]>,
  ): ToolResult {
    const asked = events.findLastIndex(
      (e) => e.type === "user_prompt" && e.messageId === messageId,
    );
    const parts: string[] = [];
    let text = "";
    let error: string | undefined;
    let stopReason: string | undefined;
    const flush = () => {
      if (text.trim()) parts.push(text.trim());
      text = "";
    };
    for (const event of events.slice(asked + 1)) {
      if (event.type === "error") error = event.message;
      else if (event.type === "turn_end") stopReason = event.stopReason;
      else if (event.type === "update" && !event.subagentId) {
        const { update } = event;
        if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
          text += update.content.text;
        } else if (update.sessionUpdate === "tool_call") flush();
      }
    }
    flush();
    // Claude Code may put its answer in a plan and ask to carry it out. That is refused, and the plan is kept.
    if (plan) parts.push(plan);
    const said = parts.join("\n\n");
    const name = this.hub.runtimes.get(c.agentId)?.config.name ?? c.agentId;
    if (error) return fail(`${name} failed: ${error}${said ? `\n\nBefore that:\n${said}` : ""}`);
    // Turning the agent down (its plan, a question) can end its turn as if stopped, though nobody stopped it.
    const finished =
      stopReason === "end_turn" || (stopReason === "cancelled" && refused && !c.stopped);
    if (!said) return fail(`${name} gave no answer (${stopReason ?? "it did not finish"}).`);
    const note = finished ? "" : `\n\n(It stopped before finishing: ${stopReason}.)`;
    return {
      ok: true,
      data: `${name} replied:\n\n${said}${note}\n\n(conversation: "${c.id}". To reply to it, call ask_agent with this conversation.)`,
    };
  }

  /** Opens the chat that will answer: a chat like any other in the list, without any extra tools. */
  private async open(c: Conversation, cwd: string, question: string): Promise<void> {
    const { hub } = this;
    const runtime = hub.runtime(c.agentId);
    const conn = await this.connections.start(c.agentId);
    try {
      const response = await conn.agent.request(acp.methods.agent.session.new, {
        cwd,
        mcpServers: [],
      });
      const sessionId = response.sessionId;
      const mode = response.configOptions?.find((o) => o.category === "mode");
      const value =
        mode?.type === "select"
          ? selectValues(mode).find((v) => READ_ONLY_MODES.includes(v.value))?.value
          : undefined;
      const modeId = response.modes?.availableModes.find((m) => READ_ONLY_MODES.includes(m.id))?.id;
      if (!value && !modeId) {
        await this.blanks.discardRemote(conn, sessionId);
        throw new Error(
          `${runtime.config.name} has no read-only mode, so it cannot be asked: there is no way to stop it changing files.`,
        );
      }
      // Not through `SessionConfig`, which would remember read-only as the user's own choice of mode.
      c.readOnly = async () => {
        if (mode && value) {
          const set = await conn.agent.request(acp.methods.agent.session.setConfigOption, {
            sessionId,
            configId: mode.id,
            value,
          });
          hub.push(sessionId, {
            type: "update",
            update: {
              sessionUpdate: "config_option_update",
              configOptions: set.configOptions,
            },
          });
        } else {
          await conn.agent.request(acp.methods.agent.session.setMode, {
            sessionId,
            modeId: modeId!,
          });
          hub.push(sessionId, {
            type: "update",
            update: { sessionUpdate: "current_mode_update", currentModeId: modeId! },
          });
        }
      };
      const asker = hub.runtimes.get(c.asker)?.config.name ?? c.asker;
      const line = question.split("\n")[0]!;
      const title = `${asker} asks: ${line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH)}…` : line}`;
      await this.sessions.adopt({ sessionId, agentId: c.agentId, cwd, title }, response);
      c.chatId = sessionId;
    } catch (error) {
      this.connections.noteAuth(runtime, error);
      throw error;
    }
  }

  dispose(): void {
    void this.server?.stop();
    this.server = null;
    this.starting = null;
  }
}
