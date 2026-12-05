import { describe, expect, it } from "vite-plus/test";

import type { SessionEvent, SessionEventBody } from "./protocol";
import { appendEvent, reduceAll } from "./session";

let clock = 1000;
const ev = (body: SessionEventBody): SessionEvent => ({ ...body, at: (clock += 10) });
const chunk = (text: string, messageId?: string): SessionEvent =>
  ev({
    type: "update",
    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text }, messageId },
  });

describe("reduceSession", () => {
  it("starts a turn from a user prompt", () => {
    const state = reduceAll("s", [
      ev({ type: "user_prompt", messageId: "m1", text: "hi", attachments: [] }),
    ]);
    expect(state.running).toBe(true);
    expect(state.items).toMatchObject([{ kind: "user", text: "hi" }]);
  });

  it("joins streamed text into one assistant message", () => {
    const state = reduceAll("s", [chunk("Hel"), chunk("lo")]);
    expect(state.items).toHaveLength(1);
    expect(state.items[0]).toMatchObject({ kind: "assistant", text: "Hello" });
  });

  it("starts a new assistant message when the message id changes or a tool interrupts", () => {
    const withIds = reduceAll("s", [chunk("a", "1"), chunk("b", "2")]);
    expect(withIds.items).toHaveLength(2);

    const withTool = reduceAll("s", [
      chunk("before"),
      ev({
        type: "update",
        update: { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read a.ts", kind: "read" },
      }),
      chunk("after"),
    ]);
    expect(withTool.items.map((i) => i.kind)).toEqual(["assistant", "tool", "assistant"]);
  });

  it("merges tool call updates into the original call", () => {
    const state = reduceAll("s", [
      ev({
        type: "update",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t1",
          title: "Run tests",
          kind: "execute",
          status: "in_progress",
        },
      }),
      ev({
        type: "update",
        update: { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" },
      }),
    ]);
    expect(state.items).toHaveLength(1);
    expect(state.items[0]).toMatchObject({
      kind: "tool",
      title: "Run tests",
      toolKind: "execute",
      status: "completed",
    });
  });

  it("creates a tool item from an update that arrives without a call", () => {
    const state = reduceAll("s", [
      ev({
        type: "update",
        update: { sessionUpdate: "tool_call_update", toolCallId: "x", status: "failed" },
      }),
    ]);
    expect(state.items[0]).toMatchObject({ kind: "tool", id: "x", status: "failed" });
  });

  it("closes thinking when other content arrives", () => {
    const state = reduceAll("s", [
      ev({
        type: "update",
        update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hmm" } },
      }),
      chunk("answer"),
    ]);
    expect(state.items[0]).toMatchObject({ kind: "thought", text: "hmm" });
    expect(state.items[0]).toHaveProperty("endedAt");
  });

  it("marks running tools as cancelled and adds a marker when a turn is cancelled", () => {
    const state = reduceAll("s", [
      ev({ type: "user_prompt", messageId: "m", text: "go", attachments: [] }),
      ev({
        type: "update",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t",
          title: "sleep",
          status: "in_progress",
        },
      }),
      ev({ type: "turn_end", stopReason: "cancelled" }),
    ]);
    expect(state.running).toBe(false);
    expect(state.items.find((i) => i.kind === "tool")).toMatchObject({ status: "cancelled" });
    expect(state.items.at(-1)?.kind).toBe("interrupted");
  });

  it("tracks permissions until they resolve", () => {
    const request = ev({
      type: "permission_request",
      requestId: "r1",
      toolCall: { toolCallId: "t" },
      options: [{ optionId: "ok", name: "Allow", kind: "allow_once" }],
    });
    const open = reduceAll("s", [request]);
    expect(open.permissions).toHaveLength(1);
    const closed = reduceAll("s", [request, ev({ type: "permission_resolved", requestId: "r1" })]);
    expect(closed.permissions).toHaveLength(0);
  });

  it("applies mode, title, plan and usage updates", () => {
    const state = reduceAll("s", [
      ev({
        type: "ready",
        modes: {
          currentModeId: "ask",
          availableModes: [
            { id: "ask", name: "Ask" },
            { id: "code", name: "Code" },
          ],
        },
      }),
      ev({
        type: "update",
        update: { sessionUpdate: "current_mode_update", currentModeId: "code" },
      }),
      ev({ type: "update", update: { sessionUpdate: "session_info_update", title: "Fix bug" } }),
      ev({
        type: "update",
        update: {
          sessionUpdate: "plan",
          entries: [{ content: "a", priority: "high", status: "pending" }],
        },
      }),
      ev({ type: "update", update: { sessionUpdate: "usage_update", used: 10, size: 100 } }),
    ]);
    expect(state.modes?.currentModeId).toBe("code");
    expect(state.title).toBe("Fix bug");
    expect(state.plan?.entries).toHaveLength(1);
    expect(state.usage).toMatchObject({ used: 10, size: 100 });
  });
});

describe("appendEvent", () => {
  it("folds consecutive text chunks and keeps the reduced result identical", () => {
    const events = [chunk("a"), chunk("b"), chunk("c")];
    const log: SessionEvent[] = [];
    for (const e of events) appendEvent(log, e);
    expect(log).toHaveLength(1);
    expect(reduceAll("s", log).items).toEqual(reduceAll("s", events).items);
  });

  it("keeps only the latest snapshot of each terminal", () => {
    const log: SessionEvent[] = [];
    const snap = (output: string) =>
      ev({
        type: "terminal",
        terminal: { terminalId: "t", command: "ls", output, truncated: false },
      });
    appendEvent(log, snap("a"));
    appendEvent(log, snap("ab"));
    expect(log).toHaveLength(1);
  });
});

describe("subagents", () => {
  const announce = (id: string, extra: object = {}, subagentId?: string): SessionEvent =>
    ev({
      type: "update",
      subagentId,
      update: { sessionUpdate: "subagent_update", sessionId: id, title: "Explore", ...extra },
    });
  const inChild = (id: string, update: object): SessionEvent =>
    ev({ type: "update", subagentId: id, update: update as never });
  const childText = (id: string, text: string): SessionEvent =>
    inChild(id, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

  it("keeps a subagent's steps apart from the chat's own", () => {
    const state = reduceAll("s", [
      announce("c1", { state: { state: "running" } }),
      childText("c1", "looking"),
      chunk("parent says"),
    ]);
    expect(state.subagents.c1).toMatchObject({ title: "Explore", work: "running", parentId: "s" });
    expect(state.subagents.c1?.view.items).toMatchObject([{ kind: "assistant", text: "looking" }]);
    expect(state.items.filter((i) => i.kind === "assistant")).toMatchObject([
      { text: "parent says" },
    ]);
  });

  it("lists a new subagent in the chat once, even if it is announced again", () => {
    const state = reduceAll("s", [announce("c1"), announce("c1", { title: "Renamed" })]);
    expect(state.items.filter((i) => i.kind === "subagent")).toHaveLength(1);
    expect(state.subagents.c1?.title).toBe("Renamed");
  });

  it("keeps what it already knew when an update leaves a field out, and clears it on null", () => {
    const first = announce("c1", { description: "Finds files", capabilities: { cancel: {} } });
    const second = ev({
      type: "update",
      update: { sessionUpdate: "subagent_update", sessionId: "c1" },
    });
    let state = reduceAll("s", [first, second]);
    expect(state.subagents.c1).toMatchObject({
      title: "Explore",
      description: "Finds files",
      cancellable: true,
    });
    state = reduceAll("s", [
      first,
      ev({
        type: "update",
        update: { sessionUpdate: "subagent_update", sessionId: "c1", capabilities: null },
      }),
    ]);
    expect(state.subagents.c1?.cancellable).toBe(false);
  });

  it("puts a nested subagent under the subagent that started it", () => {
    const state = reduceAll("s", [
      announce("c1"),
      announce("g1", {}, "c1"),
      childText("g1", "deep"),
    ]);
    expect(state.subagents.g1).toMatchObject({ parentId: "c1" });
    expect(state.items.some((i) => i.kind === "subagent")).toBe(true);
    expect(state.subagents.c1?.view.items.some((i) => i.kind === "subagent")).toBe(true);
    expect(state.subagents.g1?.view.items).toMatchObject([{ text: "deep" }]);
  });

  it("shows the task it was given as its first line, and not what it sent back", () => {
    const state = reduceAll("s", [
      announce("c1"),
      inChild("c1", {
        sessionUpdate: "session_message",
        messageId: "m1",
        senderSessionId: "s",
        recipientSessionId: "c1",
        content: [{ type: "text", text: "Find the config" }],
      }),
      inChild("c1", {
        sessionUpdate: "session_message",
        messageId: "m2",
        senderSessionId: "c1",
        recipientSessionId: "s",
      }),
      inChild("c1", {
        sessionUpdate: "session_message_chunk",
        messageId: "m2",
        content: { type: "text", text: "Found it" },
      }),
    ]);
    expect(state.subagents.c1?.view.items).toMatchObject([
      { kind: "user", text: "Find the config" },
    ]);
  });

  it("ignores updates for a subagent it was never told about", () => {
    const state = reduceAll("s", [childText("ghost", "hi")]);
    expect(state.subagents).toEqual({});
    expect(state.items).toEqual([]);
  });

  it("stops treating a subagent as working when the turn ends", () => {
    const state = reduceAll("s", [
      announce("c1", { state: { state: "running" } }),
      inChild("c1", {
        sessionUpdate: "tool_call",
        toolCallId: "t",
        title: "Run",
        status: "in_progress",
      }),
      ev({ type: "turn_end", stopReason: "cancelled" }),
    ]);
    expect(state.subagents.c1?.work).toBe("unknown");
    expect(state.subagents.c1?.view.items[0]).toMatchObject({ status: "cancelled" });
  });

  it("reads the stop reason and error a subagent reports", () => {
    const state = reduceAll("s", [
      announce("c1", {
        state: { state: "idle", stopReason: "error", error: { code: 1, message: "boom" } },
      }),
    ]);
    expect(state.subagents.c1).toMatchObject({ work: "idle", stopReason: "error", error: "boom" });
  });

  it("does not fold chunks from different sessions into one message", () => {
    const log: SessionEvent[] = [];
    appendEvent(log, childText("c1", "a"));
    appendEvent(log, chunk("b"));
    appendEvent(log, childText("c1", "c"));
    expect(log).toHaveLength(3);
    const log2: SessionEvent[] = [];
    appendEvent(log2, childText("c1", "a"));
    appendEvent(log2, childText("c1", "b"));
    expect(log2).toHaveLength(1);
  });
});
