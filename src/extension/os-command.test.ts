import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { fakeSpawn } from "./fake-spawn.test-support";
import { CommandRunner } from "./os-command";

describe("CommandRunner", () => {
  it("passes the extra environment on top of the normal one", async () => {
    const f = fakeSpawn({ a: "ok" });
    const runner = new CommandRunner({ spawn: f.spawn });
    await runner.run([{ command: "a", args: [], env: { TEXT: "hello" } }]);
    expect(f.started[0]!.env?.TEXT).toBe("hello");
    expect(f.started[0]!.env?.PATH).toBe(process.env.PATH);
  });

  it("adds no environment when none is asked for", async () => {
    const f = fakeSpawn({ a: "ok" });
    await new CommandRunner({ spawn: f.spawn }).run([{ command: "a", args: [] }]);
    expect(f.started[0]!.env).toBeUndefined();
  });

  it("calls onGaveUp once, and never again looks when no wait is set", async () => {
    const f = fakeSpawn({});
    const runner = new CommandRunner({ spawn: f.spawn });
    const gaveUp = vi.fn();
    const candidates = [{ command: "a", args: [] }];
    expect(await runner.run(candidates, gaveUp)).toBe(false);
    expect(await runner.run(candidates, gaveUp)).toBe(false);
    expect(f.started).toHaveLength(1);
    expect(gaveUp).toHaveBeenCalledTimes(1);
  });

  it("looks again after the wait, and tells only the first time", async () => {
    let time = 0;
    const f = fakeSpawn({});
    const runner = new CommandRunner({ spawn: f.spawn, now: () => time, retryAfterMs: 1000 });
    const gaveUp = vi.fn();
    const candidates = [{ command: "a", args: [] }];
    await runner.run(candidates, gaveUp);
    time = 999;
    await runner.run(candidates, gaveUp);
    expect(f.started).toHaveLength(1);
    time = 1000;
    await runner.run(candidates, gaveUp);
    expect(f.started).toHaveLength(2);
    expect(gaveUp).toHaveBeenCalledTimes(1);
  });

  it("works again once a program that was missing appears", async () => {
    let time = 0;
    const behaviour: Record<string, "ok" | "missing"> = { a: "missing" };
    const f = fakeSpawn(behaviour);
    const runner = new CommandRunner({ spawn: f.spawn, now: () => time, retryAfterMs: 1000 });
    const candidates = [{ command: "a", args: [] }];
    expect(await runner.run(candidates)).toBe(false);
    behaviour.a = "ok";
    time = 1000;
    expect(await runner.run(candidates)).toBe(true);
    expect(await runner.run(candidates)).toBe(true);
  });

  describe("with a program that hangs", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("stops it after the time allowed and moves on", async () => {
      const f = fakeSpawn({ a: "hangs", b: "ok" });
      const runner = new CommandRunner({ spawn: f.spawn, giveUpAfterMs: 500 });
      const result = runner.run([
        { command: "a", args: [] },
        { command: "b", args: [] },
      ]);
      await vi.advanceTimersByTimeAsync(500);
      expect(await result).toBe(true);
      expect(f.killed).toEqual(["a"]);
    });
  });
});
