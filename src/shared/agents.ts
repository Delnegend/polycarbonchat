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

const bundled = {
  claude: "@agentclientprotocol/claude-agent-acp",
  codex: "@agentclientprotocol/codex-acp",
} as const;

export function bundledAdapter(id: string) {
  return id === "claude" || id === "codex" ? { id, package: bundled[id] } : undefined;
}

/** Recognise the commands older versions saved automatically, without replacing pinned or custom commands. */
export function usesBundledAdapter({ id, command, args = [] }: AgentConfig) {
  const adapter = bundledAdapter(id);
  if (!adapter || !command) return adapter;
  const program = command
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.(exe|cmd|bat)$/i, "");
  if (
    (program === "bunx" && args.length === 1 && args[0] === `${adapter.package}@latest`) ||
    (program === "npx" && args.length === 2 && args[0] === "-y" && args[1] === adapter.package)
  ) {
    return adapter;
  }
  return undefined;
}

/** The agents in the `polycarbonchat.agents` setting: its valid entries. There are none until the user adds some. */
export function configuredAgents(
  setting: readonly AgentConfig[] | null | undefined,
): AgentConfig[] {
  return (setting ?? []).filter((a) => a?.id && (a.command || bundledAdapter(a.id)));
}
