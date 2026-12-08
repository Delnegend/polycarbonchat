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

/** The agents in the `polycarbonchat.agents` setting: its valid entries. There are none until the user adds some. */
export function configuredAgents(
  setting: readonly AgentConfig[] | null | undefined,
): AgentConfig[] {
  return (setting ?? []).filter((a) => a?.id && a.command);
}
