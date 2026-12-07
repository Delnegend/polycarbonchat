import { describe, expect, it } from "vite-plus/test";

import { notchPositions } from "./notches";

describe("notchPositions", () => {
  it("puts a notch on every value the slider can stop on, evenly, from end to end", () => {
    expect(notchPositions(0, 4, 1)).toEqual([0, 25, 50, 75, 100]);
    expect(notchPositions(0, 1, 1)).toEqual([0, 100]);
    expect(notchPositions(100, 900, 100)).toHaveLength(9);
  });

  it("counts steps that are not whole numbers without a stop going missing or appearing", () => {
    expect(notchPositions(0, 1, 0.1)).toHaveLength(11);
    expect(notchPositions(0, 0.9, 0.1)).toHaveLength(10);
    expect(notchPositions(0, 0.3, 0.1)).toHaveLength(4);
  });

  it("starts at 0 and ends at 100 whatever the range", () => {
    for (const [min, max, step] of [
      [0, 9, 1],
      [-5, 5, 1],
      [100, 900, 100],
      [0, 0.9, 0.1],
    ] as const) {
      const notches = notchPositions(min, max, step);
      expect(notches[0]).toBe(0);
      expect(notches.at(-1)).toBe(100);
    }
  });

  it("has no notches when there is nothing to choose between", () => {
    expect(notchPositions(0, 0, 1)).toEqual([]);
    expect(notchPositions(5, 1, 1)).toEqual([]);
    expect(notchPositions(0, 10, 0)).toEqual([]);
    expect(notchPositions(0, 10, -1)).toEqual([]);
    expect(notchPositions(0, 10, Number.NaN)).toEqual([]);
    // One stop only: a step bigger than the whole range.
    expect(notchPositions(0, 1, 5)).toEqual([]);
  });
});
