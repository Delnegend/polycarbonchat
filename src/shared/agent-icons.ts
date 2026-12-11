/**
 * Icons an agent can show in the chat. The artwork lives in src/webview/assets/agents/ (one SVG per id,
 * from the ACP agent registry or the agent's own site). This file only knows the names, so the extension
 * host can validate the `icon` setting without bundling any images.
 */

export const AGENT_ICON_IDS = [
  "claude",
  "codex",
  "opencode",
  "codev",
  "omp",
  "agy",
  "copilot",
  "goose",
  "cursor",
  "qwen",
  "kimi",
  "mistral",
  "amp",
  "droid",
  "cline",
  "kilo",
  "junie",
  "auggie",
  "kiro",
  "grok",
  "devin",
  "codebuddy",
  "qoder",
] as const;

export type AgentIconId = (typeof AGENT_ICON_IDS)[number];

/**
 * Logos drawn in the brand's own colours. The rest are one-colour marks that take the text colour, which keeps
 * them readable in light and dark themes. (Kimi and Qoder have coloured logos too, but a black part of each
 * vanishes on a dark theme, so they stay one-colour.)
 */
export const COLOR_AGENT_ICON_IDS: readonly AgentIconId[] = [
  "claude",
  "codex",
  "codev",
  "agy",
  "copilot",
  "omp",
  "qwen",
  "mistral",
  "amp",
  "junie",
  "kiro",
  "devin",
  "codebuddy",
];

export type ResolvedAgentIcon =
  | { kind: "builtin"; id: AgentIconId }
  | { kind: "image"; src: string }
  /** Nothing usable was given, so the agent's name is shown instead. `unrecognised` holds a value that did not parse. */
  | { kind: "none"; unrecognised?: string };

const IMAGE_LINK = /^(https:\/\/|data:image\/(png|jpe?g|gif|webp|avif|svg\+xml)[;,])/i;

/** Turns the `icon` setting (a built-in id, an https or data:image link, or nothing) into something to draw. */
export function resolveAgentIcon(icon: unknown): ResolvedAgentIcon {
  if (typeof icon !== "string") return { kind: "none" };
  const value = icon.trim();
  if (!value) return { kind: "none" };
  const id = value.toLowerCase();
  if ((AGENT_ICON_IDS as readonly string[]).includes(id))
    return { kind: "builtin", id: id as AgentIconId };
  if (IMAGE_LINK.test(value)) return { kind: "image", src: value };
  return { kind: "none", unrecognised: value };
}

/** The name each built-in agent goes by in the chat. */
export const AGENT_NAMES: Record<AgentIconId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  codev: "CoDev Code",
  omp: "Oh My Pi",
  agy: "Antigravity",
  copilot: "GitHub Copilot",
  goose: "Goose",
  cursor: "Cursor",
  qwen: "Qwen Code",
  kimi: "Kimi Code",
  mistral: "Mistral Vibe",
  amp: "Amp",
  droid: "Factory Droid",
  cline: "Cline",
  kilo: "Kilo",
  junie: "Junie",
  auggie: "Auggie",
  kiro: "Kiro",
  grok: "Grok",
  devin: "Devin",
  codebuddy: "CodeBuddy",
  qoder: "Qoder",
};

/** Whole ids people commonly give these agents (the names used by the ACP registry and by each project). */
const ID_ALIASES: Record<string, AgentIconId> = {
  "claude-code": "claude",
  "claude-agent": "claude",
  "claude-acp": "claude",
  "codex-acp": "codex",
  "opencode-acp": "opencode",
  "codev-code": "codev",
  "oh-my-pi": "omp",
  "oh-my-pi-acp": "omp",
  antigravity: "agy",
  "antigravity-acp": "agy",
  "github-copilot": "copilot",
  "github-copilot-cli": "copilot",
  "copilot-cli": "copilot",
  "qwen-code": "qwen",
  "kimi-code": "kimi",
  "mistral-vibe": "mistral",
  "amp-acp": "amp",
  "factory-droid": "droid",
  "grok-build": "grok",
  "codebuddy-code": "codebuddy",
};

/** Single words that point at an agent when they appear inside a longer id or command. */
const TOKEN_ALIASES: Record<string, AgentIconId> = { antigravity: "agy", factory: "droid" };

const ACRONYMS = new Set(["acp", "cli", "ai", "api", "sdk", "llm", "gpt", "mcp", "ide"]);

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

function known(word: string): AgentIconId | undefined {
  if ((AGENT_ICON_IDS as readonly string[]).includes(word)) return word as AgentIconId;
  return Object.hasOwn(TOKEN_ALIASES, word) ? TOKEN_ALIASES[word] : undefined;
}

function wholeId(id: string): AgentIconId | undefined {
  const key = id.trim().toLowerCase();
  return known(key) ?? (Object.hasOwn(ID_ALIASES, key) ? ID_ALIASES[key] : undefined);
}

/**
 * Which built-in icon an agent should get when its settings do not say: first from its `id`, then from the
 * program it runs (`claude`, or the package given to `npx`). Returns undefined for an agent we do not know.
 */
export function inferAgentIcon(agent: {
  id: string;
  command?: string;
  args?: readonly string[];
}): AgentIconId | undefined {
  const fromId = wholeId(agent.id) ?? words(agent.id).map(known).find(Boolean);
  if (fromId) return fromId;
  const program = (agent.command ?? "").split(/[\\/]/).pop() ?? "";
  const parts = [program, ...(agent.args ?? []).filter((a) => !a.startsWith("-"))];
  return parts.flatMap(words).map(known).find(Boolean);
}

/** A readable name from an id: a known agent's own name, or the id's words capitalised ("my-agent" is "My Agent"). */
export function inferAgentName(id: string): string {
  const match = wholeId(id);
  if (match) return AGENT_NAMES[match];
  const parts = words(id);
  if (parts.length === 0) return id;
  return parts
    .map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w[0]!.toUpperCase() + w.slice(1)))
    .join(" ");
}
