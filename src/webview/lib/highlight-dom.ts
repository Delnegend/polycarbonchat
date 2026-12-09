import { matchStarts } from "./chat-search";

/** The CSS names of the two highlights: every match, and the one the user is on. */
export const HIT = "search-hit";
export const CURRENT = "search-current";

type HighlightRegistry = {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
};
const registry = (): HighlightRegistry | undefined =>
  (globalThis.CSS as unknown as { highlights?: HighlightRegistry } | undefined)?.highlights;
const Highlight = (): (new (...ranges: Range[]) => unknown) | undefined =>
  (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;

/** Whether this browser can colour text it did not wrap in an element (the CSS Custom Highlight API). */
export const canHighlight = (): boolean => !!registry() && !!Highlight();

/** Every match of `query` in the text under `root`, as ranges, in the order of the page. A match inside one text node only. */
export function rangesFor(root: Element, query: string): Range[] {
  const needle = query.trim();
  if (!needle) return [];
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? "";
    for (const start of matchStarts(text, needle)) {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + needle.length);
      ranges.push(range);
    }
  }
  return ranges;
}

/** Colours every match, and the current one differently. `current` is a range, or null. */
export function paint(all: Range[], current: Range | null): void {
  const reg = registry();
  const Ctor = Highlight();
  if (!reg || !Ctor) return;
  reg.set(HIT, new Ctor(...all));
  if (current) reg.set(CURRENT, new Ctor(current));
  else reg.delete(CURRENT);
}

export function clearPaint(): void {
  registry()?.delete(HIT);
  registry()?.delete(CURRENT);
}
