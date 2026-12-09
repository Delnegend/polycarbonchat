import type { SessionState, TimelineItem } from "@shared/session";
import { createSessionState } from "@shared/session";
import { describe, expect, it } from "vitest";

import { findInChat, matchStarts, searchableText, stepHit } from "./chat-search";

const user = (id: string, text: string): TimelineItem => ({
  kind: "user",
  id,
  text,
  attachments: [],
});
const assistant = (id: string, text: string): TimelineItem => ({
  kind: "assistant",
  id,
  text,
  images: [],
  startedAt: 0,
});
const tool = (
  id: string,
  patch: Partial<Extract<TimelineItem, { kind: "tool" }>> = {},
): TimelineItem => ({
  kind: "tool",
  id,
  title: "Run",
  toolKind: "execute",
  status: "completed",
  content: [],
  locations: [],
  startedAt: 0,
  ...patch,
});
const session = (items: TimelineItem[], terminals: SessionState["terminals"] = {}) => ({
  ...createSessionState("s"),
  items,
  terminals,
});

describe("matchStarts", () => {
  it("finds every match, whatever the capital letters", () => {
    expect(matchStarts("Foo foo FOO", "foo")).toEqual([0, 4, 8]);
  });

  it("does not count overlapping matches twice", () => {
    expect(matchStarts("aaaa", "aa")).toEqual([0, 2]);
  });

  it("finds nothing for an empty search", () => {
    expect(matchStarts("abc", "")).toEqual([]);
  });

  it("finds nothing when it is not there", () => {
    expect(matchStarts("abc", "x")).toEqual([]);
  });

  it("matches text with characters that are not letters", () => {
    expect(matchStarts("a.b (c) a.b", "a.b")).toEqual([0, 8]);
  });
});

describe("findInChat", () => {
  const chat = session([
    user("u1", "please fix the login"),
    assistant("a1", "The login is fixed. Login now works."),
    tool("t1", { title: "bun test", rawInput: { command: "bun test login" } }),
  ]);

  it("lists every match in the order of the chat, numbered within each step", () => {
    expect(findInChat(chat, "login", undefined)).toEqual([
      { itemId: "u1", occurrence: 0 },
      { itemId: "a1", occurrence: 0 },
      { itemId: "a1", occurrence: 1 },
      { itemId: "t1", occurrence: 0 },
    ]);
  });

  it("finds nothing for a blank search", () => {
    expect(findInChat(chat, "   ", undefined)).toEqual([]);
    expect(findInChat(chat, "", undefined)).toEqual([]);
  });

  it("ignores spaces around the search", () => {
    expect(findInChat(chat, "  works ", undefined)).toEqual([{ itemId: "a1", occurrence: 0 }]);
  });

  it("finds text in the output of a command, which the chat keeps folded away", () => {
    const withOutput = session(
      [tool("t1", { content: [{ type: "terminal", terminalId: "term-1" }] })],
      {
        "term-1": {
          terminalId: "term-1",
          command: "ls",
          output: "needle in the haystack",
          truncated: false,
        },
      },
    );
    expect(findInChat(withOutput, "needle", undefined)).toEqual([{ itemId: "t1", occurrence: 0 }]);
  });

  it("finds text in what a tool answered", () => {
    const answered = session([
      tool("t1", {
        toolKind: "read",
        content: [{ type: "content", content: { type: "text", text: "const secret = 1" } }],
      }),
    ]);
    expect(findInChat(answered, "secret", undefined)).toHaveLength(1);
  });

  it("finds a thought and an error", () => {
    const chat2 = session([
      { kind: "thought", id: "th", text: "maybe a race", startedAt: 0 },
      { kind: "error", id: "er", message: "race condition" },
    ]);
    expect(findInChat(chat2, "race", undefined).map((h) => h.itemId)).toEqual(["th", "er"]);
  });

  it("finds the name of an attached file", () => {
    const chat2 = session([
      {
        kind: "user",
        id: "u",
        text: "",
        attachments: [{ type: "file", path: "/a/notes.md", name: "notes.md" }],
      },
    ]);
    expect(findInChat(chat2, "notes", undefined)).toEqual([{ itemId: "u", occurrence: 0 }]);
  });
});

describe("searchableText", () => {
  it("is empty for steps with no words of their own", () => {
    expect(searchableText({ kind: "interrupted", id: "i" }, {}, undefined)).toBe("");
  });
});

describe("stepHit", () => {
  it("starts at the first going forward and at the last going back", () => {
    expect(stepHit(5, null, 1)).toBe(0);
    expect(stepHit(5, null, -1)).toBe(4);
  });

  it("goes round at both ends", () => {
    expect(stepHit(3, 2, 1)).toBe(0);
    expect(stepHit(3, 0, -1)).toBe(2);
  });

  it("steps by one in the middle", () => {
    expect(stepHit(5, 2, 1)).toBe(3);
    expect(stepHit(5, 2, -1)).toBe(1);
  });

  it("stays at 0 when there are no hits", () => {
    expect(stepHit(0, null, 1)).toBe(0);
    expect(stepHit(0, 3, -1)).toBe(0);
  });
});

describe("the search and a recap", () => {
  it("finds words in the recap", () => {
    const chat = session([
      { kind: "recap", id: "recap-1", text: "Goal: ship the release.", when: null },
      user("u1", "unrelated"),
    ]);
    expect(findInChat(chat, "release", undefined)).toEqual([{ itemId: "recap-1", occurrence: 0 }]);
  });
});

it("finds the contents of a folded reminder without matching its wrapper", () => {
  const chat = session([
    {
      kind: "reminder",
      id: "r1",
      text: "Run the type checker.",
      source: "<system-reminder>Run the type checker.</system-reminder>",
    },
  ]);
  expect(findInChat(chat, "type checker", undefined)).toEqual([{ itemId: "r1", occurrence: 0 }]);
  expect(findInChat(chat, "<system-reminder>", undefined)).toEqual([]);
});
