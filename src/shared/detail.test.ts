import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_DETAIL,
  VERBOSITY_SCALE,
  detailCategories,
  detailPresetIds,
  detailPresets,
  type Detail,
  type Placement,
} from "./detail";

/** A rough measure of how much of the agent's work a level shows: more lines and more open details score higher. */
function shown(detail: Detail): number {
  const weight: Record<Placement, number> = { hidden: 0, grouped: 1, separate: 2 };
  let total = 0;
  for (const category of detailCategories) {
    const setting = detail[category];
    total += weight[setting.placement];
    if ("details" in setting && setting.details === "expanded") total += 1;
  }
  return total;
}

describe("the verbosity slider's scale", () => {
  it("has every level exactly once", () => {
    expect([...VERBOSITY_SCALE].sort()).toEqual([...detailPresetIds].sort());
    expect(new Set(VERBOSITY_SCALE).size).toBe(VERBOSITY_SCALE.length);
  });

  it("runs from the least shown to the most shown", () => {
    expect(VERBOSITY_SCALE[0]).toBe("messages");
    expect(VERBOSITY_SCALE.at(-1)).toBe("everything");
    const amounts = VERBOSITY_SCALE.map((id) => shown(detailPresets[id].value));
    for (let i = 1; i < amounts.length; i++) {
      expect(amounts[i]!).toBeGreaterThan(amounts[i - 1]!);
    }
  });

  it("starts on a level that is on the scale", () => {
    expect(VERBOSITY_SCALE).toContain(DEFAULT_DETAIL);
  });

  it("describes every level, so the slider has a label and a sentence for each stop", () => {
    for (const id of VERBOSITY_SCALE) {
      expect(detailPresets[id].label.length).toBeGreaterThan(0);
      expect(detailPresets[id].description.length).toBeGreaterThan(20);
    }
  });
});
