import { resolveAgent } from "@shared/agents";
import type { AgentConfig, AgentState } from "@shared/protocol";

export const CWD = "/home/dev/projects/acme-app";

// What a user would write in `polycarbonchat.agents`. The names and icons are worked out by the same function the
// real extension uses, so this harness shows exactly what the real chat would.
const AGENT_SETTINGS: AgentConfig[] = [
  { id: "opencode", command: "opencode", args: ["acp"] },
  { id: "claude", command: "npx", args: ["-y", "@agentclientprotocol/claude-agent-acp"] },
  { id: "codex", command: "npx", args: ["-y", "@agentclientprotocol/codex-acp"] },
  {
    id: "custom",
    name: "My agent",
    // An image link, as a user could set it.
    icon: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><circle cx='8' cy='8' r='7' fill='%23e5534b'/></svg>",
    command: "my-agent",
  },
  { id: "omp", command: "omp", args: ["acp"] },
  // Not a known agent: the name is made from the id and, with no icon, the name is shown instead.
  { id: "aider", command: "aider" },
];

export const AGENTS: AgentState[] = AGENT_SETTINGS.map(resolveAgent).map(({ id, name, icon }) => ({
  id,
  name,
  icon,
  status: "idle",
  ...(id === "opencode"
    ? {
        info: { name: "OpenCode", version: "2.4.5" },
        capabilities: {
          loadSession: true,
          promptCapabilities: { image: true, embeddedContext: true },
          // `fork` is experimental, so the SDK's standard type does not list it.
          sessionCapabilities: { list: {}, delete: {}, close: {}, fork: {} } as never,
        },
      }
    : {}),
}));

/** The name and icon the chat shows for an agent, worked out the way the host does. */
export function pickNameAndIcon(config: AgentConfig): { name: string; icon: string | null } {
  const { name, icon } = resolveAgent(config);
  return { name, icon };
}

export const MODEL_OPTIONS = [
  { value: "opencode/big-pickle", name: "OpenCode / Big Pickle" },
  { value: "opencode/flint-40b-free", name: "OpenCode / Flint 40B Free" },
  { value: "anthropic/claude-haiku-5-5", name: "Anthropic / Claude Haiku 5.5" },
  { value: "anthropic/claude-sonnet-5-5", name: "Anthropic / Claude Sonnet 5.5" },
  { value: "anthropic/claude-opus-5-5", name: "Anthropic / Claude Opus 5.5" },
  { value: "openai/gpt-6.2", name: "OpenAI / GPT-6.2" },
  { value: "openai/gpt-6.2-mini", name: "OpenAI / GPT-6.2 mini" },
  { value: "mistral/mistral-large", name: "Mistral / Mistral Large" },
  { value: "mistral/mistral-small", name: "Mistral / Mistral Small" },
];

/** Like opencode: only some models offer a reasoning level, and the agent only reveals it once selected. */
export const THINKING_MODELS = new Set([
  "anthropic/claude-sonnet-5-5",
  "anthropic/claude-opus-5-5",
  "openai/gpt-6.2",
  "mistral/mistral-large",
]);

export const EFFORT_CHOICES = [
  { value: "low", name: "Low", description: "Quick answers, little reasoning" },
  { value: "medium", name: "Medium", description: "Balanced" },
  { value: "high", name: "High", description: "Thinks longer on hard problems" },
];

export const OLD_CODE = `export function greet(name) {
  console.log("Hello " + name);
}

export function farewell(name) {
  console.log("Bye " + name);
}
`;

export const NEW_CODE = `export function greet(name: string): string {
  return \`Hello, \${name}!\`;
}

export function farewell(name: string): string {
  return \`Goodbye, \${name}.\`;
}
`;

/** The chats an agent lists from its own history, newest first, as the start page's "Recent" shows them. */
export function oldChats(agentId: string) {
  return [
    {
      sessionId: "old-1",
      agentId,
      cwd: CWD,
      title: "Fix flaky login test",
      updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
      live: false,
    },
    {
      sessionId: "old-2",
      agentId,
      cwd: CWD,
      title: "Add pagination to the users table",
      updatedAt: new Date(Date.now() - 86_400_000 * 2).toISOString(),
      live: false,
    },
    {
      sessionId: "old-3",
      agentId,
      cwd: CWD,
      title: "Explain the billing module",
      updatedAt: new Date(Date.now() - 86_400_000 * 9).toISOString(),
      live: false,
    },
  ];
}

/** The files an @ mention can find, relative to the folder. */
export const WORKSPACE_FILES = [
  "src/greet.ts",
  "src/index.ts",
  "src/api/users.ts",
  "README.md",
  "package.json",
];
