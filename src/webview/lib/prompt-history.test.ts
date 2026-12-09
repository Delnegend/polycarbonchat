import { describe, expect, it } from "vitest";

import { HISTORY_LIMIT, browse, readHistory, remember } from "./prompt-history";

describe("remember", () => {
  it("adds a prompt at the end, trimmed", () => {
    expect(remember(["a"], "  b \n")).toEqual(["a", "b"]);
  });

  it("ignores an empty prompt", () => {
    expect(remember(["a"], "   ")).toEqual(["a"]);
  });

  it("moves a prompt sent again to the end instead of listing it twice", () => {
    expect(remember(["a", "b", "c"], "a")).toEqual(["b", "c", "a"]);
  });

  it("keeps only the newest ones", () => {
    const full = Array.from({ length: HISTORY_LIMIT }, (_, i) => `p${i}`);
    const next = remember(full, "new");
    expect(next).toHaveLength(HISTORY_LIMIT);
    expect(next[0]).toBe("p1");
    expect(next.at(-1)).toBe("new");
  });

  it("does not change the list it was given", () => {
    const list = ["a"];
    remember(list, "b");
    expect(list).toEqual(["a"]);
  });
});

describe("browse", () => {
  const history = ["first", "second", "third"];

  it("has nowhere to go with no history", () => {
    expect(browse([], null, "older", "")).toBeNull();
  });

  it("goes to the newest prompt first, and remembers what was in the box", () => {
    expect(browse(history, null, "older", "half typed")).toEqual({
      text: "third",
      browsing: { index: 0, draft: "half typed" },
    });
  });

  it("goes further back each time, and stops at the oldest", () => {
    let step = browse(history, null, "older", "")!;
    step = browse(history, step.browsing, "older", step.text)!;
    expect(step.text).toBe("second");
    step = browse(history, step.browsing, "older", step.text)!;
    expect(step.text).toBe("first");
    step = browse(history, step.browsing, "older", step.text)!;
    expect(step.text).toBe("first");
    expect(step.browsing?.index).toBe(2);
  });

  it("keeps the first draft the whole way", () => {
    let step = browse(history, null, "older", "my draft")!;
    step = browse(history, step.browsing, "older", step.text)!;
    expect(step.browsing?.draft).toBe("my draft");
  });

  it("comes forward, and past the newest returns to the draft", () => {
    let step = browse(history, null, "older", "my draft")!;
    step = browse(history, step.browsing, "older", step.text)!;
    step = browse(history, step.browsing, "newer", step.text)!;
    expect(step.text).toBe("third");
    step = browse(history, step.browsing, "newer", step.text)!;
    expect(step).toEqual({ text: "my draft", browsing: null });
  });

  it("does nothing going forward when not browsing", () => {
    expect(browse(history, null, "newer", "x")).toBeNull();
  });
});

describe("readHistory", () => {
  it("keeps strings only", () => {
    expect(readHistory(["a", 1, null, "  ", "b"])).toEqual(["a", "b"]);
  });

  it("copes with anything that is not a list", () => {
    expect(readHistory(undefined)).toEqual([]);
    expect(readHistory({ a: 1 })).toEqual([]);
    expect(readHistory("text")).toEqual([]);
  });

  it("caps the length", () => {
    const many = Array.from({ length: HISTORY_LIMIT + 20 }, (_, i) => `p${i}`);
    const read = readHistory(many);
    expect(read).toHaveLength(HISTORY_LIMIT);
    expect(read.at(-1)).toBe(`p${HISTORY_LIMIT + 19}`);
  });
});
