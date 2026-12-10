import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { join } from "node:path";

import { usesBundledAdapter } from "../shared/agents";
import type { AgentConfig } from "../shared/protocol";
import { findPrograms } from "./agent-scan";

export async function agentLaunch(
  config: AgentConfig,
  extensionPath: string,
): Promise<AgentConfig & { command: string }> {
  const adapter = usesBundledAdapter(config);
  if (!adapter) {
    if (!config.command)
      throw new Error(`Set a command for "${config.id}" in polycarbonchat.agents.`);
    return { ...config, command: config.command };
  }
  if (Number(process.versions.node.split(".")[0]) < 22) {
    // Keep existing runner settings working on older VS Code hosts.
    if (config.command) return { ...config, command: config.command };
    throw new Error(
      `Update VS Code to use the bundled adapter for "${adapter.id}". It needs a VS Code extension host with Node.js 22 or later.`,
    );
  }

  const executable = adapter.id === "claude" ? "CLAUDE_CODE_EXECUTABLE" : "CODEX_PATH";
  const env = { ...process.env, ...config.env };
  const native =
    env[executable] || (await findPrograms([adapter.id], { env })).get(adapter.id)?.path;
  if (!native) {
    throw new Error(
      `Could not find "${adapter.id}". Install it where PolycarbonChat runs or set ${executable} in the agent's env.`,
    );
  }

  const script = join(
    extensionPath,
    "dist",
    "adapters",
    "node_modules",
    adapter.package,
    "dist",
    "index.js",
  );
  try {
    await access(script, constants.R_OK);
  } catch {
    throw new Error(
      `The bundled adapter for "${adapter.id}" is missing. Reinstall PolycarbonChat or run just build from source.`,
    );
  }

  // VS Code Server already runs Node; the desktop extension host runs Electron in Node mode.
  return {
    ...config,
    command: process.execPath,
    args: [script, ...(config.command ? [] : (config.args ?? []))],
    env: { ...config.env, [executable]: native, ELECTRON_RUN_AS_NODE: "1" },
  };
}
