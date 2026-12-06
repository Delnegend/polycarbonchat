/**
 * Bionic reading: the first part of every word in the agent's answers is set in bold, as a handhold for the eyes.
 * It is one number, the share of each word that is bold (`0.5` bolds the first half). `0` means it is off. The
 * chat's `...` menu has a slider for it and the settings `polycarbonchat.bionicReading` (on or off) and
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
