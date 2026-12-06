import { readFileSync } from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { AGENT_ICON_IDS, resolveAgentIcon } from "./agent-icons";

describe("resolveAgentIcon", () => {
  it("shows the agent's name when there is no icon", () => {
    expect(resolveAgentIcon(undefined)).toEqual({ kind: "none" });
    expect(resolveAgentIcon(null)).toEqual({ kind: "none" });
    expect(resolveAgentIcon("")).toEqual({ kind: "none" });
    expect(resolveAgentIcon("   ")).toEqual({ kind: "none" });
    expect(resolveAgentIcon(42)).toEqual({ kind: "none" });
  });

  it("knows the built-in ids, ignoring case and spaces", () => {
    expect(resolveAgentIcon("claude")).toEqual({ kind: "builtin", id: "claude" });
    expect(resolveAgentIcon(" Agy ")).toEqual({ kind: "builtin", id: "agy" });
  });

  it("accepts https links and data:image links", () => {
    expect(resolveAgentIcon("https://example.com/logo.png")).toEqual({
      kind: "image",
      src: "https://example.com/logo.png",
    });
    const data = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
    expect(resolveAgentIcon(data)).toEqual({ kind: "image", src: data });
  });

  it("refuses anything else, and says what it did not understand", () => {
    for (const bad of [
      "http://example.com/logo.png",
      "javascript:alert(1)",
      "data:text/html;base64,PGgxPg==",
      "file:///etc/passwd",
      "claud",
    ]) {
      expect(resolveAgentIcon(bad)).toEqual({ kind: "none", unrecognised: bad });
    }
  });
});

describe("the settings schema", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8")) as {
    contributes: {
      configuration: {
        properties: Record<
          string,
          {
            items: { properties: { icon: { anyOf: { enum?: string[] }[] } } };
          }
        >;
      };
    };
  };
  const agents = manifest.contributes.configuration.properties["polycarbonchat.agents"]!;

  it("lists exactly the built-in icons", () => {
    const listed = agents.items.properties.icon.anyOf.find((b) => b.enum)?.enum;
    expect(listed).toEqual([...AGENT_ICON_IDS]);
  });
});
