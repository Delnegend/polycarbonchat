import { inferAgentIcon, inferAgentName } from "./agent-icons";
import type { AgentConfig } from "./protocol";

/** An agent with everything the chat needs filled in: its name and its icon (null when it has none). */
export type ResolvedAgent = AgentConfig & { name: string; icon: string | null };

/** Fills in what the settings leave out: the name from the id, the icon from the id or the command. */
export function resolveAgent(config: AgentConfig): ResolvedAgent {
  const name = config.name?.trim() || inferAgentName(config.id);
  const icon = config.icon === undefined ? (inferAgentIcon(config) ?? null) : config.icon;
  return { ...config, name, icon };
}

/** Used when the `polycarbonchat.agents` setting is empty. Keep in sync with package.json. */
export const DEFAULT_AGENTS: AgentConfig[] = [
  { id: "opencode", command: "opencode", args: ["acp"] },
  { id: "claude", command: "npx", args: ["-y", "@agentclientprotocol/claude-agent-acp"] },
  { id: "codex", command: "npx", args: ["-y", "@agentclientprotocol/codex-acp"] },
  { id: "agy", command: "agy", args: ["acp"] },
  { id: "omp", command: "omp", args: ["acp"] },
];
