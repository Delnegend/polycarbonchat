import { randomBytes } from "node:crypto";
import * as path from "node:path";

import * as vscode from "vscode";

import { inferAgentName } from "../shared/agent-icons";
import {
  agentConfigEntry,
  agentConfigProblem,
  agentSettingsRequestSchema,
  editableAgent,
  type AgentSettings,
} from "../shared/agent-settings";
import { usesBundledAdapter } from "../shared/agents";
import type { SoundKind } from "../shared/attention";
import {
  bionicFromSettings,
  clampStem,
  clampWeight,
  weightsFromSettings,
  type BionicWeights,
} from "../shared/bionic";
import { DEFAULT_DETAIL, isDetailPreset, type DetailPreset } from "../shared/detail";
import { describeMcpSettings, mcpSettingsRequestSchema } from "../shared/mcp-servers";
import type { Alerts, Attachment, HostToWebview, WebviewToHost } from "../shared/protocol";
import { AgentManager, errorMessage } from "./agent-manager";
import { agentSettingsTarget } from "./agent-settings";
import { editMcpSettings, mcpSettingsTarget } from "./mcp-servers";
import type { AgentSetup } from "./agent-setup";
import { MessageBatcher } from "./message-batcher";
import { noticeMode } from "./notifications";
import { soundMode } from "./sounds";
import { DiffContent, FileIndex, getContext, openFile, resolveFile } from "./workspace";

type Client = {
  webview: vscode.Webview;
  surface: "sidebar" | "editor";
  ready: boolean;
  readsAgentSettings?: boolean;
  readsMcpSettings?: boolean;
  /** Everything sent to this webview goes through here, so streamed events travel in batches and in order. */
  out: MessageBatcher;
};

/** Owns the chat webviews (sidebar and editor tab) and routes their messages to the agent manager. */
/** How long to wait after a bionic reading setting changes, so its two settings are read together. */
const BIONIC_SETTLE_MS = 50;

export class ChatHost implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewType = "polycarbonchat.chat";

  private readonly clients = new Set<Client>();
  private readonly queued: Attachment[] = [];
  private view: vscode.WebviewView | undefined;
  private panel: vscode.WebviewPanel | undefined;
  private pendingSettings: Client["surface"] | undefined;
  private readonly subscription: vscode.Disposable;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly manager: AgentManager,
    private readonly files: FileIndex,
    private readonly diffs: DiffContent,
    /**
     * Keep the chat alive while it is hidden. The chat is normally thrown away when another panel is in front,
     * which saves memory but means it cannot play a sound then. Over Remote SSH and in dev containers it is the
     * one part that runs on the user's own machine, so there it is kept (see `sounds.ts`).
     */
    private readonly keepAlive = false,
    /** Finds agents installed on this computer and sets them up. Left out, nothing is offered. */
    private readonly agentSetup?: AgentSetup,
  ) {
    const forward = manager.onMessage((message) => {
      for (const client of this.clients) if (client.ready) this.post(client, message);
    });
    const settings = vscode.workspace.onDidChangeConfiguration((e) => {
      const broadcast = (message: HostToWebview) => {
        for (const client of this.clients) if (client.ready) this.post(client, message);
      };
      if (e.affectsConfiguration("polycarbonchat.verbosity")) {
        broadcast({ type: "detail", detail: this.detail() });
      }
      if (e.affectsConfiguration("polycarbonchat.browser")) {
        broadcast({ type: "browser-mcp", enabled: this.browserMcp() });
      }
      if (e.affectsConfiguration("polycarbonchat.askAgents")) {
        broadcast({ type: "ask-agents", enabled: this.askAgents() });
      }
      if (e.affectsConfiguration("polycarbonchat.agents")) {
        this.sendAgentSettings();
      }
      if (e.affectsConfiguration("polycarbonchat.mcpServers")) {
        this.sendMcpSettings();
      }
      if (
        e.affectsConfiguration("polycarbonchat.sounds") ||
        e.affectsConfiguration("polycarbonchat.notifications")
      ) {
        broadcast({ type: "alerts", alerts: this.alerts() });
      }
      if (
        e.affectsConfiguration("polycarbonchat.bionicReading") ||
        e.affectsConfiguration("polycarbonchat.bionicReadingStem") ||
        e.affectsConfiguration("polycarbonchat.bionicReadingTextWeight") ||
        e.affectsConfiguration("polycarbonchat.bionicReadingBoldWeight")
      ) {
        // Turning it on writes two settings, one after the other. Waiting a moment sends the finished result once,
        // instead of a half-written one first.
        clearTimeout(this.bionicTimer);
        this.bionicTimer = setTimeout(() => {
          broadcast({ type: "bionic", bionic: this.bionic() });
          broadcast({ type: "bionic/weights", weights: this.bionicWeights() });
        }, BIONIC_SETTLE_MS);
      }
    });
    this.subscription = vscode.Disposable.from(forward, settings);
  }

  private bionicTimer: ReturnType<typeof setTimeout> | undefined;

  /** Bionic reading, as one number: `0` when off, else the share of each word in bold (the two `bionicReading` settings). */
  private bionic(): number {
    const config = vscode.workspace.getConfiguration("polycarbonchat");
    return bionicFromSettings(config.get("bionicReading"), config.get("bionicReadingStem"));
  }

  /** The font weights of bionic reading (the `bionicReadingTextWeight` and `bionicReadingBoldWeight` settings). */
  private bionicWeights(): BionicWeights {
    const config = vscode.workspace.getConfiguration("polycarbonchat");
    return weightsFromSettings(
      config.get("bionicReadingTextWeight"),
      config.get("bionicReadingBoldWeight"),
    );
  }

  /** The agents on this computer that are not set up yet. A scan that fails offers nothing. */
  private async suggestions(includeDismissed?: true) {
    return (await this.agentSetup?.suggestions(includeDismissed).catch(() => undefined)) ?? [];
  }

  /** Tells every open chat which agents are on offer now, after the scan or the settings changed. */
  async offerAgents(): Promise<void> {
    const suggestions = await this.suggestions();
    for (const client of this.clients) {
      if (client.ready) this.post(client, { type: "agents/found", suggestions });
    }
  }

  private sendAgentSettings(to?: Client): void {
    const clients = (to ? [to] : [...this.clients]).filter(
      (client) => client.ready && client.readsAgentSettings,
    );
    if (!clients.length) return;
    const config = vscode.workspace.getConfiguration("polycarbonchat");
    const byId = new Map<string, AgentSettings["agents"][number]>();
    const problems: string[] = [];
    const raw = config.get<unknown>("agents");
    if (raw !== undefined && !Array.isArray(raw))
      problems.push("The agents setting must be a list.");
    const values: unknown[] = Array.isArray(raw) ? raw : [];
    for (const [index, value] of values.entries()) {
      const entry = agentConfigEntry(value);
      if (entry) byId.set(entry.id, editableAgent(entry));
      const problem = agentConfigProblem(value);
      if (problem) problems.push(`Agent entry ${index + 1}: ${problem}`);
    }
    const settings: AgentSettings = {
      agents: [...byId.values()],
      workspaceAgents: agentSettingsTarget(config) === vscode.ConfigurationTarget.Workspace,
      ...(problems.length ? { problems } : {}),
    };
    for (const client of clients) this.post(client, { type: "agent-settings", settings });
  }

  private sendMcpSettings(to?: Client): void {
    const clients = (to ? [to] : [...this.clients]).filter(
      (client) => client.ready && client.readsMcpSettings,
    );
    if (!clients.length) return;
    const config = vscode.workspace.getConfiguration("polycarbonchat");
    const settings = describeMcpSettings(
      config.get<unknown>("mcpServers"),
      mcpSettingsTarget(config) === vscode.ConfigurationTarget.Workspace,
    );
    for (const client of clients) this.post(client, { type: "mcp-settings", settings });
  }

  /** Whether the sound and the desktop notification are on (the `sounds` and `notifications` settings). */
  private alerts(): Alerts {
    const config = vscode.workspace.getConfiguration("polycarbonchat");
    return {
      sound: soundMode(config.get("sounds")) !== "off",
      notification: noticeMode(config.get("notifications")) !== "off",
    };
  }

  private browserMcp(): boolean {
    return vscode.workspace.getConfiguration("polycarbonchat").get("browser") === true;
  }

  private askAgents(): boolean {
    return vscode.workspace.getConfiguration("polycarbonchat").get("askAgents") === true;
  }

  /** How much of the agent's work the chat shows (the `polycarbonchat.verbosity` setting). */
  private detail(): DetailPreset {
    const value = vscode.workspace.getConfiguration("polycarbonchat").get<string>("verbosity");
    return isDetailPreset(value) ? value : DEFAULT_DETAIL;
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const attached = this.attach(view.webview, "sidebar");
    view.onDidDispose(() => {
      attached.dispose();
      if (this.view === view) this.view = undefined;
    });
  }

  openPanel(): void {
    if (this.panel) {
      this.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      "polycarbonchat.panel",
      "PolycarbonChat",
      vscode.ViewColumn.Beside,
      this.webviewOptions(),
    );
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, "media", "polycarbonchat.svg");
    this.panel = panel;
    const attached = this.attach(panel.webview, "editor");
    panel.onDidDispose(() => {
      attached.dispose();
      this.panel = undefined;
    });
  }

  /** Brings a chat into view: the editor tab if one is open, otherwise the sidebar. */
  async reveal(): Promise<void> {
    if (this.panel) this.panel.reveal(undefined, true);
    else await vscode.commands.executeCommand("polycarbonchat.chat.focus");
  }

  /** The Command Palette opens the same settings as the gear, even if VS Code has not loaded the view yet. */
  async showSettings(): Promise<void> {
    const surface = this.panel ? "editor" : "sidebar";
    this.pendingSettings = surface;
    if (this.panel) this.panel.reveal();
    else await this.reveal();
    const client = [...this.clients].find((view) => view.ready && view.surface === surface);
    if (client) this.showPendingSettings(client);
  }

  private showPendingSettings(client: Client): void {
    if (this.pendingSettings !== client.surface) return;
    this.pendingSettings = undefined;
    this.post(client, { type: "settings/show" });
  }

  /** Hands an attachment to the composer, waiting for the chat to load if it is not open yet. */
  async attachToComposer(attachment: Attachment): Promise<void> {
    await this.reveal();
    const ready = [...this.clients].filter((c) => c.ready);
    if (ready.length === 0) {
      this.queued.push(attachment);
      return;
    }
    for (const client of ready) this.post(client, { type: "composer/attach", attachment });
  }

  focusSession(sessionId: string): void {
    for (const client of this.clients) {
      if (client.ready) this.post(client, { type: "session/focus", sessionId });
    }
  }

  /** How the sidebar chat is registered: the same options as the editor tab, but VS Code wants them here. */
  registrationOptions(): { webviewOptions: { retainContextWhenHidden: boolean } } {
    return { webviewOptions: { retainContextWhenHidden: this.keepAlive } };
  }

  /** Asks every open chat to play a sound. True if at least one was open to ask. */
  playSound(kind: SoundKind): boolean {
    let asked = false;
    for (const client of this.clients) {
      if (!client.ready) continue;
      // The chat can only read what VS Code gives it an address for, and the address differs between chats.
      const file = vscode.Uri.joinPath(this.extensionUri, "media", "sounds", `${kind}.wav`);
      this.post(client, { type: "sound", kind, url: client.webview.asWebviewUri(file).toString() });
      asked = true;
    }
    return asked;
  }

  private webviewOptions(): vscode.WebviewOptions & vscode.WebviewPanelOptions {
    return {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, "dist", "webview"),
        vscode.Uri.joinPath(this.extensionUri, "media", "sounds"),
      ],
      retainContextWhenHidden: this.keepAlive,
    };
  }

  private attach(webview: vscode.Webview, surface: Client["surface"]): vscode.Disposable {
    webview.options = this.webviewOptions();
    webview.html = this.html(webview, surface);
    const client: Client = {
      webview,
      surface,
      ready: false,
      out: new MessageBatcher((message) => void webview.postMessage(message)),
    };
    this.clients.add(client);
    const listener = webview.onDidReceiveMessage((message: WebviewToHost | null | undefined) => {
      if (!message || typeof message !== "object" || typeof message.type !== "string") return;
      void this.handle(client, message).catch((error) => {
        this.post(client, {
          type: "toast",
          level: "error",
          message: errorMessage(error),
          ...("focusId" in message && message.focusId ? { focusId: message.focusId } : {}),
        });
      });
    });
    return new vscode.Disposable(() => {
      listener.dispose();
      client.out.dispose();
      this.clients.delete(client);
    });
  }

  private post(client: Client, message: HostToWebview): void {
    client.out.push(message);
  }

  private async handle(client: Client, message: WebviewToHost): Promise<void> {
    switch (message.type) {
      case "ready": {
        client.ready = true;
        this.post(client, {
          type: "init",
          ...this.manager.getInit(),
          surface: client.surface,
          detail: this.detail(),
          bionic: this.bionic(),
          bionicWeights: this.bionicWeights(),
          alerts: this.alerts(),
          browserMcp: this.browserMcp(),
          askAgents: this.askAgents(),
        });
        for (const attachment of this.queued.splice(0)) {
          this.post(client, { type: "composer/attach", attachment });
        }
        this.showPendingSettings(client);
        return;
      }
      case "agent/start":
        // A failure is already shown on the start page from the agent's status, so no popup.
        await this.manager.start(message.agentId).catch(() => undefined);
        return;
      case "agent/restart": {
        // A restart that fails is reported as an error by the catch around this (and shows on the start page).
        await this.manager.restart(message.agentId);
        // Only a restart that ends with the agent usable is a success: one that asks to sign in again is not.
        const agent = this.manager.agentStates().find((a) => a.id === message.agentId);
        if (agent?.status === "ready") {
          this.post(client, { type: "toast", level: "info", message: `${agent.name} restarted.` });
        }
        return;
      }
      case "agent/authenticate":
        await this.manager.authenticate(message.agentId, message.methodId);
        return;
      case "sessions/list":
        await this.manager.listSessions(message.agentId);
        return;
      case "session/new": {
        const sessionId = await this.manager.newSession(message.agentId);
        this.post(client, { type: "context", context: getContext() });
        this.post(client, { type: "session/focus", sessionId, focusId: message.focusId });
        return;
      }
      case "session/open": {
        await this.manager.openSession(message.agentId, message.sessionId);
        const snapshot = this.manager.snapshot(message.sessionId);
        if (!snapshot) throw new Error("This session is no longer open.");
        this.post(client, { type: "session/snapshot", ...snapshot });
        this.post(client, {
          type: "session/focus",
          sessionId: message.sessionId,
          focusId: message.focusId,
        });
        return;
      }
      case "session/close":
        await this.manager.closeSession(message.sessionId);
        return;
      case "session/fork":
        await this.manager.forkSession(message.sessionId);
        return;
      case "session/discard":
        await this.manager.discardIfEmpty(message.sessionId);
        return;
      case "session/delete":
        await this.manager.deleteSession(message.agentId, message.sessionId);
        return;
      case "session/prompt":
        await this.manager.prompt(
          message.sessionId,
          message.messageId,
          message.text,
          message.attachments,
        );
        return;
      case "session/cancel":
        await this.manager.cancel(message.sessionId, message.subagentId);
        return;
      case "task/stop":
        await this.manager.stopTask(message.sessionId, message.taskId);
        return;
      case "session/mode":
        await this.manager.setMode(message.sessionId, message.modeId);
        return;
      case "session/config":
        await this.manager.setConfig(message.sessionId, message.configId, message.value);
        return;
      case "permission/respond":
        this.manager.respondPermission(message.sessionId, message.requestId, message.optionId);
        return;
      case "elicitation/respond":
        this.manager.respondElicitation(message.sessionId, message.requestId, message.answer);
        return;
      case "elicitation/open":
        await this.manager.openElicitationUrl(message.sessionId, message.requestId);
        return;
      case "file/open": {
        // The path may be only a file name, or lack its folders: look for the file when it is not where it says.
        const matches = await resolveFile(message.path, this.files);
        let target = matches[0];
        if (matches.length > 1) {
          const root = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(matches[0]!))?.uri
            .fsPath;
          const choice = await vscode.window.showQuickPick(
            matches.map((file) => ({
              label: path.basename(file),
              description: root ? path.relative(root, file) : file,
              file,
            })),
            { placeHolder: `Several files match ${path.basename(message.path)}. Open which?` },
          );
          target = choice?.file;
          if (!target) return;
        }
        if (!target) {
          this.post(client, {
            type: "toast",
            level: "error",
            message: `Could not find ${path.basename(message.path)} in this workspace.`,
          });
          return;
        }
        await openFile(target, message.line);
        return;
      }
      case "diff/open":
        await this.diffs.open(message.path, message.oldText, message.newText);
        return;
      case "files/search": {
        const files = await this.files.search(message.query);
        // Null means a newer search replaced this one, and the chat only reads the newest answer anyway.
        if (files) this.post(client, { type: "files/results", reqId: message.reqId, files });
        return;
      }
      case "detail/set":
        await vscode.workspace
          .getConfiguration("polycarbonchat")
          .update("verbosity", message.detail, vscode.ConfigurationTarget.Global);
        return;
      case "agents/scan":
        this.post(client, {
          type: "agents/found",
          suggestions: await this.suggestions(message.includeDismissed),
          ...(message.includeDismissed ? { includeDismissed: true } : {}),
        });
        return;
      case "agents/add":
        await this.agentSetup?.add(message.ids);
        await this.offerAgents();
        return;
      case "agents/dismiss":
        await this.agentSetup?.dismiss(message.ids);
        await this.offerAgents();
        return;
      case "agent-settings/read":
        client.readsAgentSettings = true;
        this.sendAgentSettings(client);
        return;
      case "agent-settings/open-json": {
        const config = vscode.workspace.getConfiguration("polycarbonchat");
        const command =
          agentSettingsTarget(config) === vscode.ConfigurationTarget.Workspace
            ? "workbench.action.openWorkspaceSettingsFile"
            : "workbench.action.openSettingsJson";
        await vscode.commands.executeCommand(command);
        return;
      }
      case "agent-settings/change": {
        const parsed = agentSettingsRequestSchema.safeParse(message);
        if (!parsed.success) {
          const error = parsed.error.issues[0]?.message ?? "Invalid agent settings change.";
          const { requestId } = message;
          if (typeof requestId === "string" && requestId && !requestId.includes("\0")) {
            this.post(client, { type: "agent-settings/result", requestId, saved: false, error });
          } else {
            this.post(client, {
              type: "toast",
              level: "error",
              message: "Invalid agent settings request ID.",
            });
          }
          return;
        }
        const { requestId, change } = parsed.data;
        try {
          if (!client.ready || !client.readsAgentSettings)
            throw new Error("Open agent settings first.");
          let saved: boolean;
          if (change.kind === "add") {
            const added = await this.agentSetup?.add([change.id], true);
            if (!added?.length)
              throw new Error("This agent is no longer available to add. Scan again.");
            saved = true;
          } else {
            if (!this.agentSetup) throw new Error("Agent settings are unavailable.");
            saved = await this.agentSetup.edit(change, async (action) => {
              if (change.kind === "reorder") return false;
              let title: string;
              let detail: string;
              if (change.kind === "save") {
                if (!vscode.workspace.isTrusted) {
                  throw new Error("Trust this workspace before changing how an agent starts.");
                }
                const { id, name, args, env } = change.config;
                const agentName = name?.trim() || inferAgentName(id);
                title = `Save launch settings for ${agentName}?`;
                const command = change.config.command?.trim();
                const launch: string[] = [];
                if (usesBundledAdapter({ id, command, args })) {
                  launch.push(`${agentName} will use the adapter included with PolycarbonChat.`);
                  if (command)
                    launch.push("Older versions of VS Code use the command below instead.");
                }
                if (command) launch.push(`Command: ${JSON.stringify(command)}`);
                if (args?.length) {
                  launch.push(`Arguments: ${args.map((arg) => JSON.stringify(arg)).join(", ")}`);
                }
                if (Object.keys(env ?? {}).length || change.removeEnv.length) {
                  launch.push("This also changes environment variables.");
                }
                launch.push(
                  "",
                  `If ${agentName} is already running, the changes take effect when you restart it.`,
                );
                detail = launch.join("\n");
              } else {
                title = `Remove ${change.id}?`;
                detail =
                  "This will stop the agent and close its open chats here. Conversations stored by the agent are kept.";
              }
              return (
                (await vscode.window.showWarningMessage(title, { modal: true, detail }, action)) ===
                action
              );
            });
          }
          if (saved && change.kind !== "reorder") void this.offerAgents();
          this.post(client, { type: "agent-settings/result", requestId, saved });
        } catch (error) {
          this.post(client, {
            type: "agent-settings/result",
            requestId,
            saved: false,
            error: errorMessage(error),
          });
        }
        return;
      }
      case "mcp-settings/read":
        client.readsMcpSettings = true;
        this.sendMcpSettings(client);
        return;
      case "mcp-settings/open-json": {
        const workspace =
          mcpSettingsTarget(vscode.workspace.getConfiguration("polycarbonchat")) ===
          vscode.ConfigurationTarget.Workspace;
        await vscode.commands.executeCommand(
          workspace
            ? "workbench.action.openWorkspaceSettingsFile"
            : "workbench.action.openSettingsJson",
        );
        return;
      }
      case "mcp-settings/change": {
        const parsed = mcpSettingsRequestSchema.safeParse(message);
        if (!parsed.success) {
          const error = parsed.error.issues[0]?.message ?? "Invalid MCP settings change.";
          const { requestId } = message;
          if (typeof requestId === "string" && requestId && !requestId.includes("\0")) {
            this.post(client, { type: "mcp-settings/result", requestId, saved: false, error });
          } else {
            this.post(client, {
              type: "toast",
              level: "error",
              message: "Invalid MCP settings request ID.",
            });
          }
          return;
        }
        const { requestId, change } = parsed.data;
        try {
          if (!client.ready || !client.readsMcpSettings)
            throw new Error("Open MCP settings first.");
          const saved = await editMcpSettings(change, async (action) => {
            let title: string;
            let detail: string;
            if (change.kind === "save") {
              if (!vscode.workspace.isTrusted) {
                throw new Error("Trust this workspace before changing MCP servers.");
              }
              const { config } = change;
              title = `Save MCP server ${config.name}?`;
              const lines =
                config.type === "stdio"
                  ? [
                      "Agents will run this program on this computer when a chat opens.",
                      `Command: ${JSON.stringify(config.command.trim())}`,
                      ...(config.args.length
                        ? [`Arguments: ${config.args.map((arg) => JSON.stringify(arg)).join(", ")}`]
                        : []),
                    ]
                  : [
                      "Agents will connect to this address when a chat opens.",
                      `Address: ${config.url.trim()}`,
                    ];
              if (Object.keys(config.variables).length || change.removeVariables.length) {
                lines.push(
                  config.type === "stdio"
                    ? "This also changes environment variables."
                    : "This also changes request headers.",
                );
              }
              lines.push("", "Chats that are already open keep the servers they started with.");
              detail = lines.join("\n");
            } else {
              title = `Remove MCP server ${change.name}?`;
              detail = "New chats will no longer get it. Chats that are already open keep it.";
            }
            return (
              (await vscode.window.showWarningMessage(title, { modal: true, detail }, action)) ===
              action
            );
          });
          this.post(client, { type: "mcp-settings/result", requestId, saved });
        } catch (error) {
          this.post(client, {
            type: "mcp-settings/result",
            requestId,
            saved: false,
            error: errorMessage(error),
          });
        }
        return;
      }
      case "browser-mcp/set":
        await vscode.workspace
          .getConfiguration("polycarbonchat")
          .update("browser", message.enabled, vscode.ConfigurationTarget.Global);
        return;
      case "ask-agents/set":
        await vscode.workspace
          .getConfiguration("polycarbonchat")
          .update("askAgents", message.enabled, vscode.ConfigurationTarget.Global);
        return;
      case "alerts/set": {
        const config = vscode.workspace.getConfiguration("polycarbonchat");
        const target = vscode.ConfigurationTarget.Global;
        const now = this.alerts();
        // Switching one on from off goes back to its usual choice. One that is already on is left as the user set
        // it (always, or only in the background), which is only something the settings page can tell apart.
        const { sound, notification } = message.alerts;
        if (sound !== undefined && sound !== now.sound) {
          await config.update("sounds", sound ? "always" : "off", target);
        }
        if (notification !== undefined && notification !== now.notification) {
          await config.update("notifications", notification ? "unfocused" : "off", target);
        }
        return;
      }
      case "bionic/set": {
        const config = vscode.workspace.getConfiguration("polycarbonchat");
        // Switching it off leaves the share as it was, so switching it on again comes back to the same place.
        if (message.bionic > 0) {
          await config.update(
            "bionicReadingStem",
            clampStem(message.bionic),
            vscode.ConfigurationTarget.Global,
          );
        }
        await config.update("bionicReading", message.bionic > 0, vscode.ConfigurationTarget.Global);
        return;
      }
      case "bionic/weights/set": {
        const config = vscode.workspace.getConfiguration("polycarbonchat");
        const target = vscode.ConfigurationTarget.Global;
        await config.update(
          "bionicReadingTextWeight",
          clampWeight(message.weights.text, 200),
          target,
        );
        await config.update(
          "bionicReadingBoldWeight",
          clampWeight(message.weights.bold, 500),
          target,
        );
        return;
      }
      case "efforts/discover":
        // Runs in the background; the answer arrives as "efforts" messages.
        void this.manager.discoverEfforts(message.agentId);
        return;
      case "session/model":
        await this.manager.setModel(
          message.sessionId,
          message.configId,
          message.value,
          message.effort,
        );
        return;
      case "prefs/favorite":
        this.manager.setFavorite(
          message.agentId,
          message.configId,
          message.value,
          message.favorite,
        );
        return;
      case "session/rewind":
        await this.manager.rewindSession(message.sessionId, message.cursorId, message.userIndex);
        return;
      case "session/edit-fork": {
        const sessionId = await this.manager.editFork(
          message.sessionId,
          message.fromEnd,
          message.text,
        );
        // Every view still follows the fork, but only its origin may put the edit in the composer.
        for (const view of this.clients) {
          if (!view.ready) continue;
          this.post(view, {
            type: "session/focus",
            sessionId,
            ...(view === client && message.focusId ? { focusId: message.focusId } : {}),
          });
        }
        return;
      }
      case "marks/pin":
        this.manager.pinChat(message.agentId, message.sessionId, message.pinned);
        return;
      case "marks/rename":
        this.manager.renameChat(message.agentId, message.sessionId, message.name);
        return;
      case "editor/open":
        this.openPanel();
        return;
    }
  }

  private html(webview: vscode.Webview, surface: Client["surface"]): string {
    const nonce = randomBytes(16).toString("base64");
    const dist = vscode.Uri.joinPath(this.extensionUri, "dist", "webview");
    const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, "main.js"));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(dist, "style.css"));
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data: https:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource}`,
      // The chat plays the sounds itself when it is the part that runs on the user's machine.
      `media-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}' ${webview.cspSource}`,
    ].join("; ");
    return `<!doctype html>
<html lang="en" data-surface="${surface}">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="stylesheet" href="${style.toString()}" />
    <title>PolycarbonChat</title>
  </head>
  <body>
    <div id="root"></div>
    <script nonce="${nonce}" type="module" src="${script.toString()}"></script>
  </body>
</html>`;
  }

  dispose(): void {
    clearTimeout(this.bionicTimer);
    this.subscription.dispose();
    this.panel?.dispose();
  }
}
