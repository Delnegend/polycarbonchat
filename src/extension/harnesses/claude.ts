import { randomUUID } from "node:crypto";

import { usesBundledAdapter } from "../../shared/agents";
import type { AgentConnection } from "../agent-connection";
import { readRecap } from "./claude-recap";
import type { Harness } from "./types";

/**
 * Claude Code, through its ACP adapter (`@agentclientprotocol/claude-agent-acp`). The adapter offers extras to
 * JetBrains AIR, a client that says so when it starts (`_meta.jetbrains.air`), and any client may say so. Three are
 * used here:
 *
 * - `sessionRewind`: take a message and everything after it out of the same chat (`_session/rewind`). The adapter
 *   then also announces the position of each message, which the chat needs (the client capability `session.cursors`).
 * - `agentFileChangeReport`: with each message, ask for the list of files the agent changed in the task. It comes
 *   back as a `session_info_update`, and includes edits made by the agent's helpers.
 * - `asyncTasks`: say what is left running in the background, and when the agent starts a turn on its own (see
 *   `shared/tasks.ts`).
 */

/** What the adapter's `_session/rewind` answers. */
type RewindResult = { rewound: boolean; reason?: string };

/** Why a rewind was refused, in words for the user. */
export const REWIND_REFUSALS: Record<string, string> = {
  busy: "The agent is still working. Stop it first, then try again.",
  backgroundWork:
    "The agent still has work running in the background. Stop it first, then try again.",
  clearedContext: "This chat's context was cleared, so it cannot be rewound.",
  beforeCompaction:
    "That message is from before the chat's context was compacted, so the agent can no longer go back to it.",
  persistFailed: "The agent could not save the rewind, so nothing was changed.",
  providerRefused: "Claude Code refused to go back to that message, so nothing was changed.",
};

export const claude: Harness = {
  id: "claude",

  matches: ({ config }) =>
    usesBundledAdapter(config)?.id === "claude" ||
    /claude-(agent|code)-acp/.test([config.command, ...(config.args ?? [])].join(" ")),

  editing: "rewind",

  clientMeta: {
    jetbrains: {
      air: { version: 1, capabilities: ["sessionRewind", "agentFileChangeReport", "asyncTasks"] },
    },
  },

  promptMeta: () => ({
    jetbrains: {
      air: {
        version: 1,
        agentFileChangeReportRequest: { version: 1, requestId: randomUUID() },
      },
    },
  }),

  recap: (agent, chatId) => readRecap(agent.config, chatId),

  async rewind(conn: AgentConnection, sessionId: string, cursorId: string): Promise<void> {
    const result = await conn.agent.request<RewindResult, { sessionId: string; cursorId: string }>(
      "_session/rewind",
      { sessionId, cursorId },
    );
    if (!result.rewound) {
      throw new Error(
        REWIND_REFUSALS[result.reason ?? ""] ?? "The agent would not go back to that message.",
      );
    }
  },
};
