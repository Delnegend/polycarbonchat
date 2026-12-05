import { describe, expect, it } from "vite-plus/test";

import type { TerminalSnapshot } from "../shared/protocol";
import { TERMINAL_VIEW_LIMIT, mergeTerminal } from "../shared/terminal";
import { TerminalManager, lastBytes } from "./terminals";

describe("lastBytes", () => {
  it("returns the text untouched when it fits", () => {
    expect(lastBytes("hello", 10)).toBe("hello");
  });

  it("keeps the last bytes, never more than the limit", () => {
    expect(lastBytes("abcdefghij", 4)).toBe("ghij");
    expect(Buffer.byteLength(lastBytes("é".repeat(100), 51))).toBeLessThanOrEqual(51);
  });

  it("never cuts a character in half", () => {
    for (const text of ["é".repeat(50), "日本語".repeat(20), "😀".repeat(30), "a😀b".repeat(20)]) {
      for (let limit = 1; limit < 40; limit++) {
        const cut = lastBytes(text, limit);
        expect(cut).not.toContain("�");
        expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(limit);
        expect(text.endsWith(cut)).toBe(true);
      }
    }
  });
});

type Update = { snapshot: TerminalSnapshot; append: boolean };

/** Runs a node program that prints `lines` lines of `width` characters, `perTick` every `every` ms. */
async function run(options: {
  lines: number;
  width: number;
  perTick: number;
  every: number;
  limit?: number;
  char?: string;
}) {
  const updates: Update[] = [];
  const manager = new TerminalManager(
    () => process.cwd(),
    (_session, snapshot, append) => updates.push({ snapshot, append }),
  );
  const program = `
    const line = ${JSON.stringify((options.char ?? "x").repeat(options.width))} + "\\n";
    let left = ${options.lines};
    const tick = () => {
      const n = Math.min(left, ${options.perTick});
      process.stdout.write(line.repeat(n));
      left -= n;
      if (left > 0) setTimeout(tick, ${options.every});
    };
    tick();
  `;
  const { terminalId } = manager.create({
    sessionId: "s",
    command: process.execPath,
    args: ["-e", program],
    outputByteLimit: options.limit,
  });
  await manager.waitForExit(terminalId);
  const read = manager.output(terminalId);
  manager.dispose();
  return { updates, read };
}

describe("TerminalManager output", () => {
  it("sends only what is new, so the total sent is about the size of the output", async () => {
    // About 600 KB, printed over roughly a second.
    const { updates, read } = await run({ lines: 6000, width: 99, perTick: 300, every: 50 });
    const printed = 6000 * 100;
    const sent = updates.reduce(
      (sum, u) =>
        sum + JSON.stringify({ type: "terminal", terminal: u.snapshot, append: u.append }).length,
      0,
    );
    expect(read.output.length).toBe(printed);
    // Before, every update carried everything printed so far, which came to many times the output.
    expect(sent).toBeLessThan(printed * 1.5);
    // No single update is anywhere near the whole output.
    const largest = Math.max(...updates.map((u) => JSON.stringify(u.snapshot).length));
    expect(largest).toBeLessThan(printed / 4);
  });

  it("starts with an empty full snapshot, then only additions", async () => {
    const { updates } = await run({ lines: 100, width: 20, perTick: 10, every: 20 });
    expect(updates[0]).toMatchObject({ append: false, snapshot: { output: "" } });
    expect(updates.slice(1).every((u) => u.append)).toBe(true);
  });

  async function shownInChat(options: Parameters<typeof run>[0]) {
    const { updates, read } = await run(options);
    let held: TerminalSnapshot | undefined;
    for (const { snapshot, append } of updates) held = mergeTerminal(held, snapshot, append);
    return { held, read };
  }

  it("adds up, in the chat, to exactly what was printed when it fits", async () => {
    const { held, read } = await shownInChat({ lines: 1000, width: 49, perTick: 100, every: 20 });
    expect(held?.output).toBe(read.output);
    expect(held?.truncated).toBe(false);
    expect(held?.exitStatus).toMatchObject({ exitCode: 0 });
  });

  it("adds up, in the chat, to the end of what was printed when it is too long", async () => {
    // 150 KB is more than the chat keeps.
    const { held, read } = await shownInChat({ lines: 3000, width: 49, perTick: 100, every: 30 });
    expect(held?.output).toBe(read.output.slice(-TERMINAL_VIEW_LIMIT));
    expect(held?.truncated).toBe(true);
  });

  it("gives the agent no more than the limit it set, and says when it cut", async () => {
    const { read } = await run({ lines: 2000, width: 49, perTick: 200, every: 10, limit: 5000 });
    expect(Buffer.byteLength(read.output)).toBeLessThanOrEqual(5000);
    expect(read.truncated).toBe(true);
    // It is the end of the output that is kept.
    expect(read.output.endsWith("x\n")).toBe(true);
  });

  it("does not split a multi-byte character when it cuts", async () => {
    const { read } = await run({
      lines: 1500,
      width: 30,
      perTick: 150,
      every: 10,
      limit: 4001,
      char: "é",
    });
    expect(Buffer.byteLength(read.output)).toBeLessThanOrEqual(4001);
    expect(read.output).not.toContain("�");
  });

  it("does not cut output that fits", async () => {
    const { read } = await run({ lines: 50, width: 20, perTick: 50, every: 10, limit: 100_000 });
    expect(read.truncated).toBe(false);
    expect(read.output).toHaveLength(50 * 21);
  });
});
