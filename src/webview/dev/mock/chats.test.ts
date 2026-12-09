import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { markKey } from "@shared/marks";
import type { HostToWebview, SessionEvent } from "@shared/protocol";
import { reduceAll } from "@shared/session";

import { createMockHost } from "../mock-host";
import { createChats } from "./chats";
import { blankScript } from "./scripts";

function setup() {
  const messages: HostToWebview[] = [];
  return { messages, chats: createChats((message) => messages.push(message)) };
}

const userText = (id: string, events: readonly SessionEvent[]) =>
  reduceAll(id, events).items.flatMap((item) => (item.kind === "user" ? [item.text] : []));

afterEach(() => vi.useRealTimers());

describe("mock chat history", () => {
  it("reopens the same saved transcript and permanently deletes only from the owning agent", () => {
    const { chats, messages } = setup();
    const claude = chats.list("claude")[0]!;
    const opencode = chats.list("opencode")[0]!;
    expect(claude.sessionId).not.toBe(opencode.sessionId);
    expect(chats.open("claude", opencode.sessionId)).toBe(false);
    expect(chats.remove("claude", opencode.sessionId)).toBe(false);
    chats.open("claude", claude.sessionId);
    const first = messages.findLast((m) => m.type === "session/snapshot")!;
    expect(first.events.some((event) => event.type === "recap")).toBe(true);
    chats.close(claude.sessionId);
    expect(chats.list("claude")[0]).toMatchObject({ sessionId: claude.sessionId, live: false });
    chats.open("claude", claude.sessionId);
    expect(messages.at(-1)).toEqual(first);
    expect(chats.remove("opencode", opencode.sessionId)).toBe(true);
    expect(chats.open("opencode", opencode.sessionId)).toBe(false);
  });

  it("keeps marks through a history reopen and forgets only the deleted chat's marks", () => {
    const messages: HostToWebview[] = [];
    const send = createMockHost((message) => messages.push(message));
    const agentId = "opencode";
    send({ type: "sessions/list", agentId });
    const [first, second] = messages.findLast((m) => m.type === "sessions")!.sessions;
    const sessionId = first!.sessionId;
    send({ type: "marks/pin", agentId, sessionId, pinned: true });
    send({ type: "marks/rename", agentId, sessionId, name: "Keep this name" });
    send({ type: "marks/pin", agentId, sessionId: second!.sessionId, pinned: true });
    send({ type: "session/open", agentId, sessionId });
    send({ type: "session/close", sessionId });
    send({ type: "session/open", agentId, sessionId });
    expect(messages.findLast((m) => m.type === "session/snapshot")?.meta.sessionId).toBe(sessionId);
    expect(messages.findLast((m) => m.type === "marks")?.marks.names).toEqual({
      [markKey(agentId, sessionId)]: "Keep this name",
    });
    send({ type: "session/close", sessionId });
    send({ type: "session/delete", agentId, sessionId });
    expect(messages.findLast((m) => m.type === "marks")?.marks).toEqual({
      names: {},
      pinned: [markKey(agentId, second!.sessionId)],
    });
    const listed = messages.findLast((m) => m.type === "sessions");
    expect(listed?.sessions.map((s) => s.sessionId)).not.toContain(sessionId);
  });

  it("reuses a discarded blank but never discards a used chat", () => {
    const { chats } = setup();
    const id = chats.create("opencode", blankScript(), true);
    expect(chats.list("opencode").some((row) => row.sessionId === id)).toBe(false);
    chats.discard(id);
    expect(chats.create("opencode", blankScript(), true)).toBe(id);
    chats.push(id, { type: "user_prompt", text: "Remember this", messageId: "p", attachments: [] });
    chats.push(id, { type: "turn_end", stopReason: "end_turn" });
    chats.discard(id);
    expect(chats.has(id)).toBe(true);
    chats.close(id);
    expect(chats.list("opencode")[0]).toMatchObject({ sessionId: id, live: false });
    chats.open("opencode", id);
    expect(userText(id, chats.get(id)!.events)).toEqual(["Remember this"]);
  });

  it("forks before a logical replayed message and refuses mismatches", () => {
    vi.useFakeTimers();
    const { chats, messages } = setup();
    const row = chats.list("opencode")[0]!;
    const id = row.sessionId;
    chats.open("opencode", id);
    const original = chats.get(id)!.events;
    expect(original.some((event) => event.type === "recap")).toBe(false);
    chats.push(id, { type: "user_prompt", text: "New question", messageId: "p", attachments: [] });
    chats.forkBefore(id, 1, "wrong text", "wrong");
    expect(messages.at(-1)).toMatchObject({ type: "toast", level: "error", focusId: "wrong" });
    chats.forkBefore(id, 1, userText(id, original)[0]!, "right");
    vi.runAllTimers();
    const fork = messages.findLast((m) => m.type === "session/focus")!;
    expect(fork.sessionId).not.toBe(id);
    expect(userText(fork.sessionId, chats.get(fork.sessionId)!.events)).toEqual([]);
    expect(userText(id, original)).toEqual([`${row.title}.`, "New question"]);
  });

  it("refuses stale rewind cursors without removing a message", () => {
    const { chats, messages } = setup();
    const id = chats.create("claude", blankScript(), true);
    chats.push(id, { type: "user_prompt", text: "First", messageId: "first", attachments: [] });
    chats.push(id, { type: "turn_end", stopReason: "end_turn" });
    chats.push(id, { type: "user_prompt", text: "Second", messageId: "second", attachments: [] });
    chats.push(id, {
      type: "update",
      update: {
        sessionUpdate: "cursor_update",
        cursorId: "before:second",
        capabilities: { _meta: { rewind: true } },
        anchor: { type: "user_message", messageId: "second", position: "before" },
      } as never,
    });
    chats.push(id, { type: "turn_end", stopReason: "end_turn" });
    const events = chats.get(id)!.events;
    chats.rewind(id, "before:second", 0);
    expect(messages.at(-1)).toMatchObject({ type: "toast", level: "error" });
    expect(userText(id, events)).toEqual(["First", "Second"]);
    chats.rewind(id, "before:second", 1);
    expect(userText(id, events)).toEqual(["First"]);
  });
});
