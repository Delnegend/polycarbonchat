import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { SOUND_KINDS } from "../shared/attention";
import { BROWSER_COMMAND } from "../shared/browser";
import { COMPANION_NOTIFY_COMMAND } from "../extension/notifications";
import { COMPANION_PLAY_COMMAND } from "../extension/sounds";

const read = (path: string) =>
  JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8")) as Record<
    string,
    any
  >;
const main = read("package.json");
const companion = read("companion/package.json");

describe("PolycarbonChat and its PolycarbonChat Companion", () => {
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

  it("agree on the commands PolycarbonChat runs, which are hidden from the Command Palette", () => {
    const commands = companion.contributes.commands.map((c: { command: string }) => c.command);
    const hidden = companion.contributes.menus.commandPalette;
    for (const command of [COMPANION_PLAY_COMMAND, COMPANION_NOTIFY_COMMAND, BROWSER_COMMAND]) {
      expect(commands).toContain(command);
      expect(hidden).toContainEqual({ command, when: "false" });
    }
  });

  it("have the setting for desktop notifications, which wait until the user is elsewhere by default", () => {
    const setting = main.contributes.configuration.properties["polycarbonchat.notifications"];
    expect(setting.enum).toEqual(["always", "unfocused", "off"]);
    expect(setting.default).toBe("unfocused");
    expect(setting.enumItemLabels).toHaveLength(setting.enum.length);
    expect(setting.enumDescriptions).toHaveLength(setting.enum.length);
  });

  it("have the setting that turns the browser tools on, off until the user chooses", () => {
    const setting = main.contributes.configuration.properties["polycarbonchat.browser"];
    expect(setting.type).toBe("boolean");
    expect(setting.default).toBe(false);
  });

  it("have the setting that lets agents ask each other, off until the user chooses", () => {
    const setting = main.contributes.configuration.properties["polycarbonchat.askAgents"];
    expect(setting.type).toBe("boolean");
    expect(setting.default).toBe(false);
  });

  it("carry the notice for the work the browser tools are adapted from, in both packages", () => {
    expect(existsSync(new URL("../../THIRD-PARTY-NOTICES.md", import.meta.url))).toBe(true);
    const notices = readFileSync(new URL("../../THIRD-PARTY-NOTICES.md", import.meta.url), "utf8");
    expect(notices).toContain("Copyright (c) 2026 Thimo Jansen");
    expect(notices).toContain("Permission is hereby granted");
    const justfile = readFileSync(new URL("../../.justfile", import.meta.url), "utf8");
    expect(justfile).toMatch(/cp THIRD-PARTY-NOTICES\.md "\$stage\/"/);
    expect(readFileSync(new URL("../../.vscodeignore", import.meta.url), "utf8")).toContain(
      "!THIRD-PARTY-NOTICES.md",
    );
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
