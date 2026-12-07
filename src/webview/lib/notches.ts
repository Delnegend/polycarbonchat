/**
 * Where the notches of a slider go, as a percentage of its length, from the first stop to the last: one for each
 * value the slider can stop on. A slider that can stop only once, or with a step that makes no sense, has none.
 */
export function notchPositions(min: number, max: number, step: number): number[] {
  if (!(step > 0) || !(max > min)) return [];
  const stops = Math.floor((max - min) / step + 1e-9) + 1;
  if (stops < 2) return [];
  return Array.from({ length: stops }, (_, i) => (i / (stops - 1)) * 100);
}
