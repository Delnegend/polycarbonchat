import type * as acp from "@agentclientprotocol/sdk/unstable";
import * as vscode from "vscode";

import type { Notice, SoundKind } from "../../shared/attention";
import type { Marks } from "../../shared/marks";
import type { ElicitationAnswer } from "../../shared/elicitation";
import type {
  AgentState,
  Attachment,
  EditorContext,
  HostToWebview,
  ModelEfforts,
  Prefs,
  SessionEvent,
  SessionMeta,
} from "../../shared/protocol";
import type { AgentConnection } from "../agent-connection";
import { BrowserBridge } from "../browser/bridge";
import { getContext } from "../workspace";
import { AgentRegistry } from "./agents";
import { Asks } from "./asks";
import { BlankChats } from "./blank-chats";
import { Connections } from "./connections";
import { Editing } from "./editing";
import { Efforts } from "./efforts";
import { Hub } from "./hub";
import { ChatMarks } from "./marks";
import { Elicitations } from "./elicitations";
import { Permissions } from "./permissions";
import { Questions } from "./questions";
import { Recaps } from "./recaps";
import { Preferences } from "./preferences";
import { Prompting } from "./prompting";
import { SessionConfig } from "./session-config";
import { Sessions } from "./sessions";

export { errorMessage } from "./errors";

/**
 * Everything the extension does with agents, behind one door: which agents there are and whether each is running,
 * the chats and their history, sending messages, permission questions, and the model and mode settings.
 *
 * This class only hands each call to the part that does the work (`Connections`, `Sessions`, `Prompting`, and so
 * on, each in its own file here) and wires them together. Nothing outside this folder needs more than this.
 */
export class AgentManager implements vscode.Disposable {
  private readonly hub: Hub;
  private readonly agents: AgentRegistry;
  private readonly prefs: Preferences;
  private readonly marks: ChatMarks;
  private readonly permissions: Permissions;
  private readonly elicitations: Elicitations;
  private readonly questions: Questions;
  private readonly connections: Connections;
  private readonly config: SessionConfig;
  private readonly sessions: Sessions;
  private readonly prompting: Prompting;
  private readonly efforts: Efforts;
  private readonly editing: Editing;
  private readonly blanks: BlankChats;
  private readonly asks: Asks;
  private readonly disposables: vscode.Disposable[] = [];

  readonly onMessage: vscode.Event<HostToWebview>;

  constructor(
    context: vscode.ExtensionContext,
    log: vscode.LogOutputChannel,
    /** How long an agent's question waits before it is told to come back. For tests. */
    options: { askWaitMs?: number } = {},
  ) {
    this.hub = new Hub(context, log);
    this.onMessage = this.hub.onMessage;
    // Reads the setting each time it is asked, so turning it on or off applies to the next chat without a restart.
    this.hub.browser = new BrowserBridge({
      enabled: () => vscode.workspace.getConfiguration("polycarbonchat").get("browser") === true,
      version: String(context.extension.packageJSON.version ?? "0.0.0"),
      log: (line) => log.info(line),
    });
    this.blanks = new BlankChats(this.hub);
    this.permissions = new Permissions(this.hub);
    this.elicitations = new Elicitations(this.hub, (url) =>
      vscode.env.openExternal(vscode.Uri.parse(url)),
    );
    this.questions = new Questions(this.hub, this.permissions, this.elicitations);
    this.prefs = new Preferences(this.hub);
    this.marks = new ChatMarks(this.hub);
    this.agents = new AgentRegistry(this.hub);
    this.connections = new Connections(
      this.hub,
      this.blanks,
      this.permissions,
      this.elicitations,
      this.questions,
    );
    this.config = new SessionConfig(this.hub, this.prefs);
    // One of them serves both, so that what it says in the log is said once.
    const recaps = new Recaps(this.hub);
    this.sessions = new Sessions(
      this.hub,
      this.connections,
      this.blanks,
      this.questions,
      this.config,
      recaps,
    );
    this.prompting = new Prompting(this.hub, this.connections, this.blanks, this.questions, recaps);
    this.efforts = new Efforts(this.hub, this.blanks);
    this.editing = new Editing(this.hub, this.sessions);
    this.asks = new Asks(this.hub, this.connections, this.blanks, this.sessions, this.prompting, {
      enabled: () => vscode.workspace.getConfiguration("polycarbonchat").get("askAgents") === true,
      version: String(context.extension.packageJSON.version ?? "0.0.0"),
      waitMs: options.askWaitMs,
    });
    this.hub.asks = this.asks;

    this.agents.sync();
    this.disposables.push(
      this.hub,
      this.hub.browser,
      this.asks,
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!e.affectsConfiguration("polycarbonchat.agents")) return;
        const previousDefault = this.agents.defaultAgentId();
        for (const runtime of this.agents.sync()) {
          this.connections.stop(runtime);
          this.sessions.forgetAgent(runtime.config.id);
        }
        const defaultAgentId = this.agents.defaultAgentId();
        this.hub.fire({
          type: "agents",
          agents: this.agents.states(),
          defaultAgentId,
          ...(defaultAgentId && previousDefault !== defaultAgentId ? { selectDefault: true } : {}),
        });
      }),
    );
  }

  /** Called when the agent needs the user, so the chat can be brought into view. */
  get onAttention(): (() => void) | undefined {
    return this.hub.onAttention;
  }
  set onAttention(handler: (() => void) | undefined) {
    this.hub.onAttention = handler;
  }

  /** Called at the moments a user is probably waiting for: a turn is over, an answer is needed, something broke. */
  get onSound(): ((kind: SoundKind) => void) | undefined {
    return this.hub.onSound;
  }
  set onSound(handler: ((kind: SoundKind) => void) | undefined) {
    this.hub.onSound = handler;
  }

  get onNotice(): ((notice: Notice) => void) | undefined {
    return this.hub.onNotice;
  }

  set onNotice(handler: ((notice: Notice) => void) | undefined) {
    this.hub.onNotice = handler;
  }

  // ---- agents -----------------------------------------------------------

  agentStates(): AgentState[] {
    return this.agents.states();
  }

  defaultAgentId(): string | null {
    return this.agents.defaultAgentId();
  }

  /** What a chat view needs to know when it opens. */
  getInit(): {
    agents: AgentState[];
    sessions: SessionMeta[];
    defaultAgentId: string | null;
    context: EditorContext;
    prefs: Prefs;
    efforts: Record<string, ModelEfforts>;
    marks: Marks;
  } {
    return {
      prefs: this.prefs.get(),
      marks: this.marks.get(),
      efforts: this.efforts.cached(),
      agents: this.agents.states(),
      sessions: [...this.hub.sessions.values()].map((s) => s.meta),
      defaultAgentId: this.agents.defaultAgentId(),
      context: getContext(),
    };
  }

  start(agentId: string): Promise<AgentConnection> {
    return this.connections.start(agentId);
  }

  restart(agentId: string): Promise<void> {
    this.sessions.forgetFreshChats(agentId);
    return this.connections.restart(agentId);
  }

  authenticate(agentId: string, methodId: string): Promise<void> {
    return this.connections.authenticate(agentId, methodId);
  }

  // ---- preferences ------------------------------------------------------

  setFavorite(agentId: string, configId: string, value: string, favorite: boolean): void {
    this.prefs.setFavorite(agentId, configId, value, favorite);
  }

  pinChat(agentId: string, sessionId: string, pinned: boolean): void {
    this.marks.setPinned(agentId, sessionId, pinned);
  }

  renameChat(agentId: string, sessionId: string, name: string | null): void {
    this.marks.rename(agentId, sessionId, name);
  }

  // ---- sessions ---------------------------------------------------------

  snapshot(sessionId: string): { meta: SessionMeta; events: SessionEvent[] } | null {
    return this.sessions.snapshot(sessionId);
  }

  newSession(agentId: string): Promise<string> {
    return this.sessions.newSession(agentId);
  }

  /** Starts a new chat that is a copy of this one, and brings it into view. */
  forkSession(sessionId: string): Promise<string> {
    return this.sessions.fork(sessionId);
  }

  openSession(agentId: string, sessionId: string): Promise<void> {
    return this.sessions.openSession(agentId, sessionId);
  }

  listSessions(agentId: string): Promise<void> {
    return this.sessions.listSessions(agentId);
  }

  closeSession(sessionId: string): Promise<void> {
    return this.sessions.closeSession(sessionId);
  }

  discardIfEmpty(sessionId: string): Promise<void> {
    return this.sessions.discardIfEmpty(sessionId);
  }

  /** Forget the owner's marks only once the agent has deleted the chat. */
  async deleteSession(agentId: string, sessionId: string): Promise<void> {
    await this.sessions.deleteSession(agentId, sessionId);
    this.marks.forget(agentId, sessionId);
  }

  // ---- editing ----------------------------------------------------------

  rewindSession(sessionId: string, cursorId: string, userIndex: number): Promise<void> {
    return this.editing.rewind(sessionId, cursorId, userIndex);
  }

  /** Opens a new chat as it was before a message of the user. */
  editFork(sessionId: string, fromEnd: number, text: string): Promise<string> {
    return this.editing.forkBefore(sessionId, fromEnd, text);
  }

  // ---- prompting --------------------------------------------------------

  prompt(
    sessionId: string,
    messageId: string,
    text: string,
    attachments: Attachment[],
  ): Promise<void> {
    return this.prompting.prompt(sessionId, messageId, text, attachments);
  }

  /** Stops the chat's current turn, or with a subagent id, only that subagent's work. */
  cancel(sessionId: string, subagentId?: string): Promise<void> {
    // Told before the agent is, which may not end its turn while its question is still being answered.
    if (!subagentId) this.asks.release(sessionId);
    return this.prompting.cancel(sessionId, subagentId);
  }

  stopTask(sessionId: string, taskId: string): Promise<void> {
    return this.prompting.stopTask(sessionId, taskId);
  }

  // ---- a chat's mode, model and settings --------------------------------

  setMode(sessionId: string, modeId: string): Promise<void> {
    return this.config.setMode(sessionId, modeId);
  }

  setConfig(
    sessionId: string,
    configId: string,
    value: string | boolean,
  ): Promise<acp.SessionConfigOption[]> {
    return this.config.setConfig(sessionId, configId, value);
  }

  setModel(
    sessionId: string,
    configId: string,
    value: string,
    effort?: { configId: string; value: string },
  ): Promise<void> {
    return this.config.setModel(sessionId, configId, value, effort);
  }

  // ---- reasoning levels per model ---------------------------------------

  cachedEfforts(): Record<string, ModelEfforts> {
    return this.efforts.cached();
  }

  discoverEfforts(agentId: string): Promise<void> {
    return this.efforts.discover(agentId);
  }

  // ---- questions the agent waits on ---------------------------------------

  respondPermission(sessionId: string, requestId: string, optionId: string | null): void {
    this.permissions.respond(sessionId, requestId, optionId);
  }

  respondElicitation(sessionId: string, requestId: string, answer: ElicitationAnswer): void {
    this.elicitations.respond(sessionId, requestId, answer);
  }

  openElicitationUrl(sessionId: string, requestId: string): Promise<void> {
    return this.elicitations.open(sessionId, requestId);
  }

  // ---- ending -----------------------------------------------------------

  /**
   * Tidies up before VS Code closes: chats opened only for the start screen, and the session used to check
   * sign-in, were never used, so they should not stay behind in the agent's history. Gives up after a moment.
   */
  async shutdown(): Promise<void> {
    const jobs = [...this.blanks.discardWarm(), ...this.sessions.discardUnused()];
    await Promise.race([
      Promise.allSettled(jobs),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
  }

  dispose(): void {
    this.questions.resolveEverywhere();
    this.connections.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
