import * as vscode from "vscode";

import type { AgentSetup } from "./agent-setup";

/**
 * "Find agents on this computer", from the Command Palette: a checklist of the agents that are installed and not set
 * up yet, including ones the user said no thanks to on the start page, so that choice can be undone.
 */
export async function findAgents(setup: AgentSetup, changed: () => void): Promise<void> {
  const found = (await setup.suggestions(true).catch(() => [])).filter((agent) => !agent.added);
  if (found.length === 0) {
    void vscode.window.showInformationMessage(
      "PolycarbonChat: no agents that are not set up yet were found on this computer. (Only programs on the PATH that VS Code sees are found.)",
    );
    return;
  }
  const picked = await vscode.window.showQuickPick(
    found.map((agent) => ({
      label: agent.name,
      description: [agent.command, ...(agent.args ?? [])].join(" "),
      picked: true,
      id: agent.id,
    })),
    {
      canPickMany: true,
      title: "Agents found on this computer",
      placeHolder: "Tick the agents to add to PolycarbonChat",
    },
  );
  if (!picked || picked.length === 0) return;
  const added = await setup.add(
    picked.map((p) => p.id),
    true,
  );
  changed();
  if (added.length > 0) {
    void vscode.window.showInformationMessage(
      `PolycarbonChat: added ${picked.map((p) => p.label).join(", ")}.`,
    );
  }
}
