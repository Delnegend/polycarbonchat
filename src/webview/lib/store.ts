import type { AgentSuggestion } from "@shared/agent-catalog";
import type { AgentSettings } from "@shared/agent-settings";
import { DEFAULT_WEIGHTS, type BionicWeights } from "@shared/bionic";
import { DEFAULT_DETAIL, type DetailPreset } from "@shared/detail";
import type { ElicitationAnswer } from "@shared/elicitation";
import { NO_MARKS, markKey, withName, withPinned, type Marks } from "@shared/marks";
import { withFavorite } from "@shared/preferences";
import type {
  AgentState,
  Alerts,
  Attachment,
  EditorContext,
  HostToWebview,
  ModelEfforts,
  Prefs,
  SessionEvent,
  SessionMeta,
  SettingsPage,
} from "@shared/protocol";
import { createSessionState, reduceAll, reduceSession, type SessionState } from "@shared/session";
import { namedSessionTitle, titleFromPrompt } from "@shared/session-title";
import { toast as sonner } from "sonner";
import { create } from "zustand";

import { bridge } from "./bridge";
import { readDrafts, withDraft, type Drafts } from "./drafts";
import { editBlocked, planEdit, type EditPlan } from "./edit";
import { promptHistory } from "./prompt-history-store";
import { endedCleanly, enqueue, type QueuedMessage } from "./queue";
import { playSound } from "./sound";

type ToastLevel = "info" | "error";

type Active = { agentId: string; sessionId: string };

export type Store = {
  initialized: boolean;
  surface: "sidebar" | "editor";
  context: EditorContext | null;
  agents: AgentState[];
  /** Agents found on this computer that are not set up yet. `null` until the first scan has answered. */
  suggestions: AgentSuggestion[] | null;
  detectedAgents: AgentSuggestion[] | null;
  agentSettings: AgentSettings | null;
  settingsOpen: boolean;
  settingsPage: SettingsPage;
  defaultAgentId: string | null;
  /** Sessions this window knows about (open in the extension host). */
  metas: Record<string, SessionMeta>;
  /** Sessions the agents listed from their own history. */
  listed: Record<string, SessionMeta[]>;
  listing: Record<string, boolean>;
  states: Record<string, SessionState>;
  active: Active | null;
  opening: string | null;
  /** The origin token for a new chat, while the composer is waiting. */
  creating: string | null;
  /** Older open/new replies may finish but cannot take over after newer navigation. */
  navigationId: string | null;
  attachments: Attachment[];
  prefs: Prefs;
  /** Reasoning levels per model, by agent, as learned by the host. */
  efforts: Record<string, ModelEfforts>;
  effortsLoading: Record<string, boolean>;
  /** How much of the agent's work the timeline shows. */
  detail: DetailPreset;
  /** The chat a fork is being made from, until the new chat opens or the fork fails. */
  forking: string | null;
  /** Bionic reading: `0` is off, otherwise the share of each word that is bold. */
  bionic: number;
  /** The font weights of bionic reading: the light text and the bold word starts. */
  bionicWeights: BionicWeights;
  /** Whether the sound and the desktop notification are on. */
  alerts: Alerts;
  browserMcp: boolean;
  /** The agent chosen on the start page. */
  selectedAgentId: string | null;
  /** A prompt typed on the start page, sent as soon as its new session exists. */
  pendingPrompt: { text: string; attachments: Attachment[] } | null;
  /** The names and pins the user gave chats. */
  marks: Marks;
  /** Unsent text for each chat (and for the start page, under `HOME_DRAFT`), kept across reloads. */
  drafts: Drafts;
  /** Goes up whenever something outside the chat box wants the cursor in it. */
  composerFocus: number;
  /** Messages written while the agent was working, by chat, to be sent as its turn ends. */
  queued: Record<string, QueuedMessage[]>;
  /**
   * A message being edited: a rewind puts it back in `sessionId`; an edit-fork waits for its own `focusId`.
   */
  pendingEdit: {
    sessionId: string;
    focusId?: string;
    text: string;
    attachments: Attachment[];
  } | null;
};

/** Where the start page's unsent text is kept. */
export const HOME_DRAFT = "home";

export const useStore = create<Store>(() => ({
  initialized: false,
  surface: "sidebar",
  context: null,
  agents: [],
  suggestions: null,
  detectedAgents: null,
  agentSettings: null,
  settingsOpen: false,
  settingsPage: "chat",
  defaultAgentId: null,
  metas: {},
  listed: {},
  listing: {},
  states: {},
  active: null,
  opening: null,
  creating: null,
  navigationId: null,
  attachments: [],
  prefs: { favorites: {}, defaults: {} },
  efforts: {},
  effortsLoading: {},
  detail: DEFAULT_DETAIL,
  forking: null,
  bionic: 0,
  bionicWeights: DEFAULT_WEIGHTS,
  alerts: { sound: true, notification: true },
  browserMcp: false,
  selectedAgentId: null,
  pendingPrompt: null,
  marks: NO_MARKS,
  drafts: readDrafts(bridge.load("drafts")),
  composerFocus: 0,
  queued: {},
  pendingEdit: null,
}));

/** How long an edit may take before the message is let go of, even if nothing came of it. */
const EDIT_GIVE_UP_MS = 60_000;

/** How long a fork may take before its button works again, even if nothing came of it. */
const FORK_GIVE_UP_MS = 60_000;

const set = useStore.setState;
const get = useStore.getState;

/** A short notice at the top of the chat (shadcn's toast, Sonner): it goes away by itself, sooner than an error. */
function toast(level: ToastLevel, message: string): void {
  if (level === "error") sonner.error(message, { duration: 8000 });
  else sonner.info(message);
}

function persistActive(active: Active | null): void {
  bridge.save("active", active);
}

type QueuedEvent = { sessionId: string; event: SessionEvent };
let eventQueue: QueuedEvent[] = [];
let flushScheduled = false;

/** Applies queued session events in one store update, so fast streams render once per frame. */
function flushEvents(): void {
  flushScheduled = false;
  const batch = eventQueue;
  eventQueue = [];
  if (batch.length === 0) return;
  set((s) => {
    let states = s.states;
    for (const { sessionId, event } of batch) {
      const state = states[sessionId];
      if (!state) continue;
      if (states === s.states) states = { ...states };
      states[sessionId] = reduceSession(state, event);
    }
    return states === s.states ? s : { states };
  });
  // A turn that ended in the ordinary way sends the next message that was waiting for it.
  const bySession = new Map<string, SessionEvent[]>();
  for (const { sessionId, event } of batch) {
    bySession.set(sessionId, [...(bySession.get(sessionId) ?? []), event]);
  }
  for (const [sessionId, events] of bySession) {
    if (endedCleanly(events)) sendNextQueued(sessionId);
    // The agent took the message back: it can now be changed.
    const edit = get().pendingEdit;
    if (
      edit?.sessionId === sessionId &&
      !edit.focusId &&
      events.some((e) => e.type === "rewound")
    ) {
      applyPendingEdit(sessionId);
    }
  }
}

/** Puts the message being edited in the box of a chat, and asks for the cursor there. */
function applyPendingEdit(sessionId: string): void {
  const edit = get().pendingEdit;
  if (!edit) return;
  set((s) => ({
    pendingEdit: null,
    drafts: withDraft(s.drafts, sessionId, edit.text),
    attachments: edit.attachments,
    composerFocus: s.composerFocus + 1,
  }));
}

/** Sends the first message waiting in a chat, if the chat is free to take it. */
function sendNextQueued(sessionId: string): void {
  const [next, ...rest] = get().queued[sessionId] ?? [];
  const state = get().states[sessionId];
  if (!next || !state || state.running) return;
  set((s) => ({ queued: { ...s.queued, [sessionId]: rest } }));
  sendPrompt(sessionId, next.text, next.attachments);
}

/** Asks the host to take a message back, in the way the agent does it. */
function sendEdit(sessionId: string, plan: EditPlan, focusId?: string): void {
  if (plan.kind === "rewind") {
    bridge.post({
      type: "session/rewind",
      sessionId,
      cursorId: plan.cursorId,
      userIndex: plan.userIndex,
    });
  } else {
    bridge.post({
      type: "session/edit-fork",
      sessionId,
      fromEnd: plan.fromEnd,
      text: plan.text,
      focusId,
    });
  }
}

/** Posts a message to the agent. Whatever is in the chat box is not touched. */
function sendPrompt(sessionId: string, text: string, attachments: Attachment[]): void {
  promptHistory.add(text);
  bridge.post({
    type: "session/prompt",
    sessionId,
    messageId: crypto.randomUUID(),
    text,
    attachments,
  });
  const active = get().active;
  if (active?.sessionId === sessionId) persistActive(active);
}

function requestNew(agentId: string, pendingPrompt: Store["pendingPrompt"] = null): boolean {
  const s = get();
  if (s.creating) return false;
  const focusId = crypto.randomUUID();
  set({
    creating: focusId,
    navigationId: focusId,
    opening: null,
    ...(s.opening === s.active?.sessionId ? { active: null } : {}),
    pendingPrompt,
    ...(pendingPrompt ? { attachments: [] } : {}),
  });
  bridge.post({ type: "session/new", agentId, focusId });
  return true;
}

export function handleHostMessage(message: HostToWebview): void {
  if (message.type === "session/events") {
    for (const event of message.events) eventQueue.push({ sessionId: message.sessionId, event });
    if (!flushScheduled) {
      flushScheduled = true;
      requestAnimationFrame(flushEvents);
    }
    return;
  }
  flushEvents();
  switch (message.type) {
    case "init": {
      const metas = Object.fromEntries(message.sessions.map((s) => [s.sessionId, s]));
      set({
        initialized: true,
        surface: message.surface,
        context: message.context,
        agents: message.agents,
        defaultAgentId: message.defaultAgentId,
        prefs: message.prefs,
        efforts: message.efforts,
        detail: message.detail,
        bionic: message.bionic,
        bionicWeights: message.bionicWeights,
        alerts: message.alerts,
        browserMcp: message.browserMcp,
        marks: message.marks,
        selectedAgentId: get().selectedAgentId ?? message.defaultAgentId,
        metas,
      });
      const remembered = bridge.load<Active>("active");
      if (remembered && !get().active) actions.openSession(remembered);
      return;
    }
    case "agent":
      set((s) => ({
        agents: s.agents.some((a) => a.id === message.agent.id)
          ? s.agents.map((a) => (a.id === message.agent.id ? message.agent : a))
          : [...s.agents, message.agent],
      }));
      return;
    case "agents":
      set((s) => ({
        agents: message.agents,
        defaultAgentId: message.defaultAgentId,
        // The first agent ever added (there were none) becomes the one in use, and so does the default when the one
        // that was in use has been removed.
        selectedAgentId:
          !message.selectDefault && message.agents.some((a) => a.id === s.selectedAgentId)
            ? s.selectedAgentId
            : message.defaultAgentId,
      }));
      return;
    case "agents/found":
      set(
        message.includeDismissed
          ? { detectedAgents: message.suggestions }
          : { suggestions: message.suggestions },
      );
      return;
    case "settings/show":
      actions.openSettings();
      return;
    case "agent-settings": {
      const previous = get().agentSettings?.agents;
      const settings = message.settings;
      // A fresh read of the same list need not trigger another scan.
      const agents =
        previous && JSON.stringify(previous) === JSON.stringify(settings.agents)
          ? previous
          : settings.agents;
      set({ agentSettings: { ...settings, agents } });
      return;
    }
    case "agent-settings/result":
      // The form that sent the request handles its result.
      return;
    case "context":
      set({ context: message.context });
      return;
    case "prefs":
      set({ prefs: message.prefs });
      return;
    case "detail":
      set({ detail: message.detail });
      return;
    case "bionic":
      set({ bionic: message.bionic });
      return;
    case "bionic/weights":
      set({ bionicWeights: message.weights });
      return;
    case "alerts":
      set({ alerts: message.alerts });
      return;
    case "browser-mcp":
      set({ browserMcp: message.enabled });
      return;
    case "marks":
      set({ marks: message.marks });
      return;
    case "sound":
      playSound(message.url);
      return;
    case "efforts":
      set((s) => ({
        efforts: {
          ...s.efforts,
          [message.agentId]: { ...s.efforts[message.agentId], ...message.efforts },
        },
        effortsLoading: { ...s.effortsLoading, [message.agentId]: !message.done },
      }));
      return;
    case "sessions":
      set((s) => ({
        listed: { ...s.listed, [message.agentId]: message.sessions },
        listing: { ...s.listing, [message.agentId]: false },
      }));
      return;
    case "session/meta":
      set((s) => ({ metas: { ...s.metas, [message.meta.sessionId]: message.meta } }));
      return;
    case "session/snapshot":
      set((s) => ({
        metas: { ...s.metas, [message.meta.sessionId]: message.meta },
        states: {
          ...s.states,
          [message.meta.sessionId]: reduceAll(message.meta.sessionId, message.events),
        },
      }));
      return;
    case "session/removed":
      set((s) => {
        const { [message.sessionId]: _state, ...states } = s.states;
        const { [message.sessionId]: _meta, ...metas } = s.metas;
        const { [message.sessionId]: _queued, ...queued } = s.queued;
        const active = s.active?.sessionId === message.sessionId ? null : s.active;
        if (active !== s.active) persistActive(active);
        return {
          states,
          metas,
          queued,
          active,
          ...(s.opening === message.sessionId ? { opening: null, navigationId: null } : {}),
        };
      });
      return;
    case "session/focus": {
      const s = get();
      const meta = s.metas[message.sessionId];
      if (!meta) return;
      // A view that became ready during replay may have the metadata from init but not the snapshot.
      if (!message.focusId && !s.states[message.sessionId]) {
        actions.openSession(meta);
        return;
      }
      const { focusId } = message;
      const created = !!focusId && s.creating === focusId;
      const navigated = !!focusId && s.navigationId === focusId;
      const edit = s.pendingEdit;
      const edited = !!focusId && edit?.focusId === focusId && edit.sessionId !== message.sessionId;
      if (!focusId || navigated || edited) {
        const active = { agentId: meta.agentId, sessionId: message.sessionId };
        // An empty chat is not worth coming back to after a restart; only remember ones with history.
        persistActive(isEmptySession(s.states[message.sessionId]) ? null : active);
        set({
          active,
          selectedAgentId: meta.agentId,
          ...(navigated ? { opening: null, navigationId: null } : {}),
          ...(!focusId ? { forking: null } : {}),
          ...(!s.states[message.sessionId]
            ? {
                states: { ...s.states, [message.sessionId]: createSessionState(message.sessionId) },
              }
            : {}),
        });
      }
      if (edited) applyPendingEdit(message.sessionId);
      if (created) {
        set({ creating: null, pendingPrompt: null });
        // A submitted prompt belongs to its new chat even if the user has since navigated elsewhere.
        if (s.pendingPrompt) {
          sendPrompt(message.sessionId, s.pendingPrompt.text, s.pendingPrompt.attachments);
        }
      }
      return;
    }
    case "composer/attach":
      set((s) => ({ attachments: addAttachment(s.attachments, message.attachment) }));
      return;
    case "toast": {
      toast(message.level, message.message);
      if (message.level !== "error") return;
      const { focusId } = message;
      const s = get();
      if (!focusId) {
        // The ordinary fork and rewind still use untagged errors.
        set({ forking: null, ...(s.pendingEdit?.focusId ? {} : { pendingEdit: null }) });
        return;
      }
      const failedOpen =
        s.navigationId === focusId && s.opening !== null && s.opening === s.active?.sessionId;
      if (failedOpen) persistActive(null);
      set({
        ...(s.creating === focusId ? { creating: null, pendingPrompt: null } : {}),
        ...(s.pendingEdit?.focusId === focusId ? { pendingEdit: null } : {}),
        ...(s.navigationId === focusId ? { opening: null, navigationId: null } : {}),
        ...(failedOpen ? { active: null } : {}),
      });
      return;
    }
    case "files/results":
      return;
  }
}

function addAttachment(list: Attachment[], next: Attachment): Attachment[] {
  const same = (a: Attachment) =>
    a.type === next.type &&
    (a.type === "image" || ("path" in a && "path" in next && a.path === next.path)) &&
    (a.type !== "selection" || (next.type === "selection" && a.startLine === next.startLine));
  return list.some(same) && next.type !== "image" ? list : [...list, next];
}

// ---- actions --------------------------------------------------------------

export const actions = {
  /** Asks which installed agents are not set up yet; the answer arrives as `suggestions`. */
  scanAgents(includeDismissed?: true): void {
    if (includeDismissed) set({ detectedAgents: null });
    bridge.post(
      includeDismissed ? { type: "agents/scan", includeDismissed } : { type: "agents/scan" },
    );
  },
  addAgents(ids: string[]): void {
    bridge.post({ type: "agents/add", ids });
  },
  /** Stops offering these agents (the start page's "No thanks"). */
  dismissAgents(ids: string[]): void {
    set((s) => ({
      suggestions: (s.suggestions ?? []).filter((a) => a.added || !ids.includes(a.id)),
    }));
    bridge.post({ type: "agents/dismiss", ids });
  },
  startAgent(agentId: string): void {
    bridge.post({ type: "agent/start", agentId });
  },
  restartAgent(agentId: string): void {
    bridge.post({ type: "agent/restart", agentId });
  },
  authenticate(agentId: string, methodId: string): void {
    bridge.post({ type: "agent/authenticate", agentId, methodId });
  },
  /** Starts a session and sends the first prompt into it once it exists. */
  startWithPrompt(agentId: string, text: string, attachments: Attachment[]): boolean {
    return requestNew(agentId, { text, attachments });
  },
  selectAgent(agentId: string): void {
    set({ selectedAgentId: agentId });
    actions.newChat();
  },
  listSessions(agentId: string): void {
    set((s) => ({ listing: { ...s.listing, [agentId]: true } }));
    bridge.post({ type: "sessions/list", agentId });
  },
  openSession(meta: Pick<SessionMeta, "agentId" | "sessionId">): void {
    const { agentId, sessionId } = meta;
    const s = get();
    if (s.opening === sessionId) {
      if (s.active?.sessionId !== sessionId) set({ active: { agentId, sessionId } });
      return;
    }
    const focusId = crypto.randomUUID();
    set({ opening: sessionId, navigationId: focusId, active: { agentId, sessionId } });
    // A known session may only have the host's initial snapshot, with replay still in progress.
    bridge.post({ type: "session/open", agentId, sessionId, focusId });
  },
  /**
   * Shows a fresh chat, like Zed: a real empty session is opened straight away so the model and mode
   * pickers are there before the first message. An empty chat that is already open is reused.
   * If the agent is not ready yet, the start page shows why and opens the chat once it is.
   */
  newChat(): void {
    const s = get();
    const agentId = s.selectedAgentId ?? s.defaultAgentId;
    if (!agentId) return;
    const empty = Object.values(s.metas).find(
      (m) =>
        m.agentId === agentId && s.opening !== m.sessionId && isEmptySession(s.states[m.sessionId]),
    );
    if (empty) {
      if (empty.sessionId !== s.active?.sessionId) actions.openSession(empty);
    } else if (s.agents.find((a) => a.id === agentId)?.status === "ready") {
      requestNew(agentId);
    } else {
      persistActive(null);
      set({ active: null, opening: null, navigationId: null });
    }
  },
  closeSession(sessionId: string): void {
    bridge.post({ type: "session/close", sessionId });
  },
  deleteSession(agentId: string, sessionId: string): void {
    bridge.post({ type: "session/delete", agentId, sessionId });
  },
  prompt(sessionId: string, text: string, attachments: Attachment[]): void {
    sendPrompt(sessionId, text, attachments);
    set({ attachments: [] });
  },
  /**
   * Keeps a message to send when the agent has finished what it is doing. False when the chat already has as many
   * waiting as it can hold, in which case nothing is kept (and the chat box is left as it was).
   */
  enqueue(sessionId: string, text: string, attachments: Attachment[]): boolean {
    const queue = get().queued[sessionId] ?? [];
    const next = enqueue(queue, { id: crypto.randomUUID(), text, attachments });
    if (next.length === queue.length) {
      toast("error", "Too many messages are waiting. Wait for the agent, or remove one.");
      return false;
    }
    set((s) => ({ queued: { ...s.queued, [sessionId]: next }, attachments: [] }));
    return true;
  },
  /** Takes a waiting message off the queue without sending it. */
  unqueue(sessionId: string, id: string): void {
    set((s) => ({
      queued: { ...s.queued, [sessionId]: (s.queued[sessionId] ?? []).filter((m) => m.id !== id) },
    }));
  },
  /** Sends a waiting message now, rather than at the end of the turn. Only a chat that is free takes it. */
  sendQueued(sessionId: string, id: string): void {
    const message = (get().queued[sessionId] ?? []).find((m) => m.id === id);
    const state = get().states[sessionId];
    if (!message || !state || state.running) return;
    actions.unqueue(sessionId, id);
    sendPrompt(sessionId, message.text, message.attachments);
  },
  /** Changes the unsent text of a chat (or of the start page). */
  setDraft(key: string, text: string): void {
    set((s) => ({ drafts: withDraft(s.drafts, key, text) }));
  },
  /**
   * Takes a message the user sent back, to change it and send it again. What that means depends on the agent: it
   * either takes the message and all after it out of this chat, or opens a new chat as it was before the message. Either
   * way the message goes in the chat box once the agent has done it, and nothing is sent by itself. It never replaces
   * something the user is in the middle of writing. Does nothing for an agent that has no way.
   */
  editMessage(sessionId: string, itemId: string): void {
    const s = get();
    const state = s.states[sessionId];
    const item = state?.items.find((i) => i.id === itemId);
    const agent = s.agents.find((a) => a.id === s.metas[sessionId]?.agentId);
    if (!state || item?.kind !== "user") return;
    const plan = planEdit(agent?.editing, state.items, itemId, state.running);
    if (!plan) return;
    const blocked = editBlocked(
      plan,
      s.drafts[sessionId] ?? "",
      s.attachments.length,
      s.pendingEdit !== null,
    );
    if (blocked) {
      toast("info", blocked);
      return;
    }
    const pendingEdit = {
      sessionId,
      focusId: plan.kind === "fork" ? crypto.randomUUID() : undefined,
      text: item.text,
      attachments: item.attachments,
    };
    set({ pendingEdit });
    sendEdit(sessionId, plan, pendingEdit.focusId);
    // If nothing ever answers, the message must not stay half taken.
    setTimeout(() => {
      if (get().pendingEdit === pendingEdit) set({ pendingEdit: null });
    }, EDIT_GIVE_UP_MS);
  },
  /** Whether an edit of this message can start now. If not, says why (the button uses it before it asks to confirm). */
  checkEdit(sessionId: string, itemId: string): boolean {
    const s = get();
    const state = s.states[sessionId];
    const agent = s.agents.find((a) => a.id === s.metas[sessionId]?.agentId);
    const plan = state && planEdit(agent?.editing, state.items, itemId, state.running);
    if (!plan) return false;
    const blocked = editBlocked(
      plan,
      s.drafts[sessionId] ?? "",
      s.attachments.length,
      s.pendingEdit !== null,
    );
    if (blocked) toast("info", blocked);
    return blocked === null;
  },
  pinChat(meta: Pick<SessionMeta, "agentId" | "sessionId">, pinned: boolean): void {
    set((s) => ({ marks: withPinned(s.marks, markKey(meta.agentId, meta.sessionId), pinned) }));
    bridge.post({ type: "marks/pin", agentId: meta.agentId, sessionId: meta.sessionId, pinned });
  },
  /** Gives a chat a name of the user's own. An empty name goes back to the agent's title. */
  renameChat(meta: Pick<SessionMeta, "agentId" | "sessionId">, name: string): void {
    set((s) => ({ marks: withName(s.marks, markKey(meta.agentId, meta.sessionId), name) }));
    bridge.post({
      type: "marks/rename",
      agentId: meta.agentId,
      sessionId: meta.sessionId,
      name: name.trim() === "" ? null : name,
    });
  },
  /** Stops the chat's current turn, or with a subagent id, only that subagent's work. */
  cancel(sessionId: string, subagentId?: string): void {
    bridge.post({ type: "session/cancel", sessionId, subagentId });
  },
  setMode(sessionId: string, modeId: string): void {
    bridge.post({ type: "session/mode", sessionId, modeId });
  },
  setConfig(sessionId: string, configId: string, value: string | boolean): void {
    bridge.post({ type: "session/config", sessionId, configId, value });
  },
  respondPermission(sessionId: string, requestId: string, optionId: string | null): void {
    bridge.post({ type: "permission/respond", sessionId, requestId, optionId });
  },
  /** Answers a question the agent asked in the shape of a form. */
  respondElicitation(sessionId: string, requestId: string, answer: ElicitationAnswer): void {
    bridge.post({ type: "elicitation/respond", sessionId, requestId, answer });
  },
  /** Opens the page an agent's question points to, in the browser. */
  openElicitationUrl(sessionId: string, requestId: string): void {
    bridge.post({ type: "elicitation/open", sessionId, requestId });
  },
  openFile(path: string, line?: number): void {
    bridge.post({ type: "file/open", path, line });
  },
  openDiff(path: string, oldText: string | null, newText: string): void {
    bridge.post({ type: "diff/open", path, oldText, newText });
  },
  addAttachment(attachment: Attachment): void {
    set((s) => ({ attachments: addAttachment(s.attachments, attachment) }));
  },
  removeAttachment(index: number): void {
    set((s) => ({ attachments: s.attachments.filter((_, i) => i !== index) }));
  },
  /** Asks the host to learn each model's reasoning levels (once; later calls are cheap). */
  discoverEfforts(agentId: string): void {
    if (get().effortsLoading[agentId]) return;
    set((s) => ({ effortsLoading: { ...s.effortsLoading, [agentId]: true } }));
    bridge.post({ type: "efforts/discover", agentId });
  },
  setModel(
    sessionId: string,
    configId: string,
    value: string,
    effort?: { configId: string; value: string },
  ): void {
    bridge.post({ type: "session/model", sessionId, configId, value, effort });
  },
  /** Shows a verbosity level in the chat without saving it, while the slider is still being dragged. */
  previewDetail(detail: DetailPreset): void {
    set({ detail });
  },
  setDetail(detail: DetailPreset): void {
    set({ detail });
    bridge.post({ type: "detail/set", detail });
  },
  /** Shows bionic reading at a share of each word in the chat without saving it, while the slider is dragged. */
  previewBionic(bionic: number): void {
    set({ bionic });
  },
  setBionic(bionic: number): void {
    set({ bionic });
    bridge.post({ type: "bionic/set", bionic });
  },
  /** Shows new bionic reading weights without saving them, while a slider is still being dragged. */
  previewBionicWeights(weights: BionicWeights): void {
    set({ bionicWeights: weights });
  },
  /**
   * Starts a new chat that is a copy of this one. The host brings it into view when it is ready, which takes the
   * agent a moment, so until then another fork is not started: a second click would make a second copy.
   */
  forkSession(sessionId: string): void {
    if (get().forking) return;
    set({ forking: sessionId });
    bridge.post({ type: "session/fork", sessionId });
    // If nothing ever answers, the button must not stay stuck.
    setTimeout(() => {
      if (get().forking === sessionId) set({ forking: null });
    }, FORK_GIVE_UP_MS);
  },
  setAlerts(change: Partial<Alerts>): void {
    set({ alerts: { ...get().alerts, ...change } });
    bridge.post({ type: "alerts/set", alerts: change });
  },
  setBrowserMcp(enabled: boolean): void {
    bridge.post({ type: "browser-mcp/set", enabled });
  },
  setBionicWeights(weights: BionicWeights): void {
    set({ bionicWeights: weights });
    bridge.post({ type: "bionic/weights/set", weights });
  },
  toggleFavorite(agentId: string, configId: string, value: string, favorite: boolean): void {
    set((s) => ({ prefs: withFavorite(s.prefs, agentId, configId, value, favorite) }));
    bridge.post({ type: "prefs/favorite", agentId, configId, value, favorite });
  },
  notify(level: ToastLevel, message: string): void {
    toast(level, message);
  },
  openSettings(page: SettingsPage = get().settingsPage): void {
    set({ settingsOpen: true, settingsPage: page });
  },
  closeSettings(): void {
    // Keep the selected tab and its contents in place while the sheet slides out.
    set({ settingsOpen: false });
  },
  openInEditor(): void {
    bridge.post({ type: "editor/open" });
  },
};

// ---- derived helpers ------------------------------------------------------

/** A chat with nothing in it yet: no messages, nothing running, nothing waiting on the user. */
function isEmptySession(state: SessionState | undefined): boolean {
  return (
    !!state &&
    state.items.length === 0 &&
    !state.running &&
    state.permissions.length === 0 &&
    state.elicitations.length === 0
  );
}

// Leaving an untouched chat behind asks the host to throw it away (it only does so for chats it opened itself).
useStore.subscribe((now, before) => {
  const left = before.active?.sessionId;
  if (!left || left === now.active?.sessionId || before.opening === left) return;
  if (isEmptySession(before.states[left]) && now.states[left]) {
    bridge.post({ type: "session/discard", sessionId: left });
  }
});

export function sessionTitle(
  meta: SessionMeta | undefined,
  state: SessionState | undefined,
  marks?: Marks,
): string {
  // A name the user gave the chat beats whatever the agent calls it.
  const given = meta && marks?.names[markKey(meta.agentId, meta.sessionId)];
  if (given) return given;
  const fromAgent = namedSessionTitle(state?.title ?? meta?.title);
  if (fromAgent) return fromAgent;
  const firstUser = state?.items.find((i) => i.kind === "user");
  return meta?.promptTitle ?? titleFromPrompt(firstUser?.text) ?? "New chat";
}

/** Whether the user pinned this chat. */
export function isPinned(marks: Marks, meta: Pick<SessionMeta, "agentId" | "sessionId">): boolean {
  return marks.pinned.includes(markKey(meta.agentId, meta.sessionId));
}

export function allSessions(
  store: Pick<Store, "metas" | "listed"> & { states?: Store["states"] },
): SessionMeta[] {
  const merged = new Map<string, SessionMeta>();
  for (const list of Object.values(store.listed)) {
    for (const meta of list) merged.set(meta.sessionId, meta);
  }
  for (const meta of Object.values(store.metas)) {
    // A chat that was opened but never used is not history.
    if (isEmptySession(store.states?.[meta.sessionId])) continue;
    merged.set(meta.sessionId, { ...merged.get(meta.sessionId), ...meta, live: true });
  }
  return [...merged.values()].sort((a, b) =>
    (b.updatedAt ?? "9").localeCompare(a.updatedAt ?? "9"),
  );
}

// Unsent text is kept across reloads, a moment after it stops changing.
const DRAFT_SAVE_MS = 400;
let draftTimer: ReturnType<typeof setTimeout> | undefined;
const saveDrafts = () => {
  clearTimeout(draftTimer);
  draftTimer = undefined;
  bridge.save("drafts", get().drafts);
};
useStore.subscribe((now, before) => {
  if (now.drafts === before.drafts) return;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDrafts, DRAFT_SAVE_MS);
});
if (typeof window !== "undefined") {
  // A window closed in the moment before the save must not lose what was typed.
  window.addEventListener("pagehide", () => draftTimer !== undefined && saveDrafts());
}
