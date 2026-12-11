import * as vscode from "vscode";

/** Keep raw entries for writes so fixing one agent never drops another entry. */
export function readAgentConfigs(
  config = vscode.workspace.getConfiguration("polycarbonchat"),
): unknown[] {
  const agents = config.get<unknown>("agents");
  return Array.isArray(agents) ? agents : [];
}

export function writeAgentConfigs(agents: unknown[]): Thenable<void> {
  const config = vscode.workspace.getConfiguration("polycarbonchat");
  const current = config.get<unknown>("agents");
  if (current !== undefined && !Array.isArray(current)) {
    throw new Error("Fix the agents list in settings JSON before saving.");
  }
  return config.update("agents", agents, agentSettingsTarget(config));
}

/** Edit an existing workspace override in place; otherwise save to the user's settings. */
export function agentSettingsTarget(config: vscode.WorkspaceConfiguration) {
  return config.inspect("agents")?.workspaceValue === undefined
    ? vscode.ConfigurationTarget.Global
    : vscode.ConfigurationTarget.Workspace;
}
