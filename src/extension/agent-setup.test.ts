import { describe, expect, it } from "vite-plus/test";

import { agentConfigEntry, editableAgent } from "../shared/agent-settings";
import { AgentSetup } from "./agent-setup";

function setup(
  options: {
    installed?: string[];
    offPath?: string[];
    configured?: unknown[];
    dismissed?: string[];
  } = {},
) {
  const state: { configured: unknown[]; dismissed: string[]; writes: number } = {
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

  it("saves only ids for the built-in adapters", async () => {
    const { agents, state } = setup({ installed: ["claude", "codex"] });
    expect(await agents.add(["claude", "codex"])).toEqual(["claude", "codex"]);
    expect(state.configured.slice(-2)).toEqual([{ id: "claude" }, { id: "codex" }]);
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
    expect(state.configured.map((entry) => agentConfigEntry(entry)?.id)).toContain("goose");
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

  it("keeps both an in-flight edit and a concurrent discovery add", async () => {
    const work = { id: "work", command: "work", env: { TOKEN: "existing" } };
    const { agents, state } = setup({ configured: [work], installed: ["codev"] });
    let approve!: (approved: boolean) => void;
    const approval = new Promise<boolean>((resolve) => (approve = resolve));
    let ask!: () => void;
    const asked = new Promise<void>((resolve) => (ask = resolve));
    const edit = agents.edit(
      {
        kind: "save",
        original: editableAgent(work),
        config: { id: "work", name: "Work", command: "work", args: ["--acp"] },
        removeEnv: [],
      },
      () => {
        ask();
        return approval;
      },
    );
    await asked;
    const add = agents.add(["codev"]);
    approve(true);
    expect(await edit).toBe(true);
    expect(await add).toEqual(["codev"]);
    expect(state.configured).toEqual([
      { ...work, name: "Work", args: ["--acp"] },
      { id: "codev", name: "CoDev Code", command: "codev", args: ["acp"] },
    ]);
  });

  it("does not overwrite a settings file change made during approval", async () => {
    const { agents, state } = setup();
    const changed = [...state.configured, { id: "work", command: "work" }];
    await expect(
      agents.edit({ kind: "remove", id: "opencode" }, async () => {
        state.configured = changed;
        return true;
      }),
    ).rejects.toThrow("settings changed");
    expect(state.configured).toEqual(changed);
    expect(state.writes).toBe(0);
    expect(await agents.add(["goose"])).toEqual(["goose"]);
  });
});
