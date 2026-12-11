import { describe, expect, it } from "vite-plus/test";

import { AGENT_ICON_IDS } from "./agent-icons";
import { KNOWN_AGENTS, programsToFind, savedConfig, suggestAgents } from "./agent-catalog";
import type { AgentConfig } from "./protocol";

/** Programs on the PATH: found by their bare name. */
const on = (...programs: string[]) => {
  const set = new Set(programs);
  return (program: string) => (set.has(program) ? program : null);
};
/** Programs found only in an install folder, so only their full path starts them. */
const at = (folder: string, ...programs: string[]) => {
  const set = new Set(programs);
  return (program: string) => (set.has(program) ? `${folder}/${program}` : null);
};
const ids = (list: { id: string }[]) => list.map((a) => a.id);
/** The ids that can still be added: the ones found and not set up yet. */
const fresh = (list: { id: string; added: boolean }[]) =>
  list.filter((a) => !a.added).map((a) => a.id);

describe("KNOWN_AGENTS", () => {
  it("has no id twice", () => {
    expect(new Set(KNOWN_AGENTS.map((a) => a.id)).size).toBe(KNOWN_AGENTS.length);
  });

  it("gives every agent a logo or a name of its own, so none is called by a made-up name", () => {
    for (const agent of KNOWN_AGENTS) {
      const hasLogo = (AGENT_ICON_IDS as readonly string[]).includes(agent.id);
      expect(hasLogo || !!agent.name, agent.id).toBe(true);
    }
  });

  it("covers the agents of the registry that have a program name of their own", () => {
    const ids = KNOWN_AGENTS.map((a) => a.id);
    for (const id of ["opencode", "claude", "gemini", "goose", "pi", "vtcode", "stakpak", "harn"]) {
      expect(ids).toContain(id);
    }
    expect(KNOWN_AGENTS.length).toBeGreaterThanOrEqual(35);
  });

  it("asks the scan for each program once, plus both package runners", () => {
    const programs = programsToFind();
    expect(new Set(programs).size).toBe(programs.length);
    expect(programs).toEqual(
      expect.arrayContaining(["bunx", "npx", "opencode", "claude", "codex"]),
    );
  });
});

describe("suggestAgents", () => {
  const none = { configured: [] as AgentConfig[], dismissed: [] as string[] };

  it("offers the agents whose program is on the PATH, started with their own arguments", () => {
    const found = suggestAgents({ ...none, locate: on("goose", "gemini") });
    expect(found.map(({ id, command, args }) => ({ id, command, args }))).toEqual([
      { id: "gemini", command: "gemini", args: ["--acp"] },
      { id: "goose", command: "goose", args: ["acp"] },
    ]);
  });

  it("finds CoDev Code separately from OpenCode and saves its stdio launch command", () => {
    const found = suggestAgents({ ...none, locate: on("codev", "opencode") });
    expect(ids(found)).toEqual(["opencode", "codev"]);
    expect(found[1]).toMatchObject({ name: "CoDev Code", icon: "codev" });
    expect(savedConfig(found[1]!)).toEqual({
      id: "codev",
      name: "CoDev Code",
      command: "codev",
      args: ["acp"],
    });
  });

  it("gives each a name and the icon that goes with it", () => {
    const [goose] = suggestAgents({ ...none, locate: on("goose") });
    expect(goose).toMatchObject({ name: "Goose", icon: "goose" });
    const [vtcode] = suggestAgents({ ...none, locate: on("vtcode") });
    expect(vtcode).toMatchObject({ name: "VT Code", icon: null });
  });

  it("offers nothing when nothing is installed", () => {
    expect(suggestAgents({ ...none, locate: on() })).toEqual([]);
    // Having a package runner is not having an agent.
    expect(suggestAgents({ ...none, locate: on("bunx", "npx") })).toEqual([]);
  });

  it.each(["claude", "codex"])("offers %s without a package runner", (id) => {
    const [found] = suggestAgents({ ...none, locate: on(id) });
    expect(found?.id).toBe(id);
    expect(found?.command).toBeUndefined();
    expect(savedConfig(found!)).toEqual({ id });
  });

  describe("an agent that needs a package runner, such as Pi", () => {
    it("runs the adapter with bunx when there is one, even when npx is there too", () => {
      const [pi] = suggestAgents({ ...none, locate: on("pi", "bunx", "npx") });
      expect(pi).toMatchObject({
        id: "pi",
        command: "bunx",
        args: ["pi-acp@latest"],
      });
    });

    it("runs it with npx when bunx is missing", () => {
      const [pi] = suggestAgents({ ...none, locate: on("pi", "npx") });
      expect(pi).toMatchObject({
        id: "pi",
        command: "npx",
        args: ["-y", "pi-acp"],
      });
    });

    it("is not offered when there is nothing to run the adapter with, or the agent itself is missing", () => {
      expect(suggestAgents({ ...none, locate: on("pi") })).toEqual([]);
      expect(suggestAgents({ ...none, locate: on("bunx") })).toEqual([]);
    });
  });

  it("lists agents that are already set up too, marked as added, so everything found is shown", () => {
    const configured: AgentConfig[] = [{ id: "goose", command: "something-else" }];
    const found = suggestAgents({ ...none, configured, locate: on("goose", "gemini") });
    expect(found.map(({ id, added }) => ({ id, added }))).toEqual([
      { id: "gemini", added: false },
      { id: "goose", added: true },
    ]);
  });

  it("marks nothing as added when nothing is set up", () => {
    const found = suggestAgents({ ...none, locate: on("goose", "gemini") });
    expect(found.every((a) => !a.added)).toBe(true);
  });

  it("marks agents set up under another id as added, by the program they run", () => {
    const configured: AgentConfig[] = [{ id: "my-goose", command: "goose", args: ["acp"] }];
    expect(fresh(suggestAgents({ ...none, configured, locate: on("goose") }))).toEqual([]);
  });

  it("marks an adapter set up with another runner or version as added", () => {
    const configured: AgentConfig[] = [
      { id: "cc", command: "pnpm", args: ["dlx", "@agentclientprotocol/claude-agent-acp@0.1.0"] },
    ];
    expect(fresh(suggestAgents({ ...none, configured, locate: on("claude", "bunx") }))).toEqual([]);
  });

  it("leaves out the agents the user said no thanks to", () => {
    expect(
      ids(suggestAgents({ ...none, dismissed: ["goose"], locate: on("goose", "gemini") })),
    ).toEqual(["gemini"]);
  });

  describe("an agent found only in an install folder", () => {
    it("is started by its full path, since the PATH would not find it", () => {
      const [goose] = suggestAgents({ ...none, locate: at("/home/me/.local/bin", "goose") });
      expect(goose).toMatchObject({
        id: "goose",
        command: "/home/me/.local/bin/goose",
        args: ["acp"],
      });
    });

    it("shows the full path for a bundled adapter's agent without saving a command", () => {
      const [claude] = suggestAgents({
        ...none,
        locate: at("/home/me/.local/bin", "claude"),
      });
      expect(claude).toMatchObject({
        foundPath: "/home/me/.local/bin/claude",
      });
      expect(savedConfig(claude!)).toEqual({ id: "claude" });
    });

    it("counts as added when it is set up by its bare name", () => {
      const configured: AgentConfig[] = [{ id: "mine", command: "goose", args: ["acp"] }];
      expect(
        fresh(suggestAgents({ ...none, configured, locate: at("/home/me/.local/bin", "goose") })),
      ).toEqual([]);
    });

    it("counts as added when it is set up by a Windows path with an ending", () => {
      const configured: AgentConfig[] = [
        { id: "mine", command: "C:\\Users\\me\\.bun\\bin\\goose.exe", args: ["acp"] },
      ];
      expect(fresh(suggestAgents({ ...none, configured, locate: on("goose") }))).toEqual([]);
    });
  });
});

describe("savedConfig", () => {
  it("saves an id, a command and arguments, and a name only when the id cannot give one", () => {
    const [goose] = suggestAgents({ configured: [], dismissed: [], locate: on("goose") });
    expect(savedConfig(goose!)).toEqual({ id: "goose", command: "goose", args: ["acp"] });
    const [vtcode] = suggestAgents({ configured: [], dismissed: [], locate: on("vtcode") });
    expect(savedConfig(vtcode!)).toEqual({
      id: "vtcode",
      name: "VT Code",
      command: "vtcode",
      args: ["acp"],
    });
  });
});
