import { describe, expect, it } from "vite-plus/test";

import { MAX_RECAP_LENGTH, latestRecap, parseRecapLine, recapFormatChanged } from "./recap";

/** A line as Claude Code writes it (the fields of a real one, with made-up words). */
const entry = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    parentUuid: "78962b34-40fb-415d-aedb-40dbf5716460",
    isSidechain: false,
    type: "system",
    subtype: "away_summary",
    content: "Goal: ship the release. Next: run the workflow.",
    timestamp: "2026-12-04T19:40:08.148Z",
    uuid: "28ec6c55-fc55-4d01-af0e-595a1352ead9",
    isMeta: false,
    userType: "external",
    entrypoint: "cli",
    cwd: "/work/app",
    sessionId: "9e0726c5-db1a-4001-93a9-fd69b8467400",
    version: "2.1.332",
    gitBranch: "main",
    ...over,
  });

describe("parseRecapLine", () => {
  it("reads a recap the way Claude Code writes it", () => {
    expect(parseRecapLine(entry())).toEqual({
      id: "28ec6c55-fc55-4d01-af0e-595a1352ead9",
      text: "Goal: ship the release. Next: run the workflow.",
      when: "2026-12-04T19:40:08.148Z",
    });
  });

  it("trims the text", () => {
    expect(parseRecapLine(entry({ content: "  words \n" }))?.text).toBe("words");
  });

  it("takes off the hint about Claude Code's settings that ends some recaps, and only that", () => {
    expect(
      parseRecapLine(entry({ content: "Goal: ship. (turn off recaps in /config)" }))?.text,
    ).toBe("Goal: ship.");
    expect(parseRecapLine(entry({ content: "Goal: ship (see the notes)." }))?.text).toBe(
      "Goal: ship (see the notes).",
    );
    expect(
      parseRecapLine(entry({ content: "Say (turn off recaps in /config) to stop." }))?.text,
    ).toBe("Say (turn off recaps in /config) to stop.");
  });

  it("has no recap when the hint was all there was", () => {
    expect(parseRecapLine(entry({ content: " (turn off recaps in /config)" }))).toBeNull();
  });

  it("keeps a recap with no usable time, with no time", () => {
    expect(parseRecapLine(entry({ timestamp: "yesterday" }))?.when).toBeNull();
    expect(parseRecapLine(entry({ timestamp: undefined }))?.when).toBeNull();
    expect(parseRecapLine(entry({ timestamp: 5 }))?.when).toBeNull();
  });

  it("cuts a recap that is far too long", () => {
    expect(parseRecapLine(entry({ content: "x".repeat(MAX_RECAP_LENGTH * 2) }))?.text).toHaveLength(
      MAX_RECAP_LENGTH,
    );
  });

  it("is not fooled by other lines", () => {
    for (const line of [
      "",
      "not json away_summary",
      JSON.stringify({ type: "user", message: { content: "what is away_summary?" } }),
      JSON.stringify({ type: "assistant", subtype: "away_summary", content: "x", uuid: "u" }),
      JSON.stringify({ type: "system", subtype: "other", content: "away_summary", uuid: "u" }),
      "[1,2,3] away_summary",
      "null away_summary",
    ]) {
      expect(parseRecapLine(line)).toBeNull();
    }
  });

  it("refuses a recap that lacks what it needs: an id, words", () => {
    expect(parseRecapLine(entry({ uuid: undefined }))).toBeNull();
    expect(parseRecapLine(entry({ uuid: "" }))).toBeNull();
    expect(parseRecapLine(entry({ uuid: 7 }))).toBeNull();
    expect(parseRecapLine(entry({ content: undefined }))).toBeNull();
    expect(parseRecapLine(entry({ content: "   " }))).toBeNull();
    expect(parseRecapLine(entry({ content: ["a"] }))).toBeNull();
  });

  it("leaves out what a helper wrote", () => {
    expect(parseRecapLine(entry({ isSidechain: true }))).toBeNull();
  });
});

describe("latestRecap", () => {
  const file = (...lines: string[]) => `${lines.join("\n")}\n`;

  it("is the last one in the file", () => {
    const text = file(
      entry({ uuid: "a", content: "first" }),
      JSON.stringify({ type: "user", message: { content: "hi" } }),
      entry({ uuid: "b", content: "second" }),
      JSON.stringify({ type: "assistant", message: { content: "ok" } }),
    );
    expect(latestRecap(text)).toMatchObject({ id: "b", text: "second" });
  });

  it("passes over a last recap that cannot be read, to the one before", () => {
    const text = file(entry({ uuid: "a", content: "good" }), entry({ uuid: "b", content: 5 }));
    expect(latestRecap(text)?.id).toBe("a");
  });

  it("is null when there is none", () => {
    expect(latestRecap("")).toBeNull();
    expect(latestRecap(file(JSON.stringify({ type: "user" })))).toBeNull();
  });
});

describe("recapFormatChanged", () => {
  it("is false for a file whose recaps can be read, and for one with none", () => {
    expect(recapFormatChanged(`${entry()}\n`)).toBe(false);
    expect(recapFormatChanged(`${JSON.stringify({ type: "user" })}\n`)).toBe(false);
    expect(recapFormatChanged("")).toBe(false);
  });

  it("is true when lines that mark themselves as recaps cannot be read", () => {
    expect(recapFormatChanged(`${entry({ content: { text: "now an object" } })}\n`)).toBe(true);
    expect(recapFormatChanged(`${entry({ uuid: undefined })}\n`)).toBe(true);
  });

  it("is true when Claude renames the text field, which is the change to expect", () => {
    const renamed = JSON.stringify({ ...JSON.parse(entry()), content: undefined, summary: "x" });
    expect(recapFormatChanged(`${renamed}\n`)).toBe(true);
  });

  it("is false when one recap can be read, even if another cannot", () => {
    expect(recapFormatChanged(`${entry({ content: 5 })}\n${entry()}\n`)).toBe(false);
  });

  it("is not fooled by a message that only talks about recaps", () => {
    const talk = JSON.stringify({
      type: "user",
      message: { content: 'the line has "subtype":"away_summary" in it' },
    });
    expect(recapFormatChanged(`${talk}\n`)).toBe(false);
  });
});
