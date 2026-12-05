import { describe, expect, it } from "vite-plus/test";

import { PACE_FLOOR, paceStep, snapToWord } from "./pacing";

describe("paceStep", () => {
  it("reveals nothing when nothing is waiting", () => {
    expect(paceStep(0, 1, true)).toBe(0);
    expect(paceStep(-5, 1, true)).toBe(0);
  });

  it("keeps a steady floor speed for a small backlog", () => {
    // 1 character waiting for a frame: slower than the floor allows in that time, so it shows at once.
    expect(paceStep(1, 1 / 60, true)).toBe(1);
    // 100 waiting over one second reveals everything.
    expect(paceStep(100, 1, true)).toBe(100);
    // A tiny time slice reveals a fraction of the floor speed.
    expect(paceStep(1000, 0.001, true)).toBeGreaterThanOrEqual(PACE_FLOOR * 0.001);
  });

  it("goes faster the more is waiting, and never reveals more than is waiting", () => {
    const small = paceStep(50, 1 / 60, true);
    const big = paceStep(2000, 1 / 60, true);
    expect(big).toBeGreaterThan(small);
    expect(paceStep(10, 10, true)).toBe(10);
  });

  it("flushes faster once the stream has ended", () => {
    expect(paceStep(300, 1 / 60, false)).toBeGreaterThan(paceStep(300, 1 / 60, true));
  });

  it("drains a large burst in under a second, but not instantly", () => {
    let waiting = 1200;
    let seconds = 0;
    let firstFrame = 0;
    while (waiting > 0 && seconds < 5) {
      const step = paceStep(waiting, 1 / 60, true);
      if (seconds === 0) firstFrame = step;
      waiting -= step;
      seconds += 1 / 60;
    }
    expect(firstFrame).toBeLessThan(1200 / 4);
    expect(seconds).toBeGreaterThan(0.2);
    expect(seconds).toBeLessThan(1.5);
  });
});

describe("snapToWord", () => {
  const text = "Hello there, **bold** world.";
  it("finishes the word it is in", () => {
    expect(text.slice(0, snapToWord(text, 3))).toBe("Hello ");
    expect(text.slice(0, snapToWord(text, 15))).toBe("Hello there, **bold** ");
  });
  it("leaves a cut that is already at a word end, and handles the edges", () => {
    expect(snapToWord(text, 0)).toBe(0);
    expect(snapToWord(text, 999)).toBe(text.length);
    expect(snapToWord("abcdefghijklmnopqrstuvwxyz", 3)).toBe(3);
  });
  it("never goes backwards", () => {
    for (let i = 0; i <= text.length; i++)
      expect(snapToWord(text, i)).toBeGreaterThanOrEqual(Math.min(i, text.length));
  });
});
