import type { TimelineItem } from "@shared/session";
import { describe, expect, it } from "vitest";

import { editBlocked, planEdit } from "./edit";

const user = (
  id: string,
  text: string,
  cursor?: { id: string; rewind: boolean },
): TimelineItem => ({ kind: "user", id, text, attachments: [], ...(cursor ? { cursor } : {}) });
const reply = (id: string): TimelineItem => ({
  kind: "assistant",
  id,
  text: "ok",
  images: [],
  startedAt: 0,
});

const items = [
  user("u1", "first"), // the first message has no position
  reply("a1"),
  user("u2", "second", { id: "before:u2", rewind: true }),
  reply("a2"),
  user("u3", "third", { id: "before:u3", rewind: true }),
  reply("a3"),
];

describe("planEdit for an agent that can rewind", () => {
  it("names the position and counts the user's messages before it", () => {
    expect(planEdit("rewind", items, "u2", false)).toEqual({
      kind: "rewind",
      cursorId: "before:u2",
      userIndex: 1,
    });
    expect(planEdit("rewind", items, "u3", false)).toMatchObject({ userIndex: 2 });
  });

  it("has nothing for the first message, which has no position", () => {
    expect(planEdit("rewind", items, "u1", false)).toBeNull();
  });

  it("has nothing while the agent is at work", () => {
    expect(planEdit("rewind", items, "u2", true)).toBeNull();
  });

  it("has nothing for a position the agent said it cannot go back to", () => {
    const chat = [user("u1", "a"), user("u2", "b", { id: "c", rewind: false })];
    expect(planEdit("rewind", chat, "u2", false)).toBeNull();
  });

  it("has nothing for a step that is not a message of the user", () => {
    expect(planEdit("rewind", items, "a1", false)).toBeNull();
    expect(planEdit("rewind", items, "nope", false)).toBeNull();
  });
});

describe("planEdit for an agent that forks", () => {
  it("counts the user's messages after it, and carries its words", () => {
    expect(planEdit("fork", items, "u2", false)).toEqual({
      kind: "fork",
      fromEnd: 1,
      text: "second",
    });
    expect(planEdit("fork", items, "u3", false)).toEqual({
      kind: "fork",
      fromEnd: 0,
      text: "third",
    });
  });

  it("can go back to the first message, and needs no position", () => {
    expect(planEdit("fork", items, "u1", false)).toEqual({
      kind: "fork",
      fromEnd: 2,
      text: "first",
    });
  });

  it("works while the agent is at work, since this chat is left alone", () => {
    expect(planEdit("fork", items, "u3", true)).not.toBeNull();
  });

  it("has nothing for a message with no words", () => {
    const chat = [user("u1", "  "), user("u2", "b")];
    expect(planEdit("fork", chat, "u1", false)).toBeNull();
  });
});

describe("planEdit for an agent with no way", () => {
  it("has nothing for any message", () => {
    for (const id of ["u1", "u2", "u3"]) expect(planEdit(undefined, items, id, false)).toBeNull();
  });
});

describe("editBlocked", () => {
  const rewind = { kind: "rewind", cursorId: "c", userIndex: 1 } as const;
  const fork = { kind: "fork", fromEnd: 0, text: "x" } as const;

  it("lets an edit start when nothing is in the way", () => {
    expect(editBlocked(rewind, "", 0, false)).toBeNull();
    expect(editBlocked(fork, "", 0, false)).toBeNull();
  });

  it("does not replace what is being written, when the edit goes into this chat's box", () => {
    expect(editBlocked(rewind, "half a thought", 0, false)).toMatch(/Send or clear/);
    expect(editBlocked(rewind, "   ", 0, false)).toBeNull();
  });

  it("leaves what is written alone for an edit that opens a new chat, which has a box of its own", () => {
    expect(editBlocked(fork, "half a thought", 0, false)).toBeNull();
  });

  it("does not replace attachments, which every chat shares", () => {
    expect(editBlocked(rewind, "", 1, false)).toMatch(/Send or clear/);
    expect(editBlocked(fork, "", 1, false)).toMatch(/Send or clear/);
  });

  it("does not start a second edit while one is being made", () => {
    expect(editBlocked(fork, "", 0, true)).toMatch(/already/);
  });
});
