import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview, SessionEvent, WebviewToHost } from "../shared/protocol";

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
      onDidChangeConfiguration: () => ({ dispose() {} }),
      getConfiguration: () => ({ get: () => undefined }),
      workspaceFolders: [{ uri: { fsPath: "/w" } }],
      name: "w",
    },
    window: { activeTextEditor: undefined, tabGroups: { all: [] } },
  };
});

const { ChatHost } = await import("./chat-host");
const { EventEmitter } = await import("vscode");

type Listener = (message: WebviewToHost) => void;

function setup(keepAlive = false) {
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
    snapshot: () => null,
  };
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
  const host = new ChatHost({} as never, manager as never, {} as never, {} as never, keepAlive);
  host.resolveWebviewView({ webview, onDidDispose: () => ({ dispose() {} }) } as never);
  const open = () => listener!({ type: "ready" });
  const send = (sessionId: string, ...at: number[]) =>
    emitter.fire({
      type: "session/events",
      sessionId,
      events: at.map((n): SessionEvent => ({ type: "error", message: `e${n}`, at: n })),
    });
  return { host, posted, open, send, emitter, webview };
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
