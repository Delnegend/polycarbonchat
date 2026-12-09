import { createSessionState, type SessionState, type SubagentState } from "@shared/session";
import { describe, expect, it } from "vitest";

import { chatActivity } from "./activity";

const base = createSessionState("s");
const sub = (work: SubagentState["work"]): SubagentState => ({
  id: "c",
  parentId: "s",
  title: null,
  description: null,
  work,
  stopReason: null,
  error: null,
  cancellable: false,
  view: createSessionState("c"),
  outgoing: [],
});

describe("chatActivity", () => {
  it("is idle for a chat doing nothing, and for one that is not known", () => {
    expect(chatActivity(base)).toBe("idle");
    expect(chatActivity(undefined)).toBe("idle");
  });

  it("is working while a turn runs", () => {
    expect(chatActivity({ ...base, running: true })).toBe("working");
  });

  it("needs you when a permission is waiting, even though the chat is also running", () => {
    const state: SessionState = {
      ...base,
      running: true,
      permissions: [{ requestId: "r", toolCall: { toolCallId: "t" }, options: [] }],
    };
    expect(chatActivity(state)).toBe("needs-you");
  });

  it("needs you when a question is waiting", () => {
    const state: SessionState = {
      ...base,
      running: true,
      elicitations: [{ requestId: "q", mode: "url", message: "m", url: "https://a.b" }],
    };
    expect(chatActivity(state)).toBe("needs-you");
  });

  it("needs you when a helper says it needs you", () => {
    expect(chatActivity({ ...base, running: true, subagents: { c: sub("requires_action") } })).toBe(
      "needs-you",
    );
  });

  it("does not mind a helper that is only working", () => {
    expect(chatActivity({ ...base, running: true, subagents: { c: sub("running") } })).toBe(
      "working",
    );
  });
});
