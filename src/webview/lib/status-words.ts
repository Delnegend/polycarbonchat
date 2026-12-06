/** Playful words for the status line while the agent works, in the spirit of Claude Code's. */
export const STATUS_WORDS = [
  "Pondering",
  "Ruminating",
  "Cogitating",
  "Noodling",
  "Percolating",
  "Simmering",
  "Marinating",
  "Brewing",
  "Conjuring",
  "Untangling",
  "Wrangling",
  "Tinkering",
  "Mulling",
  "Musing",
  "Spelunking",
  "Foraging",
  "Cross-referencing",
  "Reticulating",
  "Extruding",
  "Annealing",
  "Laminating",
  "Refracting",
  "Polymerising",
  "Thermoforming",
  "Moulding",
  "Buffing",
  "Whittling",
  "Fermenting",
  "Incubating",
  "Hatching",
  "Dowsing",
  "Divining",
  "Triangulating",
  "Synthesising",
  "Recombobulating",
  "Finagling",
  "Scheming",
  "Plotting",
  "Deliberating",
  "Contemplating",
] as const;

/** How long one word stays up before the next, in milliseconds. */
export const WORD_MS = 7000;

/** A small, well-spread hash of two integers, so the same turn always shows the same words. */
function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * The word for a moment in a turn. `seed` is when the turn began: it picks where in the list to start and a step
 * size to walk it by, so each turn gets its own run of words. `elapsed` (milliseconds into the turn) moves along
 * that run every `WORD_MS`. The step size shares no factor with the list length, so the walk visits every word
 * before any comes back, and a word is never followed by itself.
 */
export function statusWord(seed: number, elapsed: number): string {
  const step = Math.max(0, Math.floor(elapsed / WORD_MS));
  const n = STATUS_WORDS.length;
  const start = hash(seed, 0) % n;
  let stride = 1 + (hash(seed, 1) % (n - 1));
  while (gcd(stride, n) !== 1) stride = (stride % (n - 1)) + 1;
  return `${STATUS_WORDS[(start + step * stride) % n]}…`;
}
