import { describe, expect, it } from "vite-plus/test";

import {
  BIONIC_SCALE,
  DEFAULT_WEIGHTS,
  WEIGHT_NAMES,
  WEIGHT_SCALE,
  DEFAULT_STEM,
  MAX_STEM,
  MIN_STEM,
  bionicFromSettings,
  bionicLabel,
  clampStem,
  scaleIndex,
  weightIndex,
  weightName,
  weightsFromSettings,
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

describe("the bionic reading weights", () => {
  it("has a slider stop for every hundred from 100 to 900, and for both defaults", () => {
    expect(WEIGHT_SCALE).toEqual([100, 200, 300, 400, 500, 600, 700, 800, 900]);
    expect(WEIGHT_SCALE).toContain(DEFAULT_WEIGHTS.text);
    expect(WEIGHT_SCALE).toContain(DEFAULT_WEIGHTS.bold);
  });

  it("starts with light text and a heavier bold start", () => {
    expect(DEFAULT_WEIGHTS.text).toBeLessThan(DEFAULT_WEIGHTS.bold);
  });

  it("keeps weights within 100 to 900 and falls back to the defaults for anything else", () => {
    expect(weightsFromSettings(50, 2000)).toEqual({ text: 100, bold: 900 });
    expect(weightsFromSettings(349.6, 650)).toEqual({ text: 350, bold: 650 });
    expect(weightsFromSettings("light", null)).toEqual(DEFAULT_WEIGHTS);
    expect(weightsFromSettings(Number.NaN, Number.POSITIVE_INFINITY)).toEqual(DEFAULT_WEIGHTS);
    expect(weightsFromSettings(undefined, undefined)).toEqual(DEFAULT_WEIGHTS);
  });

  it("finds the stop closest to any weight, and every stop finds itself", () => {
    WEIGHT_SCALE.forEach((stop, i) => expect(weightIndex(stop)).toBe(i));
    expect(weightIndex(340)).toBe(2);
    expect(weightIndex(1)).toBe(0);
    expect(weightIndex(5000)).toBe(WEIGHT_SCALE.length - 1);
    expect(weightIndex(Number.NaN)).toBe(weightIndex(DEFAULT_WEIGHTS.text));
  });
});

describe("the weight names", () => {
  it("has a name for every stop, and they are the usual ones", () => {
    expect(WEIGHT_NAMES).toHaveLength(WEIGHT_SCALE.length);
    expect(new Set(WEIGHT_NAMES).size).toBe(WEIGHT_NAMES.length);
    expect(weightName(100)).toBe("Thin");
    expect(weightName(200)).toBe("Extra Light");
    expect(weightName(300)).toBe("Light");
    expect(weightName(400)).toBe("Regular");
    expect(weightName(500)).toBe("Medium");
    expect(weightName(600)).toBe("Semi Bold");
    expect(weightName(700)).toBe("Bold");
    expect(weightName(800)).toBe("Extra Bold");
    expect(weightName(900)).toBe("Black");
  });

  it("names the closest stop for a weight written by hand", () => {
    expect(weightName(340)).toBe("Light");
    expect(weightName(0)).toBe("Thin");
    expect(weightName(5000)).toBe("Black");
  });
});
