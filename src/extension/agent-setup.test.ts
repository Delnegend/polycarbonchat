import { describe, expect, it } from "vite-plus/test";

import type { AgentConfig } from "../shared/protocol";
import { AgentSetup } from "./agent-setup";

function setup(
  options: {
    installed?: string[];
    offPath?: string[];
    configured?: AgentConfig[];
    dismissed?: string[];
  } = {},
) {
  const state = {
    configured: options.configured ?? [{ id: "opencode", command: "opencode", args: ["acp"] }],
    dismissed: options.dismissed ?? [],
    writes: 0,
  };
  const installed = new Set(options.installed ?? ["goose", "gemini", "bunx"]);
  const offPath = new Set(options.offPath ?? []);
  const agents = new AgentSetup({
    read: () => state.configured,
    write: async (list) => {
      state.writes++;
      state.configured = list;
    },
    dismissed: {
      read: () => state.dismissed,
      write: (ids) => {
        state.dismissed = ids;
      },
    },
    find: async (names) =>
      new Map(
        names
          .filter((n) => installed.has(n) || offPath.has(n))
          .map((n) => [n, { path: `/home/me/.local/bin/${n}`, onPath: !offPath.has(n) }]),
      ),
  });
  return { agents, state };
}

describe("AgentSetup", () => {
  it("lists everything installed, marking what is set up already", async () => {
    const { agents } = setup({ installed: ["opencode", "goose", "gemini", "bunx"] });
    expect((await agents.suggestions()).map(({ id, added }) => [id, added])).toEqual([
      ["opencode", true],
      ["gemini", false],
      ["goose", false],
    ]);
  });

  it("adds the ones picked to the settings, after the ones already there", async () => {
    const { agents, state } = setup();
    expect(await agents.add(["goose"])).toEqual(["goose"]);
    expect(state.configured).toEqual([
      { id: "opencode", command: "opencode", args: ["acp"] },
      { id: "goose", command: "goose", args: ["acp"] },
    ]);
    // It is set up now: still listed, but marked as added, and adding it again does nothing.
    const after = await agents.suggestions();
    expect(after.map(({ id, added }) => [id, added])).toEqual([
      ["gemini", false],
      ["goose", true],
    ]);
    expect(await agents.add(["goose"])).toEqual([]);
  });

  it("saves only what the scan found: an id it did not offer adds nothing, and no command can be passed in", async () => {
    const { agents, state } = setup();
    expect(await agents.add(["cline", "not-an-agent", "__proto__"])).toEqual([]);
    expect(state.writes).toBe(0);
    expect(state.configured).toHaveLength(1);
  });

  it("saves the agent as only an id, a command and its arguments", async () => {
    const { agents, state } = setup({ installed: ["claude", "bunx", "npx"] });
    await agents.add(["claude"]);
    expect(state.configured.at(-1)).toEqual({
      id: "claude",
      command: "bunx",
      args: ["@agentclientprotocol/claude-agent-acp@latest"],
    });
  });

  it("stops offering the ones the user said no thanks to, and remembers it", async () => {
    const { agents, state } = setup();
    await agents.dismiss(["goose", "made-up"]);
    expect(state.dismissed).toEqual(["goose"]);
    expect((await agents.suggestions()).map((s) => s.id)).toEqual(["gemini"]);
    // Saying it twice changes nothing.
    await agents.dismiss(["goose"]);
    expect(state.dismissed).toEqual(["goose"]);
  });

  it("can still offer a dismissed agent when asked for everything, and add it", async () => {
    const { agents, state } = setup({ dismissed: ["goose"] });
    expect((await agents.suggestions(true)).map((s) => s.id)).toEqual(["gemini", "goose"]);
    expect(await agents.add(["goose"])).toEqual([]);
    expect(await agents.add(["goose"], true)).toEqual(["goose"]);
    expect(state.configured.map((a) => a.id)).toContain("goose");
  });

  it("saves the full path for an agent found only in an install folder", async () => {
    const { agents, state } = setup({ installed: [], offPath: ["goose"] });
    expect((await agents.suggestions()).map((s) => s.command)).toEqual([
      "/home/me/.local/bin/goose",
    ]);
    await agents.add(["goose"]);
    expect(state.configured.at(-1)).toEqual({
      id: "goose",
      command: "/home/me/.local/bin/goose",
      args: ["acp"],
    });
  });

  it("saves a name for an agent whose name its id cannot give", async () => {
    const { agents, state } = setup({ installed: ["vtcode"] });
    await agents.add(["vtcode"]);
    expect(state.configured.at(-1)).toEqual({
      id: "vtcode",
      name: "VT Code",
      command: "vtcode",
      args: ["acp"],
    });
  });
});
