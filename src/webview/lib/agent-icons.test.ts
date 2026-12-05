import { readdirSync, readFileSync } from "node:fs";

import { AGENT_ICON_IDS, COLOR_AGENT_ICON_IDS } from "@shared/agent-icons";
import { describe, expect, it } from "vite-plus/test";

import { AGENT_ICON_IMAGE, AGENT_ICON_SVG } from "./agent-icons";

const colour = new Set<string>(COLOR_AGENT_ICON_IDS);
const mono = AGENT_ICON_IDS.filter((id) => !colour.has(id));
const read = (id: string) => readFileSync(`src/webview/assets/agents/${id}.svg`, "utf8");

/** Nothing here may run code or reach out to anything: the logos must be inert pictures. */
function expectInert(svg: string) {
  expect(svg.trimStart().startsWith("<svg")).toBe(true);
  expect(svg).toContain("viewBox=");
  for (const forbidden of [
    "<script",
    "<style",
    "<image",
    "<foreignObject",
    "<iframe",
    "<!DOCTYPE",
    "<!ENTITY",
    "<?xml",
    "javascript:",
    "href=",
    "xlink:",
  ]) {
    expect(svg.toLowerCase()).not.toContain(forbidden.toLowerCase());
  }
  expect(svg).not.toMatch(/\son[a-z]+\s*=/i);
}

describe("bundled agent logos", () => {
  it("has a logo for every built-in id, and no extras", () => {
    expect(Object.keys(AGENT_ICON_SVG).toSorted()).toEqual([...AGENT_ICON_IDS].toSorted());
    expect(readdirSync("src/webview/assets/agents").toSorted()).toEqual(
      AGENT_ICON_IDS.map((id) => `${id}.svg`).toSorted(),
    );
  });

  it("only marks real icons as coloured", () => {
    for (const id of COLOR_AGENT_ICON_IDS) expect(AGENT_ICON_IDS).toContain(id);
    expect(new Set(COLOR_AGENT_ICON_IDS).size).toBe(COLOR_AGENT_ICON_IDS.length);
  });

  it.each(mono)("%s is a one-colour picture that follows the theme", (id) => {
    const svg = read(id);
    expectInert(svg);
    expect(svg).toContain("currentColor");
    // A fixed colour would ignore light and dark themes.
    expect(svg).not.toMatch(/(fill|stroke)="#/i);
  });

  it.each(COLOR_AGENT_ICON_IDS)("%s is a coloured picture that stands on its own", (id) => {
    const svg = read(id);
    expectInert(svg);
    // Shown as an <img>, which needs the namespace and cannot see the page's text colour.
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).not.toContain("currentColor");
    expect(svg).toMatch(/(fill|stop-color)="(#|url\()/i);
  });

  it("serves each coloured logo as an image link, and no one-colour logo as one", () => {
    for (const id of COLOR_AGENT_ICON_IDS) {
      expect(AGENT_ICON_IMAGE[id]).toMatch(/^data:image\/svg\+xml;utf8,%3Csvg/);
    }
    for (const id of mono) expect(AGENT_ICON_IMAGE[id]).toBeUndefined();
  });
});
