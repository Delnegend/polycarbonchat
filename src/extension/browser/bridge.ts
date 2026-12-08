import type * as acp from "@agentclientprotocol/sdk/unstable";
import * as vscode from "vscode";

import { BROWSER_COMMAND, BROWSER_SERVER_NAME, type BrowserResult } from "../../shared/browser";
import { McpBrowserServer, type BrowserRelay } from "./mcp-server";

export const COMPANION_MISSING =
  "Browser tools need the PolycarbonChat Companion extension, which drives VS Code's integrated browser on your own computer. Install it in VS Code on your own computer (not in the remote window).";

/**
 * Carries a call to the companion. VS Code sends a command to whichever computer has it, so this reaches the
 * companion on the user's own computer even when PolycarbonChat runs in a remote window or a dev container.
 */
export const relayThroughVscode: BrowserRelay = async (call) => {
  try {
    const answer = await vscode.commands.executeCommand<BrowserResult | undefined>(
      BROWSER_COMMAND,
      call,
    );
    return answer ?? { ok: false, error: "The companion did not answer." };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: /not found/i.test(message) ? COMPANION_MISSING : message };
  }
};

/**
 * Gives agents the browser tools, when the user has turned them on (`polycarbonchat.browser`): serves the tools as an
 * MCP server on this computer, and tells an agent about it when a chat is opened (`mcpServers`, which ACP lets a client
 * hand an agent). A call the agent makes goes on to the companion, which drives VS Code's browser.
 *
 * The server starts the first time a chat wants it, and then stays up until the window closes, so the address a chat
 * was given keeps working. Turning the setting off does not take the server down; it makes it refuse, and stops new
 * chats being told about it.
 */
export class BrowserBridge implements vscode.Disposable {
  private server: McpBrowserServer | null = null;
  private starting: Promise<McpBrowserServer | null> | null = null;

  constructor(
    private readonly options: {
      enabled: () => boolean;
      relay?: BrowserRelay;
      version?: string;
      log?: (line: string) => void;
    },
  ) {}

  /** The browser server to tell a new chat about, or none: the setting is off, or the agent cannot use one. */
  async servers(capabilities: acp.AgentCapabilities | undefined): Promise<acp.McpServer[]> {
    if (!this.options.enabled()) return [];
    // A server on a web address is the one every agent is meant to accept; some also take a command to run.
    if (!capabilities?.mcpCapabilities?.http) return [];
    const server = await this.start();
    return server
      ? [{ type: "http", name: BROWSER_SERVER_NAME, url: server.url, headers: [] }]
      : [];
  }

  private start(): Promise<McpBrowserServer | null> {
    this.starting ??= (async () => {
      const relay = this.options.relay ?? relayThroughVscode;
      const server = new McpBrowserServer(
        async (call) =>
          this.options.enabled()
            ? relay(call)
            : {
                ok: false,
                error:
                  "The browser tools are turned off. Turn on the polycarbonchat.browser setting.",
              },
        this.options.version,
        this.options.log,
      );
      try {
        await server.start();
      } catch (error) {
        this.options.log?.(`Could not start the browser tools: ${String(error)}`);
        return null;
      }
      this.server = server;
      return server;
    })();
    return this.starting;
  }

  dispose(): void {
    void this.server?.stop();
    this.server = null;
    this.starting = null;
  }
}
