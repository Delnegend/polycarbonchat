import { usesBundledAdapter } from "../../shared/agents";
import type { Harness } from "./types";

/**
 * Codex, through its ACP adapter (`@agentclientprotocol/codex-acp`). Like Claude's (see `claude.ts`), it offers extras
 * to a client that says it is JetBrains AIR. One is used here:
 *
 * - `asyncTasks`: say which commands are left running in the background, so they can be listed and stopped (see
 *   `shared/tasks.ts`).
 */
export const codex: Harness = {
  id: "codex",

  matches: ({ config }) =>
    usesBundledAdapter(config)?.id === "codex" ||
    /codex-acp/.test([config.command, ...(config.args ?? [])].join(" ")),

  clientMeta: {
    jetbrains: { air: { version: 1, capabilities: ["asyncTasks"] } },
  },
};
