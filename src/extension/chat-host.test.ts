import { setImmediate } from "node:timers/promises";

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview, SessionEvent, SessionMeta, WebviewToHost } from "../shared/protocol";
import { AgentSetup } from "./agent-setup";

/** The user's settings, and who wants to hear when one changes. */
const config = vi.hoisted(() => ({
  values: {} as Record<string, unknown>,
  workspace: {} as Record<string, unknown>,
  writes: [] as [string, unknown][],
  targets: [] as (number | undefined)[],
  changed: [] as ((e: { affectsConfiguration: (key: string) => boolean }) => void)[],
  trusted: true,
  confirm:
    vi.fn<
      (
        title: string,
        options: { modal: boolean; detail: string },
        action: string,
      ) => Promise<string | undefined>
    >(),
  reveal: vi.fn<(command: string) => Promise<void>>(),
}));

vi.mock("vscode", () => {
  class Emitter<T> {
    private listeners = new Set<(value: T) => void>();
    event = (listener: (value: T) => void) => {
      this.listeners.add(listener);
      return { dispose: () => this.listeners.delete(listener) };
    };
    fire(value: T) {
      for (const l of this.listeners) l(value);
    }
  }
  return {
    EventEmitter: Emitter,
    Disposable: class {
      constructor(private readonly onDispose: () => void) {}
      dispose() {
        this.onDispose();
      }
      static from(...items: { dispose(): void }[]) {
        return { dispose: () => items.forEach((i) => i.dispose()) };
      }
    },
    Uri: {
      joinPath: (_base: unknown, ...parts: string[]) => ({ toString: () => parts.join("/") }),
    },
    workspace: {
      onDidChangeConfiguration: (
        listener: (e: { affectsConfiguration: (key: string) => boolean }) => void,
      ) => {
        config.changed.push(listener);
        return { dispose() {} };
      },
      getConfiguration: () => ({
        get: (key: string) => config.workspace[key] ?? config.values[key],
        inspect: (key: string) => ({ workspaceValue: config.workspace[key] }),
        update: (key: string, value: unknown, target?: number) => {
          config.writes.push([key, value]);
          config.targets.push(target);
          const layer = target === 2 ? config.workspace : config.values;
          layer[key] = value;
          for (const listener of config.changed) {
            listener({ affectsConfiguration: (setting) => setting === `polycarbonchat.${key}` });
          }
          return Promise.resolve();
        },
      }),
      get isTrusted() {
        return config.trusted;
      },
      workspaceFolders: [{ uri: { fsPath: "/w" } }],
      name: "w",
    },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
    window: {
      activeTextEditor: undefined,
      tabGroups: { all: [] },
      showWarningMessage: config.confirm,
    },
    commands: { executeCommand: config.reveal },
  };
});

const { ChatHost } = await import("./chat-host");
const { EventEmitter } = await import("vscode");
const { readAgentConfigs, writeAgentConfigs } = await import("./agent-settings");

type Listener = (message: unknown) => void;

/** What the fake manager says each agent is doing, and which it was asked to restart. */
let agentStates: { id: string; name: string; status: string }[] = [];
const restarted: string[] = [];
/** The names and pins the chat asked the manager to keep. */
const marked: unknown[][] = [];

function connect(host: InstanceType<typeof ChatHost>) {
  const posted: HostToWebview[] = [];
  let listener: Listener | undefined;
  const webview = {
    options: {},
    html: "",
    cspSource: "csp",
    asWebviewUri: (uri: unknown) => uri,
    postMessage: (message: HostToWebview) => {
      posted.push(message);
      return Promise.resolve(true);
    },
    onDidReceiveMessage: (l: Listener) => {
      listener = l;
      return { dispose() {} };
    },
  };
  host.resolveWebviewView({ webview, onDidDispose: () => ({ dispose() {} }) } as never);
  const open = () => listener!({ type: "ready" });
  const receive = (message: WebviewToHost) => listener!(message);
  return { posted, webview, open, receive, receiveRaw: (message: unknown) => listener!(message) };
}

function setup(keepAlive = false, agentSetup?: unknown) {
  const emitter = new EventEmitter<HostToWebview>();
  const manager = {
    onMessage: emitter.event,
    getInit: () => ({
      agents: [],
      sessions: [],
      defaultAgentId: null,
      context: { workspaceName: null, folders: [], cwd: "/w" },
      prefs: { favorites: {}, defaults: {} },
      efforts: {},
    }),
    snapshot: vi.fn<() => { meta: SessionMeta; events: SessionEvent[] } | null>(() => null),
    newSession: vi.fn(async () => "new"),
    openSession: vi.fn(async () => {}),
    editFork: vi.fn(async () => "edited"),
    restart: async (id: string) => {
      restarted.push(id);
    },
    agentStates: () => agentStates,
    pinChat: (...args: unknown[]) => void marked.push(["pin", ...args]),
    renameChat: (...args: unknown[]) => void marked.push(["rename", ...args]),
  };
  const host = new ChatHost(
    {} as never,
    manager as never,
    {} as never,
    {} as never,
    keepAlive,
    agentSetup as never,
  );
  const send = (sessionId: string, ...at: number[]) =>
    emitter.fire({
      type: "session/events",
      sessionId,
      events: at.map((n): SessionEvent => ({ type: "error", message: `e${n}`, at: n })),
    });
  return { host, send, emitter, manager, ...connect(host) };
}

const kinds = (posted: HostToWebview[]) =>
  posted.map((m) => (m.type === "session/events" ? m.events.map((e) => e.at).join() : m.type));

describe("ChatHost message flow", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends nothing until the chat says it is ready", () => {
    const { posted, send } = setup();
    send("a", 1);
    vi.advanceTimersByTime(100);
    expect(posted).toEqual([]);
  });

  it("sends a fast stream in a few batches, in order, after the start-up message", () => {
    const { posted, open, send } = setup();
    open();
    for (let i = 1; i <= 300; i++) send("a", i);
    vi.advanceTimersByTime(100);
    expect(posted[0]?.type).toBe("init");
    const events = posted.flatMap((m) =>
      m.type === "session/events" ? m.events.map((e) => e.at) : [],
    );
    expect(events).toEqual(Array.from({ length: 300 }, (_, i) => i + 1));
    // The init, the first event, and the rest: not one message per event.
    expect(posted.length).toBeLessThanOrEqual(4);
  });

  it("never lets a later message overtake events still waiting", () => {
    const { posted, host, open, send } = setup();
    open();
    vi.advanceTimersByTime(100);
    posted.length = 0;
    send("a", 1);
    send("a", 2);
    send("a", 3);
    // The chat is told to show another session right after those events.
    host.focusSession("a");
    vi.advanceTimersByTime(100);
    expect(kinds(posted)).toEqual(["1", "2,3", "session/focus"]);
  });

  it("stops sending to a webview that was closed", () => {
    const { posted, open, send, host } = setup();
    open();
    vi.advanceTimersByTime(100);
    host.dispose();
    posted.length = 0;
    send("a", 1);
    send("a", 2);
    vi.advanceTimersByTime(100);
    expect(posted).toEqual([]);
  });
});

describe("ChatHost session focus", () => {
  const focus = (posted: HostToWebview[]) => posted.filter((m) => m.type === "session/focus");

  it("finishes opening in the requesting view but brings an edit-fork into both views", async () => {
    const origin = setup();
    const peer = connect(origin.host);
    origin.open();
    peer.open();
    origin.receive({ type: "session/new", agentId: "agent", focusId: "new-request" });
    await vi.waitFor(() =>
      expect(focus(origin.posted)).toEqual([
        { type: "session/focus", sessionId: "new", focusId: "new-request" },
      ]),
    );
    expect(focus(peer.posted)).toEqual([]);

    const meta = { agentId: "agent", sessionId: "history", cwd: "/w", live: true };
    const snapshot = { meta, events: [{ type: "ready", at: 1 } satisfies SessionEvent] };
    origin.manager.openSession.mockReturnValueOnce(setImmediate());
    origin.manager.snapshot.mockReturnValueOnce(snapshot);
    origin.receive({
      type: "session/open",
      agentId: "agent",
      sessionId: "history",
      focusId: "open-request",
    });
    origin.emitter.fire({ type: "session/snapshot", meta, events: [] });
    await Promise.resolve();
    expect(focus(origin.posted)).toHaveLength(1);
    expect(peer.posted.at(-1)).toEqual({ type: "session/snapshot", meta, events: [] });
    await vi.waitFor(() =>
      expect(origin.posted.slice(-2)).toEqual([
        { type: "session/snapshot", ...snapshot },
        { type: "session/focus", sessionId: "history", focusId: "open-request" },
      ]),
    );
    expect(focus(peer.posted)).toEqual([]);

    origin.receive({
      type: "session/edit-fork",
      sessionId: "history",
      fromEnd: 0,
      text: "hi",
      focusId: "edit-request",
    });
    await vi.waitFor(() =>
      expect(focus(origin.posted).at(-1)).toEqual({
        type: "session/focus",
        sessionId: "edited",
        focusId: "edit-request",
      }),
    );
    expect(focus(peer.posted)).toEqual([{ type: "session/focus", sessionId: "edited" }]);
  });

  it("reports a failed request only to the view waiting for it", async () => {
    const origin = setup();
    const peer = connect(origin.host);
    origin.open();
    peer.open();
    origin.manager.openSession.mockRejectedValueOnce(new Error("Not found"));
    origin.receive({ type: "session/open", agentId: "agent", sessionId: "gone", focusId: "open" });
    await vi.waitFor(() =>
      expect(origin.posted.at(-1)).toEqual({
        type: "toast",
        level: "error",
        message: "Not found",
        focusId: "open",
      }),
    );
    expect(peer.posted.at(-1)?.type).toBe("init");
  });
});

describe("ChatHost and sounds", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("asks every open chat to play a sound, and says whether there was one to ask", () => {
    const { host, posted, open } = setup();
    expect(host.playSound("done")).toBe(false); // no chat is open yet
    open();
    vi.advanceTimersByTime(100);
    posted.length = 0;
    expect(host.playSound("input")).toBe(true);
    vi.advanceTimersByTime(100);
    // It also says where the file is, as an address the chat is allowed to read.
    expect(posted).toEqual([{ type: "sound", kind: "input", url: "media/sounds/input.wav" }]);
  });

  it("lets the chat read the sound files, as well as its own", () => {
    const { webview } = setup();
    const roots = (webview.options as { localResourceRoots: { toString(): string }[] })
      .localResourceRoots;
    expect(roots.map(String)).toEqual(["dist/webview", "media/sounds"]);
  });

  it("keeps the chat alive while hidden only when told to", () => {
    expect(setup(false).host.registrationOptions()).toEqual({
      webviewOptions: { retainContextWhenHidden: false },
    });
    const kept = setup(true);
    expect(kept.host.registrationOptions()).toEqual({
      webviewOptions: { retainContextWhenHidden: true },
    });
    // The editor tab is made with the same option.
    expect(
      (kept.webview.options as { retainContextWhenHidden?: boolean }).retainContextWhenHidden,
    ).toBe(true);
  });

  it("lets the chat play audio from its own files and nothing else", () => {
    const { webview } = setup();
    const policy = /Content-Security-Policy" content="([^"]*)"/.exec(webview.html)?.[1] ?? "";
    expect(policy).toContain("default-src 'none'");
    expect(policy).toMatch(/media-src csp(;|$)/);
    expect(policy).not.toMatch(/media-src[^;]*(\*|https?:|data:)/);
  });
});

describe("ChatHost and the sound and notification switches", () => {
  beforeEach(() => {
    config.values = {};
    config.writes = [];
    config.changed = [];
  });

  const init = (posted: HostToWebview[]) => posted.find((m) => m.type === "init");

  it("tells the chat which are on: both by default, and off only when the setting says off", () => {
    const first = setup();
    first.open();
    expect(init(first.posted)).toMatchObject({ alerts: { sound: true, notification: true } });

    config.values = { sounds: "unfocused", notifications: "off" };
    const second = setup();
    second.open();
    expect(init(second.posted)).toMatchObject({ alerts: { sound: true, notification: false } });

    config.values = { sounds: "off", notifications: "always" };
    const third = setup();
    third.open();
    expect(init(third.posted)).toMatchObject({ alerts: { sound: false, notification: true } });
  });

  it("switches one off by writing 'off', and leaves the other setting alone", async () => {
    const { receive } = setup();
    receive({ type: "alerts/set", alerts: { sound: false } });
    await vi.waitFor(() => expect(config.writes).toEqual([["sounds", "off"]]));
    receive({ type: "alerts/set", alerts: { notification: false } });
    await vi.waitFor(() =>
      expect(config.writes).toEqual([
        ["sounds", "off"],
        ["notifications", "off"],
      ]),
    );
  });

  it("switches one back on to its usual choice: sounds always, notifications only in the background", async () => {
    config.values = { sounds: "off", notifications: "off" };
    const { receive } = setup();
    receive({ type: "alerts/set", alerts: { sound: true, notification: true } });
    await vi.waitFor(() =>
      expect(config.writes).toEqual([
        ["sounds", "always"],
        ["notifications", "unfocused"],
      ]),
    );
  });

  it("does not overwrite a choice the user made when the switch is already on", async () => {
    config.values = { sounds: "unfocused", notifications: "always" };
    const { receive } = setup();
    receive({ type: "alerts/set", alerts: { sound: true, notification: true } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(config.writes).toEqual([]);
  });

  it("tells every open chat when either setting changes, including from the settings page", () => {
    const { posted, open } = setup();
    open();
    posted.length = 0;
    config.values = { sounds: "off" };
    for (const listener of config.changed) {
      listener({ affectsConfiguration: (key) => key === "polycarbonchat.sounds" });
    }
    expect(posted).toContainEqual({ type: "alerts", alerts: { sound: false, notification: true } });

    posted.length = 0;
    for (const listener of config.changed) {
      listener({ affectsConfiguration: (key) => key === "polycarbonchat.verbosity" });
    }
    expect(posted.some((m) => m.type === "alerts")).toBe(false);
  });
});

describe("ChatHost and the Browser MCP switch", () => {
  it("uses the saved setting, writes changes from the sheet, and updates other open views", async () => {
    config.values = { browser: true };
    config.writes = [];
    config.changed = [];
    const first = setup();
    const second = connect(first.host);
    first.open();
    second.open();
    expect(second.posted.find((m) => m.type === "init")).toMatchObject({ browserMcp: true });

    first.receive({ type: "browser-mcp/set", enabled: false });
    await vi.waitFor(() => expect(config.writes).toEqual([["browser", false]]));
    for (const listener of config.changed) {
      listener({ affectsConfiguration: (key) => key === "polycarbonchat.browser" });
    }
    expect(second.posted).toContainEqual({ type: "browser-mcp", enabled: false });
  });
});

describe("ChatHost and agent settings", () => {
  const codev = { id: "codev", name: "CoDev Code", command: "codev", args: ["acp"] };
  const agent = { id: "custom", command: "custom", env: { TOKEN: "stored-secret" } };
  const settings = (posted: HostToWebview[]) =>
    posted.findLast((m) => m.type === "agent-settings")?.settings;
  const result = (posted: HostToWebview[]) =>
    posted.findLast((m) => m.type === "agent-settings/result");

  beforeEach(() => {
    config.values = {};
    config.workspace = {};
    config.writes = [];
    config.targets = [];
    config.changed = [];
    config.trusted = true;
    config.confirm.mockReset();
    config.reveal.mockReset().mockResolvedValue(undefined);
    agentStates = [];
  });
  afterEach(() => {
    config.workspace = {};
  });

  function configuredHost() {
    return setup(
      false,
      new AgentSetup({
        read: readAgentConfigs,
        write: writeAgentConfigs,
        dismissed: { read: () => ["codev"], write: () => {} },
        find: async () => new Map([["codev", { path: "/usr/local/bin/codev", onPath: true }]]),
      }),
    );
  }

  it("opens settings when a view is ready, including when the command was used before it loaded", async () => {
    const { host, posted, open } = setup();
    await host.showSettings();
    expect(config.reveal).toHaveBeenCalledWith("polycarbonchat.chat.focus");
    expect(posted).toEqual([]);
    open();
    expect(kinds(posted)).toEqual(["init", "settings/show"]);
    await host.showSettings();
    expect(kinds(posted)).toEqual(["init", "settings/show", "settings/show"]);
  });

  it("rejects malformed settings requests before making any changes", () => {
    const { open, receive, receiveRaw, posted } = configuredHost();
    open();
    receive({ type: "agent-settings/read" });
    for (const change of [undefined, null, { kind: "reorder", ids: [7] }, { kind: "add" }]) {
      receiveRaw({ type: "agent-settings/change", requestId: "bad", change });
      expect(result(posted)).toMatchObject({
        requestId: "bad",
        saved: false,
        error: expect.any(String),
      });
    }
    receiveRaw({
      type: "agent-settings/change",
      requestId: 7,
      change: { kind: "add", id: "codev" },
    });
    expect(posted.at(-1)).toEqual({
      type: "toast",
      level: "error",
      message: "Invalid agent settings request ID.",
    });
    expect(config.writes).toEqual([]);
    expect(config.confirm).not.toHaveBeenCalled();
  });

  it("shows settings problems and preserves unrelated malformed entries when adding an agent", async () => {
    const malformed = { id: "broken", command: 7, env: { TOKEN: "keep-secret" } };
    config.workspace.agents = [malformed, null, agent];
    const { open, receive, posted } = configuredHost();
    open();
    receive({ type: "agent-settings/read" });
    const before = settings(posted);
    expect(before).toMatchObject({
      agents: [{ id: "broken", envNames: ["TOKEN"] }, { id: "custom" }],
      problems: ["Agent entry 1: Enter a valid command.", "Agent entry 2: Enter an agent ID."],
    });
    expect(JSON.stringify(before)).not.toContain("keep-secret");
    receive({ type: "agent-settings/open-json" });
    expect(config.reveal).toHaveBeenCalledWith("workbench.action.openWorkspaceSettingsFile");

    receive({
      type: "agent-settings/change",
      requestId: "add",
      change: { kind: "add", id: "codev" },
    });
    await vi.waitFor(() => expect(result(posted)).toMatchObject({ requestId: "add", saved: true }));
    expect(config.workspace.agents).toEqual([malformed, null, agent, codev]);

    config.confirm.mockImplementation(async (_title, _options, action) => action);
    receive({
      type: "agent-settings/change",
      requestId: "repair",
      change: {
        kind: "save",
        original: before?.agents[0],
        config: { id: "broken", command: "fixed" },
        removeEnv: [],
      },
    });
    await vi.waitFor(() =>
      expect(result(posted)).toMatchObject({ requestId: "repair", saved: true }),
    );
    expect(config.workspace.agents).toEqual([
      { ...malformed, command: "fixed" },
      null,
      agent,
      codev,
    ]);
    expect(settings(posted)?.problems).toEqual(["Agent entry 2: Enter an agent ID."]);
  });

  it("reports a non-list setting and leaves it intact when a save is attempted", async () => {
    config.values.agents = { id: "custom", command: "custom" };
    const { open, receive, posted } = configuredHost();
    open();
    receive({ type: "agent-settings/read" });
    expect(settings(posted)).toMatchObject({
      agents: [],
      problems: ["The agents setting must be a list."],
    });
    receive({ type: "agent-settings/open-json" });
    expect(config.reveal).toHaveBeenCalledWith("workbench.action.openSettingsJson");

    receive({
      type: "agent-settings/change",
      requestId: "add",
      change: { kind: "add", id: "codev" },
    });
    await vi.waitFor(() =>
      expect(result(posted)).toMatchObject({
        requestId: "add",
        saved: false,
        error: "Fix the agents list in settings JSON before saving.",
      }),
    );
    expect(config.writes).toEqual([]);
  });

  it("updates the workspace list in place and tells both editors without sending existing environment values", async () => {
    config.values.agents = [{ id: "global", command: "global" }];
    config.workspace.agents = [agent];
    const first = configuredHost();
    const peer = connect(first.host);
    first.open();
    peer.open();
    first.receive({ type: "agent-settings/read" });
    const before = settings(first.posted);
    expect(before).toMatchObject({
      agents: [{ id: "custom", envNames: ["TOKEN"] }],
      workspaceAgents: true,
    });
    expect(JSON.stringify(before)).not.toContain("stored-secret");
    expect(settings(peer.posted)).toBeUndefined();
    peer.receive({ type: "agent-settings/read" });

    first.receive({ type: "agents/scan", includeDismissed: true });
    await vi.waitFor(() =>
      expect(first.posted.findLast((m) => m.type === "agents/found")).toMatchObject({
        includeDismissed: true,
        suggestions: [expect.objectContaining({ id: "codev", added: false })],
      }),
    );
    first.receive({
      type: "agent-settings/change",
      requestId: "add",
      change: { kind: "add", id: "codev" },
    });
    await vi.waitFor(() =>
      expect(result(first.posted)).toEqual({
        type: "agent-settings/result",
        requestId: "add",
        saved: true,
      }),
    );
    expect(config.workspace.agents).toEqual([agent, codev]);
    expect(config.values.agents).toEqual([{ id: "global", command: "global" }]);
    expect(config.targets).toEqual([2]);
    expect(settings(peer.posted)).toEqual(settings(first.posted));
    expect(settings(peer.posted)?.agents.map(({ id, command }) => [id, command])).toEqual([
      ["custom", "custom"],
      ["codev", "codev"],
    ]);
    expect(result(peer.posted)).toBeUndefined();
  });

  it("confirms launch edits and removal natively before writing", async () => {
    config.values.agents = [agent];
    const { open, receive, posted } = configuredHost();
    open();
    receive({ type: "agent-settings/read" });
    const change = {
      kind: "save" as const,
      original: settings(posted)?.agents[0],
      config: {
        id: "custom",
        name: "My ACP Agent",
        command: "/path with spaces/new-agent",
        args: ["--acp", "two words"],
        env: { NEW: "new-secret" },
      },
      removeEnv: [],
    };
    config.confirm.mockResolvedValueOnce(undefined);
    receive({ type: "agent-settings/change", requestId: "cancel", change });
    await vi.waitFor(() =>
      expect(result(posted)).toMatchObject({ requestId: "cancel", saved: false }),
    );
    expect(config.writes).toEqual([]);
    expect(config.confirm).toHaveBeenCalledWith(
      "Save launch settings for My ACP Agent?",
      {
        modal: true,
        detail:
          'Command: "/path with spaces/new-agent"\nArguments: "--acp", "two words"\nThis also changes environment variables.\n\n' +
          "If My ACP Agent is already running, the changes take effect when you restart it.",
      },
      "Save settings",
    );

    config.confirm.mockImplementation(async (_title, _options, action) => action);
    receive({ type: "agent-settings/change", requestId: "save", change });
    await vi.waitFor(() =>
      expect(result(posted)).toMatchObject({ requestId: "save", saved: true }),
    );
    expect(config.values.agents).toEqual([
      { ...change.config, env: { TOKEN: "stored-secret", NEW: "new-secret" } },
    ]);
    expect(JSON.stringify(settings(posted))).not.toContain("new-secret");

    receive({
      type: "agent-settings/change",
      requestId: "remove",
      change: { kind: "remove", id: "custom" },
    });
    await vi.waitFor(() =>
      expect(result(posted)).toMatchObject({ requestId: "remove", saved: true }),
    );
    expect(config.confirm).toHaveBeenLastCalledWith(
      "Remove custom?",
      expect.objectContaining({ modal: true }),
      "Remove agent",
    );
    expect(config.values.agents).toEqual([]);
    expect(config.targets).toEqual([1, 1]);
  });

  it("describes the bundled Claude adapter without a command or an empty argument list", async () => {
    config.values.agents = [{ id: "claude", command: "old-claude" }];
    const { open, receive, posted } = configuredHost();
    open();
    receive({ type: "agent-settings/read" });
    config.confirm.mockImplementation(async (_title, _options, action) => action);
    receive({
      type: "agent-settings/change",
      requestId: "bundled",
      change: {
        kind: "save",
        original: settings(posted)?.agents[0],
        config: { id: "claude", args: [] },
        removeEnv: [],
      },
    });
    await vi.waitFor(() =>
      expect(result(posted)).toMatchObject({ requestId: "bundled", saved: true }),
    );
    expect(config.confirm).toHaveBeenCalledWith(
      "Save launch settings for Claude Code?",
      {
        modal: true,
        detail:
          "Claude Code will use the adapter included with PolycarbonChat.\n\n" +
          "If Claude Code is already running, the changes take effect when you restart it.",
      },
      "Save settings",
    );
  });

  it("reorders the workspace list and broadcasts it without confirming or exposing secrets", async () => {
    config.values.agents = [agent];
    config.workspace.agents = [agent, null, codev];
    const { open, receive, posted } = configuredHost();
    open();
    receive({ type: "agent-settings/read" });
    receive({
      type: "agent-settings/change",
      requestId: "reorder",
      change: { kind: "reorder", originalIds: [agent.id, codev.id], ids: [codev.id, agent.id] },
    });
    await vi.waitFor(() =>
      expect(result(posted)).toMatchObject({ requestId: "reorder", saved: true }),
    );
    expect(settings(posted)?.agents.map(({ id }) => id)).toEqual([codev.id, agent.id]);
    expect(JSON.stringify(settings(posted))).not.toContain("stored-secret");
    expect(config.writes).toEqual([["agents", [codev, null, agent]]]);
    expect(config.targets).toEqual([2]);
    expect(config.confirm).not.toHaveBeenCalled();
    receive({
      type: "agent-settings/change",
      requestId: "stale",
      change: { kind: "reorder", originalIds: [agent.id, codev.id], ids: [codev.id, agent.id] },
    });
    await vi.waitFor(() =>
      expect(result(posted)).toMatchObject({
        requestId: "stale",
        saved: false,
        error: "The agent order changed. Try reordering the updated list.",
      }),
    );
    expect(config.writes).toHaveLength(1);
  });
});

describe("ChatHost and the agents found on this computer", () => {
  const goose = { id: "goose", name: "Goose", icon: "goose", command: "goose", args: ["acp"] };

  function withSetup(suggestions: unknown[] = [goose]) {
    const calls: unknown[][] = [];
    const agentSetup = {
      suggestions: async () => suggestions,
      add: async (...args: unknown[]) => {
        calls.push(["add", ...args]);
        suggestions = [];
        return ["goose"];
      },
      dismiss: async (...args: unknown[]) => {
        calls.push(["dismiss", ...args]);
        suggestions = [];
      },
    };
    return { calls, ...setup(false, agentSetup) };
  }

  const found = (posted: HostToWebview[]) => posted.filter((m) => m.type === "agents/found");

  it("answers a scan with what was found", async () => {
    const { posted, open, receive } = withSetup();
    open();
    posted.length = 0;
    receive({ type: "agents/scan" });
    await vi.waitFor(() =>
      expect(found(posted)).toEqual([{ type: "agents/found", suggestions: [goose] }]),
    );
  });

  it("offers nothing when there is nothing to find them with", async () => {
    const { posted, open, receive } = setup();
    open();
    posted.length = 0;
    receive({ type: "agents/scan" });
    await vi.waitFor(() =>
      expect(found(posted)).toEqual([{ type: "agents/found", suggestions: [] }]),
    );
  });

  it("offers nothing when the scan fails", async () => {
    const { posted, open, receive } = setup(false, {
      suggestions: () => Promise.reject(new Error("no PATH")),
    });
    open();
    posted.length = 0;
    receive({ type: "agents/scan" });
    await vi.waitFor(() =>
      expect(found(posted)).toEqual([{ type: "agents/found", suggestions: [] }]),
    );
  });

  it("adds the agents asked for, then tells every chat what is left", async () => {
    const { posted, calls, open, receive } = withSetup();
    open();
    posted.length = 0;
    receive({ type: "agents/add", ids: ["goose"] });
    await vi.waitFor(() =>
      expect(found(posted)).toEqual([{ type: "agents/found", suggestions: [] }]),
    );
    expect(calls).toEqual([["add", ["goose"]]]);
  });

  it("stops offering the ones the user said no thanks to", async () => {
    const { posted, calls, open, receive } = withSetup();
    open();
    posted.length = 0;
    receive({ type: "agents/dismiss", ids: ["goose"] });
    await vi.waitFor(() =>
      expect(found(posted)).toEqual([{ type: "agents/found", suggestions: [] }]),
    );
    expect(calls).toEqual([["dismiss", ["goose"]]]);
  });
});

describe("ChatHost and restarting an agent", () => {
  const toasts = (posted: HostToWebview[]) => posted.filter((m) => m.type === "toast");

  it("says so, to the chat that asked, once the agent is ready again", async () => {
    restarted.length = 0;
    agentStates = [{ id: "omp", name: "Oh My Pi", status: "ready" }];
    const { posted, open, receive } = setup();
    open();
    posted.length = 0;
    receive({ type: "agent/restart", agentId: "omp" });
    await vi.waitFor(() =>
      expect(toasts(posted)).toEqual([
        { type: "toast", level: "info", message: "Oh My Pi restarted." },
      ]),
    );
    expect(restarted).toEqual(["omp"]);
  });

  it("does not say it when the agent came back needing a sign-in, or did not come back", async () => {
    for (const status of ["auth_required", "error"]) {
      restarted.length = 0;
      agentStates = [{ id: "omp", name: "Oh My Pi", status }];
      const { posted, open, receive } = setup();
      open();
      posted.length = 0;
      receive({ type: "agent/restart", agentId: "omp" });
      await vi.waitFor(() => expect(restarted).toEqual(["omp"]));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(toasts(posted), status).toEqual([]);
    }
  });
});

describe("ChatHost and the names and pins of chats", () => {
  it("hands a pin and a name to the manager, as they were sent", () => {
    marked.length = 0;
    const { receive } = setup();
    receive({ type: "marks/pin", agentId: "a", sessionId: "s", pinned: true });
    receive({ type: "marks/rename", agentId: "a", sessionId: "s", name: "Mine" });
    receive({ type: "marks/rename", agentId: "a", sessionId: "s", name: null });
    expect(marked).toEqual([
      ["pin", "a", "s", true],
      ["rename", "a", "s", "Mine"],
      ["rename", "a", "s", null],
    ]);
  });
});
