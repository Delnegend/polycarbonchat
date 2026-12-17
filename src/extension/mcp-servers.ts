import type * as acp from "@agentclientprotocol/sdk/unstable";
import * as vscode from "vscode";

import { configuredMcpServers, editMcpServers, type McpEdit } from "../shared/mcp-servers";

const pairs = (record: Record<string, string>) =>
  Object.entries(record).map(([name, value]) => ({ name, value }));

/**
 * The servers to tell an agent about when a chat is opened: the ones switched on, minus the kinds this agent says it
 * cannot use. A program to run is something every agent accepts; a web address only when the agent says so.
 */
export function mcpServersFor(
  setting: readonly unknown[] | null | undefined,
  capabilities: acp.AgentCapabilities | undefined,
): acp.McpServer[] {
  return configuredMcpServers(setting).flatMap((server): acp.McpServer[] => {
    if (!server.enabled) return [];
    if (server.type === "stdio") {
      return [
        {
          name: server.name,
          command: server.command,
          args: server.args,
          env: pairs(server.env),
        },
      ];
    }
    if (!capabilities?.mcpCapabilities?.[server.type]) return [];
    return [
      { type: server.type, name: server.name, url: server.url, headers: pairs(server.headers) },
    ];
  });
}

/** The raw list, kept as written so editing one server never drops another entry or a stored value. */
function readMcpConfigs(config = vscode.workspace.getConfiguration("polycarbonchat")): unknown[] {
  const servers = config.get<unknown>("mcpServers");
  return Array.isArray(servers) ? servers : [];
}

/** Edit an existing workspace override in place; otherwise save to the user's settings. */
export function mcpSettingsTarget(config: vscode.WorkspaceConfiguration) {
  return config.inspect("mcpServers")?.workspaceValue === undefined
    ? vscode.ConfigurationTarget.Global
    : vscode.ConfigurationTarget.Workspace;
}

let writes: Promise<unknown> = Promise.resolve();

/** Applies one edit. `approve` is asked first when the edit needs the user's say-so; false means they declined. */
export function editMcpSettings(
  edit: McpEdit,
  approve: (action: string) => PromiseLike<boolean>,
): Promise<boolean> {
  const run = writes.then(async () => {
    const config = vscode.workspace.getConfiguration("polycarbonchat");
    const raw = config.get<unknown>("mcpServers");
    if (raw !== undefined && !Array.isArray(raw)) {
      throw new Error("Fix the MCP servers list in settings JSON before saving.");
    }
    const current = readMcpConfigs(config);
    const { servers, confirm } = editMcpServers(current, edit);
    if (confirm && !(await approve(confirm))) return false;
    const after = vscode.workspace.getConfiguration("polycarbonchat");
    if (JSON.stringify(current) !== JSON.stringify(readMcpConfigs(after))) {
      throw new Error("The MCP server settings changed. Reopen the editor and try again.");
    }
    await after.update("mcpServers", servers, mcpSettingsTarget(after));
    return true;
  });
  writes = run.catch(() => undefined);
  return run;
}
