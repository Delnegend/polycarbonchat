import { describe, expect, it } from "vite-plus/test";

import {
  BIONIC_SCALE,
  DEFAULT_STEM,
  MAX_STEM,
  MIN_STEM,
  bionicFromSettings,
  bionicLabel,
  clampStem,
  scaleIndex,
} from "./bionic";

describe("the bionic reading slider's scale", () => {
  it("starts at off and rises by a tenth to the most bold, with no rounding noise", () => {
    expect(BIONIC_SCALE[0]).toBe(0);
    expect(BIONIC_SCALE).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]);
    expect(BIONIC_SCALE.at(1)).toBe(MIN_STEM);
    expect(BIONIC_SCALE.at(-1)).toBe(MAX_STEM);
  });

  it("has a stop for the default", () => {
    expect(BIONIC_SCALE).toContain(DEFAULT_STEM);
  });

  it("finds the stop closest to any value, and every stop finds itself", () => {
    BIONIC_SCALE.forEach((stop, i) => expect(scaleIndex(stop)).toBe(i));
    expect(scaleIndex(0.34)).toBe(3);
    expect(scaleIndex(0.04)).toBe(1); // on, so never the "off" stop
    expect(scaleIndex(5)).toBe(BIONIC_SCALE.length - 1);
    expect(scaleIndex(-1)).toBe(0);
    expect(scaleIndex(Number.NaN)).toBe(0);
  });
});

describe("the bionic reading settings", () => {
  it("is off unless it is switched on, whatever the share says", () => {
    expect(bionicFromSettings(false, 0.7)).toBe(0);
    expect(bionicFromSettings(undefined, 0.7)).toBe(0);
    expect(bionicFromSettings("true", 0.7)).toBe(0);
    expect(bionicFromSettings(true, 0.7)).toBe(0.7);
  });

  it("keeps the share within what the slider can show, and falls back to the default", () => {
    expect(clampStem(0)).toBe(MIN_STEM);
    expect(clampStem(2)).toBe(MAX_STEM);
    expect(clampStem("half")).toBe(DEFAULT_STEM);
    expect(clampStem(Number.NaN)).toBe(DEFAULT_STEM);
    expect(bionicFromSettings(true, undefined)).toBe(DEFAULT_STEM);
  });

  it("labels the stops for people", () => {
    expect(bionicLabel(0)).toBe("Off");
    expect(bionicLabel(0.5)).toBe("50%");
    expect(bionicLabel(0.3)).toBe("30%");
  });
});
