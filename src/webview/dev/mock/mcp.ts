import { describeMcpSettings, editMcpServers } from "@shared/mcp-servers";

import type { Emit, Handler } from "./handler";

/** The MCP servers the fake host keeps, as the setting would hold them, so the MCP tab can be tried. */
export function createMcp(emit: Emit): { handle: Handler } {
  let servers: unknown[] = [
    {
      name: "github",
      type: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      env: { GITHUB_TOKEN: "fake-token" },
    },
    { name: "docs", type: "http", url: "https://docs.example.com/mcp" },
  ];
  const announce = () =>
    emit({ type: "mcp-settings", settings: describeMcpSettings(servers, false) });

  const handle: Handler = (message) => {
    switch (message.type) {
      case "mcp-settings/read":
        announce();
        return true;
      case "mcp-settings/open-json":
        emit({
          type: "toast",
          level: "info",
          message: "The browser preview has no settings JSON to open.",
        });
        return true;
      case "mcp-settings/change": {
        const { change, requestId } = message;
        try {
          servers = editMcpServers(servers, change).servers;
          announce();
          emit({ type: "mcp-settings/result", requestId, saved: true });
        } catch (error) {
          emit({
            type: "mcp-settings/result",
            requestId,
            saved: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        return true;
      }
      default:
        return false;
    }
  };

  return { handle };
}
