/**
 * Opens VS Code's integrated browser and connects to its page. This is the one part of the browser tools that needs
 * the `vscode` API, so it is kept apart from the rest (which is tested without VS Code).
 *
 * The way in follows "Integrated Browser MCP" by Thimo Jansen (MIT licence,
 * https://github.com/thimo/vscode-integrated-browser-mcp, commit 264e01ce2dd7, file `src/extension.ts`): VS Code's
 * browser is started as a debug session, whose child session for the page hands out a local DevTools address
 * (`requestCDPProxy`). This is the way open to every VS Code; a newer, richer one is only open to extensions started
 * with a special flag. The licence text is in `THIRD-PARTY-NOTICES.md`.
 */
import * as vscode from "vscode";

import { BrowserSession, connectWebSocket } from "./session";

/** The kinds of debug session VS Code's browser can show up as, depending on its version. */
const BROWSER_SESSIONS = new Set(["pwa-editor-browser", "editor-browser", "pwa-chrome", "chrome"]);

const START_TIMEOUT_MS = 15_000;
const PROXY_TIMEOUT_MS = 30_000;

/** The browser's page session: the child of the one that was started, which is the one with the DevTools connection. */
function waitForPageSession(): Promise<vscode.DebugSession> {
  return new Promise((resolve, reject) => {
    const subscription = vscode.debug.onDidStartDebugSession((session) => {
      if (BROWSER_SESSIONS.has(session.type) && session.parentSession) {
        clearTimeout(timer);
        subscription.dispose();
        resolve(session);
      }
    });
    const timer = setTimeout(() => {
      subscription.dispose();
      reject(new Error("The integrated browser did not start within 15 seconds."));
    }, START_TIMEOUT_MS);
  });
}

export async function launchEditorBrowser(log: (line: string) => void): Promise<BrowserSession> {
  // Listening starts first, so the child session cannot be missed.
  const pageSession = waitForPageSession();
  // If starting fails below nobody awaits this, and it must not become an unhandled error when it times out.
  pageSession.catch(() => undefined);
  const started = await vscode.debug.startDebugging(
    undefined,
    {
      type: "editor-browser",
      request: "launch",
      name: "PolycarbonChat browser",
      url: "about:blank",
      internalConsoleOptions: "neverOpen",
    },
    {
      noDebug: true,
      suppressDebugToolbar: true,
      suppressDebugView: true,
      suppressDebugStatusbar: true,
    } as vscode.DebugSessionOptions,
  );
  if (!started) throw new Error("VS Code could not start its integrated browser.");

  const page = await pageSession;
  const root = page.parentSession;
  const stop = () => (root ? vscode.debug.stopDebugging(root) : undefined);
  try {
    const proxy = (await Promise.race([
      page.customRequest("requestCDPProxy"),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error("The browser did not give a connection address.")),
          PROXY_TIMEOUT_MS,
        ),
      ),
    ])) as { host: string; port: number; path?: string };
    if (
      proxy.host !== "127.0.0.1" ||
      !Number.isInteger(proxy.port) ||
      proxy.port < 1 ||
      proxy.port > 65535
    ) {
      throw new Error("The browser did not give a local DevTools address.");
    }
    // VS Code's debug adapter serves plain WebSocket on loopback. Set the path separately to keep the host fixed.
    const address = new URL(`ws://127.0.0.1:${proxy.port}`); // nosemgrep: javascript.lang.security.detect-insecure-websocket.detect-insecure-websocket
    address.pathname = proxy.path ?? "/";
    const transport = await connectWebSocket(address.href);
    const session = new BrowserSession(transport, log);
    await session.open();
    // Closing the browser tab ends the debug session: the page is gone, so this session is over.
    const ended = vscode.debug.onDidTerminateDebugSession((ending) => {
      if (ending.id === page.id || ending.id === root?.id) session.close();
    });
    // And when this session is closed, the browser tab goes with it.
    session.whenClosed(() => {
      ended.dispose();
      void stop();
    });
    return session;
  } catch (error) {
    await stop();
    throw error;
  }
}
