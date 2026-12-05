import { describe, expect, it } from "vite-plus/test";

import { renderMath } from "./math";

describe("renderMath", () => {
  it("draws inline and display formulas", async () => {
    const inline = await renderMath("x^2 + y^2 = z^2", false);
    expect(inline).toMatchObject({ html: expect.stringContaining("katex") });
    const display = await renderMath(String.raw`\int_0^1 x^2 \, dx = \tfrac{1}{3}`, true);
    expect(display).toMatchObject({ html: expect.stringContaining("katex-display") });
  });

  it("reports a formula it cannot read instead of throwing", async () => {
    const result = await renderMath(String.raw`\frac{1}{`, false);
    expect(result).toHaveProperty("error");
    expect((result as { error: string }).error).not.toMatch(/^KaTeX parse error/);
  });

  it("does not let a formula make links or load things", async () => {
    for (const tex of [
      String.raw`\href{javascript:alert(1)}{click}`,
      String.raw`\url{https://example.com}`,
      String.raw`\includegraphics{https://example.com/a.png}`,
      String.raw`\htmlClass{x}{y}`,
    ]) {
      // KaTeX either refuses the command or shows it as plain text; what must never appear is a link or image.
      const result = await renderMath(tex, false);
      // The formula's own text is kept in a hidden annotation for screen readers, so it is left out of the check.
      const out = ("html" in result ? result.html : "").replace(
        /<annotation[\s\S]*?<\/annotation>/g,
        "",
      );
      expect(out).not.toMatch(/<a[\s>]|<img|href=|src=|javascript:|class="x"/);
    }
  });
});
