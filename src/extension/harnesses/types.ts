import type { AgentConfig, EditKind, SessionMeta } from "../../shared/protocol";
import type { AgentConnection } from "../agent-connection";
import type { RecapRead } from "./claude-recap";

/** What is known about a running agent: how it is set up, and what it called itself when it started. */
export type AgentIdentity = {
  config: AgentConfig;
  info?: { name?: string | null } | null;
};

/** What an agent has going on apart from the user's own turns. */
export type BackgroundSnapshot = {
  /** The work running in the background. */
  jobs: { id: string; name: string }[];
  /** The chat's latest messages, newest first. */
  messages: { id: string; type: string }[];
};

/**
 * Special treatment for one particular agent, for things the Agent Client Protocol has no way to express.
 * Everything here may look at the agent's own files, so it must fail safe: when in doubt, do nothing.
 */
export type Harness = {
  id: string;
  /** Whether this is that agent, judged by what it says about itself and how it is launched. */
  matches(agent: AgentIdentity): boolean;
  /** Cleans up entries in the history list before display. Never modifies the agent's files. */
  filterHistory?(sessions: SessionMeta[], agent: AgentIdentity): Promise<SessionMeta[]>;
  /** How a message sent to this agent can be edited and sent again, if it can. Without it the chat has no edit. */
  editing?: EditKind;
  /**
   * What the agent asks the client to say about itself when it starts, in the client's capabilities (`_meta`), to
   * switch on extras it offers only to clients that ask.
   */
  clientMeta?: Record<string, unknown>;
  /** Extra data to send with every message (the prompt's `_meta`), for the extras `clientMeta` switched on. */
  promptMeta?(): Record<string, unknown>;
  /**
   * For an agent that says nothing over the protocol about what it leaves running (see `background-watch.ts`): asks
   * it. Throws when it cannot be asked.
   */
  background?(agent: AgentIdentity, sessionId: string): Promise<BackgroundSnapshot>;
  /**
   * The latest recap of a chat, for agents that keep one the protocol cannot carry. Never fails: a chat with none, or
   * a file that cannot be read, has no recap.
   */
  recap?(agent: AgentIdentity, chatId: string): Promise<RecapRead>;
  /** For "rewind": takes the message at the position out of the chat, and everything after it. Throws, saying why, if it cannot. */
  rewind?(conn: AgentConnection, sessionId: string, cursorId: string): Promise<void>;
  /**
   * For "fork": makes a new chat holding the conversation as it was before a message of the user, and returns its id.
   * The message is the one with `fromEnd` of the user's messages after it, and it must say `text`: otherwise the agent's
   * copy of the conversation is not what the chat shows, and nothing is done.
   */
  forkBefore?(
    agent: AgentIdentity,
    request: { sessionId: string; fromEnd: number; text: string },
  ): Promise<string>;
};
