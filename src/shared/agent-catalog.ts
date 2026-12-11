import { bundledAdapter, resolveAgent } from "./agents";
import type { AgentConfig } from "./protocol";

/**
 * Agents PolycarbonChat knows how to start, so it can offer the ones found on the user's computer. The commands follow
 * the ACP agent registry (https://github.com/agentclientprotocol/registry) or the agent's own documentation.
 *
 * An agent can speak ACP itself, use a bundled adapter, or need an adapter from a package runner.
 */
export type KnownAgent = (
  | { id: string; command: string; args: string[] }
  | { id: "claude" | "codex"; installed: string }
  | { id: string; installed: string; package: string; args?: string[] }
) & {
  /** What the chat calls it, for agents whose name cannot be worked out from the id. */
  name?: string;
};

export const KNOWN_AGENTS: readonly KnownAgent[] = [
  { id: "opencode", command: "opencode", args: ["acp"] },
  { id: "codev", name: "CoDev Code", command: "codev", args: ["acp"] },
  { id: "claude", installed: "claude" },
  { id: "codex", installed: "codex" },
  { id: "gemini", name: "Gemini CLI", command: "gemini", args: ["--acp"] },
  { id: "copilot", command: "copilot", args: ["--acp"] },
  { id: "cursor", command: "cursor-agent", args: ["acp"] },
  { id: "agy", command: "agy", args: ["acp"] },
  { id: "omp", command: "omp", args: ["acp"] },
  { id: "goose", command: "goose", args: ["acp"] },
  { id: "qwen", command: "qwen", args: ["--acp"] },
  { id: "kimi", command: "kimi", args: ["acp"] },
  { id: "mistral", command: "vibe-acp", args: [] },
  { id: "amp", command: "amp-acp", args: [] },
  { id: "droid", command: "droid", args: ["exec", "--output-format", "acp-daemon"] },
  { id: "cline", command: "cline", args: ["--acp"] },
  { id: "kilo", command: "kilo", args: ["acp"] },
  { id: "junie", command: "junie", args: ["--acp=true"] },
  { id: "auggie", command: "auggie", args: ["--acp"] },
  { id: "kiro", command: "kiro-cli", args: ["acp"] },
  { id: "grok", command: "grok", args: ["agent", "stdio"] },
  { id: "devin", command: "devin", args: ["acp"] },
  { id: "codebuddy", command: "codebuddy", args: ["--acp"] },
  { id: "qoder", command: "qodercli", args: ["--acp"] },
  // The rest of the registry that can be told apart by the program's name. Left out on purpose: agents whose program
  // has a name other tools share (bob, nova, muse, pool), and ones run with uvx (fast-agent, minion-code).
  { id: "pi", name: "Pi", installed: "pi", package: "pi-acp" },
  { id: "autohand", name: "Autohand Code", command: "autohand", args: ["--acp"] },
  { id: "corust", name: "Corust Agent", command: "corust-agent-acp", args: [] },
  { id: "crow", name: "Crow", command: "crow-cli", args: ["acp"] },
  { id: "deepagents", name: "DeepAgents", command: "deepagents-acp", args: [] },
  { id: "dimcode", name: "DimCode", command: "dimcode", args: ["acp"] },
  { id: "dirac", name: "Dirac", command: "dirac", args: ["--acp"] },
  { id: "glm", name: "GLM Agent", command: "glm-acp-agent", args: [] },
  { id: "harn", name: "Harn", command: "harn", args: ["serve", "acp"] },
  { id: "kimchi", name: "Kimchi", command: "kimchi", args: ["--mode", "acp"] },
  { id: "sigit", name: "siGit Code", command: "sigit", args: [] },
  { id: "stakpak", name: "Stakpak", command: "stakpak", args: ["acp"] },
  { id: "vtcode", name: "VT Code", command: "vtcode", args: ["acp"] },
];

/**
 * An agent found on the computer: what to show, and what adding it saves. `added` agents are already set up; they are
 * listed so the start page shows everything that was found, but there is nothing to do for them.
 */
export type AgentSuggestion = AgentConfig & {
  name: string;
  icon: string | null;
  added: boolean;
  foundPath?: string;
};

/**
 * Where a program was found, as a command to run it by: its bare name when it is on the PATH (so it is found again
 * wherever the agent is started), or its full path when it was only in one of the usual install folders.
 * Null when it was not found.
 */
export type Locate = (program: string) => string | null;

/** The programs the scan needs to know about. */
export function programsToFind(): string[] {
  const names = new Set<string>(["bunx", "npx"]);
  for (const agent of KNOWN_AGENTS) names.add("command" in agent ? agent.command : agent.installed);
  return [...names];
}

/** The program a command runs, without its folder or its Windows ending, so a full path and a bare name compare equal. */
function programOf(command: string): string {
  return (command.split(/[\\/]/).pop() ?? command).replace(/\.(exe|cmd|bat)$/i, "");
}

/**
 * How an adapter package is run: with bunx when there is one (Bun is faster, and starts without downloading again),
 * otherwise npx. With neither the adapter cannot be run at all. bunx keeps the first version it downloaded, so it
 * is asked for the newest each time; npx looks for the newest itself.
 */
function runner(locate: Locate, pkg: string, args: string[]): AgentConfig | null {
  const bunx = locate("bunx");
  if (bunx) return { id: "", command: bunx, args: [`${pkg}@latest`, ...args] };
  const npx = locate("npx");
  if (npx) return { id: "", command: npx, args: ["-y", pkg, ...args] };
  return null;
}

/** The agent as it would be saved in the `polycarbonchat.agents` setting, or null when it cannot be started here. */
function configFor(
  agent: KnownAgent,
  locate: Locate,
): (AgentConfig & { foundPath?: string }) | null {
  const named = agent.name ? { name: agent.name } : {};
  if ("command" in agent) {
    const command = locate(agent.command);
    return command ? { id: agent.id, ...named, command, args: agent.args } : null;
  }
  const found = locate(agent.installed);
  if (!found) return null;
  if (!("package" in agent)) return { id: agent.id, foundPath: found, ...named };
  const run = runner(locate, agent.package, agent.args ?? []);
  return run ? { ...run, id: agent.id, ...named } : null;
}

/** Whether the user already has this agent set up, under this id or by another name for the same program. */
function isSetUp(
  agent: KnownAgent,
  config: AgentConfig,
  configured: readonly AgentConfig[],
): boolean {
  const signature = (c: AgentConfig) => [programOf(c.command ?? ""), ...(c.args ?? [])].join(" ");
  const adapter = "package" in agent ? agent.package : bundledAdapter(agent.id)?.package;
  return configured.some(
    (c) =>
      c.id === agent.id ||
      (!!c.command && !!config.command && signature(c) === signature(config)) ||
      (adapter !== undefined &&
        (c.args ?? []).some((a) => a === adapter || a.startsWith(`${adapter}@`))),
  );
}

/**
 * The agents found on the computer, each marked as set up already or not. Agents the user said no thanks to are left
 * out.
 */
export function suggestAgents(options: {
  locate: Locate;
  configured: readonly AgentConfig[];
  dismissed: readonly string[];
}): AgentSuggestion[] {
  const { locate, configured, dismissed } = options;
  const suggestions: AgentSuggestion[] = [];
  for (const agent of KNOWN_AGENTS) {
    if (dismissed.includes(agent.id)) continue;
    const config = configFor(agent, locate);
    if (!config) continue;
    const { name, icon } = resolveAgent(config);
    suggestions.push({ ...config, name, icon, added: isSetUp(agent, config, configured) });
  }
  return suggestions;
}

/** What gets saved in the setting for a suggestion: no more than the user needs, and a name only when it cannot be worked out. */
export function savedConfig({ id, command, args }: AgentConfig): AgentConfig {
  const known = KNOWN_AGENTS.find((a) => a.id === id);
  return {
    id,
    ...(known?.name ? { name: known.name } : {}),
    ...(command ? { command, args } : {}),
  };
}
