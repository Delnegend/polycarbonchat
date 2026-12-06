import { pathToFileURL } from "node:url";

import * as acp from "@agentclientprotocol/sdk";
import * as vscode from "vscode";

import { DEFAULT_AGENTS, resolveAgent, type ResolvedAgent } from "../shared/agents";
import type {
  AgentConfig,
  AgentState,
  Attachment,
  EditorContext,
  HostToWebview,
  ModelEfforts,
  Prefs,
  SessionEvent,
  SessionEventBody,
  SessionMeta,
} from "../shared/protocol";
import { resolveAgentIcon } from "../shared/agent-icons";
import { effortInfoOf, modelOptionOf, selectValues } from "../shared/efforts";
import { prefKey } from "../shared/protocol";
import { appendEvent } from "../shared/session";
import { AgentConnection, AgentStartError, type ClientHandlers } from "./agent-connection";
import { attentionSound, type SoundKind } from "../shared/attention";
import { harnessFor } from "./harnesses";
import { TerminalManager } from "./terminals";
import { getContext, readTextFile, writeTextFile } from "./workspace";

const AUTH_REQUIRED = -32000;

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

type Runtime = {
  config: ResolvedAgent;
  state: AgentState;
  conn: AgentConnection | null;
  starting: Promise<AgentConnection> | null;
};

type SessionRecord = {
  meta: SessionMeta;
  /** True while this window created the chat and nothing has been sent in it. Only such chats may be discarded. */
  fresh: boolean;
  events: SessionEvent[];
  pending: Map<string, (response: acp.RequestPermissionResponse) => void>;
};

const cancelled: acp.RequestPermissionResponse = { outcome: { outcome: "cancelled" } };

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error && "message" in error) return String(error.message);
  return String(error);
}

export class AgentManager implements vscode.Disposable {
  private readonly runtimes = new Map<string, Runtime>();
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly remote = new Map<string, SessionMeta[]>();
  private readonly discovering = new Set<string>();
  /** The empty chat held ready for each agent: it answers the sign-in check, and the next new chat takes it over. */
  private readonly warm = new Map<string, { cwd: string; response: acp.NewSessionResponse }>();
  /** Chats being opened for an agent, one at a time, so two callers never open two. */
  private readonly opening = new Map<string, Promise<unknown>>();
  /** For a chat being loaded: how many messages and tool calls the agent has replayed so far. */
  private readonly replaying = new Map<string, number>();
  private readonly emitter = new vscode.EventEmitter<HostToWebview>();
  private readonly terminals: TerminalManager;
  private readonly disposables: vscode.Disposable[] = [];
  private permissionCounter = 0;
  /** Subagent session id -> the chat it belongs to. Their traffic arrives under their own ids. */
  private readonly children = new Map<string, string>();

  readonly onMessage = this.emitter.event;
  /** Called when the agent needs the user, so the chat can be brought into view. */
  onAttention: (() => void) | undefined;
  /** Called at the moments a user is probably waiting for: a turn is over, an answer is needed, something broke. */
  onSound: ((kind: SoundKind) => void) | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.terminals = new TerminalManager(
      () => getContext().cwd,
      (sessionId, terminal, append) => this.push(sessionId, { type: "terminal", terminal, append }),
    );
    this.syncAgents();
    this.disposables.push(
      this.emitter,
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("polycarbonchat")) {
          this.syncAgents();
          this.emitter.fire({
            type: "agents",
            agents: this.agentStates(),
            defaultAgentId: this.defaultAgentId(),
          });
        }
      }),
    );
  }

  // ---- agents -----------------------------------------------------------

  /** The agents from the settings (or the defaults), with the name and icon filled in where left out. */
  private configuredAgents(): ResolvedAgent[] {
    const configured = vscode.workspace
      .getConfiguration("polycarbonchat")
      .get<AgentConfig[]>("agents");
    const valid = (configured ?? []).filter((a) => a?.id && a.command);
    return (valid.length > 0 ? valid : DEFAULT_AGENTS).map(resolveAgent);
  }

  private syncAgents(): void {
    const configs = this.configuredAgents();
    const ids = new Set(configs.map((c) => c.id));
    for (const [id, runtime] of this.runtimes) {
      if (!ids.has(id)) {
        runtime.conn?.dispose();
        this.runtimes.delete(id);
      }
    }
    for (const config of configs) {
      const icon = resolveAgentIcon(config.icon);
      if (icon.kind === "none" && icon.unrecognised) {
        this.log.warn(
          `Agent "${config.id}": icon "${icon.unrecognised}" is not a built-in icon or an https:// or data:image/ link, so its name is shown instead.`,
        );
      }
      const existing = this.runtimes.get(config.id);
      if (existing) {
        existing.config = config;
        existing.state = { ...existing.state, name: config.name, icon: config.icon };
      } else {
        this.runtimes.set(config.id, {
          config,
          state: { id: config.id, name: config.name, icon: config.icon, status: "idle" },
          conn: null,
          starting: null,
        });
      }
    }
  }

  agentStates(): AgentState[] {
    return [...this.runtimes.values()].map((r) => r.state);
  }

  defaultAgentId(): string | null {
    const wanted =
      vscode.workspace.getConfiguration("polycarbonchat").get<string>("defaultAgent") ||
      this.context.globalState.get<string>("lastAgent");
    if (wanted && this.runtimes.has(wanted)) return wanted;
    return this.runtimes.keys().next().value ?? null;
  }

  setDefaultAgent(agentId: string): void {
    void this.context.globalState.update("lastAgent", agentId);
  }

  private runtime(agentId: string): Runtime {
    const runtime = this.runtimes.get(agentId);
    if (!runtime)
      throw new Error(`Unknown agent "${agentId}". Check the polycarbonchat.agents setting.`);
    return runtime;
  }

  private setState(runtime: Runtime, patch: Partial<AgentState>): void {
    runtime.state = { ...runtime.state, ...patch };
    this.emitter.fire({ type: "agent", agent: runtime.state });
  }

  getInit(): {
    agents: AgentState[];
    sessions: SessionMeta[];
    defaultAgentId: string | null;
    context: EditorContext;
    prefs: Prefs;
    efforts: Record<string, ModelEfforts>;
  } {
    return {
      prefs: this.prefs(),
      efforts: this.cachedEfforts(),
      agents: this.agentStates(),
      sessions: [...this.sessions.values()].map((s) => s.meta),
      defaultAgentId: this.defaultAgentId(),
      context: getContext(),
    };
  }

  // ---- preferences ------------------------------------------------------

  private prefs(): Prefs {
    const stored = this.context.globalState.get<Partial<Prefs>>("prefs");
    return { favorites: stored?.favorites ?? {}, defaults: stored?.defaults ?? {} };
  }

  private savePrefs(prefs: Prefs): void {
    void this.context.globalState.update("prefs", prefs);
    this.emitter.fire({ type: "prefs", prefs });
  }

  setFavorite(agentId: string, configId: string, value: string, favorite: boolean): void {
    const prefs = this.prefs();
    const key = prefKey(agentId, configId);
    const rest = (prefs.favorites[key] ?? []).filter((v) => v !== value);
    this.savePrefs({
      ...prefs,
      favorites: { ...prefs.favorites, [key]: favorite ? [...rest, value] : rest },
    });
  }

  /** What the agent settled on is what the next chat starts with. */
  private rememberChoice(
    agentId: string,
    options: acp.SessionConfigOption[],
    configId: string,
  ): void {
    const option = options.find((o) => o.id === configId);
    if (!option) return;
    const prefs = this.prefs();
    this.savePrefs({
      ...prefs,
      defaults: { ...prefs.defaults, [prefKey(agentId, configId)]: option.currentValue },
    });
  }

  /** Starts a new chat on the model, mode and so on the user last chose, when the agent still offers them. */
  private async applyDefaults(
    sessionId: string,
    agentId: string,
    initial: acp.SessionConfigOption[] | null | undefined,
  ): Promise<void> {
    const { defaults } = this.prefs();
    let options = initial ?? [];
    // Two passes: changing the model can add or change other settings (such as the reasoning level).
    for (let pass = 0; pass < 2; pass++) {
      for (const id of options.map((o) => o.id)) {
        const option = options.find((o) => o.id === id);
        const wanted = option && defaults[prefKey(agentId, id)];
        if (!option || wanted === undefined || wanted === option.currentValue) continue;
        const offered =
          option.type === "boolean"
            ? typeof wanted === "boolean"
            : typeof wanted === "string" && selectValues(option).some((c) => c.value === wanted);
        if (!offered) continue;
        try {
          options = await this.setConfig(sessionId, id, wanted);
        } catch (error) {
          this.log.warn(`Could not restore ${id}=${String(wanted)}: ${errorMessage(error)}`);
        }
      }
    }
  }

  private handlersFor(runtime: Runtime): ClientHandlers {
    return {
      onUpdate: (sessionId, update) => {
        const replayed = this.replaying.get(sessionId);
        if (replayed !== undefined && REPLAYED_CONTENT.has(update.sessionUpdate)) {
          this.replaying.set(sessionId, replayed + 1);
        }
        // A subagent is announced on its parent, which may itself be a subagent.
        if (update.sessionUpdate === "subagent_update") {
          const chat = this.chatOf(sessionId);
          if (chat) this.children.set(update.sessionId, chat);
        }
        this.push(sessionId, { type: "update", update });
        if (update.sessionUpdate === "session_info_update") {
          const record = this.sessions.get(sessionId);
          if (record && update.title !== undefined) {
            record.meta = {
              ...record.meta,
              title: update.title,
              updatedAt: update.updatedAt ?? record.meta.updatedAt,
            };
            this.emitter.fire({ type: "session/meta", meta: record.meta });
          }
        }
      },
      requestPermission: (request, signal) => this.requestPermission(request, signal),
      readTextFile,
      writeTextFile,
      createTerminal: async (request) => this.terminals.create(request),
      terminalOutput: async (request) => this.terminals.output(request.terminalId),
      releaseTerminal: async (request) => this.terminals.release(request.terminalId),
      waitForTerminalExit: (request) => this.terminals.waitForExit(request.terminalId),
      killTerminal: async (request) => this.terminals.kill(request.terminalId),
      onExit: (reason) => {
        runtime.conn = null;
        this.warm.delete(runtime.config.id);
        this.setState(runtime, { status: "error", error: reason });
        for (const [id, record] of this.sessions) {
          if (record.meta.agentId !== runtime.config.id) continue;
          this.resolveAllPermissions(id);
          this.push(id, { type: "error", message: reason });
        }
      },
      log: (line) => this.log.info(`[${runtime.config.id}] ${line}`),
    };
  }

  async start(agentId: string): Promise<AgentConnection> {
    const runtime = this.runtime(agentId);
    if (runtime.conn) return runtime.conn;
    runtime.starting ??= this.startRuntime(runtime).finally(() => {
      runtime.starting = null;
    });
    return runtime.starting;
  }

  private async startRuntime(runtime: Runtime): Promise<AgentConnection> {
    this.setState(runtime, { status: "starting", error: undefined });
    try {
      const version = String(this.context.extension.packageJSON.version ?? "0.0.0");
      const conn = await AgentConnection.start(
        runtime.config,
        getContext().cwd,
        this.handlersFor(runtime),
        version,
      );
      runtime.conn = conn;
      this.setState(runtime, {
        info: conn.init.agentInfo,
        capabilities: conn.capabilities,
        authMethods: conn.init.authMethods,
      });
      // "Ready" should mean usable, so find out now whether the agent is signed in.
      const signedIn = await this.checkSignedIn(runtime, conn);
      this.setState(runtime, { status: signedIn ? "ready" : "auth_required", error: undefined });
      return conn;
    } catch (error) {
      const message = errorMessage(error);
      this.log.error(`Could not start ${runtime.config.id}: ${message}`);
      this.setState(runtime, { status: "error", error: message });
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
      await this.ensureBlank(conn, runtime.config.id, getContext().cwd);
      return true;
    } catch (error) {
      if (error instanceof acp.RequestError && error.code === AUTH_REQUIRED) return false;
      // Some other failure says nothing about sign-in; let the first real chat report it.
      this.log.warn(`Sign-in check for ${runtime.config.id} failed: ${errorMessage(error)}`);
      return true;
    }
  }

  /**
   * Lets go of an empty chat. An agent that can delete chats gets it deleted. One that cannot has written it to
   * its history already and would keep it for good, so it is not abandoned: it stays remembered as the agent's
   * empty chat (`blanks`) and is taken up again the next time one is needed. Closing it only frees the agent's
   * memory; it can be reopened.
   */
  private async discardRemote(conn: AgentConnection, sessionId: string): Promise<void> {
    const caps = conn.capabilities.sessionCapabilities;
    try {
      if (caps?.delete) {
        await conn.agent.request(acp.methods.agent.session.delete, { sessionId });
        this.forgetBlank(sessionId);
      } else if (caps?.close) {
        await conn.agent.request(acp.methods.agent.session.close, { sessionId });
      }
    } catch (error) {
      this.log.warn(`Could not discard chat ${sessionId}: ${errorMessage(error)}`);
    }
  }

  // ---- the empty chat kept for each agent -------------------------------

  private blankKey(agentId: string, cwd: string, purpose = "chat"): string {
    return `${agentId}\0${cwd}\0${purpose}`;
  }

  private blanks(): Record<string, string> {
    return this.context.globalState.get<Record<string, string>>(BLANKS_KEY) ?? {};
  }

  private rememberBlank(key: string, sessionId: string): void {
    void this.context.globalState.update(BLANKS_KEY, { ...this.blanks(), [key]: sessionId });
  }

  /** Forgets an empty chat, because it was deleted or has been used. */
  private forgetBlank(sessionId: string): void {
    const kept = Object.entries(this.blanks());
    const left = kept.filter(([, id]) => id !== sessionId);
    if (left.length !== kept.length) {
      void this.context.globalState.update(BLANKS_KEY, Object.fromEntries(left));
    }
  }

  private isBlank(sessionId: string): boolean {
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
      let cursor: string | null | undefined;
      for (let page = 0; page < 5; page++) {
        const response = await conn.agent.request(acp.methods.agent.session.list, { cwd, cursor });
        const found = response.sessions.find((s) => s.sessionId === sessionId);
        if (found) return Boolean(found.title?.trim());
        cursor = response.nextCursor;
        if (!cursor) break;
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
  ): Promise<{ response: acp.NewSessionResponse; used: boolean } | null> {
    const params = { sessionId, cwd, mcpServers: [] };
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
      this.log.info(`The empty chat ${sessionId} could not be reopened: ${errorMessage(error)}`);
    }
    return null;
  }

  /** An empty chat for this purpose: the one kept from before if it can be reopened, otherwise a new one. */
  private async openBlank(
    conn: AgentConnection,
    agentId: string,
    cwd: string,
    purpose: string,
  ): Promise<acp.NewSessionResponse> {
    const key = this.blankKey(agentId, cwd, purpose);
    const kept = this.blanks()[key];
    if (kept) {
      const reopened = await this.reopen(conn, kept, cwd);
      if (reopened && !reopened.used) return reopened.response;
      // Written in since, or gone: it is a real chat now (or nothing), so it is no longer ours to reuse.
      this.forgetBlank(kept);
    }
    const created = await conn.agent.request(acp.methods.agent.session.new, {
      cwd,
      mcpServers: [],
    });
    this.rememberBlank(key, created.sessionId);
    return created;
  }

  /**
   * The empty chat held ready for an agent. Whoever needs one gets this one, so the agent is never asked to
   * start a second chat while an unused one exists. Calls for the same agent are made one after another.
   */
  private ensureBlank(
    conn: AgentConnection,
    agentId: string,
    cwd: string,
  ): Promise<{ cwd: string; response: acp.NewSessionResponse }> {
    const run = (this.opening.get(agentId) ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        const held = this.warm.get(agentId);
        if (held?.cwd === cwd) return held;
        if (held) {
          // Held for another folder: let it go, and it will be found again when that folder is used.
          this.warm.delete(agentId);
          void this.discardRemote(conn, held.response.sessionId);
        }
        const entry = { cwd, response: await this.openBlank(conn, agentId, cwd, "chat") };
        this.warm.set(agentId, entry);
        return entry;
      });
    this.opening.set(agentId, run);
    return run;
  }

  async restart(agentId: string): Promise<void> {
    const runtime = this.runtime(agentId);
    this.warm.delete(agentId);
    runtime.conn?.dispose();
    runtime.conn = null;
    this.setState(runtime, { status: "idle", error: undefined });
    await this.start(agentId);
  }

  private noteAuth(runtime: Runtime, error: unknown): void {
    if (error instanceof acp.RequestError && error.code === AUTH_REQUIRED) {
      this.setState(runtime, { status: "auth_required", error: undefined });
    }
  }

  async authenticate(agentId: string, methodId: string): Promise<void> {
    const runtime = this.runtime(agentId);
    const conn = await this.start(agentId);
    const method = runtime.state.authMethods?.find((m) => m.id === methodId);
    if (method && "type" in method && method.type === "terminal") {
      // The user finishes signing in inside the terminal; "Check again" on the start page re-checks.
      const terminal = vscode.window.createTerminal({
        name: `${runtime.config.name} login`,
        shellPath: runtime.config.command,
        shellArgs: [...(runtime.config.args ?? []), ...(method.args ?? [])],
        env: { ...runtime.config.env, ...method.env },
      });
      terminal.show();
      return;
    }
    await conn.agent.request(acp.methods.agent.authenticate, { methodId });
    const signedIn = await this.checkSignedIn(runtime, conn);
    this.setState(runtime, { status: signedIn ? "ready" : "auth_required" });
    if (!signedIn) throw new Error("Sign-in did not complete. Try again.");
  }

  // ---- sessions ---------------------------------------------------------

  /** The chat a session id belongs to: itself, or the chat a subagent was started from. */
  private chatOf(sessionId: string): string | undefined {
    return this.sessions.has(sessionId) ? sessionId : this.children.get(sessionId);
  }

  private dropChildren(chatId: string): void {
    for (const [child, chat] of this.children) if (chat === chatId) this.children.delete(child);
  }

  /** Records an event in the chat it belongs to. Subagent updates are tagged so the chat keeps them apart. */
  private push(sessionId: string, body: SessionEventBody): void {
    const chatId = this.chatOf(sessionId);
    const record = chatId ? this.sessions.get(chatId) : undefined;
    if (!chatId || !record) return;
    const tagged =
      body.type === "update" && sessionId !== chatId ? { ...body, subagentId: sessionId } : body;
    const event = { ...tagged, at: Date.now() } as SessionEvent;
    appendEvent(record.events, event);
    this.emitter.fire({ type: "session/events", sessionId: chatId, events: [event] });
    // An unused chat has nobody waiting on it.
    const sound = record.fresh ? null : attentionSound(body);
    if (sound) this.onSound?.(sound);
  }

  snapshot(sessionId: string): { meta: SessionMeta; events: SessionEvent[] } | null {
    const record = this.sessions.get(sessionId);
    return record ? { meta: record.meta, events: record.events } : null;
  }

  private register(meta: SessionMeta): SessionRecord {
    const record: SessionRecord = { meta, fresh: false, events: [], pending: new Map() };
    this.sessions.set(meta.sessionId, record);
    this.emitter.fire({ type: "session/snapshot", meta, events: [] });
    return record;
  }

  async newSession(agentId: string): Promise<string> {
    const runtime = this.runtime(agentId);
    const conn = await this.start(agentId);
    const cwd = getContext().cwd;
    try {
      // A new chat that is already open and still empty is the new chat. There is no point in a second one.
      for (const [id, open] of this.sessions) {
        if (open.fresh && open.meta.agentId === agentId && open.meta.cwd === cwd) return id;
      }
      const { response } = await this.ensureBlank(conn, agentId, cwd);
      this.warm.delete(agentId);
      const record = this.register({ sessionId: response.sessionId, agentId, cwd, live: true });
      record.fresh = true;
      this.push(response.sessionId, {
        type: "ready",
        modes: response.modes,
        configOptions: response.configOptions,
      });
      this.setDefaultAgent(agentId);
      await this.applyDefaults(response.sessionId, agentId, response.configOptions);
      return response.sessionId;
    } catch (error) {
      this.noteAuth(runtime, error);
      throw error;
    }
  }

  async openSession(agentId: string, sessionId: string): Promise<void> {
    if (this.sessions.has(sessionId)) return;
    const runtime = this.runtime(agentId);
    const conn = await this.start(agentId);
    const known = this.remote.get(agentId)?.find((s) => s.sessionId === sessionId);
    const cwd = known?.cwd ?? getContext().cwd;
    this.register({ ...known, sessionId, agentId, cwd, live: true });
    const params = { sessionId, cwd, mcpServers: [] };
    try {
      let response: acp.LoadSessionResponse | acp.ResumeSessionResponse | undefined;
      if (conn.capabilities.loadSession) {
        response = (await conn.agent.request(acp.methods.agent.session.load, params)) ?? undefined;
      } else if (conn.capabilities.sessionCapabilities?.resume) {
        response = await conn.agent.request(acp.methods.agent.session.resume, params);
      } else {
        throw new Error(`${runtime.config.name} cannot reopen earlier sessions.`);
      }
      this.push(sessionId, {
        type: "ready",
        modes: response?.modes,
        configOptions: response?.configOptions,
      });
    } catch (error) {
      this.sessions.delete(sessionId);
      this.dropChildren(sessionId);
      this.emitter.fire({ type: "session/removed", sessionId });
      this.noteAuth(runtime, error);
      throw error;
    }
  }

  /**
   * Lists what an agent remembers. This never starts an agent or raises an error: history is
   * a convenience, so an agent that is off or not signed in simply has nothing to show.
   */
  async listSessions(agentId: string): Promise<void> {
    const runtime = this.runtime(agentId);
    const conn = runtime.conn;
    const none = () => this.emitter.fire({ type: "sessions", agentId, sessions: [] });
    if (!conn?.capabilities.sessionCapabilities?.list) return none();
    let all: SessionMeta[] = [];
    try {
      let cursor: string | null | undefined;
      for (let page = 0; page < 5; page++) {
        const response = await conn.agent.request(acp.methods.agent.session.list, {
          cwd: getContext().cwd,
          cursor,
        });
        for (const s of response.sessions) {
          // The empty chat PolycarbonChat keeps ready is not history: nothing was ever said in it.
          if (this.isBlank(s.sessionId)) continue;
          all.push({
            sessionId: s.sessionId,
            agentId,
            cwd: s.cwd,
            title: s.title,
            updatedAt: s.updatedAt,
            live: this.sessions.has(s.sessionId),
          });
        }
        cursor = response.nextCursor;
        if (!cursor) break;
      }
    } catch (error) {
      this.noteAuth(runtime, error);
      this.log.warn(`Could not list sessions for ${agentId}: ${errorMessage(error)}`);
      return none();
    }
    // Some agents list chats nobody wrote in, and have no way to delete them; see `harnesses`.
    const identity = { config: runtime.config, info: conn.init.agentInfo };
    all = (await harnessFor(identity)?.filterHistory?.(all, identity)) ?? all;
    all.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
    this.remote.set(agentId, all);
    this.emitter.fire({ type: "sessions", agentId, sessions: all });
  }

  async closeSession(sessionId: string): Promise<void> {
    const record = this.sessions.get(sessionId);
    if (!record) return;
    this.resolveAllPermissions(sessionId);
    const conn = this.runtimes.get(record.meta.agentId)?.conn;
    if (conn?.capabilities.sessionCapabilities?.close) {
      await conn.agent
        .request(acp.methods.agent.session.close, { sessionId })
        .catch(() => undefined);
    }
    this.sessions.delete(sessionId);
    this.dropChildren(sessionId);
    this.emitter.fire({ type: "session/removed", sessionId });
  }

  /** Drops a chat that was opened for the start screen and never used, so empty chats do not pile up. */
  async discardIfEmpty(sessionId: string): Promise<void> {
    const record = this.sessions.get(sessionId);
    if (!record?.fresh || record.pending.size > 0) return;
    const conn = this.runtimes.get(record.meta.agentId)?.conn;
    this.sessions.delete(sessionId);
    this.dropChildren(sessionId);
    this.emitter.fire({ type: "session/removed", sessionId });
    if (conn) await this.discardRemote(conn, sessionId);
  }

  async deleteSession(agentId: string, sessionId: string): Promise<void> {
    const conn = this.runtimes.get(agentId)?.conn;
    if (conn?.capabilities.sessionCapabilities?.delete) {
      await conn.agent.request(acp.methods.agent.session.delete, { sessionId });
    }
    await this.closeSession(sessionId);
    this.remote.set(
      agentId,
      (this.remote.get(agentId) ?? []).filter((s) => s.sessionId !== sessionId),
    );
    this.emitter.fire({ type: "sessions", agentId, sessions: this.remote.get(agentId) ?? [] });
  }

  // ---- prompting --------------------------------------------------------

  private buildPrompt(
    conn: AgentConnection,
    text: string,
    attachments: Attachment[],
  ): acp.ContentBlock[] {
    const caps = conn.capabilities.promptCapabilities;
    let body = text;
    const extra: acp.ContentBlock[] = [];
    for (const attachment of attachments) {
      const uri = (path: string) => pathToFileURL(path).href;
      if (attachment.type === "file") {
        extra.push({ type: "resource_link", uri: uri(attachment.path), name: attachment.name });
      } else if (attachment.type === "selection") {
        if (caps?.embeddedContext) {
          extra.push({
            type: "resource",
            resource: {
              uri: `${uri(attachment.path)}#L${attachment.startLine}-${attachment.endLine}`,
              mimeType: "text/plain",
              text: attachment.text,
            },
          });
        } else {
          body += `\n\n\`${attachment.path}:${attachment.startLine}-${attachment.endLine}\`\n\`\`\`\n${attachment.text}\n\`\`\``;
        }
      } else if (caps?.image) {
        extra.push({ type: "image", data: attachment.data, mimeType: attachment.mimeType });
      }
    }
    return [{ type: "text", text: body }, ...extra];
  }

  async prompt(
    sessionId: string,
    messageId: string,
    text: string,
    attachments: Attachment[],
  ): Promise<void> {
    const record = this.sessions.get(sessionId);
    if (!record) throw new Error("This session is no longer open.");
    const conn = this.runtimes.get(record.meta.agentId)?.conn;
    if (!conn) {
      this.push(sessionId, {
        type: "error",
        message: "The agent is not running. Restart it and try again.",
      });
      return;
    }
    record.fresh = false;
    // It is a real chat now, and stays in the history for good.
    this.forgetBlank(sessionId);
    this.push(sessionId, { type: "user_prompt", messageId, text, attachments });
    try {
      const response = await conn.agent.request(acp.methods.agent.session.prompt, {
        sessionId,
        prompt: this.buildPrompt(conn, text, attachments),
      });
      this.push(sessionId, { type: "turn_end", stopReason: response.stopReason });
    } catch (error) {
      this.noteAuth(this.runtime(record.meta.agentId), error);
      this.push(sessionId, { type: "error", message: errorMessage(error) });
    }
  }

  /** Stops the chat's current turn, or with a subagent id, only that subagent's work. */
  async cancel(sessionId: string, subagentId?: string): Promise<void> {
    const record = this.sessions.get(sessionId);
    if (!record) return;
    if (!subagentId) this.resolveAllPermissions(sessionId);
    else if (this.children.get(subagentId) !== sessionId) return;
    const conn = this.runtimes.get(record.meta.agentId)?.conn;
    await conn?.agent.notify(acp.methods.agent.session.cancel, {
      sessionId: subagentId ?? sessionId,
    });
  }

  async setMode(sessionId: string, modeId: string): Promise<void> {
    const conn = this.connFor(sessionId);
    await conn.agent.request(acp.methods.agent.session.setMode, { sessionId, modeId });
    this.push(sessionId, {
      type: "update",
      update: { sessionUpdate: "current_mode_update", currentModeId: modeId },
    });
  }

  async setConfig(
    sessionId: string,
    configId: string,
    value: string | boolean,
  ): Promise<acp.SessionConfigOption[]> {
    const conn = this.connFor(sessionId);
    const response = await conn.agent.request(
      acp.methods.agent.session.setConfigOption,
      typeof value === "boolean"
        ? { sessionId, configId, type: "boolean", value }
        : { sessionId, configId, value },
    );
    this.push(sessionId, {
      type: "update",
      update: { sessionUpdate: "config_option_update", configOptions: response.configOptions },
    });
    const record = this.sessions.get(sessionId);
    if (record) this.rememberChoice(record.meta.agentId, response.configOptions, configId);
    return response.configOptions;
  }

  /** Changes the model and, once the agent has settled on it, the reasoning level it offers. */
  async setModel(
    sessionId: string,
    configId: string,
    value: string,
    effort?: { configId: string; value: string },
  ): Promise<void> {
    const options = await this.setConfig(sessionId, configId, value);
    if (!effort) return;
    const target = options.find((o) => o.id === effort.configId && o.type === "select");
    const offered =
      target?.type === "select" && selectValues(target).some((c) => c.value === effort.value);
    if (offered) await this.setConfig(sessionId, effort.configId, effort.value);
  }

  // ---- reasoning levels per model ---------------------------------------

  private effortCache(): Record<string, { models: string; efforts: ModelEfforts }> {
    return this.context.globalState.get("efforts") ?? {};
  }

  cachedEfforts(): Record<string, ModelEfforts> {
    return Object.fromEntries(
      Object.entries(this.effortCache()).map(([agentId, entry]) => [agentId, entry.efforts]),
    );
  }

  /**
   * Agents only reveal a model's reasoning levels once it is selected. To let the picker show them for every
   * model, switch a chat through the models once and remember what each offered. Nothing is sent to a model.
   * The models on offer are read from the empty chat that is held ready anyway. Trying each one changes a
   * chat's model, so that is done in a chat of its own, which is kept (or deleted, if the agent can) and not
   * opened again until the agent's models change.
   */
  async discoverEfforts(agentId: string): Promise<void> {
    if (this.discovering.has(agentId)) return;
    const conn = this.runtimes.get(agentId)?.conn;
    if (!conn) return;
    this.discovering.add(agentId);
    let probeId: string | undefined;
    try {
      const cwd = getContext().cwd;
      const { response: ready } = await this.ensureBlank(conn, agentId, cwd);
      const model = modelOptionOf(ready.configOptions ?? []);
      if (!model) return;
      const values = selectValues(model).map((c) => c.value);
      const signature = values.join("|");
      const cached = this.effortCache()[agentId];
      if (cached?.models === signature) {
        this.emitter.fire({ type: "efforts", agentId, efforts: cached.efforts, done: true });
        return;
      }
      const probe = await this.openBlank(conn, agentId, cwd, "probe");
      probeId = probe.sessionId;
      const efforts: ModelEfforts = {};
      let failures = 0;
      for (const [index, value] of values.entries()) {
        try {
          const response = await conn.agent.request(acp.methods.agent.session.setConfigOption, {
            sessionId: probe.sessionId,
            configId: model.id,
            value,
          });
          efforts[value] = effortInfoOf(response.configOptions);
          failures = 0;
        } catch (error) {
          this.log.warn(`Could not read reasoning levels for ${value}: ${errorMessage(error)}`);
          if (++failures >= 3) break;
        }
        if (index % 8 === 7) {
          this.emitter.fire({ type: "efforts", agentId, efforts: { ...efforts }, done: false });
        }
      }
      if (failures < 3) {
        void this.context.globalState.update("efforts", {
          ...this.effortCache(),
          [agentId]: { models: signature, efforts },
        });
      }
      this.emitter.fire({ type: "efforts", agentId, efforts, done: true });
    } catch (error) {
      this.log.warn(`Could not read reasoning levels for ${agentId}: ${errorMessage(error)}`);
      this.emitter.fire({ type: "efforts", agentId, efforts: {}, done: true });
    } finally {
      if (probeId) await this.discardRemote(conn, probeId);
      this.discovering.delete(agentId);
    }
  }

  private connFor(sessionId: string): AgentConnection {
    const record = this.sessions.get(sessionId);
    const conn = record ? this.runtimes.get(record.meta.agentId)?.conn : null;
    if (!conn) throw new Error("The agent is not running.");
    return conn;
  }

  // ---- permissions ------------------------------------------------------

  private requestPermission(
    request: acp.RequestPermissionRequest,
    signal: AbortSignal,
  ): Promise<acp.RequestPermissionResponse> {
    const chatId = this.chatOf(request.sessionId);
    const record = chatId ? this.sessions.get(chatId) : undefined;
    if (!record) return Promise.resolve(cancelled);
    const requestId = `perm-${++this.permissionCounter}`;
    return new Promise((resolve) => {
      const finish = (response: acp.RequestPermissionResponse) => {
        if (!record.pending.delete(requestId)) return;
        this.push(request.sessionId, { type: "permission_resolved", requestId });
        resolve(response);
      };
      record.pending.set(requestId, finish);
      signal.addEventListener("abort", () => finish(cancelled), { once: true });
      this.push(request.sessionId, {
        type: "permission_request",
        requestId,
        toolCall: request.toolCall,
        options: request.options,
      });
      this.onAttention?.();
    });
  }

  respondPermission(sessionId: string, requestId: string, optionId: string | null): void {
    const finish = this.sessions.get(sessionId)?.pending.get(requestId);
    finish?.(optionId ? { outcome: { outcome: "selected", optionId } } : cancelled);
  }

  private resolveAllPermissions(sessionId: string): void {
    const record = this.sessions.get(sessionId);
    if (!record) return;
    for (const finish of record.pending.values()) finish(cancelled);
  }

  /**
   * Tidies up before VS Code closes: chats opened only for the start screen, and the session used to check
   * sign-in, were never used, so they should not stay behind in the agent's history. Gives up after a moment.
   */
  async shutdown(): Promise<void> {
    const jobs: Promise<void>[] = [];
    for (const [agentId, warm] of this.warm) {
      const conn = this.runtimes.get(agentId)?.conn;
      if (conn) jobs.push(this.discardRemote(conn, warm.response.sessionId));
    }
    this.warm.clear();
    for (const [id, record] of this.sessions) {
      const conn = this.runtimes.get(record.meta.agentId)?.conn;
      if (conn && record.fresh && record.pending.size === 0)
        jobs.push(this.discardRemote(conn, id));
    }
    await Promise.race([
      Promise.allSettled(jobs),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
  }

  dispose(): void {
    for (const id of this.sessions.keys()) this.resolveAllPermissions(id);
    for (const runtime of this.runtimes.values()) runtime.conn?.dispose();
    this.terminals.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
