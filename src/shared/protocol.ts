/**
 * The contract between the extension host (Node) and the chat webview (browser).
 * Only types and tiny pure helpers live here, so both sides can import it.
 */
import type * as acp from "@agentclientprotocol/sdk/unstable";

import type { AgentSuggestion } from "./agent-catalog";
import type { AgentSettings, AgentSettingsRequest } from "./agent-settings";
import type { McpSettings, McpSettingsRequest } from "./mcp-servers";
import type { SoundKind } from "./attention";
import type { BionicWeights } from "./bionic";
import type { DetailPreset } from "./detail";
import type { ElicitationAnswer, ElicitationRequest } from "./elicitation";
import type { Marks } from "./marks";

export type AgentConfig = {
  /** Stable key for the agent; saved preferences and chats are filed under it, so it should not change. */
  id: string;
  /** Shown in the chat. Left out, it is worked out from the id. */
  name?: string;
  /**
   * A built-in icon id, or an https or data:image link. Left out, it is worked out from the id (or the command).
   * `null` means no icon: the name is shown instead.
   */
  icon?: string | null;
  /** Omit for the bundled Claude Code or Codex adapter. */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
};

type AgentStatus = "idle" | "starting" | "ready" | "auth_required" | "error";

/**
 * How a message the user sent can be edited and sent again, for agents that have a way: "rewind" takes the message
 * and everything after it out of the same chat, "fork" opens a new chat as it was before the message. An agent with
 * neither has no edit (the button is not shown).
 */
export type EditKind = "rewind" | "fork";

export type AgentState = {
  id: string;
  name: string;
  icon?: string | null;
  /** How its messages can be edited, if they can. */
  editing?: EditKind;
  status: AgentStatus;
  error?: string;
  info?: acp.Implementation | null;
  capabilities?: acp.AgentCapabilities;
  authMethods?: acp.AuthMethod[];
};

export type SessionMeta = {
  sessionId: string;
  agentId: string;
  cwd: string;
  title?: string | null;
  /** A display label derived from the first saved prompt, not a title set by the agent. */
  promptTitle?: string;
  updatedAt?: string | null;
  /** True when the session lives in this window's memory (not only in the agent's history). */
  live: boolean;
};

/** Something the user attached to a prompt. */
export type Attachment =
  | { type: "file"; path: string; name: string }
  | {
      type: "selection";
      path: string;
      name: string;
      startLine: number;
      endLine: number;
      text: string;
    }
  | { type: "image"; name: string; mimeType: string; data: string };

export type TerminalSnapshot = {
  terminalId: string;
  command: string;
  output: string;
  truncated: boolean;
  exitStatus?: { exitCode?: number | null; signal?: string | null } | null;
};

export type SessionEventBody =
  | {
      type: "ready";
      modes?: acp.SessionModeState | null;
      configOptions?: acp.SessionConfigOption[] | null;
    }
  | {
      type: "update";
      update: acp.SessionUpdate;
      /** Set when the update belongs to a subagent's own session rather than the chat itself. */
      subagentId?: string;
    }
  | { type: "user_prompt"; messageId: string; text: string; attachments: Attachment[] }
  /**
   * The agent took a message of the user, and everything after it, out of the chat. `userIndex` counts the user's
   * messages from 0: it is the first one that is gone.
   */
  | { type: "rewound"; userIndex: number }
  /**
   * The recap an agent keeps of where the chat stands (see `shared/recap.ts`). `id` names it, so one that is told twice
   * is shown once; `when` is when it was written.
   */
  | { type: "recap"; id: string; text: string; when: string | null }
  /** The agent started working without a message from the user, say when a background command finished. */
  | { type: "turn_start" }
  | { type: "turn_end"; stopReason: acp.StopReason }
  /** The agent's process is gone, and what it had running in the background with it. */
  | { type: "tasks_lost" }
  | { type: "error"; message: string }
  | {
      type: "permission_request";
      requestId: string;
      toolCall: acp.ToolCallUpdate;
      options: acp.PermissionOption[];
    }
  | { type: "permission_resolved"; requestId: string }
  /** The agent asks a question in the shape of a form (see `shared/elicitation.ts`) and waits for the answer. */
  | { type: "elicitation_request"; request: ElicitationRequest }
  | { type: "elicitation_resolved"; requestId: string }
  | {
      type: "terminal";
      terminal: TerminalSnapshot;
      /** The `output` is only what was printed since the last update, to be added to what is held. */
      append?: boolean;
    };

export type SessionEvent = SessionEventBody & { at: number };

/** Choices that follow the user between chats: starred values and the last value picked per setting. */
export type Prefs = {
  /** Keyed by "agentId:configId". */
  favorites: Record<string, string[]>;
  /** Keyed by "agentId:configId"; applied to every new chat with that agent. */
  defaults: Record<string, string | boolean>;
};

/** The reasoning levels one model offers. Agents only reveal them once that model is selected. */
export type EffortInfo = {
  configId: string;
  name: string;
  options: { value: string; name: string; description?: string | null }[];
};

/** By model value; null means the model is known to offer no reasoning levels. */
export type ModelEfforts = Record<string, EffortInfo | null>;

export const prefKey = (agentId: string, configId: string): string => `${agentId}:${configId}`;

/** A file to suggest. `open` ones are open in an editor tab right now. */
export type FileHit = { path: string; name: string; dir: string; open?: boolean };

export type EditorContext = {
  workspaceName: string | null;
  folders: string[];
  /** Absolute path of the folder new sessions start in. */
  cwd: string;
};

/** Whether the sound and the desktop notification are on: neither is "off" in its setting. */
export type Alerts = { sound: boolean; notification: boolean };

export type SettingsPage = "chat" | "agents" | "mcp";

export type HostToWebview =
  | {
      type: "init";
      agents: AgentState[];
      sessions: SessionMeta[];
      context: EditorContext;
      surface: "sidebar" | "editor";
      defaultAgentId: string | null;
      prefs: Prefs;
      efforts: Record<string, ModelEfforts>;
      detail: DetailPreset;
      /** Bionic reading: `0` for off, otherwise the share of each word that is bold (see `shared/bionic.ts`). */
      bionic: number;
      /** The font weights bionic reading uses for the light text and the bold word starts. */
      bionicWeights: BionicWeights;
      alerts: Alerts;
      browserMcp: boolean;
      askAgents: boolean;
      /** The names and pins the user gave chats. */
      marks: Marks;
    }
  | { type: "agent"; agent: AgentState }
  | { type: "agents"; agents: AgentState[]; defaultAgentId: string | null; selectDefault?: true }
  | { type: "sessions"; agentId: string; sessions: SessionMeta[] }
  | { type: "session/meta"; meta: SessionMeta }
  | { type: "session/snapshot"; meta: SessionMeta; events: SessionEvent[] }
  /** Several events of one chat in a single message, so a fast stream crosses to the webview in few trips. */
  | { type: "session/events"; sessionId: string; events: SessionEvent[] }
  | { type: "session/removed"; sessionId: string }
  /** `focusId`, when sent on a request, is echoed only to that webview, on its focus or error. */
  | { type: "session/focus"; sessionId: string; focusId?: string }
  | { type: "files/results"; reqId: number; files: FileHit[] }
  | { type: "composer/attach"; attachment: Attachment }
  | { type: "context"; context: EditorContext }
  | { type: "prefs"; prefs: Prefs }
  | { type: "detail"; detail: DetailPreset }
  | { type: "bionic"; bionic: number }
  | { type: "bionic/weights"; weights: BionicWeights }
  | { type: "alerts"; alerts: Alerts }
  | { type: "browser-mcp"; enabled: boolean }
  | { type: "ask-agents"; enabled: boolean }
  | { type: "marks"; marks: Marks }
  /** The agents found on this computer that are not set up yet. Sent when asked for, and after each change. */
  | { type: "agents/found"; suggestions: AgentSuggestion[]; includeDismissed?: true }
  | { type: "settings/show" }
  | { type: "agent-settings"; settings: AgentSettings }
  | { type: "agent-settings/result"; requestId: string; saved: boolean; error?: string }
  | { type: "mcp-settings"; settings: McpSettings }
  | { type: "mcp-settings/result"; requestId: string; saved: boolean; error?: string }
  | { type: "efforts"; agentId: string; efforts: ModelEfforts; done: boolean }
  /**
   * Play a sound here, from this address. Used over Remote SSH and in dev containers, where the chat runs on the
   * user's own machine and the extension does not.
   */
  | { type: "sound"; kind: SoundKind; url: string }
  | { type: "toast"; level: "info" | "error"; message: string; focusId?: string };

export type WebviewToHost =
  | { type: "ready" }
  | { type: "agent/start"; agentId: string }
  | { type: "agent/restart"; agentId: string }
  | { type: "agent/authenticate"; agentId: string; methodId: string }
  | { type: "sessions/list"; agentId: string }
  | { type: "session/new"; agentId: string; focusId?: string }
  | { type: "session/open"; agentId: string; sessionId: string; focusId?: string }
  | { type: "session/close"; sessionId: string }
  /** Throw away a chat that was opened but never used. The host only does so if it is still untouched. */
  | { type: "session/discard"; sessionId: string }
  | { type: "session/delete"; agentId: string; sessionId: string }
  | {
      type: "session/prompt";
      sessionId: string;
      messageId: string;
      text: string;
      attachments: Attachment[];
    }
  | { type: "session/cancel"; sessionId: string; subagentId?: string }
  | { type: "task/stop"; sessionId: string; taskId: string }
  | { type: "session/mode"; sessionId: string; modeId: string }
  | { type: "session/config"; sessionId: string; configId: string; value: string | boolean }
  | { type: "permission/respond"; sessionId: string; requestId: string; optionId: string | null }
  | { type: "elicitation/respond"; sessionId: string; requestId: string; answer: ElicitationAnswer }
  /** Open the page an agent's question points to. Only the question's id is sent: the host knows the address. */
  | { type: "elicitation/open"; sessionId: string; requestId: string }
  | { type: "file/open"; path: string; line?: number }
  | { type: "diff/open"; path: string; oldText: string | null; newText: string }
  | { type: "files/search"; reqId: number; query: string }
  | {
      type: "prefs/favorite";
      agentId: string;
      configId: string;
      value: string;
      favorite: boolean;
    }
  | { type: "detail/set"; detail: DetailPreset }
  /** Start a new chat that is a copy of this one, from the same place in the conversation. */
  | { type: "session/fork"; sessionId: string }
  /**
   * Take a message of the user, and everything after it, out of the chat (agents that can "rewind"). `cursorId` is
   * the position the agent announced for the message; `userIndex` counts the user's messages from 0.
   */
  | { type: "session/rewind"; sessionId: string; cursorId: string; userIndex: number }
  /**
   * Open a new chat as it was before a message of the user (agents that can "fork"). The message is told by how many
   * of the user's messages come after it, and by its text, so the host can check it found the right one.
   */
  | {
      type: "session/edit-fork";
      sessionId: string;
      fromEnd: number;
      text: string;
      focusId?: string;
    }
  | { type: "bionic/set"; bionic: number }
  | { type: "bionic/weights/set"; weights: BionicWeights }
  /** Look for agents installed on this computer that are not set up yet. */
  | { type: "agents/scan"; includeDismissed?: true }
  /** Set up some of the agents that were found. Only ids: what is saved is worked out again by the host. */
  | { type: "agents/add"; ids: string[] }
  /** Stop offering some of the agents that were found. */
  | { type: "agents/dismiss"; ids: string[] }
  /** Turn the sound and/or the desktop notification on or off. What is left out stays as it is. */
  | { type: "alerts/set"; alerts: Partial<Alerts> }
  | { type: "browser-mcp/set"; enabled: boolean }
  | { type: "ask-agents/set"; enabled: boolean }
  /** Pin a chat to the top of the history, or let it go. */
  | { type: "marks/pin"; agentId: string; sessionId: string; pinned: boolean }
  /** Give a chat a name of the user's own. Null (or an empty name) goes back to the agent's title. */
  | { type: "marks/rename"; agentId: string; sessionId: string; name: string | null }
  | { type: "efforts/discover"; agentId: string }
  | {
      type: "session/model";
      sessionId: string;
      configId: string;
      value: string;
      /** Set right after the model changes, if the new model still offers it. */
      effort?: { configId: string; value: string };
    }
  | { type: "agent-settings/read" }
  | AgentSettingsRequest
  | { type: "agent-settings/open-json" }
  | { type: "mcp-settings/read" }
  | McpSettingsRequest
  | { type: "mcp-settings/open-json" }
  | { type: "editor/open" };
