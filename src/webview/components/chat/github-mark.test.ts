import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { withGithubMark } from "./github-mark";

const html = (children: Parameters<typeof withGithubMark>[0]) =>
  renderToStaticMarkup(createElement("a", null, withGithubMark(children)));
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, "");

describe("withGithubMark", () => {
  it("puts the mark in front of the text, and keeps the text exactly as it was", () => {
    const out = html("latest CI run");
    expect(out).toContain("<svg");
    expect(out.indexOf("<svg")).toBeLessThan(out.indexOf("latest"));
    expect(textOf(out)).toBe("latest CI run");
  });

  it("keeps the mark with the first few characters in a group that never wraps", () => {
    const out = html("latest CI run");
    expect(out).toMatch(/<span class="whitespace-nowrap"><svg[^>]*>.*<\/svg>latest C<\/span>I run/);
  });

  it("does not glue a whole long address to the mark, so the address can still wrap", () => {
    const address = "https://github.com/Delnegend/polycarbonchat/pull/12";
    const out = html(address);
    const group = out.match(/<span class="whitespace-nowrap">(.*?)<\/span>/)?.[1] ?? "";
    expect(textOf(group)).toBe(address.slice(0, 8));
    expect(textOf(out)).toBe(address);
  });

  it("handles text shorter than that, and an empty link", () => {
    expect(textOf(html("CI"))).toBe("CI");
    expect(html("CI")).toContain("<svg");
    expect(html(undefined)).toContain("<svg");
    expect(textOf(html(undefined))).toBe("");
  });

  it("groups the mark with the first piece when the link starts with something other than plain text", () => {
    const bold = createElement("strong", null, "bold start");
    const out = html([bold, " and the rest"]);
    expect(out).toMatch(
      /<span class="whitespace-nowrap"><svg[^>]*>.*<\/svg><strong>bold start<\/strong><\/span> and the rest/,
    );
    expect(textOf(out)).toBe("bold start and the rest");
  });
});
