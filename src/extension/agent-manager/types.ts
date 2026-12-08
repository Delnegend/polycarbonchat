import type * as acp from "@agentclientprotocol/sdk/unstable";

import type { ElicitationField } from "../../shared/elicitation";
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

/** A question in the shape of a form that an agent is waiting on. */
export type PendingElicitation = {
  respond: (response: acp.CreateElicitationResponse) => void;
  /** The fields it asks for (a form question). */
  fields?: ElicitationField[];
  /** The page it points to (a page question). Kept here, so the chat never has to supply an address. */
  url?: string;
};

/** One open chat: what has happened in it, and the questions waiting for an answer. */
export type SessionRecord = {
  meta: SessionMeta;
  /** True while this window created the chat and nothing has been sent in it. Only such chats may be discarded. */
  fresh: boolean;
  events: SessionEvent[];
  pending: Map<string, (response: acp.RequestPermissionResponse) => void>;
  elicitations: Map<string, PendingElicitation>;
};
