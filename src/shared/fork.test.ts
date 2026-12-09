import { describe, expect, it } from "vite-plus/test";

import { canFork, eventsToFork, forkTitle } from "./fork";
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
  ev({ type: "user_prompt", messageId: "m2", text: "second question", attachments: [] }),
  answer("second answer"),
  ev({ type: "turn_end", stopReason: "end_turn" }),
];

describe("eventsToFork and the agent's positions", () => {
  const withCursors = (): SessionEvent[] => [
    ev({ type: "user_prompt", messageId: "m1", text: "one", attachments: [] }),
    ev({
      type: "update",
      update: {
        sessionUpdate: "cursor_update",
        cursorId: "c1",
        anchor: { type: "agent_message", messageId: "a", position: "after" },
      } as never,
    }),
    ev({ type: "turn_end", stopReason: "end_turn" }),
    ev({ type: "user_prompt", messageId: "m2", text: "two", attachments: [] }),
    ev({ type: "rewound", userIndex: 1 }),
  ];

  it("leaves out the positions: the new chat holds none of the old chat's", () => {
    const forked = eventsToFork(withCursors());
    expect(
      forked.some((e) => e.type === "update" && e.update.sessionUpdate === "cursor_update"),
    ).toBe(false);
    const items = reduceAll("s", forked).items;
    expect(items.flatMap((i) => (i.kind === "user" ? [i.cursor] : []))).toEqual([undefined]);
  });

  it("keeps a rewind, so a chat that was rewound is forked as it stands", () => {
    const texts = reduceAll("s", eventsToFork(withCursors())).items.flatMap((i) =>
      i.kind === "user" ? [i.text] : [],
    );
    expect(texts).toEqual(["one"]);
  });
});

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

  it("leaves a failed turn idle in the fork without carrying over the error", () => {
    const original = [
      ev({ type: "user_prompt", messageId: "first", text: "try this", attachments: [] }),
      answer("Part of the reply"),
      ev({ type: "error", message: "Connection lost" }),
    ];
    const history = eventsToFork(original);
    const forked = reduceAll("fork", history);
    expect(forked.running).toBe(false);
    expect(forked.items.map((item) => item.kind)).toEqual(["user", "assistant"]);
    expect(
      reduceAll("fork", [
        ...history,
        ev({ type: "user_prompt", messageId: "second", text: "try again", attachments: [] }),
      ]).running,
    ).toBe(true);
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

describe("forkTitle", () => {
  it("ends a fork's title with (fork), so it is not taken for the chat it came from", () => {
    expect(forkTitle("Fix the login", [])).toBe("Fix the login (fork)");
    expect(forkTitle("Fix the login", ["Fix the login", "Something else"])).toBe(
      "Fix the login (fork)",
    );
  });

  it("numbers the next forks of the same chat, going on from the highest in use", () => {
    expect(forkTitle("Fix the login", ["Fix the login (fork)"])).toBe("Fix the login (fork 2)");
    expect(forkTitle("Fix the login", ["Fix the login (fork)", "Fix the login (fork 2)"])).toBe(
      "Fix the login (fork 3)",
    );
    // A gap left by a closed fork is not filled, so a title is never reused while its chat may still be remembered.
    expect(forkTitle("Fix the login", ["Fix the login (fork 4)"])).toBe("Fix the login (fork 5)");
  });

  it("carries on the count for a fork of a fork, instead of piling endings up", () => {
    expect(forkTitle("Fix the login (fork)", ["Fix the login", "Fix the login (fork)"])).toBe(
      "Fix the login (fork 2)",
    );
    expect(forkTitle("Fix the login (fork 3)", ["Fix the login (fork 3)"])).toBe(
      "Fix the login (fork 4)",
    );
  });

  it("keeps the forks of different chats apart", () => {
    expect(forkTitle("Add search", ["Fix the login (fork)", "Fix the login (fork 2)"])).toBe(
      "Add search (fork)",
    );
  });

  it("is not fooled by what a title holds, such as brackets, dots and a dollar sign", () => {
    for (const title of ["Fix (the) login", "v1.2 [beta] $5?", "a|b*c^d", "C:\\temp\\x"]) {
      expect(forkTitle(title, [])).toBe(`${title} (fork)`);
      expect(forkTitle(title, [`${title} (fork)`])).toBe(`${title} (fork 2)`);
    }
    // A dot is a dot, not any character.
    expect(forkTitle("v1.2", ["v1x2 (fork)"])).toBe("v1.2 (fork)");
  });

  it("names the fork of a chat with no title, and of one whose title is only spaces", () => {
    expect(forkTitle(undefined, [])).toBe("New chat (fork)");
    expect(forkTitle(null, ["New chat (fork)"])).toBe("New chat (fork 2)");
    expect(forkTitle("   ", [])).toBe("New chat (fork)");
  });
});

describe("eventsToFork and what belongs to the moment", () => {
  it("leaves out questions in the shape of a form and the agent's guess at the next prompt", () => {
    const at = 1;
    const events: SessionEvent[] = [
      { type: "user_prompt", messageId: "m", text: "hi", attachments: [], at },
      {
        type: "elicitation_request",
        request: { requestId: "q", mode: "form", message: "?", fields: [] },
        at,
      },
      { type: "elicitation_resolved", requestId: "q", at },
      {
        type: "update",
        update: {
          sessionUpdate: "prompt_suggestions_update",
          suggestions: [{ prompt: [{ type: "text", text: "Run the tests" }] }],
        },
        at,
      },
      { type: "turn_end", stopReason: "end_turn", at },
    ];
    expect(eventsToFork(events).map((e) => e.type)).toEqual(["user_prompt", "turn_end"]);
  });
});
