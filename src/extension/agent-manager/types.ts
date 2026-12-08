import type * as acp from "@agentclientprotocol/sdk/unstable";

import type { ResolvedAgent } from "../../shared/agents";
import type { AgentState, SessionEvent, SessionMeta } from "../../shared/protocol";
import type { AgentConnection } from "../agent-connection";

/** One configured agent: its settings, what the chat is told about it, and its process while it runs. */
export type Runtime = {
  config: ResolvedAgent;
  state: AgentState;
  conn: AgentConnection | null;
  starting: Promise<AgentConnection> | null;
};

/** One open chat: what has happened in it, and the permission questions waiting for an answer. */
export type SessionRecord = {
  meta: SessionMeta;
  /** True while this window created the chat and nothing has been sent in it. Only such chats may be discarded. */
  fresh: boolean;
  events: SessionEvent[];
  pending: Map<string, (response: acp.RequestPermissionResponse) => void>;
};
