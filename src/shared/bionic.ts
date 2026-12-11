/**
 * Bionic reading: the first part of every word in the agent's answers is set in bold, as a handhold for the eyes.
 * It is one number, the share of each word that is bold (`0.5` bolds the first half). `0` means it is off. The
 * chat's settings sheet has a slider for it and the settings `polycarbonchat.bionicReading` (on or off) and
 * `polycarbonchat.bionicReadingStem` (the share) hold it.
 */

/** The smallest and largest share of a word that can be bold. */
export const MIN_STEM = 0.1;
export const MAX_STEM = 0.9;
export const DEFAULT_STEM = 0.5;

/** The stops of the slider, from off (`0`) to the most bold: 0, 0.1, 0.2 ... 0.9. */
export const BIONIC_SCALE: readonly number[] = [
  0,
  ...Array.from({ length: 9 }, (_, i) => (i + 1) / 10),
];

/** A share of a word, kept within what the slider can show. Anything that is not a number is the default. */
export function clampStem(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_STEM;
  return Math.min(MAX_STEM, Math.max(MIN_STEM, value));
}

/** The one number for the two settings: `0` when bionic reading is off, otherwise the share of each word. */
export function bionicFromSettings(enabled: unknown, stem: unknown): number {
  return enabled === true ? clampStem(stem) : 0;
}

/** The slider stop closest to a value, so a setting written by hand (`0.35`) still lands somewhere sensible. */
export function scaleIndex(bionic: number): number {
  if (!(bionic > 0)) return 0;
  return Math.min(BIONIC_SCALE.length - 1, Math.max(1, Math.round(bionic * 10)));
}

export function bionicLabel(bionic: number): string {
  return bionic > 0 ? `${Math.round(bionic * 100)}%` : "Off";
}

/** How heavy the lettering is: the light text, and the bold start of each word. Both are font weights (100 to 900). */
export type BionicWeights = { text: number; bold: number };

export const DEFAULT_WEIGHTS: BionicWeights = { text: 200, bold: 500 };

/** The stops of the weight sliders: 100, 200 ... 900. */
export const WEIGHT_SCALE: readonly number[] = Array.from({ length: 9 }, (_, i) => (i + 1) * 100);

/** A font weight, kept within 100 to 900 and a whole number. Anything that is not a number is the fallback. */
export function clampWeight(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(900, Math.max(100, Math.round(value)));
}

export function weightsFromSettings(text: unknown, bold: unknown): BionicWeights {
  return {
    text: clampWeight(text, DEFAULT_WEIGHTS.text),
    bold: clampWeight(bold, DEFAULT_WEIGHTS.bold),
  };
}

/** The weight slider stop closest to a weight, so one written by hand (`350`) still lands somewhere sensible. */
export function weightIndex(weight: number): number {
  return Math.min(
    WEIGHT_SCALE.length - 1,
    Math.max(0, Math.round(clampWeight(weight, DEFAULT_WEIGHTS.text) / 100) - 1),
  );
}

/** What each weight is called, by the usual CSS and design-tool names: 100 is Thin, 400 Regular, 700 Bold. */
export const WEIGHT_NAMES: readonly string[] = [
  "Thin",
  "Extra Light",
  "Light",
  "Regular",
  "Medium",
  "Semi Bold",
  "Bold",
  "Extra Bold",
  "Black",
];

/** The name of the weight closest to a weight. */
export function weightName(weight: number): string {
  return WEIGHT_NAMES[weightIndex(weight)] ?? "";
}
