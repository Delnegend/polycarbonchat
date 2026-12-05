import { describe, expect, it } from "vite-plus/test";

import { HIGHLIGHT_EVERY_MS, highlightWait } from "./highlight";

describe("highlightWait", () => {
  it("highlights the first time at once", () => {
    expect(highlightWait(false, 0)).toBe(0);
    expect(highlightWait(false, 5)).toBe(0);
  });

  it("then waits out the rest of the interval since the last highlight", () => {
    expect(highlightWait(true, 0)).toBe(HIGHLIGHT_EVERY_MS);
    expect(highlightWait(true, 150)).toBe(HIGHLIGHT_EVERY_MS - 150);
  });

  it("does not wait when the interval is already over", () => {
    expect(highlightWait(true, HIGHLIGHT_EVERY_MS)).toBe(0);
    expect(highlightWait(true, 10_000)).toBe(0);
  });

  /**
   * Plays out what the code block does while text streams in: every frame the pending timer is replaced by one
   * due `highlightWait` after the last highlight, and a timer that comes due runs a highlight.
   */
  function simulate(frameMs: number, totalMs: number) {
    let lastRun = -Infinity;
    let hasHighlighted = false;
    let due: number | null = null;
    const runs: number[] = [];
    for (let now = 0; now <= totalMs; now += frameMs) {
      if (due !== null && due <= now) {
        runs.push(now);
        lastRun = now;
        hasHighlighted = true;
        due = null;
      }
      // A new word arrived this frame, so the effect runs again and replaces the timer.
      due = now + highlightWait(hasHighlighted, now - lastRun);
    }
    return runs;
  }

  it("keeps up a steady pace during a fast stream, never starved by new text", () => {
    const runs = simulate(16, 5000);
    // Without the rule there would be a highlight for every one of the 313 frames.
    expect(runs.length).toBeLessThanOrEqual(5000 / HIGHLIGHT_EVERY_MS + 2);
    expect(runs.length).toBeGreaterThanOrEqual(5000 / (HIGHLIGHT_EVERY_MS + 32) - 1);
    // And no long gap: each highlight follows the last within an interval and a frame or two.
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i]! - runs[i - 1]!).toBeLessThanOrEqual(HIGHLIGHT_EVERY_MS + 32);
    }
  });

  it("highlights once the text goes quiet", () => {
    const runs = simulate(16, 1000);
    expect(runs.at(-1)).toBeGreaterThan(800);
  });
});
