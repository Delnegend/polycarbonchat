import { describe, expect, it } from "vite-plus/test";

import { canFork, eventsToFork } from "./fork";
import type { SessionEvent, SessionEventBody } from "./protocol";
import { reduceAll } from "./session";

let clock = 1000;
const ev = (body: SessionEventBody): SessionEvent => ({ ...body, at: (clock += 10) });
const answer = (text: string): SessionEvent =>
  ev({
    type: "update",
    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
  });

const history = (): SessionEvent[] => [
  ev({ type: "ready", modes: null, configOptions: [] }),
  ev({ type: "user_prompt", messageId: "m1", text: "first question", attachments: [] }),
  answer("first answer"),
  ev({
    type: "permission_request",
    requestId: "perm-1",
    toolCall: { toolCallId: "t1" },
    options: [],
  }),
  ev({ type: "permission_resolved", requestId: "perm-1" }),
  ev({ type: "error", message: "The agent process ended (exit code 143)." }),
  ev({ type: "turn_end", stopReason: "end_turn" }),
  ev({ type: "user_prompt", messageId: "m2", text: "second question", attachments: [] }),
  answer("second answer"),
  ev({ type: "turn_end", stopReason: "end_turn" }),
];

describe("eventsToFork", () => {
  it("keeps the conversation and its settings, in order, and leaves out permission questions and errors", () => {
    const forked = eventsToFork(history());
    expect(forked.map((e) => e.type)).toEqual([
      "ready",
      "user_prompt",
      "update",
      "turn_end",
      "user_prompt",
      "update",
      "turn_end",
    ]);
  });

  it("makes a chat that reads the same: the same messages in the same order", () => {
    const texts = (events: SessionEvent[]) =>
      reduceAll("s", events)
        .items.filter((i) => i.kind === "user" || i.kind === "assistant")
        .map((i) => [i.kind, i.text]);
    expect(texts(eventsToFork(history()))).toEqual(texts(history()));
    expect(texts(eventsToFork(history()))).toEqual([
      ["user", "first question"],
      ["assistant", "first answer"],
      ["user", "second question"],
      ["assistant", "second answer"],
    ]);
  });

  it("keeps the events themselves, so each message keeps its time and the mode and model it was sent in", () => {
    const original = history();
    const forked = eventsToFork(original);
    expect(forked.find((e) => e.type === "user_prompt")).toBe(
      original.find((e) => e.type === "user_prompt"),
    );
  });

  it("still tells each copied message which mode and model it was sent in", () => {
    const withSettings: SessionEvent[] = [
      ev({
        type: "ready",
        modes: { currentModeId: "build", availableModes: [{ id: "build", name: "Build" }] },
        configOptions: [],
      }),
      ev({ type: "user_prompt", messageId: "m1", text: "hi", attachments: [] }),
    ];
    const [item] = reduceAll("s", eventsToFork(withSettings)).items;
    expect(item).toMatchObject({ kind: "user", mode: "Build" });
  });

  it("does not change the history it is given, and an empty one forks to an empty one", () => {
    const before = history();
    const copy = structuredClone(before);
    eventsToFork(before);
    expect(before).toEqual(copy);
    expect(eventsToFork([])).toEqual([]);
  });
});

describe("canFork", () => {
  it("is true only when the agent says it can fork", () => {
    expect(canFork({ sessionCapabilities: { fork: {} } } as never)).toBe(true);
    expect(canFork({ sessionCapabilities: { list: {}, close: {} } })).toBe(false);
    expect(canFork({ sessionCapabilities: { fork: null } } as never)).toBe(false);
    expect(canFork({})).toBe(false);
    expect(canFork(undefined)).toBe(false);
  });
});
