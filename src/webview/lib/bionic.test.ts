import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { describe, expect, it } from "vite-plus/test";

import { bionize, rehypeBionic, stemLength } from "./bionic";
import { rehypeLiteralUnknownHtml, schema, urlTransform } from "./markdown-html";

/** The text with only the bold parts marked, so a result is easy to read: `**Bion**ic`. */
const marked = (text: string, stem = 0.5) =>
  bionize(text, stem)
    .map((p) => (p.bold ? `**${p.text}**` : p.text))
    .join("");

/** Markdown rendered with the chat's plugins and the bionic one last, as `Markdown` does. */
function html(markdown: string, stem = 0.5): string {
  return renderToStaticMarkup(
    createElement(ReactMarkdown, {
      remarkPlugins: [remarkGfm, remarkMath],
      rehypePlugins: [
        rehypeLiteralUnknownHtml,
        rehypeRaw,
        [rehypeSanitize, schema],
        [rehypeBionic, { stem }],
      ] as never,
      urlTransform,
      children: markdown,
    }),
  );
}

describe("stemLength", () => {
  it("bolds a short word all through and a longer one by the share, rounded", () => {
    expect(stemLength(1, 0.5)).toBe(1);
    expect(stemLength(3, 0.1)).toBe(3);
    expect(stemLength(4, 0.5)).toBe(2);
    expect(stemLength(5, 0.5)).toBe(3);
    expect(stemLength(10, 0.3)).toBe(3);
  });

  it("is always at least one character and never more than the word", () => {
    expect(stemLength(4, 0.1)).toBe(1);
    expect(stemLength(4, 0.9)).toBe(4);
    for (let length = 1; length < 40; length++) {
      for (const stem of [0.1, 0.5, 0.9]) {
        const cut = stemLength(length, stem);
        expect(cut).toBeGreaterThanOrEqual(1);
        expect(cut).toBeLessThanOrEqual(length);
      }
    }
  });
});

describe("bionize", () => {
  it("bolds the start of each word and leaves punctuation and spaces alone", () => {
    expect(marked("Bionic reading helps, really!")).toBe(
      "**Bio**nic **read**ing **hel**ps, **rea**lly!",
    );
    expect(marked("a the cat")).toBe("**a** **the** **cat**");
  });

  it("follows the share", () => {
    expect(marked("reading", 0.1)).toBe("**r**eading");
    expect(marked("reading", 0.9)).toBe("**readin**g");
  });

  it("treats letters of every language as words, accents included", () => {
    expect(marked("café naïve über")).toBe("**ca**fé **naï**ve **üb**er");
    expect(marked("Привет мир")).toBe("**При**вет **мир**");
    expect(marked("tiếng Việt")).toBe("**tiế**ng **Vi**ệt");
    // An accent written as a separate mark does not split the word.
    expect(marked("café")).toBe("**ca**fé");
  });

  it("keeps a contraction in one word", () => {
    expect(marked("don't won’t")).toBe("**don**'t **won**’t");
  });

  it("leaves digits and symbols as they are, and splits at them like the reference", () => {
    expect(marked("42 + 7 = 49")).toBe("42 + 7 = 49");
    expect(marked("v2beta")).toBe("**v**2**be**ta");
  });

  it("does not cut a letter from outside the basic range in half", () => {
    const text = "𐐀𐐁𐐂𐐃𐐄𐐅";
    for (const piece of bionize(text, 0.5))
      expect(piece.text).toBe(
        String.fromCodePoint(...Array.from(piece.text).map((c) => c.codePointAt(0)!)),
      );
    expect(marked(text)).toBe("**𐐀𐐁𐐂**𐐃𐐄𐐅");
  });

  it("changes nothing when it is off, and copes with nothing to change", () => {
    expect(bionize("Bionic reading", 0)).toEqual([{ text: "Bionic reading", bold: false }]);
    expect(bionize("Bionic reading", -1)).toEqual([{ text: "Bionic reading", bold: false }]);
    expect(bionize("", 0.5)).toEqual([{ text: "", bold: false }]);
    expect(marked("  \n ")).toBe("  \n ");
  });

  it("puts back exactly the text that went in, whatever it is", () => {
    const samples = [
      "The quick brown fox, jumps over the lazy dog.",
      "   leading and trailing   ",
      "multi\nline\ttext with\ttabs",
      "emoji 🚀🎉 and 👩‍💻 mixed in",
      "CJK 日本語のテキスト and Hangul 한국어",
      "symbols <>&\"' and \\ and `ticks`",
      "x".repeat(500),
    ];
    for (const text of samples) {
      for (const stem of [0.1, 0.5, 0.9]) {
        expect(
          bionize(text, stem)
            .map((p) => p.text)
            .join(""),
        ).toBe(text);
      }
    }
  });

  it("never marks anything that is not a letter as bold", () => {
    for (const piece of bionize("Ok, 12 apples: 3 pears; 4.5 kg!", 0.5)) {
      if (piece.bold) expect(piece.text).toMatch(/^[\p{L}\p{M}]+$/u);
    }
  });

  it("is quick: a very long answer takes a few milliseconds, not seconds", () => {
    const text = "Bionic reading guides the eyes through text, one word at a time. ".repeat(10_000);
    const start = performance.now();
    bionize(text, 0.5);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("bionic reading in markdown", () => {
  it("bolds word starts in paragraphs, headings, lists, tables and links", () => {
    const out = html(
      "# Heading text\n\nSome words.\n\n- list item\n\n| col |\n| --- |\n| cell |\n\n[link text](https://example.com)",
    );
    expect(out).toContain('<span class="bionic">Head</span>ing');
    expect(out).toContain('<span class="bionic">So</span>me');
    expect(out).toContain('<span class="bionic">li</span>st');
    expect(out).toContain('<span class="bionic">ce</span>ll');
    expect(out).toContain('<a href="https://example.com"><span class="bionic">li</span>nk');
  });

  it("leaves code alone: inline code, blocks and formulas", () => {
    const out = html(
      "Use `someFunction` here.\n\n```ts\nconst answer = compute();\n```\n\nPress <kbd>Ctrl</kbd>.",
    );
    expect(out).toContain("<code>someFunction</code>");
    expect(out).toContain("const answer = compute();");
    expect(out).toContain("<kbd>Ctrl</kbd>");
    expect(out).not.toMatch(/<code[^>]*>[^<]*<span class="bionic"/);
    expect(html("Math $E = mc^2$ here.")).toContain("E = mc^2");
  });

  it("keeps the words themselves: the text is the same with it on and off", () => {
    const markdown =
      "Hello **bold** and *italic* text, with `code`, [a link](https://example.com), and café.\n\n> A quote about things.";
    const text = (s: string) => s.replace(/<[^>]+>/g, "");
    expect(text(html(markdown, 0.5))).toBe(text(html(markdown, 0)));
  });

  it("changes nothing at all when it is off", () => {
    const plain = renderToStaticMarkup(
      createElement(ReactMarkdown, {
        remarkPlugins: [remarkGfm, remarkMath],
        rehypePlugins: [rehypeLiteralUnknownHtml, rehypeRaw, [rehypeSanitize, schema]] as never,
        urlTransform,
        children: "Some **words** here.",
      }),
    );
    expect(html("Some **words** here.", 0)).toBe(plain);
  });

  it("does not let an agent's own markup turn into the bionic class", () => {
    const out = html('A <span class="bionic">sneaky</span> word.');
    expect(out).not.toContain('<span class="bionic">sneaky</span>');
  });
});
