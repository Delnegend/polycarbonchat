import { describe, expect, it } from "vitest";

import { jumpTarget, type Row } from "./jump";

const rows: Row[] = [
  { id: "u1", user: true },
  { id: "a1", user: false },
  { id: "t1", user: false },
  { id: "u2", user: true },
  { id: "a2", user: false },
  { id: "u3", user: true },
  { id: "a3", user: false },
];

describe("jumpTarget", () => {
  it("goes to the nearest message from the user above what is on screen", () => {
    expect(jumpTarget(rows, ["a2"], "previous")).toBe("u2");
    expect(jumpTarget(rows, ["a3"], "previous")).toBe("u3");
  });

  it("goes past a message that is itself on screen, to the one before", () => {
    expect(jumpTarget(rows, ["u2", "a2"], "previous")).toBe("u1");
  });

  it("goes by the topmost row on screen when several are shown", () => {
    expect(jumpTarget(rows, ["t1", "u2", "a2"], "previous")).toBe("u1");
  });

  it("has nowhere to go up from the first message", () => {
    expect(jumpTarget(rows, ["u1", "a1"], "previous")).toBeNull();
  });

  it("goes to the nearest message from the user below what is on screen", () => {
    expect(jumpTarget(rows, ["u1", "a1"], "next")).toBe("u2");
    expect(jumpTarget(rows, ["a2"], "next")).toBe("u3");
  });

  it("goes by the lowest row on screen when several are shown", () => {
    expect(jumpTarget(rows, ["a1", "t1", "u2"], "next")).toBe("u3");
  });

  it("has nowhere to go down from the last message", () => {
    expect(jumpTarget(rows, ["a3"], "next")).toBeNull();
    expect(jumpTarget(rows, ["u3"], "next")).toBeNull();
  });

  it("uses the last message from the user when nothing is known to be on screen", () => {
    expect(jumpTarget(rows, [], "previous")).toBe("u3");
    expect(jumpTarget(rows, [], "next")).toBeNull();
  });

  it("ignores ids that are not rows", () => {
    expect(jumpTarget(rows, ["gone"], "previous")).toBe("u3");
  });

  it("copes with a chat with no messages from the user", () => {
    expect(jumpTarget([{ id: "a", user: false }], ["a"], "previous")).toBeNull();
    expect(jumpTarget([], [], "previous")).toBeNull();
  });
});
