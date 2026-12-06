import { describe, expect, it } from "vite-plus/test";

import { STATUS_WORDS, WORD_MS, statusWord } from "./status-words";

describe("statusWord", () => {
  it("shows the same word for the same turn and moment, so a re-render never flickers", () => {
    expect(statusWord(1_000, 3_000)).toBe(statusWord(1_000, 3_000));
    expect(statusWord(1_000, 0)).toBe(statusWord(1_000, WORD_MS - 1));
  });

  it("never repeats a word back to back, over many turns", () => {
    for (let seed = 0; seed < 2_000; seed++) {
      for (let step = 1; step < 20; step++) {
        expect(statusWord(seed, step * WORD_MS)).not.toBe(statusWord(seed, (step - 1) * WORD_MS));
      }
    }
  });

  it("goes through every word in a long turn before any comes back", () => {
    for (let seed = 0; seed < 200; seed++) {
      const run = Array.from({ length: STATUS_WORDS.length }, (_, k) =>
        statusWord(seed * 104_729, k * WORD_MS),
      );
      expect(new Set(run).size).toBe(STATUS_WORDS.length);
    }
  });

  it("uses the whole list and spreads evenly, so no word dominates", () => {
    const seen = new Map<string, number>();
    for (let seed = 0; seed < 20_000; seed++) {
      const word = statusWord(seed * 7_919, 0);
      seen.set(word, (seen.get(word) ?? 0) + 1);
    }
    expect(seen.size).toBe(STATUS_WORDS.length);
    const expected = 20_000 / STATUS_WORDS.length;
    for (const count of seen.values()) {
      expect(count).toBeGreaterThan(expected * 0.7);
      expect(count).toBeLessThan(expected * 1.3);
    }
  });

  it("ends in an ellipsis, has no stray dashes, and copes with a clock that runs backwards", () => {
    for (const word of STATUS_WORDS) expect(word).toMatch(/^[A-Za-z-]+$/);
    expect(statusWord(5, 100)).toMatch(/…$/);
    expect(statusWord(5, -500)).toBe(statusWord(5, 0));
  });
});
