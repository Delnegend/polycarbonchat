import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { SOUND_KINDS } from "../shared/attention";
import { COMPANION_PLAY_COMMAND } from "../extension/sounds";

const read = (path: string) =>
  JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8")) as Record<
    string,
    any
  >;
const main = read("package.json");
const companion = read("companion/package.json");

describe("PolycarbonChat and its PolycarbonChat Sounds companion", () => {
  it("run in the right places: PolycarbonChat beside the workspace, the companion always on the user's own machine", () => {
    expect(companion.extensionKind).toEqual(["ui"]);
    // No kind, or one that lets it run where the workspace is.
    expect(main.extensionKind === undefined || main.extensionKind.includes("workspace")).toBe(true);
    expect(main.extensionKind?.[0]).not.toBe("ui");
  });

  it("are released together: same publisher, version, licence and VS Code requirement", () => {
    for (const field of ["publisher", "version", "license", "engines"]) {
      expect(companion[field], field).toEqual(main[field]);
    }
    expect(companion.repository).toEqual(main.repository);
  });

  it("agree on the command PolycarbonChat runs, which is hidden from the Command Palette", () => {
    const commands = companion.contributes.commands.map((c: { command: string }) => c.command);
    expect(commands).toContain(COMPANION_PLAY_COMMAND);
    const hidden = companion.contributes.menus.commandPalette;
    expect(hidden).toContainEqual({ command: COMPANION_PLAY_COMMAND, when: "false" });
  });

  it("do not make PolycarbonChat depend on the companion, so a PolycarbonChat installed on its own still works", () => {
    expect(main.extensionDependencies).toBeUndefined();
    expect(main.extensionPack).toBeUndefined();
  });

  it("have the sound files the companion plays", () => {
    for (const kind of SOUND_KINDS) {
      expect(existsSync(new URL(`../../media/sounds/${kind}.wav`, import.meta.url))).toBe(true);
    }
    expect(existsSync(new URL("../../media/icon.png", import.meta.url))).toBe(true);
  });

  it("are packaged with the same version bump (`just version set` changes both)", () => {
    const justfile = readFileSync(new URL("../../.justfile", import.meta.url), "utf8");
    expect(justfile).toMatch(/package\.json companion\/package\.json/);
  });
});
