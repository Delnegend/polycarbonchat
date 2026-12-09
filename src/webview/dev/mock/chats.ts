import { eventsToFork, forkTitle } from "@shared/fork";
import type { SessionEvent, SessionEventBody, SessionMeta } from "@shared/protocol";
import {
  appendEvent,
  createSessionState,
  reduceAll,
  reduceSession,
  titleFromEvents,
} from "@shared/session";

import { AGENTS, CWD, oldChats } from "./fixtures";
import type { Emit } from "./handler";
import { earlierChatScript } from "./scripts";

type Chat = { meta: SessionMeta; events: SessionEvent[]; fresh: boolean };

export interface Chats {
  push: (sessionId: string, body: SessionEventBody) => void;
  create(agentId: string, script: SessionEventBody[], fresh?: boolean): string;
  fork(sessionId: string): void;
  forkBefore(sessionId: string, fromEnd: number, text: string, focusId?: string): void;
  rewind(sessionId: string, cursorId: string, userIndex: number): void;
  has: (sessionId: string) => boolean;
  get(sessionId: string): Chat | undefined;
  all(): Chat[];
  list(agentId: string): SessionMeta[];
  open(agentId: string, sessionId: string): boolean;
  close(sessionId: string): string | undefined;
  discard(sessionId: string): string | undefined;
  remove(agentId: string, sessionId: string): boolean;
}

/** How long forking takes the fake agent, so the fork button's waiting can be seen. */
const FORK_MS = 700;

/** The fake agent's stored chats, including the ones not currently open in the chat view. */
export function createChats(emit: Emit): Chats {
  const sessions = new Map<string, Chat>();
  const reusable = new Map<string, string>();
  let counter = 0;
  let clock = Date.now() - 120_000;
  const stamp = (body: SessionEventBody): SessionEvent => ({ ...body, at: (clock += 900) });
  const forking = new Set<string>();

  const store = (meta: SessionMeta, script: SessionEventBody[], fresh = false) => {
    const historyTime = !meta.live && meta.updatedAt ? Date.parse(meta.updatedAt) : undefined;
    const events: SessionEvent[] = [];
    for (const body of script) {
      appendEvent(events, historyTime === undefined ? stamp(body) : { ...body, at: historyTime });
    }
    const chat = { meta, events, fresh };
    sessions.set(meta.sessionId, chat);
    return chat;
  };
  for (const agent of AGENTS) {
    for (const meta of oldChats(agent.id)) store(meta, earlierChatScript(meta));
  }

  const get = (sessionId: string) => {
    const chat = sessions.get(sessionId);
    return chat?.meta.live ? chat : undefined;
  };
  const snapshot = (chat: Chat) => {
    emit({ type: "session/snapshot", meta: chat.meta, events: chat.events.slice() });
  };
  const open = (agentId: string, sessionId: string) => {
    const chat = sessions.get(sessionId);
    if (chat?.meta.agentId !== agentId) return false;
    chat.meta = { ...chat.meta, live: true };
    snapshot(chat);
    return true;
  };
  const list = (agentId: string) =>
    [...sessions.values()]
      .filter(({ meta, fresh }) => meta.agentId === agentId && !fresh)
      .map(({ meta, events }) => ({ ...meta, title: titleFromEvents(events) ?? meta.title }))
      .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));

  const push = (sessionId: string, body: SessionEventBody) => {
    const chat = get(sessionId);
    if (!chat) return;
    const event: SessionEvent = { ...body, at: Date.now() };
    appendEvent(chat.events, event);
    if (body.type === "user_prompt") chat.fresh = false;
    if (!chat.fresh) chat.meta = { ...chat.meta, updatedAt: new Date(event.at).toISOString() };
    emit({ type: "session/events", sessionId, events: [event] });
  };

  const create = (agentId: string, script: SessionEventBody[], fresh = false) => {
    const held = fresh ? reusable.get(agentId) : undefined;
    const sessionId = held ?? `mock-${++counter}`;
    if (fresh) reusable.delete(agentId);
    const meta = { sessionId, agentId, cwd: CWD, live: true, updatedAt: new Date().toISOString() };
    snapshot(store(meta, script, fresh));
    return sessionId;
  };

  const openFork = (
    source: Chat,
    history: readonly SessionEvent[],
    title: string,
    focusId?: string,
  ) => {
    const sessionId = `mock-${++counter}`;
    const meta = { ...source.meta, sessionId, title, updatedAt: new Date().toISOString() };
    const events = eventsToFork(history);
    appendEvent(
      events,
      stamp({ type: "update", update: { sessionUpdate: "session_info_update", title } }),
    );
    const chat = { meta, events, fresh: false };
    sessions.set(sessionId, chat);
    snapshot(chat);
    emit({ type: "session/focus", sessionId, ...(focusId === undefined ? {} : { focusId }) });
  };

  const fork = (sessionId: string) => {
    const source = get(sessionId);
    if (!source || forking.has(sessionId)) return;
    forking.add(sessionId);
    setTimeout(() => {
      forking.delete(sessionId);
      if (get(sessionId) !== source) return;
      const taken = [...sessions.values()].flatMap(({ meta, events }) =>
        meta.live ? (titleFromEvents(events) ?? meta.title ?? []) : [],
      );
      const title = forkTitle(titleFromEvents(source.events) ?? source.meta.title, taken);
      openFork(source, source.events, title);
    }, FORK_MS);
  };

  const rewind = (sessionId: string, cursorId: string, userIndex: number) => {
    const chat = get(sessionId);
    const state = chat && reduceAll(sessionId, chat.events);
    const user = state?.items.filter((i) => i.kind === "user")[userIndex];
    if (
      !chat ||
      state?.running ||
      AGENTS.find((a) => a.id === chat.meta.agentId)?.editing !== "rewind" ||
      !user?.cursor?.rewind ||
      user.cursor.id !== cursorId
    ) {
      emit({
        type: "toast",
        level: "error",
        message: "The agent could not rewind to that message. No messages were removed.",
      });
      return;
    }
    push(sessionId, { type: "rewound", userIndex });
  };

  const forkBefore = (sessionId: string, fromEnd: number, text: string, focusId?: string) => {
    const source = get(sessionId);
    const refuse = () =>
      emit({
        type: "toast",
        level: "error",
        message:
          "OpenCode's copy of that message is not the one shown here, so no new chat was made.",
        ...(focusId === undefined ? {} : { focusId }),
      });
    if (!source || AGENTS.find((a) => a.id === source.meta.agentId)?.editing !== "fork") {
      return refuse();
    }
    // Use the same logical messages the UI indexes: replay chunks can form one message, and rewinds remove messages.
    let state = createSessionState(sessionId);
    const starts = new Map<string, number>();
    for (const [index, event] of source.events.entries()) {
      const previousSeq = state.seq;
      state = reduceSession(state, event);
      const last = state.items.at(-1);
      if (state.seq !== previousSeq && last?.kind === "user") starts.set(last.id, index);
    }
    const users = state.items.filter((i) => i.kind === "user");
    const target = users[users.length - 1 - fromEnd];
    if (!target || !text.trim() || target.text.trim() !== text.trim()) return refuse();
    const start = starts.get(target.id);
    if (start === undefined) return refuse();
    const history = source.events.slice(0, start);
    setTimeout(() => {
      if (get(sessionId) !== source) return refuse();
      openFork(source, history, "Edited chat", focusId);
    }, FORK_MS);
  };

  const close = (sessionId: string) => {
    const chat = get(sessionId);
    if (!chat) return undefined;
    const { agentId } = chat.meta;
    if (chat.fresh) {
      sessions.delete(sessionId);
      reusable.set(agentId, sessionId);
    } else {
      const state = reduceAll(sessionId, chat.events);
      if (state.running || state.permissions.length || state.elicitations.length) {
        appendEvent(chat.events, { type: "turn_end", stopReason: "cancelled", at: Date.now() });
      }
      chat.meta = { ...chat.meta, live: false };
    }
    return agentId;
  };
  const discard = (sessionId: string) => {
    const chat = get(sessionId);
    if (!chat?.fresh) return undefined;
    const { permissions, elicitations } = reduceAll(sessionId, chat.events);
    if (permissions.length || elicitations.length) return undefined;
    return close(sessionId);
  };
  const remove = (agentId: string, sessionId: string) => {
    if (sessions.get(sessionId)?.meta.agentId !== agentId) return false;
    return sessions.delete(sessionId);
  };

  return {
    push,
    create,
    fork,
    forkBefore,
    rewind,
    has: (sessionId: string) => get(sessionId) !== undefined,
    get,
    all: () => [...sessions.values()].filter((chat) => chat.meta.live),
    list,
    open,
    close,
    discard,
    remove,
  };
}
