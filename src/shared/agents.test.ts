import { readFileSync } from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { AGENT_ICON_IDS, AGENT_NAMES, inferAgentIcon, inferAgentName } from "./agent-icons";
import { configuredAgents } from "./agent-settings";
import { resolveAgent } from "./agents";

describe("inferAgentName", () => {
  it("uses a known agent's own name", () => {
    expect(inferAgentName("claude")).toBe("Claude Code");
    expect(inferAgentName("opencode")).toBe("OpenCode");
    expect(inferAgentName("codev-code")).toBe("CoDev Code");
    expect(inferAgentName("agy")).toBe("Antigravity");
    expect(inferAgentName("antigravity")).toBe("Antigravity");
    expect(inferAgentName("github-copilot")).toBe("GitHub Copilot");
    expect(inferAgentName("Qwen-Code")).toBe("Qwen Code");
    expect(inferAgentName("omp")).toBe("Oh My Pi");
    expect(inferAgentName("oh-my-pi")).toBe("Oh My Pi");
  });

  it("makes a readable name from any other id", () => {
    expect(inferAgentName("my-agent")).toBe("My Agent");
    expect(inferAgentName("work_bot")).toBe("Work Bot");
    expect(inferAgentName("aider-cli")).toBe("Aider CLI");
    expect(inferAgentName("claude-opus")).toBe("Claude Opus");
  });
});

describe("inferAgentIcon", () => {
  it("finds the icon from the id", () => {
    expect(inferAgentIcon({ id: "claude" })).toBe("claude");
    expect(inferAgentIcon({ id: "claude-code" })).toBe("claude");
    expect(inferAgentIcon({ id: "antigravity" })).toBe("agy");
    expect(inferAgentIcon({ id: "my-claude" })).toBe("claude");
    expect(inferAgentIcon({ id: "factory-droid" })).toBe("droid");
    expect(inferAgentIcon({ id: "oh-my-pi" })).toBe("omp");
  });

  it("falls back to the program the agent runs", () => {
    expect(inferAgentIcon({ id: "work", command: "claude" })).toBe("claude");
    expect(inferAgentIcon({ id: "work", command: "omp", args: ["acp"] })).toBe("omp");
    expect(inferAgentIcon({ id: "work", command: "/usr/local/bin/codev" })).toBe("codev");
    expect(inferAgentIcon({ id: "work", command: "/usr/local/bin/goose", args: ["acp"] })).toBe(
      "goose",
    );
    expect(
      inferAgentIcon({
        id: "work",
        command: "npx",
        args: ["-y", "@agentclientprotocol/codex-acp"],
      }),
    ).toBe("codex");
  });

  it("prefers the id over the command", () => {
    expect(inferAgentIcon({ id: "codex", command: "claude" })).toBe("codex");
  });

  it("ignores flags and finds nothing for an unknown agent", () => {
    expect(inferAgentIcon({ id: "mine", command: "my-agent", args: ["--claude"] })).toBeUndefined();
    expect(inferAgentIcon({ id: "mine", command: "my-agent", args: ["acp"] })).toBeUndefined();
  });
});

describe("resolveAgent", () => {
  it("fills in both name and icon from just an id", () => {
    expect(resolveAgent({ id: "claude", command: "npx" })).toMatchObject({
      name: "Claude Code",
      icon: "claude",
    });
  });

  it("gives an unknown agent a readable name and no icon, so its name is shown", () => {
    expect(resolveAgent({ id: "my-agent", command: "my-agent" })).toMatchObject({
      name: "My Agent",
      icon: null,
    });
  });

  it("always lets the settings win", () => {
    const agent = resolveAgent({
      id: "claude",
      name: "Work Claude",
      icon: "https://example.com/x.png",
      command: "x",
    });
    expect(agent).toMatchObject({ name: "Work Claude", icon: "https://example.com/x.png" });
  });

  it("treats an explicit null icon as 'no icon', not as 'work it out'", () => {
    expect(resolveAgent({ id: "claude", icon: null, command: "x" }).icon).toBeNull();
  });

  it("ignores a blank name", () => {
    expect(resolveAgent({ id: "codex", name: "   ", command: "x" }).name).toBe("Codex");
  });

  it("keeps the rest of the settings", () => {
    expect(resolveAgent({ id: "a", command: "run", args: ["--x"], env: { K: "v" } })).toMatchObject(
      {
        command: "run",
        args: ["--x"],
        env: { K: "v" },
      },
    );
  });
});

describe("the settings schema and the defaults", () => {
  type Manifest = {
    contributes: {
      configuration: {
        properties: Record<
          string,
          {
            default: { id: string; command: string; args?: string[] }[];
            items: {
              required: string[];
              anyOf: unknown[];
              properties: { icon: { anyOf: { enum?: string[]; enumItemLabels?: string[] }[] } };
            };
          }
        >;
      };
    };
  };
  const manifest = JSON.parse(readFileSync("package.json", "utf8")) as Manifest;
  const agents = manifest.contributes.configuration.properties["polycarbonchat.agents"]!;

  it("requires a command except for the bundled adapters", () => {
    expect(agents.items.required).toEqual(["id"]);
    expect(agents.items.anyOf).toEqual([
      { properties: { id: { enum: ["claude", "codex"] } } },
      { required: ["command"] },
    ]);
  });

  it("labels every built-in icon with the name used in the chat", () => {
    const builtin = agents.items.properties.icon.anyOf.find((b) => b.enum);
    expect(builtin?.enumItemLabels).toEqual(AGENT_ICON_IDS.map((id) => AGENT_NAMES[id]));
  });

  it("starts with no agents, so the start page can offer the ones found on the computer", () => {
    expect(agents.default).toEqual([]);
  });
});

describe("configuredAgents", () => {
  it("keeps commands and accepts ids on their own for bundled adapters", () => {
    expect(
      configuredAgents([
        { id: "a", command: "a" },
        { id: "", command: "b" },
        { id: "c", command: "" },
        { id: "claude" },
        { id: "codex" },
        null as never,
      ]),
    ).toEqual([{ id: "a", command: "a" }, { id: "claude" }, { id: "codex" }]);
  });

  it("is empty when nothing is set", () => {
    expect(configuredAgents(undefined)).toEqual([]);
    expect(configuredAgents(null)).toEqual([]);
    expect(configuredAgents([])).toEqual([]);
  });
});
