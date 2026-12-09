import { describe, expect, it } from "vitest";

import { DRAFT_LIMIT, readDrafts, withDraft } from "./drafts";

describe("withDraft", () => {
  it("keeps a chat's text under its key", () => {
    expect(withDraft({}, "a", "hello")).toEqual({ a: "hello" });
  });

  it("replaces the text of a chat", () => {
    expect(withDraft({ a: "one", b: "two" }, "a", "three")).toEqual({ a: "three", b: "two" });
  });

  it("removes the draft when the text is empty or blank", () => {
    expect(withDraft({ a: "one", b: "two" }, "a", "")).toEqual({ b: "two" });
    expect(withDraft({ a: "one" }, "a", "  \n ")).toEqual({});
  });

  it("keeps the most recently changed draft last", () => {
    expect(Object.keys(withDraft({ a: "1", b: "2" }, "a", "3"))).toEqual(["b", "a"]);
  });

  it("drops the oldest drafts past the limit", () => {
    let drafts = {};
    for (let i = 0; i < DRAFT_LIMIT + 5; i++) drafts = withDraft(drafts, `chat${i}`, "x");
    const keys = Object.keys(drafts);
    expect(keys).toHaveLength(DRAFT_LIMIT);
    expect(keys[0]).toBe("chat5");
    expect(keys.at(-1)).toBe(`chat${DRAFT_LIMIT + 4}`);
  });

  it("does not change the drafts it was given", () => {
    const drafts = { a: "1" };
    withDraft(drafts, "a", "2");
    expect(drafts).toEqual({ a: "1" });
  });
});

describe("readDrafts", () => {
  it("keeps text drafts only", () => {
    expect(readDrafts({ a: "x", b: 1, c: null, d: " " })).toEqual({ a: "x" });
  });

  it("copes with anything that is not an object", () => {
    expect(readDrafts(undefined)).toEqual({});
    expect(readDrafts(["a"])).toEqual({});
    expect(readDrafts("a")).toEqual({});
  });
});
