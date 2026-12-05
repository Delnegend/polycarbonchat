import { describe, expect, it } from "vite-plus/test";

import { buildEntries, cycleValue, deriveGroups, flattenOptions, rankOptions } from "./options";

const models = [
  { value: "oc/big", name: "OpenCode / Big Pickle" },
  { value: "an/sonnet", name: "Anthropic / Claude Sonnet 5.5" },
  { value: "an/opus", name: "Anthropic / Claude Opus 5.5" },
  { value: "oa/gpt", name: "OpenAI / GPT-6.2", description: "Fast general model" },
];

describe("deriveGroups", () => {
  it("lifts a 'Provider / Name' prefix into a group", () => {
    const grouped = deriveGroups(models);
    expect(grouped[1]).toMatchObject({ group: "Anthropic", name: "Claude Sonnet 5.5" });
  });
  it("leaves lists alone when not every name has a provider", () => {
    const mixed = [...models, { value: "x", name: "Plain" }];
    expect(deriveGroups(mixed)).toBe(mixed);
  });
  it("keeps groups the agent already supplied", () => {
    const given = [{ value: "a", name: "A / B", group: "G" }];
    expect(deriveGroups(given)).toBe(given);
  });
});

describe("flattenOptions", () => {
  it("flattens groups and remembers their names", () => {
    const flat = flattenOptions([
      { group: "g1", name: "Group one", options: [{ value: "a", name: "A" }] },
    ]);
    expect(flat).toEqual([{ value: "a", name: "A", group: "Group one" }]);
  });
});

describe("rankOptions", () => {
  it("puts name matches before description-only matches", () => {
    const ranked = rankOptions(deriveGroups(models), "fast").map((o) => o.value);
    expect(ranked).toEqual(["oa/gpt"]);
    const both = rankOptions(
      [
        { value: "1", name: "Slow", description: "not fast at all" },
        { value: "2", name: "Fast one" },
      ],
      "fast",
    ).map((o) => o.value);
    expect(both).toEqual(["2", "1"]);
  });
  it("matches by provider too", () => {
    expect(rankOptions(deriveGroups(models), "anthropic opus").map((o) => o.value)).toContain(
      "an/opus",
    );
  });
});

describe("buildEntries", () => {
  const grouped = deriveGroups(models);
  it("shows favourites first, then every provider", () => {
    const entries = buildEntries(grouped, new Set(["an/opus"]), "");
    expect(entries[0]).toEqual({ type: "heading", label: "Favorites" });
    expect(entries[1]).toMatchObject({ type: "option", key: "fav:an/opus" });
    const headings = entries.filter((e) => e.type === "heading").map((e) => e.label);
    expect(headings).toEqual(["Favorites", "OpenCode", "Anthropic", "OpenAI"]);
  });
  it("shows a flat ranked list while searching", () => {
    const entries = buildEntries(grouped, new Set(), "opus");
    expect(entries.every((e) => e.type === "option")).toBe(true);
    expect(entries[0]).toMatchObject({ key: "all:an/opus" });
  });
});

describe("cycleValue", () => {
  it("cycles through favourites when there are some", () => {
    const fav = new Set(["an/sonnet", "oa/gpt"]);
    expect(cycleValue(models, fav, "an/sonnet")).toBe("oa/gpt");
    expect(cycleValue(models, fav, "oa/gpt")).toBe("an/sonnet");
    expect(cycleValue(models, fav, "oc/big")).toBe("an/sonnet");
  });
  it("cycles through everything otherwise, and does nothing for a single choice", () => {
    expect(cycleValue(models, new Set(), "oa/gpt")).toBe("oc/big");
    expect(cycleValue([models[0]!], new Set(), "oc/big")).toBeNull();
  });
});
