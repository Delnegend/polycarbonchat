import { describe, expect, it } from "vite-plus/test";

import type { SessionEvent, TerminalSnapshot } from "./protocol";
import { appendEvent, reduceAll } from "./session";
import { TERMINAL_VIEW_LIMIT, mergeTerminal } from "./terminal";

const snap = (output: string, extra: Partial<TerminalSnapshot> = {}): TerminalSnapshot => ({
  terminalId: "t1",
  command: "bun test",
  output,
  truncated: false,
  exitStatus: null,
  ...extra,
});

describe("mergeTerminal", () => {
  it("adds appended text to what is held, and replaces it otherwise", () => {
    expect(mergeTerminal(snap("ab"), snap("cd"), true).output).toBe("abcd");
    expect(mergeTerminal(snap("ab"), snap("cd"), false).output).toBe("cd");
    expect(mergeTerminal(undefined, snap("cd"), true).output).toBe("cd");
  });

  it("takes the newest command state and keeps the output it built", () => {
    const merged = mergeTerminal(snap("ab"), snap("", { exitStatus: { exitCode: 1 } }), true);
    expect(merged).toMatchObject({ output: "ab", exitStatus: { exitCode: 1 } });
  });

  it("keeps only the end of very long output, and says so", () => {
    const long = "x".repeat(TERMINAL_VIEW_LIMIT) + "END";
    const merged = mergeTerminal(undefined, snap(long), false);
    expect(merged.output).toHaveLength(TERMINAL_VIEW_LIMIT);
    expect(merged.output.endsWith("END")).toBe(true);
    expect(merged.truncated).toBe(true);
    // Once something was left out it stays said, however little is added after.
    expect(mergeTerminal(merged, snap("more"), true).truncated).toBe(true);
  });

  it("does not start on half of an emoji when it cuts", () => {
    const text = "😀".repeat(TERMINAL_VIEW_LIMIT);
    const { output } = mergeTerminal(undefined, snap(text), false);
    const first = output.charCodeAt(0);
    expect(first >= 0xdc00 && first <= 0xdfff).toBe(false);
  });
});

describe("terminal events in the history", () => {
  const at = (n: number) => n;
  const first = (): SessionEvent => ({ type: "terminal", terminal: snap(""), at: at(1) });
  const delta = (text: string, n: number): SessionEvent => ({
    type: "terminal",
    terminal: snap(text),
    append: true,
    at: at(n),
  });

  it("keeps one entry per terminal however many updates arrive", () => {
    const log: SessionEvent[] = [];
    appendEvent(log, first());
    for (let i = 0; i < 1000; i++) appendEvent(log, delta(`line ${i}\n`, i + 2));
    expect(log).toHaveLength(1);
  });

  it("shows the same result whether or not the history was folded", () => {
    const events = [first(), ...Array.from({ length: 300 }, (_, i) => delta(`line ${i}\n`, i + 2))];
    const folded: SessionEvent[] = [];
    for (const event of events) appendEvent(folded, event);
    expect(reduceAll("s", folded).terminals.t1).toEqual(reduceAll("s", events).terminals.t1);
  });

  it("keeps what a reopened chat has to load small, however much the command printed", () => {
    const log: SessionEvent[] = [];
    appendEvent(log, first());
    const chunk = "y".repeat(1000) + "\n";
    for (let i = 0; i < 2000; i++) appendEvent(log, delta(chunk, i + 2));
    // 2 MB was printed, and the history holds no more than the view limit (plus a little for the rest of the entry).
    expect(JSON.stringify(log).length).toBeLessThan(TERMINAL_VIEW_LIMIT + 1000);
    expect(reduceAll("s", log).terminals.t1?.truncated).toBe(true);
  });

  it("lets a full snapshot replace what was folded", () => {
    const log: SessionEvent[] = [];
    appendEvent(log, first());
    appendEvent(log, delta("old", 2));
    appendEvent(log, { type: "terminal", terminal: snap("fresh"), at: at(3) });
    expect(reduceAll("s", log).terminals.t1?.output).toBe("fresh");
  });
});
