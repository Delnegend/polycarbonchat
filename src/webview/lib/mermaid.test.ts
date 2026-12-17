import { expect, it } from "vite-plus/test";

import { svgImageUrl } from "./mermaid";

const decode = (url: string | null) => decodeURIComponent(url!.slice(url!.indexOf(",") + 1));

it("gives a drawing the size of its own viewBox, in place of the width of whatever held it", () => {
  const url = svgImageUrl(
    '<svg id="d1" width="100%" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640.5 246" style="max-width: 640.5px; background-color: #111;"><g/></svg>',
  );
  expect(url).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
  const root = /<svg\b[^>]*>/.exec(decode(url))![0];
  expect(root).toContain('width="640.5" height="246"');
  expect(root).not.toContain("100%");
  expect(root).not.toContain("max-width");
  expect(root).toContain("background-color: #111");
});

it("is null for something that is not a sized drawing", () => {
  expect(svgImageUrl("<div>no</div>")).toBeNull();
  expect(svgImageUrl('<svg viewBox="0 0 0 0"></svg>')).toBeNull();
  expect(svgImageUrl("<svg></svg>")).toBeNull();
});
