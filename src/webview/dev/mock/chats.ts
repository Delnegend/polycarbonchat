import { eventsToFork, forkTitle } from "@shared/fork";
import type { SessionEvent, SessionEventBody, SessionMeta } from "@shared/protocol";
import { titleFromEvents } from "@shared/session";

import { CWD } from "./fixtures";
import type { Emit } from "./handler";

export type Chat = { meta: SessionMeta; events: SessionEvent[] };

/** How long forking takes the fake agent, so the fork button's waiting can be seen. */
const FORK_MS = 700;

/** The fake host's open chats: what is in each, and how a chat is made, added to, copied and closed. */
export function createChats(emit: Emit) {
  const sessions = new Map<string, Chat>();
  let counter = 0;
  let clock = Date.now() - 120_000;
  const stamp = (body: SessionEventBody): SessionEvent => ({ ...body, at: (clock += 900) });
  /** The chats a fork is being made from. */
  const forking = new Set<string>();

  /** Adds an event to a chat and tells the chat view. */
  const push = (sessionId: string, body: SessionEventBody) => {
    const session = sessions.get(sessionId);
    if (!session) return;
    const event: SessionEvent = { ...body, at: Date.now() };
    session.events.push(event);
    emit({ type: "session/events", sessionId, events: [event] });
  };

  /** Opens a chat that already has this history, and tells the chat view about it. */
  const create = (agentId: string, script: SessionEventBody[]): string => {
    const sessionId = `mock-${++counter}`;
    const meta: SessionMeta = { sessionId, agentId, cwd: CWD, live: true };
    const events = script.map(stamp);
    sessions.set(sessionId, { meta, events });
    emit({ type: "session/snapshot", meta, events });
    return sessionId;
  };

  /** Starts a copy of a chat. It takes a moment, and asking again meanwhile is the same fork. */
  const fork = (sessionId: string) => {
    const source = sessions.get(sessionId);
    if (!source || forking.has(sessionId)) return;
    forking.add(sessionId);
    setTimeout(() => {
      forking.delete(sessionId);
      const titles = [...sessions.values()].flatMap(
        (s) => titleFromEvents(s.events) ?? s.meta.title ?? [],
      );
      const title = forkTitle(titleFromEvents(source.events) ?? source.meta.title, titles);
      const copyId = `mock-${++counter}`;
      const meta: SessionMeta = { ...source.meta, sessionId: copyId, title };
      const events = [
        ...eventsToFork(source.events),
        stamp({ type: "update", update: { sessionUpdate: "session_info_update", title } }),
      ];
      sessions.set(copyId, { meta, events });
      emit({ type: "session/snapshot", meta, events });
      emit({ type: "session/focus", sessionId: copyId });
    }, FORK_MS);
  };

  /**
   * Opens a new chat as it was before a message of the user, as OpenCode does. The message is found as the real host
   * finds it: by how many of the user's messages follow it, and its words. Says so when it is not the one.
   */
  const forkBefore = (sessionId: string, fromEnd: number, text: string) => {
    const source = sessions.get(sessionId);
    if (!source) return;
    const prompts = source.events.flatMap((e, i) => (e.type === "user_prompt" ? [{ i, e }] : []));
    const found = prompts[prompts.length - 1 - fromEnd];
    if (!found || found.e.type !== "user_prompt" || found.e.text.trim() !== text.trim()) {
      emit({
        type: "toast",
        level: "error",
        message:
          "OpenCode's copy of that message is not the one shown here, so no new chat was made.",
      });
      return;
    }
    setTimeout(() => {
      const copyId = `mock-${++counter}`;
      const meta: SessionMeta = { ...source.meta, sessionId: copyId, title: "Edited chat" };
      const events = eventsToFork(source.events.slice(0, found.i));
      sessions.set(copyId, { meta, events });
      emit({ type: "session/snapshot", meta, events });
      emit({ type: "session/focus", sessionId: copyId });
    }, FORK_MS);
  };

  return {
    push,
    create,
    fork,
    forkBefore,
    has: (sessionId: string) => sessions.has(sessionId),
    get: (sessionId: string) => sessions.get(sessionId),
    all: () => [...sessions.values()],
    /** Drops a chat. True if it was there. */
    remove: (sessionId: string) => sessions.delete(sessionId),
  };
}

export type Chats = ReturnType<typeof createChats>;
