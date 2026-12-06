import { describe, expect, it } from "vite-plus/test";

import { attentionSound } from "./attention";
import type { SessionEventBody } from "./protocol";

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
