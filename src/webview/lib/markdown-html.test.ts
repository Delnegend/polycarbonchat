import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { describe, expect, it } from "vite-plus/test";

import { rehypeLiteralUnknownHtml, schema, urlTransform } from "./markdown-html";

/** Renders markdown with the same plugins the chat uses (the chat's own components are not needed here). */
function html(markdown: string): string {
  return renderToStaticMarkup(
    createElement(ReactMarkdown, {
      remarkPlugins: [remarkGfm, remarkMath],
      rehypePlugins: [rehypeLiteralUnknownHtml, rehypeRaw, [rehypeSanitize, schema]] as never,
      urlTransform,
      children: markdown,
    }),
  );
}

describe("HTML in markdown", () => {
  it("shows the HTML an agent may sensibly write", () => {
    const out = html(
      "<details><summary>More</summary>Hidden text</details>\n\nPress <kbd>Ctrl</kbd>, H<sub>2</sub>O, x<sup>2</sup>, <mark>this</mark>.",
    );
    expect(out).toContain("<details>");
    expect(out).toContain("<summary>More</summary>");
    expect(out).toContain("<kbd>Ctrl</kbd>");
    expect(out).toContain("<sub>2</sub>");
    expect(out).toContain("<sup>2</sup>");
    expect(out).toContain("<mark>this</mark>");
  });

  it("keeps text that only looks like a tag, instead of deleting it", () => {
    expect(html("Use Array<string> or Map<string, number> here.")).toContain(
      "Array&lt;string&gt; or Map&lt;string, number&gt; here.",
    );
    const out = html("<thinking>an unclosed idea");
    expect(out).toContain("&lt;thinking&gt;");
    expect(out).toContain("an unclosed idea");
  });

  it("never lets scripts, frames, styles or forms through as elements", () => {
    for (const bad of [
      "<script>alert(1)</script>",
      '<iframe src="https://example.com"></iframe>',
      "<style>body{display:none}</style>",
      '<form action="/x"><input name="a"></form>',
      "<object data=x></object>",
    ]) {
      const out = html(`before\n\n${bad}\n\nafter`);
      expect(out).not.toMatch(/<(script|iframe|style|form|object)\b/i);
      // What the agent wrote is still readable.
      expect(out).toContain("before");
      expect(out).toContain("after");
    }
  });

  it("removes event handlers, inline styles and script links from allowed elements", () => {
    const out = html(
      '<img src="x.png" onerror="alert(1)" onload="alert(2)" style="width:9999px">\n\n<a href="javascript:alert(1)" onclick="alert(3)">link</a>',
    );
    expect(out).toContain('<img src="x.png"');
    expect(out).not.toMatch(/onerror|onload|onclick|style=|javascript:/i);
  });

  it("keeps links to workspace files", () => {
    expect(html("[open](file:///home/a/b.ts)")).toContain('href="file:///home/a/b.ts"');
  });

  it("drops ids and names an agent writes, which could shadow things on the page", () => {
    const out = html(
      '<a id="root" name="root">x</a>\n\n<div id="actions">y</div>\n\n<img id="document" name="cookie" src="a.png">',
    );
    expect(out).not.toMatch(/\b(id|name)=/);
    expect(out).toContain('<img src="a.png"');
  });

  it("drops links that are not web, mail or file links", () => {
    expect(html("[a](javascript:alert(1)) [b](data:text/html,x) [c](vbscript:x)")).not.toMatch(
      /javascript:|data:|vbscript:/,
    );
  });

  it("keeps task list boxes ticked", () => {
    const out = html("- [x] done\n- [ ] open");
    expect(out.match(/<input[^>]*checked/g)).toHaveLength(1);
    expect(out.match(/<input/g)).toHaveLength(2);
  });

  it("marks formulas so the chat can draw them", () => {
    expect(html("Inline $x^2$ here")).toContain('class="language-math math-inline"');
    expect(html("$$\nx = 1\n$$")).toContain('class="language-math math-display"');
  });

  it("keeps footnote links pointing at footnotes that exist", () => {
    const out = html("Text.[^1]\n\n[^1]: The note.");
    const link = /href="#(user-content-fn-1)"/.exec(out)?.[1];
    expect(link).toBeDefined();
    expect(out).toContain(`id="${link}"`);
    const back = /href="#(user-content-fnref-1)"/.exec(out)?.[1];
    expect(back).toBeDefined();
    expect(out).toContain(`id="${back}"`);
  });

  it("keeps table alignment", () => {
    const out = html("| a | b |\n| :-: | --: |\n| 1 | 2 |");
    expect(out).toMatch(/align="center"|text-align:\s*center/);
    expect(out).toMatch(/align="right"|text-align:\s*right/);
  });
});
