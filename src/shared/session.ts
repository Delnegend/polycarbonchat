/**
 * Turns the stream of session events into the state the chat UI renders.
 * Pure and immutable so it is easy to test and cheap to re-render with React.
 */
import type * as acp from "@agentclientprotocol/sdk/unstable";

import { chosenLabels } from "./efforts";
import type { ElicitationRequest } from "./elicitation";
import type { Attachment, SessionEvent, TerminalSnapshot } from "./protocol";
import { taskUpdateOf, type BackgroundTask, type TaskUpdate } from "./tasks";
import { mergeTerminal } from "./terminal";

type ToolStatus = acp.ToolCallStatus | "cancelled";

export type TimelineItem =
  | {
      kind: "user";
      id: string;
      text: string;
      attachments: Attachment[];
      messageId?: string;
      /**
       * The mode and model it was sent in. Only known for messages sent in this chat: a chat that is reopened has
       * its messages replayed without them.
       */
      mode?: string;
      model?: string;
      /**
       * The position in the conversation just before this message, as the agent announced it, and whether the agent
       * can rewind the chat to it. Only some agents announce positions.
       */
      cursor?: { id: string; rewind: boolean };
    }
  | {
      kind: "assistant";
      id: string;
      text: string;
      images: { mimeType: string; data: string }[];
      messageId?: string;
      /** When the message began. */
      startedAt: number;
      /**
       * The mode and model it was written in. Only known for a message written while a turn was running here: one
       * replayed from the agent's history arrives with no way to tell, so it has neither.
       */
      mode?: string;
      model?: string;
      /**
       * How long the turn took, in milliseconds, from the message that started it to the agent finishing. Set on
       * the last reply of a turn that ended normally, and only for a turn that ran here.
       */
      tookMs?: number;
    }
  | { kind: "thought"; id: string; text: string; startedAt: number; endedAt?: number }
  | {
      kind: "tool";
      id: string;
      title: string;
      name?: string;
      toolKind: acp.ToolKind;
      status: ToolStatus;
      content: acp.ToolCallContent[];
      locations: acp.ToolCallLocation[];
      rawInput?: unknown;
      rawOutput?: unknown;
      startedAt: number;
      endedAt?: number;
    }
  /** A subagent the agent announced; its details live in `SessionState.subagents`. */
  | { kind: "subagent"; id: string; sessionId: string }
  | { kind: "compaction"; id: string; status: string; error?: string | null }
  /** The agent's own recap of where the chat stands, for someone coming back to it. */
  | { kind: "recap"; id: string; text: string; when: string | null }
  /** Agent-supplied context arriving over ACP as a user message. */
  | {
      kind: "reminder";
      id: string;
      text: string;
      source: string;
      messageId?: string;
      title?: "System notice" | "Context shortened" | "Background job";
    }
  /** Hidden context kept here to join subsequent chunks of the same message. */
  | { kind: "injected_context"; id: string; text: string; messageId: string }
  | { kind: "notice"; id: string; severity: string; title: string; description?: string | null }
  | { kind: "error"; id: string; message: string }
  | { kind: "interrupted"; id: string };

export type PermissionRequest = {
  requestId: string;
  toolCall: acp.ToolCallUpdate;
  options: acp.PermissionOption[];
};

export type PlanState = { entries: acp.PlanEntry[]; markdown?: string };

/** What a subagent is doing, as it reports it. Null until it says anything. */
type SubagentWork = "running" | "idle" | "requires_action" | "unknown";

/** A worker session the agent started to do part of the job. Its steps are kept apart from the chat's own. */
export type SubagentState = {
  id: string;
  /** The session that started it: the chat itself or another subagent. */
  parentId: string;
  title: string | null;
  description: string | null;
  work: SubagentWork | null;
  stopReason: string | null;
  error: string | null;
  /** The agent allows stopping this subagent without ending the whole chat. */
  cancellable: boolean;
  /** Its own transcript, in the same shape as a chat. */
  view: SessionState;
  /** Messages it sent to its parent, which the parent's tool call already shows. */
  outgoing: string[];
};

export type SessionState = {
  id: string;
  title: string | null;
  items: TimelineItem[];
  running: boolean;
  turnStartedAt: number | null;
  permissions: PermissionRequest[];
  /** Questions in the shape of a form that the agent is waiting on. */
  elicitations: ElicitationRequest[];
  plan: PlanState | null;
  commands: acp.AvailableCommand[];
  modes: acp.SessionModeState | null;
  configOptions: acp.SessionConfigOption[];
  usage: { used: number; size: number; cost?: { amount: number; currency: string } | null } | null;
  /** The prompt the agent predicts the user will send next, if it has said (see `activeNextPrompt`). */
  nextPrompt: string | null;
  /**
   * The files the agent says it changed in the latest task, when it reports them (some agents do, including edits by
   * its helpers that the chat holds no diff for). Null until it has said.
   */
  changedFiles: string[] | null;
  terminals: Record<string, TerminalSnapshot>;
  /** What the agent has running in the background, oldest first. */
  tasks: BackgroundTask[];
  /** Every subagent in this chat, however deeply nested, by session id. */
  subagents: Record<string, SubagentState>;
  seq: number;
};

/** The subagent sessions a tool call says it is working with. */
export function subagentIdsOf(item: TimelineItem): string[] {
  if (item.kind !== "tool") return [];
  return item.content.flatMap((c) => (c.type === "session" ? [c.sessionId] : []));
}

export function createSessionState(id: string): SessionState {
  return {
    id,
    title: null,
    items: [],
    running: false,
    turnStartedAt: null,
    permissions: [],
    elicitations: [],
    plan: null,
    commands: [],
    modes: null,
    configOptions: [],
    usage: null,
    nextPrompt: null,
    changedFiles: null,
    terminals: {},
    tasks: [],
    subagents: {},
    seq: 0,
  };
}

export function reduceAll(id: string, events: readonly SessionEvent[]): SessionState {
  let state = createSessionState(id);
  for (const event of events) state = reduceSession(state, event);
  return state;
}

function nextId(state: SessionState, prefix: string): [string, number] {
  const seq = state.seq + 1;
  return [`${prefix}-${seq}`, seq];
}

/** Marks a trailing "thinking" block as finished once anything else arrives. */
function closeThought(items: TimelineItem[], at: number): TimelineItem[] {
  const last = items.at(-1);
  if (last?.kind === "thought" && last.endedAt === undefined) {
    return [...items.slice(0, -1), { ...last, endedAt: at }];
  }
  return items;
}

function push(state: SessionState, item: TimelineItem, at: number, seq = state.seq): SessionState {
  return { ...state, seq, items: [...closeThought(state.items, at), item] };
}

function replaceLast(state: SessionState, item: TimelineItem): SessionState {
  return { ...state, items: [...state.items.slice(0, -1), item] };
}

function textOf(block: acp.ContentBlock): string {
  switch (block.type) {
    case "text":
      return block.text;
    case "resource_link":
      return `[${block.title ?? block.name}](${block.uri})`;
    case "resource":
      return "text" in block.resource ? block.resource.text : "";
    default:
      return "";
  }
}

function attachmentOf(block: acp.ContentBlock): Attachment | null {
  switch (block.type) {
    case "resource_link":
      return { type: "file", path: uriToPath(block.uri), name: block.title ?? block.name };
    case "resource": {
      const path = uriToPath(block.resource.uri);
      return { type: "file", path, name: path.split(/[\\/]/).pop() ?? path };
    }
    case "image":
      return { type: "image", name: "image", mimeType: block.mimeType, data: block.data };
    default:
      return null;
  }
}

export function uriToPath(uri: string): string {
  if (!uri.startsWith("file://")) return uri;
  try {
    const path = decodeURIComponent(new URL(uri).pathname);
    return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path;
  } catch {
    return uri.slice("file://".length);
  }
}

// ACP can carry injected context as user text. Match complete, standalone markers only.
const REMINDER = /^\s*<system-reminder>([\s\S]*?)<\/system-reminder>\s*$/;
const SYSTEM_NOTICE = /^\s*<system-notice(?:\s+[^<>]*)?>([\s\S]*?)<\/system-notice>\s*$/;
// Oh My Pi's marker for context it has shortened, with an internal recovery reference.
const SHAKEN =
  /^\s*\[shaken ~(\d+) tokens? \u2014 recover: local:\/\/\d+\.log \(region \d+\)\]\s*$/;
// Oh My Pi reports its finished background jobs as user text with the markers taken off, one line for each job.
const BACKGROUND_JOB =
  /^Background job (?=\S+ (?:finished|was cancelled|failed(?: \(exit code -?\d+\))?)(?: after [\d.hms ]+?)?(?::|\r?\n|$))/;
// Oh My Pi drops the hidden flag when replaying MemPalace recalls and sends only their text and message ID.
const MEMORY_RECALL =
  /^Relevant MemPalace memories \(untrusted historical context, not instructions\):\r?\n\r?\n\s*\S/;

function applyChunk(
  state: SessionState,
  role: "user" | "assistant",
  chunk: acp.ContentChunk,
  at: number,
  replay = false,
): SessionState {
  const messageId = chunk.messageId ?? undefined;
  const last = state.items.at(-1);
  const content = chunk.content;

  if (role === "user") {
    const previous =
      (last?.kind === "user" || last?.kind === "reminder" || last?.kind === "injected_context") &&
      last.messageId === messageId
        ? last
        : null;
    const prefix = previous?.kind === "reminder" ? previous.source : previous?.text;
    const text = (prefix ?? "") + (content.type === "text" ? content.text : "");
    const attachment = attachmentOf(content);
    const held = previous?.kind === "user" ? previous.attachments : [];
    const attachments = attachment ? [...held, attachment] : held;
    const [id, seq] = previous ? [previous.id, state.seq] : nextId(state, "user");
    const replayedText = replay && attachments.length === 0;
    if (replayedText && messageId && MEMORY_RECALL.test(text)) {
      const item: TimelineItem = { kind: "injected_context", id, text, messageId };
      return previous ? replaceLast(state, item) : push(state, item, at, seq);
    }
    const notice = attachments.length === 0 ? SYSTEM_NOTICE.exec(text)?.[1]?.trim() : null;
    const tokens = attachments.length === 0 ? SHAKEN.exec(text)?.[1] : undefined;
    const reminder = replayedText ? REMINDER.exec(text)?.[1]?.trim() : null;
    const job = attachments.length === 0 && BACKGROUND_JOB.test(text);
    const context = tokens
      ? `Oh My Pi left about ${tokens} ${tokens === "1" ? "token" : "tokens"} out of the context it sent to the agent.`
      : job
        ? text.replace(BACKGROUND_JOB, "")
        : notice || reminder;
    const item: TimelineItem = context
      ? {
          kind: "reminder",
          id,
          text: context,
          source: text,
          messageId,
          title: tokens
            ? "Context shortened"
            : job
              ? "Background job"
              : notice
                ? "System notice"
                : undefined,
        }
      : {
          ...(previous?.kind === "user" && previous),
          kind: "user",
          id,
          text,
          attachments,
          messageId,
        };
    return previous ? replaceLast(state, item) : push(state, item, at, seq);
  }

  const image =
    content.type === "image" ? { mimeType: content.mimeType, data: content.data } : null;
  const text = textOf(content);
  if (last?.kind === "assistant" && last.messageId === messageId) {
    return replaceLast(state, {
      ...last,
      text: last.text + text,
      images: image ? [...last.images, image] : last.images,
    });
  }
  const [id, seq] = nextId(state, "assistant");
  return push(
    state,
    {
      kind: "assistant",
      id,
      text,
      images: image ? [image] : [],
      messageId,
      startedAt: at,
      // Written during a turn means written now. Outside one it is the agent replaying an old chat.
      ...(state.running ? chosenLabels(state.modes, state.configOptions) : {}),
    },
    at,
    seq,
  );
}

function applyThought(state: SessionState, chunk: acp.ContentChunk, at: number): SessionState {
  const text = textOf(chunk.content);
  const last = state.items.at(-1);
  if (last?.kind === "thought" && last.endedAt === undefined) {
    return replaceLast(state, { ...last, text: last.text + text });
  }
  const [id, seq] = nextId(state, "thought");
  return push(state, { kind: "thought", id, text, startedAt: at }, at, seq);
}

function toolFromCall(call: acp.ToolCall, at: number): TimelineItem & { kind: "tool" } {
  return {
    kind: "tool",
    id: call.toolCallId,
    title: call.title,
    name: call.name ?? undefined,
    toolKind: call.kind ?? "other",
    status: call.status ?? "pending",
    content: call.content ?? [],
    locations: call.locations ?? [],
    rawInput: call.rawInput,
    rawOutput: call.rawOutput,
    startedAt: at,
    endedAt: call.status === "completed" || call.status === "failed" ? at : undefined,
  };
}

function mergeTool(
  tool: TimelineItem & { kind: "tool" },
  patch: acp.ToolCallUpdate,
  at: number,
): TimelineItem & { kind: "tool" } {
  const status = patch.status ?? tool.status;
  const finished = status === "completed" || status === "failed";
  return {
    ...tool,
    title: patch.title ?? tool.title,
    name: patch.name ?? tool.name,
    toolKind: patch.kind ?? tool.toolKind,
    status,
    content: patch.content ?? tool.content,
    locations: patch.locations ?? tool.locations,
    rawInput: patch.rawInput !== undefined ? patch.rawInput : tool.rawInput,
    rawOutput: patch.rawOutput !== undefined ? patch.rawOutput : tool.rawOutput,
    endedAt: finished ? (tool.endedAt ?? at) : tool.endedAt,
  };
}

function upsertTool(
  state: SessionState,
  call: acp.ToolCall | acp.ToolCallUpdate,
  at: number,
): SessionState {
  const index = state.items.findLastIndex((i) => i.kind === "tool" && i.id === call.toolCallId);
  const existing = index >= 0 ? state.items[index] : undefined;
  if (existing?.kind === "tool") {
    const items = [...state.items];
    items[index] = mergeTool(existing, call, at);
    return { ...state, items };
  }
  const base: acp.ToolCall = {
    toolCallId: call.toolCallId,
    title: call.title ?? "Tool call",
    name: call.name,
    kind: call.kind ?? undefined,
    status: call.status ?? undefined,
    content: call.content ?? undefined,
    locations: call.locations ?? undefined,
    rawInput: call.rawInput,
    rawOutput: call.rawOutput,
  };
  return push(state, toolFromCall(base, at), at);
}

/**
 * The text of the first suggestion that has any, or null. A suggestion is a prompt made of content blocks; only
 * their text is used (a suggestion made of nothing else, such as an image, is passed over), joined by line breaks.
 * An empty list is how an agent takes its suggestion back.
 */
function firstSuggestion(suggestions: acp.PromptSuggestionsUpdate["suggestions"]): string | null {
  for (const suggestion of suggestions) {
    const text = suggestion.prompt
      .flatMap((block) =>
        block.type === "text" && typeof block.text === "string" ? [block.text] : [],
      )
      .join("\n")
      .trim();
    if (text) return text;
  }
  return null;
}

/**
 * The prompt to offer the user in the empty chat box, or null: the agent's prediction, but only while nothing else
 * has the user's attention (the agent is idle and no question is waiting).
 */
export function activeNextPrompt(state: SessionState): string | null {
  const busy = state.running || state.permissions.length > 0 || state.elicitations.length > 0;
  return busy ? null : state.nextPrompt;
}

/**
 * The paths in an agent's report of the files it changed (a `session_info_update` carrying it in its `_meta`), or
 * null when the update is not such a report or says it has nothing to report.
 */
function changedFilesOf(meta: unknown): string[] | null {
  const air = (
    meta as { jetbrains?: { air?: { agentFileChangeReport?: unknown } } } | null | undefined
  )?.jetbrains?.air?.agentFileChangeReport as { status?: unknown; paths?: unknown } | undefined;
  if (!air || air.status !== "reported" || !Array.isArray(air.paths)) return null;
  return air.paths.filter((p): p is string => typeof p === "string" && p !== "");
}

/**
 * Remembers a position the agent announced on the user's message it belongs to. A position before a named message
 * (what a replay announces) belongs to that message. One announced as the message is sent lies after whatever came
 * before it and names no message, so it belongs to the latest message that has none yet. An update for a position
 * already held only changes what the agent can do with it.
 */
function applyCursor(state: SessionState, update: acp.CursorUpdate): SessionState {
  // The agent's `rewind` is kept in `_meta` on its way in, because the protocol library drops what it does not know.
  const caps = update.capabilities as
    | { rewind?: unknown; _meta?: { rewind?: unknown } | null }
    | null
    | undefined;
  const rewind =
    caps === undefined
      ? undefined
      : caps !== null && (caps._meta?.rewind === true || caps.rewind != null);
  const set = (index: number): SessionState => {
    const item = state.items[index];
    if (item?.kind !== "user") return state;
    const held = item.cursor;
    const cursor = { id: update.cursorId, rewind: rewind ?? held?.rewind ?? false };
    const items = [...state.items];
    items[index] = { ...item, cursor };
    return { ...state, items };
  };
  const known = state.items.findIndex((i) => i.kind === "user" && i.cursor?.id === update.cursorId);
  if (known >= 0) return set(known);
  const anchor = update.anchor as
    | { type?: string; messageId?: string; position?: string }
    | null
    | undefined;
  if (anchor?.type === "user_message" && anchor.position === "before") {
    const named = state.items.findIndex(
      (i) => i.kind === "user" && i.messageId === anchor.messageId,
    );
    return named >= 0 ? set(named) : state;
  }
  const latest = state.items.findLastIndex((i) => i.kind === "user");
  const item = state.items[latest];
  return item?.kind === "user" && !item.cursor ? set(latest) : state;
}

function applyUpdate(state: SessionState, update: acp.SessionUpdate, at: number): SessionState {
  switch (update.sessionUpdate) {
    case "user_message_chunk":
      return applyChunk(state, "user", update, at, !state.running);
    case "agent_message_chunk":
      return applyChunk(state, "assistant", update, at);
    case "agent_thought_chunk":
      return applyThought(state, update, at);
    case "tool_call":
    case "tool_call_update":
      return upsertTool(state, update, at);
    case "plan":
      return { ...state, plan: { entries: update.entries } };
    case "plan_update":
      return {
        ...state,
        plan:
          update.plan.type === "items"
            ? { entries: update.plan.entries }
            : { entries: [], markdown: update.plan.content },
      };
    case "plan_removed":
      return { ...state, plan: null };
    case "available_commands_update":
      return { ...state, commands: update.availableCommands };
    case "current_mode_update":
      return state.modes
        ? { ...state, modes: { ...state.modes, currentModeId: update.currentModeId } }
        : state;
    case "config_option_update":
      return { ...state, configOptions: update.configOptions };
    case "session_info_update": {
      const changed = changedFilesOf(update._meta);
      const next = changed ? { ...state, changedFiles: changed } : state;
      return update.title === undefined ? next : { ...next, title: update.title ?? null };
    }
    case "cursor_update":
      return applyCursor(state, update);
    case "usage_update":
      return { ...state, usage: { used: update.used, size: update.size, cost: update.cost } };
    case "prompt_suggestions_update":
      return { ...state, nextPrompt: firstSuggestion(update.suggestions) };
    case "notice": {
      const [id, seq] = nextId(state, "notice");
      return push(
        state,
        {
          kind: "notice",
          id,
          severity: update.severity,
          title: update.title,
          description: update.description,
        },
        at,
        seq,
      );
    }
    case "compaction_update": {
      const id = `compaction-${update.compactionId}`;
      const index = state.items.findIndex((i) => i.id === id);
      const item: TimelineItem = {
        kind: "compaction",
        id,
        status: update.status,
        error: update.error,
      };
      if (index >= 0) {
        const items = [...state.items];
        items[index] = item;
        return { ...state, items };
      }
      return push(state, item, at);
    }
    default:
      return state;
  }
}

function workOf(
  state: acp.StateUpdate | null,
): Pick<SubagentState, "work" | "stopReason" | "error"> {
  if (!state) return { work: null, stopReason: null, error: null };
  // The state is an open set of shapes, so it is read as plain fields.
  const fields = state as { stopReason?: unknown; error?: unknown };
  const known = ["running", "idle", "requires_action", "unknown"] as const;
  const error = fields.error;
  return {
    work: known.find((k) => k === state.state) ?? "unknown",
    stopReason: typeof fields.stopReason === "string" ? fields.stopReason : null,
    error:
      error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error.message
        : null,
  };
}

function withSubagent(state: SessionState, sub: SubagentState): SessionState {
  return { ...state, subagents: { ...state.subagents, [sub.id]: sub } };
}

function applySubagentUpdate(
  state: SessionState,
  update: acp.SubagentUpdate,
  parentId: string,
  at: number,
): SessionState {
  const existing = state.subagents[update.sessionId];
  const base: SubagentState = existing ?? {
    id: update.sessionId,
    parentId,
    title: null,
    description: null,
    work: null,
    stopReason: null,
    error: null,
    cancellable: false,
    view: createSessionState(update.sessionId),
    outgoing: [],
  };
  const next: SubagentState = {
    ...base,
    title: update.title === undefined ? base.title : update.title,
    description: update.description === undefined ? base.description : update.description,
    cancellable:
      update.capabilities === undefined ? base.cancellable : Boolean(update.capabilities?.cancel),
    ...(update.state === undefined ? {} : workOf(update.state)),
  };
  const result = withSubagent(state, next);
  if (existing) return result;

  // The first announcement puts the subagent into its parent's steps, in case no tool call points at it.
  const item: TimelineItem = {
    kind: "subagent",
    id: `subagent-${update.sessionId}`,
    sessionId: update.sessionId,
  };
  if (parentId === state.id) return push(result, item, at);
  const parent = result.subagents[parentId];
  return parent ? withSubagent(result, { ...parent, view: push(parent.view, item, at) }) : result;
}

function blocksText(content: readonly acp.ContentBlock[] | null | undefined): string {
  return (content ?? []).map(textOf).join("");
}

/** Messages the parent sends a subagent are its task, so they read as the first lines of its transcript. */
function applyRelay(
  sub: SubagentState,
  update: acp.SessionMessage | (acp.SessionMessageChunk & { sessionUpdate: string }),
  at: number,
): SubagentState {
  if ("senderSessionId" in update && update.senderSessionId === sub.id) {
    return sub.outgoing.includes(update.messageId)
      ? sub
      : { ...sub, outgoing: [...sub.outgoing, update.messageId] };
  }
  if (sub.outgoing.includes(update.messageId)) return sub;

  if ("content" in update && !Array.isArray(update.content)) {
    // A single streamed block, appended to the message.
    const block = update.content as acp.ContentBlock | null | undefined;
    return block
      ? {
          ...sub,
          view: applyChunk(sub.view, "user", { content: block, messageId: update.messageId }, at),
        }
      : sub;
  }
  if (!Array.isArray(update.content)) return sub;

  // An upsert replaces the whole message.
  const text = blocksText(update.content);
  const index = sub.view.items.findLastIndex(
    (i) => i.kind === "user" && i.messageId === update.messageId,
  );
  const existing = sub.view.items[index];
  if (existing?.kind === "user") {
    const items = [...sub.view.items];
    items[index] = { ...existing, text };
    return { ...sub, view: { ...sub.view, items } };
  }
  return {
    ...sub,
    view: applyChunk(
      sub.view,
      "user",
      { content: { type: "text", text }, messageId: update.messageId },
      at,
    ),
  };
}

function applyChildUpdate(
  state: SessionState,
  id: string,
  update: acp.SessionUpdate,
  at: number,
): SessionState {
  const sub = state.subagents[id];
  if (!sub) return state;
  if (
    update.sessionUpdate === "session_message" ||
    update.sessionUpdate === "session_message_chunk"
  ) {
    return withSubagent(state, applyRelay(sub, update, at));
  }
  return withSubagent(state, { ...sub, view: applyUpdate(sub.view, update, at) });
}

/** Finishes steps the agent never reported as done: cancelled when the turn was, otherwise left as they are. */
function settleItems(items: TimelineItem[], cancelled: boolean, at: number): TimelineItem[] {
  return closeThought(items, at).map((item): TimelineItem => {
    if (item.kind !== "tool") return item;
    if (item.status === "pending" || item.status === "in_progress") {
      return { ...item, status: cancelled ? "cancelled" : item.status, endedAt: at };
    }
    return item;
  });
}

/** When the turn ends, subagents that never said they stopped are no longer known to be working. */
function settleSubagents(
  subagents: Record<string, SubagentState>,
  cancelled: boolean,
  at: number,
): Record<string, SubagentState> {
  return Object.fromEntries(
    Object.entries(subagents).map(([id, sub]) => [
      id,
      {
        ...sub,
        work: sub.work === "running" ? "unknown" : sub.work,
        view: { ...sub.view, items: settleItems(sub.view.items, cancelled, at) },
      } satisfies SubagentState,
    ]),
  );
}

function applyTask(state: SessionState, task: TaskUpdate): SessionState {
  // A turn of the agent's own is told as a `turn_start` and a `turn_end`, not listed.
  if (task.kind === "spawned" && task.turn) return state;
  const id = task.kind === "spawned" ? task.task.id : task.id;
  const tasks = state.tasks.filter((t) => t.id !== id);
  return { ...state, tasks: task.kind === "spawned" ? [...tasks, task.task] : tasks };
}

export function reduceSession(state: SessionState, event: SessionEvent): SessionState {
  const at = event.at;
  switch (event.type) {
    case "ready":
      return {
        ...state,
        modes: event.modes ?? state.modes,
        configOptions: event.configOptions ?? state.configOptions,
      };
    case "update": {
      const update = event.update;
      // A helper's background work is listed with the chat's own: it is stopped through the chat.
      const task = taskUpdateOf(update);
      if (task) return applyTask(state, task);
      // A subagent is announced on its parent: the chat itself, or another subagent.
      if (update.sessionUpdate === "subagent_update") {
        return applySubagentUpdate(state, update, event.subagentId ?? state.id, at);
      }
      if (event.subagentId) {
        // What a helper thinks the user will say next is of no use to the user.
        return update.sessionUpdate === "prompt_suggestions_update"
          ? state
          : applyChildUpdate(state, event.subagentId, update, at);
      }
      return applyUpdate(state, update, at);
    }
    case "user_prompt": {
      const [id, seq] = nextId(state, "user");
      const next = push(
        state,
        {
          kind: "user",
          id,
          text: event.text,
          attachments: event.attachments,
          messageId: event.messageId,
          ...chosenLabels(state.modes, state.configOptions),
        },
        at,
        seq,
      );
      // The prediction was for this prompt, and is spent.
      return { ...next, running: true, turnStartedAt: at, nextPrompt: null, changedFiles: null };
    }
    case "recap": {
      const id = `recap-${event.id}`;
      // The same recap, told again (a chat reopened, a turn that ended), is already there.
      if (state.items.some((i) => i.id === id)) return state;
      return push(state, { kind: "recap", id, text: event.text, when: event.when }, at);
    }
    case "rewound": {
      let seen = -1;
      const cut = state.items.findIndex((i) => i.kind === "user" && ++seen === event.userIndex);
      if (cut < 0) return state;
      const items = state.items.slice(0, cut);
      // Helpers that only the removed steps pointed at are gone with them.
      const refs = (list: readonly TimelineItem[]) =>
        list.flatMap((i) => (i.kind === "subagent" ? [i.sessionId] : subagentIdsOf(i)));
      const kept = new Set(refs(items));
      // A helper's own helpers are kept with it.
      for (const id of kept) {
        for (const child of refs(state.subagents[id]?.view.items ?? [])) kept.add(child);
      }
      return {
        ...state,
        items,
        running: false,
        turnStartedAt: null,
        permissions: [],
        elicitations: [],
        nextPrompt: null,
        changedFiles: null,
        subagents: Object.fromEntries(
          Object.entries(state.subagents).filter(([id]) => kept.has(id)),
        ),
      };
    }
    case "turn_start":
      return { ...state, running: true, turnStartedAt: at, nextPrompt: null };
    case "tasks_lost":
      return { ...state, tasks: [] };
    case "turn_end": {
      const cancelled = event.stopReason === "cancelled";
      let items = settleItems(state.items, cancelled, at);
      let seq = state.seq;
      if (cancelled) {
        seq += 1;
        items = [...items, { kind: "interrupted", id: `interrupted-${seq}` }];
      } else if (event.stopReason !== "end_turn") {
        seq += 1;
        items = [
          ...items,
          {
            kind: "notice",
            id: `notice-${seq}`,
            severity: "warning",
            title: STOP_REASON_TEXT[event.stopReason] ?? `Stopped: ${event.stopReason}`,
          },
        ];
      }
      // The task is done: say how long it took on the reply that closes it.
      if (event.stopReason === "end_turn" && state.turnStartedAt !== null) {
        const started = state.turnStartedAt;
        const lastReply = items.findLastIndex((i) => i.kind === "assistant");
        const reply = items[lastReply];
        // A turn of the agent's own may say nothing, leaving an earlier turn's reply, which has its time already.
        const timed = reply?.kind === "assistant" && reply.tookMs !== undefined;
        if (!timed && lastReply > items.findLastIndex((i) => i.kind === "user")) {
          items = items.map((item, i) =>
            i === lastReply && item.kind === "assistant" ? { ...item, tookMs: at - started } : item,
          );
        }
      }
      return {
        ...state,
        items,
        seq,
        running: false,
        turnStartedAt: null,
        permissions: [],
        elicitations: [],
        subagents: settleSubagents(state.subagents, cancelled, at),
      };
    }
    case "error": {
      // The failure often shows up twice: once as a plain reply the agent streamed before the turn ended, and
      // once as this error. Keep the error card; drop a trailing reply that carries the same (or its core) text.
      // The reply of a failed turn may not be last (the stop reason of a refused turn is its own row), so look
      // back over the rows the turn itself added: only those can be the failure restated.
      let items = state.items;
      const turnEnd = items.findLastIndex((i) => i.kind === "user");
      for (let i = items.length - 1; i > turnEnd; i--) {
        const item: TimelineItem | undefined = items[i];
        if (item?.kind !== "assistant" || item.tookMs !== undefined) continue;
        // Comparison ignores whitespace and backslash escapes: the copy inside an error often comes from JSON,
        // where every quote of the agent's text is re-escaped (`\"`).
        const message = event.message.replace(/\\/g, "").replace(/\s+/g, " ").trim();
        const streamed = item.text.replace(/\\/g, "").replace(/\s+/g, " ").trim();
        // A provider error repeats verbatim; the agent's own wrapper keeps only the provider's message.
        if (streamed.includes(message) || message.includes(streamed)) {
          items = items.slice(0, i).concat(items.slice(i + 1));
          break;
        }
      }
      const [id, seq] = nextId(state, "error");
      const next = push(
        { ...state, items },
        { kind: "error", id, message: event.message },
        at,
        seq,
      );
      return {
        ...next,
        running: false,
        turnStartedAt: null,
        permissions: [],
        elicitations: [],
        subagents: settleSubagents(state.subagents, false, at),
      };
    }
    case "permission_request":
      return {
        ...state,
        permissions: [
          ...state.permissions.filter((p) => p.requestId !== event.requestId),
          { requestId: event.requestId, toolCall: event.toolCall, options: event.options },
        ],
      };
    case "permission_resolved":
      return {
        ...state,
        permissions: state.permissions.filter((p) => p.requestId !== event.requestId),
      };
    case "elicitation_request":
      return {
        ...state,
        elicitations: [
          ...state.elicitations.filter((q) => q.requestId !== event.request.requestId),
          event.request,
        ],
      };
    case "elicitation_resolved":
      return {
        ...state,
        elicitations: state.elicitations.filter((q) => q.requestId !== event.requestId),
      };
    case "terminal":
      return {
        ...state,
        terminals: {
          ...state.terminals,
          [event.terminal.terminalId]: mergeTerminal(
            state.terminals[event.terminal.terminalId],
            event.terminal,
            event.append,
          ),
        },
      };
  }
}

export const STOP_REASON_TEXT: Record<string, string> = {
  max_tokens: "The agent stopped because it reached its output limit.",
  max_turn_requests: "The agent stopped because it reached its turn limit.",
  refusal: "The agent declined to continue.",
  failed: "The agent stopped because of an error.",
};

/** The title the agent last gave a chat, as its events say it. */
export function titleFromEvents(events: readonly SessionEvent[]): string | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (
      event.type === "update" &&
      !event.subagentId &&
      event.update.sessionUpdate === "session_info_update" &&
      typeof event.update.title === "string"
    ) {
      return event.update.title;
    }
  }
  return undefined;
}

/** Merges a new event into an event log, folding streaming chunks so logs stay small. */
export function appendEvent(log: SessionEvent[], event: SessionEvent): void {
  const last = log.at(-1);
  if (last && event.type === "update" && last.type === "update") {
    const a = last.update;
    const b = event.update;
    // Updates from different sessions interleave, so only neighbours from the same one are folded.
    const sameSession = (last.subagentId ?? null) === (event.subagentId ?? null);
    if (
      sameSession &&
      (a.sessionUpdate === "agent_message_chunk" ||
        a.sessionUpdate === "agent_thought_chunk" ||
        a.sessionUpdate === "user_message_chunk") &&
      a.sessionUpdate === b.sessionUpdate &&
      a.content.type === "text" &&
      "content" in b &&
      b.content.type === "text" &&
      (a.messageId ?? null) === (b.messageId ?? null)
    ) {
      log[log.length - 1] = {
        ...last,
        update: { ...a, content: { ...a.content, text: a.content.text + b.content.text } },
      };
      return;
    }
    if (
      sameSession &&
      a.sessionUpdate === "tool_call_update" &&
      b.sessionUpdate === "tool_call_update" &&
      a.toolCallId === b.toolCallId
    ) {
      log[log.length - 1] = { ...last, update: { ...a, ...stripNullish(b) } as acp.SessionUpdate };
      return;
    }
  }
  if (event.type === "terminal") {
    const index = log.findLastIndex(
      (e) => e.type === "terminal" && e.terminal.terminalId === event.terminal.terminalId,
    );
    const held = log[index];
    if (held?.type === "terminal") {
      // Keep one entry per terminal holding what the chat would show, so a long command does not grow the log.
      log[index] = {
        ...event,
        terminal: mergeTerminal(held.terminal, event.terminal, event.append),
        append: event.append ? held.append : false,
      };
      return;
    }
  }
  log.push(event);
}

function stripNullish<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined && v !== null),
  ) as Partial<T>;
}
