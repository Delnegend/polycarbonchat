import { describe, expect, it } from "vitest";

import {
  MAX_NAMED,
  MAX_NAME_LENGTH,
  MAX_PINNED,
  NO_MARKS,
  cleanName,
  markKey,
  readMarks,
  withName,
  withPinned,
} from "./marks";

describe("markKey", () => {
  it("tells apart chats whose ids would run together if joined with a colon", () => {
    expect(markKey("a:b", "c")).not.toBe(markKey("a", "b:c"));
  });
});

describe("cleanName", () => {
  it("trims and tidies spaces", () => {
    expect(cleanName("  fix   the \t login  ")).toBe("fix the login");
  });

  it("puts a name on one line", () => {
    expect(cleanName("one\ntwo\r\nthree")).toBe("one two three");
  });

  it("limits the length", () => {
    expect(cleanName("x".repeat(500))).toHaveLength(MAX_NAME_LENGTH);
  });

  it("is null when nothing is left", () => {
    expect(cleanName("   ")).toBeNull();
    expect(cleanName("\n\u0000")).toBeNull();
    expect(cleanName(42)).toBeNull();
    expect(cleanName(undefined)).toBeNull();
  });

  it("keeps ordinary characters of any language", () => {
    expect(cleanName("Sửa lỗi đăng nhập 🚀")).toBe("Sửa lỗi đăng nhập 🚀");
  });
});

describe("withPinned", () => {
  it("pins, and unpins", () => {
    const pinned = withPinned(NO_MARKS, "a", true);
    expect(pinned.pinned).toEqual(["a"]);
    expect(withPinned(pinned, "a", false).pinned).toEqual([]);
  });

  it("does not list a chat twice, and a chat pinned again goes last", () => {
    let marks = withPinned(withPinned(NO_MARKS, "a", true), "b", true);
    marks = withPinned(marks, "a", true);
    expect(marks.pinned).toEqual(["b", "a"]);
  });

  it("keeps the newest pins past the limit", () => {
    let marks = NO_MARKS;
    for (let i = 0; i < MAX_PINNED + 3; i++) marks = withPinned(marks, `k${i}`, true);
    expect(marks.pinned).toHaveLength(MAX_PINNED);
    expect(marks.pinned.at(-1)).toBe(`k${MAX_PINNED + 2}`);
    expect(marks.pinned).not.toContain("k0");
  });

  it("leaves the names alone", () => {
    const named = withName(NO_MARKS, "a", "Alpha");
    expect(withPinned(named, "a", true).names).toEqual({ a: "Alpha" });
  });
});

describe("withName", () => {
  it("names a chat, tidied", () => {
    expect(withName(NO_MARKS, "a", "  Alpha  ").names).toEqual({ a: "Alpha" });
  });

  it("renames", () => {
    const marks = withName(withName(NO_MARKS, "a", "Alpha"), "a", "Beta");
    expect(marks.names).toEqual({ a: "Beta" });
  });

  it("takes the name away when it is empty or null", () => {
    const named = withName(NO_MARKS, "a", "Alpha");
    expect(withName(named, "a", "").names).toEqual({});
    expect(withName(named, "a", null).names).toEqual({});
    expect(withName(named, "a", "   ").names).toEqual({});
  });

  it("keeps the newest names past the limit", () => {
    let marks = NO_MARKS;
    for (let i = 0; i < MAX_NAMED + 3; i++) marks = withName(marks, `k${i}`, `n${i}`);
    expect(Object.keys(marks.names)).toHaveLength(MAX_NAMED);
    expect(marks.names.k0).toBeUndefined();
    expect(marks.names[`k${MAX_NAMED + 2}`]).toBe(`n${MAX_NAMED + 2}`);
  });

  it("does not change what it was given", () => {
    const marks = { pinned: [], names: { a: "Alpha" } };
    withName(marks, "a", "Beta");
    expect(marks.names).toEqual({ a: "Alpha" });
  });
});

describe("readMarks", () => {
  it("reads what was saved", () => {
    expect(readMarks({ pinned: ["a"], names: { a: "Alpha" } })).toEqual({
      pinned: ["a"],
      names: { a: "Alpha" },
    });
  });

  it("copes with anything else", () => {
    for (const value of [undefined, null, 5, "x", [], { pinned: "no", names: [] }]) {
      expect(readMarks(value)).toEqual({ pinned: [], names: {} });
    }
  });

  it("drops what is not a key or a name, and tidies names", () => {
    expect(readMarks({ pinned: ["a", 1, "a", null], names: { a: " A ", b: 5, c: " " } })).toEqual({
      pinned: ["a"],
      names: { a: "A" },
    });
  });
});
