/**
 * A connection to one page of VS Code's integrated browser, over the Chrome DevTools Protocol (CDP): send it commands,
 * and it keeps what the page logs and the requests it makes.
 *
 * It talks through a `Transport` (a way to send a line of text and hear lines back), so it does not care that the real
 * one is a WebSocket to VS Code. Tests give it an in-memory page instead.
 *
 * The handshake and the capture of console and network events follow "Integrated Browser MCP" by Thimo Jansen (MIT
 * licence, https://github.com/thimo/vscode-integrated-browser-mcp, commit 264e01ce2dd7, file `src/cdp-tab.ts`). The
 * licence text is in `THIRD-PARTY-NOTICES.md`.
 */

export interface Transport {
  send(text: string): void;
  close(): void;
  onMessage(handler: (text: string) => void): void;
  onClose(handler: () => void): void;
}

export type ConsoleEntry = {
  type: string;
  text: string;
  timestamp: number;
  /** For an uncaught exception: where it came from. */
  url?: string;
  lineNumber?: number;
  columnNumber?: number;
};

export type NetworkEntry = {
  requestId: string;
  method: string;
  url: string;
  status?: number;
  statusText?: string;
  type?: string;
  timestamp: number;
  responseTimestamp?: number;
};

/** How many console entries and requests are kept; the oldest go first. */
const BUFFER_SIZE = 200;

/** How long a command may take before it counts as lost. */
const DEFAULT_TIMEOUT_MS = 30_000;

/** A value the page logged, as text: strings as they are, plain values by their name, anything else as JSON. */
function show(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return JSON.stringify(value) ?? "";
}

/**
 * Turns an uncaught exception's event into a console entry. An error's `description` carries its message and stack,
 * which says more than the bare "Uncaught" text, so it is preferred when it says more than the class name.
 */
export function exceptionToConsoleEntry(
  params: Record<string, unknown>,
  now: number,
): ConsoleEntry {
  const details = (params.exceptionDetails ?? {}) as {
    text?: string;
    url?: string;
    lineNumber?: number;
    columnNumber?: number;
    exception?: { className?: string; description?: string; value?: unknown };
  };
  const { description, className, value } = details.exception ?? {};
  let text: string;
  if (description && description !== className) {
    text = description;
  } else {
    const detail = description ?? (value !== undefined ? show(value) : undefined);
    text = detail !== undefined ? `${details.text ?? ""} ${detail}`.trim() : (details.text ?? "");
  }
  const entry: ConsoleEntry = { type: "exception", text, timestamp: now };
  if (details.url) entry.url = details.url;
  if (typeof details.lineNumber === "number") entry.lineNumber = details.lineNumber;
  if (typeof details.columnNumber === "number") entry.columnNumber = details.columnNumber;
  return entry;
}

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class BrowserSession {
  readonly console: ConsoleEntry[] = [];
  readonly network: NetworkEntry[] = [];
  /** The address of the page's main frame, as last heard. */
  url = "";

  private nextId = 0;
  private readonly pending = new Map<number, Pending>();
  private readonly requests = new Map<string, NetworkEntry>();
  private readonly waiters = new Map<string, Set<() => void>>();
  /** The id CDP gave the page. Commands for the page carry it; the handshake ones (browser level) do not. */
  private pageSessionId: string | null = null;
  private closedBy: Error | null = null;
  private readonly onClosed: Array<() => void> = [];

  constructor(
    private readonly transport: Transport,
    private readonly log: (line: string) => void = () => {},
  ) {
    transport.onMessage((text) => this.receive(text));
    transport.onClose(() => this.finish(new Error("The browser connection closed.")));
  }

  get closed(): boolean {
    return this.closedBy !== null;
  }

  /** Runs `handler` once the session is over, however it ended (once). */
  whenClosed(handler: () => void): void {
    if (this.closed) handler();
    else this.onClosed.push(handler);
  }

  /**
   * Attaches to the page and starts the events flowing. VS Code's browser connection needs an explicit attach to the
   * browser, then to the page, and every page command and event then carries the page's session id; an older VS Code
   * routed commands by itself, so a failed attach falls back to sending them plain.
   */
  async open(): Promise<void> {
    try {
      await this.send(
        "JsDebug.subscribe",
        { events: ["Runtime.*", "Network.*", "Target.*", "Page.*", "Browser.*"] },
        { sessionId: null },
      );
    } catch (error) {
      this.log(`JsDebug.subscribe failed (${String(error)}); events may not flow`);
    }
    await this.attachToPage();
    await Promise.all([
      this.send("Runtime.enable"),
      this.send("Page.enable"),
      this.send("Network.enable"),
      this.send("DOM.enable"),
      this.send("Accessibility.enable"),
    ]);
  }

  private async attachToPage(): Promise<void> {
    let browserSessionId: string | undefined;
    try {
      const attached = (await this.send("Target.attachToBrowserTarget", undefined, {
        sessionId: null,
      })) as { sessionId?: string };
      browserSessionId = attached.sessionId;
    } catch (error) {
      this.log(`attachToBrowserTarget failed (${String(error)}); sending commands plain`);
      return;
    }
    if (!browserSessionId) return;
    const targets = (await this.send("Target.getTargets", undefined, {
      sessionId: browserSessionId,
    })) as { targetInfos?: Array<{ targetId: string; type: string; url?: string }> };
    const page = (targets.targetInfos ?? []).find((t) => t.type === "page");
    if (!page) throw new Error("The browser has no page open.");
    const attached = (await this.send(
      "Target.attachToTarget",
      { targetId: page.targetId, flatten: true },
      { sessionId: browserSessionId },
    )) as { sessionId?: string };
    if (!attached.sessionId) throw new Error("Could not attach to the browser page.");
    this.pageSessionId = attached.sessionId;
    this.url = page.url ?? "";
  }

  /**
   * Sends a command and gives back its result. It goes to the page, unless `sessionId` is `null` (the browser itself,
   * for the handshake) or names another session.
   */
  send(
    method: string,
    params?: Record<string, unknown>,
    options: { sessionId?: string | null; timeoutMs?: number } = {},
  ): Promise<unknown> {
    if (this.closedBy) return Promise.reject(this.closedBy);
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new Error(`The browser did not answer ${method} within ${timeoutMs / 1000} seconds.`),
        );
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const envelope: Record<string, unknown> = { id, method, params };
      const sessionId = options.sessionId === undefined ? this.pageSessionId : options.sessionId;
      if (sessionId) envelope.sessionId = sessionId;
      this.transport.send(JSON.stringify(envelope));
    });
  }

  /** Resolves true when the page fires this event, or false after `timeoutMs`. Start waiting before the cause. */
  waitFor(event: string, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.waiters.get(event)?.delete(wake);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.waiters.get(event)?.delete(wake);
        resolve(false);
      }, timeoutMs);
      const set = this.waiters.get(event) ?? new Set();
      set.add(wake);
      this.waiters.set(event, set);
    });
  }

  /** Ends the connection. Anything still waiting is told so. */
  close(): void {
    this.finish(new Error("The browser connection was closed."));
    this.transport.close();
  }

  private finish(reason: Error): void {
    if (this.closedBy) return;
    this.closedBy = reason;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(reason);
    }
    this.pending.clear();
    for (const handler of this.onClosed.splice(0)) handler();
  }

  private receive(text: string): void {
    let message: {
      id?: number;
      result?: unknown;
      error?: { message?: string };
      method?: string;
      params?: Record<string, unknown>;
      sessionId?: string;
    };
    try {
      message = JSON.parse(text) as typeof message;
    } catch {
      this.log("A message from the browser was not JSON.");
      return;
    }
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(message.error.message ?? "The browser refused."));
      else pending.resolve(message.result);
      return;
    }
    if (!message.method) return;
    // Only the page's own events: not those of other pages, workers or frames the browser might also report.
    if (message.sessionId && message.sessionId !== this.pageSessionId) return;
    this.handleEvent(message.method, message.params ?? {});
  }

  private handleEvent(method: string, params: Record<string, unknown>): void {
    switch (method) {
      case "Runtime.consoleAPICalled": {
        const args = params.args as
          | Array<{ type: string; value?: unknown; description?: string }>
          | undefined;
        const text = args
          ? args
              .map((a) => (a.value !== undefined ? show(a.value) : (a.description ?? "")))
              .join(" ")
          : "";
        this.keepConsole({ type: params.type as string, text, timestamp: Date.now() });
        break;
      }
      case "Runtime.exceptionThrown":
        this.keepConsole(exceptionToConsoleEntry(params, Date.now()));
        break;
      case "Network.requestWillBeSent":
        this.onRequest(params);
        break;
      case "Network.responseReceived": {
        const entry = this.requests.get(params.requestId as string);
        const response = params.response as { status: number; statusText: string } | undefined;
        if (entry && response) {
          entry.status = response.status;
          entry.statusText = response.statusText;
          entry.responseTimestamp = Date.now();
        }
        break;
      }
      case "Page.frameNavigated": {
        const frame = params.frame as { url?: string; parentId?: string } | undefined;
        // The main frame only: a frame inside the page does not change the page's address.
        if (frame?.url && !frame.parentId) this.url = frame.url;
        break;
      }
    }
    for (const wake of this.waiters.get(method) ?? []) wake();
  }

  private keepConsole(entry: ConsoleEntry): void {
    this.console.push(entry);
    if (this.console.length > BUFFER_SIZE) this.console.shift();
  }

  private onRequest(params: Record<string, unknown>): void {
    const request = params.request as { method: string; url: string } | undefined;
    if (!request) return;
    const requestId = params.requestId as string;
    // A redirect reuses the request id and reports the previous hop's answer: close that hop out first.
    const redirect = params.redirectResponse as { status: number; statusText: string } | undefined;
    const previous = this.requests.get(requestId);
    if (redirect && previous) {
      previous.status = redirect.status;
      previous.statusText = redirect.statusText;
      previous.responseTimestamp = Date.now();
    }
    const entry: NetworkEntry = {
      requestId,
      method: request.method,
      url: request.url,
      type: params.type as string | undefined,
      timestamp: Date.now(),
    };
    this.requests.set(requestId, entry);
    this.network.push(entry);
    if (this.network.length > BUFFER_SIZE) {
      const removed = this.network.shift()!;
      // Only forget the id if it still points at the entry that went: a later hop of a redirect may own it now.
      if (this.requests.get(removed.requestId) === removed) this.requests.delete(removed.requestId);
    }
  }
}

/** Opens a connection to a DevTools WebSocket address. Needs the WebSocket built into Node 22 and later. */
export function connectWebSocket(url: string): Promise<Transport> {
  if (typeof WebSocket === "undefined") {
    return Promise.reject(
      new Error("This version of VS Code has no built-in WebSocket, which the browser tools need."),
    );
  }
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    let opened = false;
    const messageHandlers: Array<(text: string) => void> = [];
    const closeHandlers: Array<() => void> = [];
    socket.addEventListener("message", (event) => {
      const text = typeof event.data === "string" ? event.data : String(event.data);
      for (const handler of messageHandlers) handler(text);
    });
    socket.addEventListener("close", () => {
      for (const handler of closeHandlers) handler();
    });
    socket.addEventListener("error", () => {
      if (!opened) reject(new Error(`Could not connect to the browser at ${url}.`));
    });
    socket.addEventListener("open", () => {
      opened = true;
      resolve({
        send: (text) => socket.send(text),
        close: () => socket.close(),
        onMessage: (handler) => void messageHandlers.push(handler),
        onClose: (handler) => void closeHandlers.push(handler),
      });
    });
  });
}
