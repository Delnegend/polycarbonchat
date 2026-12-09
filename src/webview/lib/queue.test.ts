import type { SessionEvent } from "@shared/protocol";
import { describe, expect, it } from "vitest";

import { QUEUE_LIMIT, endedCleanly, enqueue } from "./queue";

const at = 0;
const end = (stopReason: "end_turn" | "cancelled" | "max_tokens"): SessionEvent => ({
  type: "turn_end",
  stopReason,
  at,
});
const error: SessionEvent = { type: "error", message: "boom", at };
const prompt: SessionEvent = {
  type: "user_prompt",
  messageId: "m",
  text: "hi",
  attachments: [],
  at,
};

describe("endedCleanly", () => {
  it("is true when the turn ended in the ordinary way", () => {
    expect(endedCleanly([end("end_turn")])).toBe(true);
  });

  it("is true for a turn that stopped for another reason that is not the user's", () => {
    expect(endedCleanly([end("max_tokens")])).toBe(true);
  });

  it("is false when the user stopped the turn", () => {
    expect(endedCleanly([end("cancelled")])).toBe(false);
  });

  it("is false when the turn ended in an error", () => {
    expect(endedCleanly([error])).toBe(false);
  });

  it("is false when the turn ended and then failed", () => {
    expect(endedCleanly([end("end_turn"), error])).toBe(false);
  });

  it("is false when a new message started another turn after the end", () => {
    expect(endedCleanly([end("end_turn"), prompt])).toBe(false);
  });

  it("is false when nothing ended", () => {
    expect(endedCleanly([])).toBe(false);
    expect(endedCleanly([prompt])).toBe(false);
  });
});

describe("enqueue", () => {
  const message = (id: string) => ({ id, text: id, attachments: [] });

  it("adds at the end", () => {
    expect(enqueue([message("a")], message("b")).map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("refuses a message when the queue is full", () => {
    const full = Array.from({ length: QUEUE_LIMIT }, (_, i) => message(`m${i}`));
    expect(enqueue(full, message("late"))).toHaveLength(QUEUE_LIMIT);
    expect(enqueue(full, message("late")).some((m) => m.id === "late")).toBe(false);
  });
});
