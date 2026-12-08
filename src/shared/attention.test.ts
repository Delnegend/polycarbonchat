import { describe, expect, it } from "vite-plus/test";

import { SOUND_KINDS, attentionSound, isNotice, noticeFor } from "./attention";
import type { SessionEvent, SessionEventBody } from "./protocol";

const ended = (stopReason: string): SessionEventBody => ({
  type: "turn_end",
  stopReason: stopReason as never,
});

describe("attentionSound", () => {
  it("plays 'done' when the agent finishes a turn", () => {
    expect(attentionSound(ended("end_turn"))).toBe("done");
  });

  it("plays 'input' when the agent needs an answer", () => {
    const request: SessionEventBody = {
      type: "permission_request",
      requestId: "p1",
      toolCall: { toolCallId: "t" },
      options: [],
    };
    expect(attentionSound(request)).toBe("input");
  });

  it("plays 'input' when the agent asks a question in the shape of a form", () => {
    expect(
      attentionSound({
        type: "elicitation_request",
        request: { requestId: "q1", mode: "form", message: "Which branch?", fields: [] },
      }),
    ).toBe("input");
    // Answering it is not a moment to wait for.
    expect(attentionSound({ type: "elicitation_resolved", requestId: "q1" })).toBeNull();
  });

  it("plays 'error' for an error", () => {
    expect(attentionSound({ type: "error", message: "boom" })).toBe("error");
  });

  it("plays 'error' when the agent stops a turn for any reason but finishing it", () => {
    for (const reason of ["max_tokens", "max_turn_requests", "refusal"]) {
      expect(attentionSound(ended(reason))).toBe("error");
    }
  });

  it("is silent when the user stopped the turn themselves", () => {
    expect(attentionSound(ended("cancelled"))).toBeNull();
  });

  it("is silent for ordinary progress", () => {
    const quiet: SessionEventBody[] = [
      { type: "ready" },
      { type: "user_prompt", messageId: "m", text: "hi", attachments: [] },
      { type: "permission_resolved", requestId: "p1" },
      {
        type: "update",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "x" } },
      },
      {
        type: "terminal",
        terminal: { terminalId: "t", command: "ls", output: "", truncated: false },
      },
    ];
    for (const event of quiet) expect(attentionSound(event)).toBeNull();
  });
});

describe("noticeFor", () => {
  const reply = (text: string, extra: object = {}): SessionEvent => ({
    type: "update",
    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
    at: 1,
    ...extra,
  });
  const end: SessionEventBody = { type: "turn_end", stopReason: "end_turn" };

  it("says which chat finished, with the start of what the agent last said", () => {
    const events = [reply("I fixed the login bug.\nThe tests pass.")];
    expect(noticeFor("done", "Fix the login", end, events)).toEqual({
      kind: "done",
      title: "Done: Fix the login",
      body: "I fixed the login bug.",
    });
  });

  it("uses the last thing said, and skips what a helper said, which is not the answer", () => {
    const events = [
      reply("first"),
      reply("the answer"),
      reply("a helper says hello", { subagentId: "sub-1" }),
    ];
    expect(noticeFor("done", "Chat", end, events).body).toBe("the answer");
  });

  it("says plainly that the agent finished when it said nothing", () => {
    expect(noticeFor("done", "Chat", end, []).body).toBe("The agent has finished.");
    expect(noticeFor("done", "Chat", end, [reply("   \n  ")]).body).toBe("The agent has finished.");
  });

  it("shows the agent's own words when it asks a question in the shape of a form", () => {
    const ask: SessionEventBody = {
      type: "elicitation_request",
      request: {
        requestId: "q1",
        mode: "form",
        message: "Which branch should I  deploy?\nSecond line",
        fields: [],
      },
    };
    expect(noticeFor("input", "Ship it", ask, [])).toEqual({
      kind: "input",
      title: "Needs your answer: Ship it",
      body: "Which branch should I deploy?",
    });
  });

  it("says what the agent wants to run when it asks for permission", () => {
    const ask: SessionEventBody = {
      type: "permission_request",
      requestId: "p1",
      toolCall: { toolCallId: "t", title: "Run bun test" },
      options: [],
    };
    expect(noticeFor("input", "Fix the login", ask, [])).toEqual({
      kind: "input",
      title: "Needs your answer: Fix the login",
      body: "Run bun test",
    });
    const untitled = { ...ask, toolCall: { toolCallId: "t" } } as SessionEventBody;
    expect(noticeFor("input", "Chat", untitled, []).body).toBe(
      "The agent is asking for permission.",
    );
  });

  it("says what went wrong, whether the agent reported an error or stopped early", () => {
    const failed: SessionEventBody = {
      type: "error",
      message: "The agent process ended (exit code 143).\nmore",
    };
    expect(noticeFor("error", "Chat", failed, [])).toEqual({
      kind: "error",
      title: "Problem: Chat",
      body: "The agent process ended (exit code 143).",
    });
    const cut: SessionEventBody = { type: "turn_end", stopReason: "max_tokens" };
    expect(noticeFor("error", "Chat", cut, []).body).toBe(
      "The agent stopped because it reached its output limit.",
    );
    const odd = { type: "turn_end", stopReason: "mystery" } as unknown as SessionEventBody;
    expect(noticeFor("error", "Chat", odd, []).body).toBe("The agent stopped: mystery.");
  });

  it("names a chat with no title, and keeps a very long title and message to what a notification can show", () => {
    expect(noticeFor("done", undefined, end, []).title).toBe("Done: New chat");
    expect(noticeFor("done", "   ", end, []).title).toBe("Done: New chat");
    const long = noticeFor("done", "t".repeat(500), end, [reply("w".repeat(900))]);
    expect(long.title.length).toBeLessThanOrEqual(100);
    expect(long.title.endsWith("\u2026")).toBe(true);
    expect(long.body.length).toBeLessThanOrEqual(200);
    expect(long.body.endsWith("\u2026")).toBe(true);
  });

  it("puts a title and message on one line each, so nothing in them can break the layout", () => {
    const n = noticeFor("done", "a\n\nb\tc", end, [reply("x   y\tz\r\nsecond line")]);
    expect(n.title).toBe("Done: a");
    expect(n.body).toBe("x y z");
    for (const text of [n.title, n.body]) expect(text).not.toMatch(/[\n\r\t]/);
  });

  it("gives a notice for every sound there is", () => {
    for (const kind of SOUND_KINDS) {
      const n = noticeFor(kind, "Chat", end, []);
      expect(n.kind).toBe(kind);
      expect(n.title.length).toBeGreaterThan(0);
      expect(n.body.length).toBeGreaterThan(0);
    }
  });
});

describe("isNotice", () => {
  it("accepts a notice, and nothing that is not one", () => {
    expect(isNotice({ kind: "done", title: "Done", body: "ok" })).toBe(true);
    for (const bad of [
      null,
      undefined,
      "done",
      3,
      [],
      {},
      { kind: "done", title: "x" },
      { kind: "loud", title: "x", body: "y" },
      { kind: "done", title: 1, body: "y" },
      { kind: "done", title: "x", body: null },
    ]) {
      expect(isNotice(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it("refuses text far longer than a notification keeps, so a command cannot send a huge one", () => {
    expect(isNotice({ kind: "done", title: "t".repeat(101), body: "b" })).toBe(true);
    expect(isNotice({ kind: "done", title: "t".repeat(102), body: "b" })).toBe(false);
    expect(isNotice({ kind: "done", title: "t", body: "b".repeat(5000) })).toBe(false);
  });
});
