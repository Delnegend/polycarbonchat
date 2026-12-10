import type { HostToWebview, WebviewToHost } from "@shared/protocol";

type VsCodeApi = {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};

declare function acquireVsCodeApi(): VsCodeApi;

export type Bridge = {
  post(message: WebviewToHost): void;
  listen(handler: (message: HostToWebview) => void): () => void;
  load<T>(key: string): T | undefined;
  save(key: string, value: unknown): void;
};

function vscodeBridge(api: VsCodeApi): Bridge {
  return {
    post: (message) => api.postMessage(message),
    listen: (handler) => {
      const listener = (event: MessageEvent<HostToWebview>) => {
        // VS Code forwards messages from the webview's own origin but replaces window.parent with window.
        if (event.origin !== window.origin || event.source === window) return;
        handler(event.data);
      };
      window.addEventListener("message", listener);
      return () => window.removeEventListener("message", listener);
    },
    load: (key) => (api.getState() as Record<string, unknown> | undefined)?.[key] as never,
    save: (key, value) => {
      api.setState({ ...(api.getState() as object | undefined), [key]: value });
    },
  };
}

/** Outside VS Code (the browser dev harness) a scripted fake host stands in for the extension. */
function devBridge(): Bridge {
  const handlers = new Set<(message: HostToWebview) => void>();
  const emit = (message: HostToWebview) => {
    for (const handler of handlers) handler(message);
  };
  let send: ((message: WebviewToHost) => void) | null = null;
  const queue: WebviewToHost[] = [];

  void import("../dev/mock-host").then(({ createMockHost }) => {
    send = createMockHost(emit);
    for (const message of queue.splice(0)) send(message);
  });

  return {
    post: (message) => (send ? send(message) : queue.push(message)),
    listen: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    load: (key) => {
      // The fake host's chats are gone after a reload, so there is no last chat to go back to. Reopening it would
      // only make the fake host invent a stray one.
      if (key === "active") return undefined;
      try {
        const raw = localStorage.getItem(`polycarbonchat:${key}`);
        return raw ? (JSON.parse(raw) as never) : undefined;
      } catch {
        return undefined;
      }
    },
    save: (key, value) => {
      try {
        localStorage.setItem(`polycarbonchat:${key}`, JSON.stringify(value));
      } catch {
        // Storage can be unavailable; remembering the last chat is only a convenience.
      }
    },
  };
}

function inertBridge(): Bridge {
  return {
    post: () => undefined,
    listen: () => () => undefined,
    load: () => undefined,
    save: () => undefined,
  };
}

export const bridge: Bridge =
  typeof acquireVsCodeApi === "function"
    ? vscodeBridge(acquireVsCodeApi())
    : import.meta.env.DEV
      ? devBridge()
      : inertBridge();
