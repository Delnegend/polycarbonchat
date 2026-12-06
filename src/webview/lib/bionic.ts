/**
 * Bionic reading for the chat's text: bold the first part of each word. Adapted from a reference sandbox, with
 * its Unicode word detection always on and its multi-weight "advanced fixation" left out.
 */

/** A run of text, and whether it is the bold start of a word. */
export type Piece = { text: string; bold: boolean };

/**
 * A word: letters of any language, with the marks that accents are made of (so "é" written as "e" plus an accent
 * is still one word), and an apostrophe between letters (so "don't" is one word, not "don" and a bold "t").
 */
const WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;

/** A word's units: a letter with the marks on it (never cut apart), or an apostrophe. */
const UNIT = /['\u2019]|\p{L}\p{M}*|\p{M}+/gu;

/** Words of up to this many letters are bold all through, as in the reference. */
const SHORT = 3;

/** How many characters at the start of a word are bold: always at least one, never more than the word. */
export function stemLength(length: number, stem: number): number {
  if (length <= SHORT) return length;
  return Math.min(length, Math.max(1, Math.round(length * stem)));
}

/**
 * Splits text into bold word starts and everything else (the rest of each word, spaces, punctuation, digits). The
 * pieces put back together are exactly the text that went in. Neighbouring plain pieces are joined, so the result
 * has as few pieces as it can. A `stem` of `0` or less changes nothing.
 */
export function bionize(text: string, stem: number): Piece[] {
  if (!(stem > 0) || !text) return [{ text, bold: false }];
  const pieces: Piece[] = [];
  const plain = (value: string) => {
    if (!value) return;
    const last = pieces.at(-1);
    if (last && !last.bold) last.text += value;
    else pieces.push({ text: value, bold: false });
  };
  let at = 0;
  for (const match of text.matchAll(WORD)) {
    const word = match[0];
    plain(text.slice(at, match.index));
    // Counted in whole letters, so neither an accent nor a letter outside the basic range is cut off its letter.
    const units = word.match(UNIT) ?? [word];
    const cut = stemLength(units.length, stem);
    pieces.push({ text: units.slice(0, cut).join(""), bold: true });
    plain(units.slice(cut).join(""));
    at = match.index + word.length;
  }
  plain(text.slice(at));
  return pieces;
}

type Node = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
};

/** Elements whose text is left alone: code and anything that is not prose. */
const SKIP = new Set(["script", "style", "code", "pre", "textarea", "svg", "math", "kbd"]);

/**
 * A rehype plugin: wraps the bold start of each word in `<span class="bionic">`. It runs last, after the HTML has
 * been cleaned, and leaves code (inline, blocks, formulas and diagrams are all code) as written.
 */
export function rehypeBionic({ stem }: { stem: number }) {
  const walk = (node: Node) => {
    if (!node.children) return;
    node.children = node.children.flatMap((child): Node[] => {
      if (child.type === "text") {
        const pieces = bionize(child.value ?? "", stem);
        if (pieces.length === 1 && !pieces[0]!.bold) return [child];
        return pieces.map((piece): Node =>
          piece.bold
            ? {
                type: "element",
                tagName: "span",
                properties: { className: ["bionic"] },
                children: [{ type: "text", value: piece.text }],
              }
            : { type: "text", value: piece.text },
        );
      }
      if (child.type === "element" && SKIP.has(child.tagName ?? "")) return [child];
      walk(child);
      return [child];
    });
  };
  return (tree: Node) => {
    if (stem > 0) walk(tree);
  };
}
