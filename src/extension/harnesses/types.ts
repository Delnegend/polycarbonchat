import type { AgentConfig, SessionMeta } from "../../shared/protocol";

/** What is known about a running agent: how it is set up, and what it called itself when it started. */
export type AgentIdentity = {
  config: AgentConfig;
  info?: { name?: string | null } | null;
};

/**
 * Special treatment for one particular agent, for things the Agent Client Protocol has no way to express.
 * Everything here may look at the agent's own files, so it must fail safe: when in doubt, do nothing.
 */
export type Harness = {
  id: string;
  /** Whether this is that agent, judged by what it says about itself and how it is launched. */
  matches(agent: AgentIdentity): boolean;
  /** Takes entries out of the history list that should not be shown. Never deletes anything. */
  filterHistory?(sessions: SessionMeta[], agent: AgentIdentity): Promise<SessionMeta[]>;
};
