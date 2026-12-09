import { mkdirSync, mkdtempSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vite-plus/test";

import { reduceAll } from "../../shared/session";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const { AgentManager } = await import("./index");

const entry = (id: string, content: unknown = `summary ${id}`) =>
  JSON.stringify({
    type: "system",
    subtype: "away_summary",
    content,
    uuid: id,
    timestamp: "2026-12-04T19:40:08.148Z",
    isSidechain: false,
  });

/** A Claude folder, and a chat that the fake agent can open under the id Claude Code would give it. */
async function setup(options: { claude?: boolean } = {}) {
  const claude = options.claude ?? true;
  const dir = mkdtempSync(join(tmpdir(), "polycarbonchat-recap-"));
  const store = join(mkdtempSync(join(tmpdir(), "polycarbonchat-store-")), "s.json");
  testAgents.current = [
    {
      id: "agent",
      name: "Agent",
      command: "bun",
      args: claude
        ? [new URL("../fixtures/fake-agent.ts", import.meta.url).pathname, "claude-agent-acp"]
        : [new URL("../fixtures/fake-agent.ts", import.meta.url).pathname],
      env: { FAKE_MODE: "persist", FAKE_STORE: store, FAKE_UUID: "on", CLAUDE_CONFIG_DIR: dir },
    },
  ];
  const { log, lines } = createLog();
  const manager = new AgentManager(createContext(), log);
  await manager.start("agent");
  const id = await manager.newSession("agent");
  const file = join(dir, "projects", "-some-folder", `${id}.jsonl`);
  mkdirSync(join(dir, "projects", "-some-folder"), { recursive: true });
  const write = (...rows: string[]) => writeFileSync(file, `${rows.join("\n")}\n`);
  const add = (...rows: string[]) => appendFileSync(file, `${rows.join("\n")}\n`);
  const recaps = () =>
    (manager.snapshot(id)?.events ?? []).flatMap((e) => (e.type === "recap" ? [e] : []));
  /** Closes the chat and opens it again, as coming back to it from the history. */
  const reopen = async () => {
    await manager.closeSession(id);
    await manager.openSession("agent", id);
  };
  return { manager, id, write, add, recaps, reopen, lines, dir };
}

describe("a recap of a chat that is opened", () => {
  it("is shown when the chat has one", async () => {
    const { manager, write, recaps, reopen } = await setup();
    try {
      write(JSON.stringify({ type: "user" }), entry("r1", "Goal: ship. Next: release."));
      await reopen();
      await vi.waitFor(() => expect(recaps()).toHaveLength(1));
      expect(recaps()[0]).toMatchObject({
        id: "r1",
        text: "Goal: ship. Next: release.",
        when: "2026-12-04T19:40:08.148Z",
      });
    } finally {
      manager.dispose();
    }
  });

  it("is the last one when the file has several", async () => {
    const { manager, write, recaps, reopen } = await setup();
    try {
      write(
        entry("r1"),
        JSON.stringify({ type: "user" }),
        entry("r2"),
        JSON.stringify({ type: "user" }),
      );
      await reopen();
      await vi.waitFor(() => expect(recaps()).toHaveLength(1));
      expect(recaps()[0]?.id).toBe("r2");
    } finally {
      manager.dispose();
    }
  });

  it("shows up in the chat as a recap after what the chat held", async () => {
    const { manager, id, write, reopen } = await setup();
    try {
      await manager.prompt(id, "m1", "hello", []);
      write(entry("r1", "Where it stands."));
      await reopen();
      await vi.waitFor(() =>
        expect(
          reduceAll(id, manager.snapshot(id)?.events ?? []).items.some((i) => i.kind === "recap"),
        ).toBe(true),
      );
      const items = reduceAll(id, manager.snapshot(id)?.events ?? []).items;
      expect(items.at(-1)).toMatchObject({ kind: "recap", text: "Where it stands." });
    } finally {
      manager.dispose();
    }
  });

  it("is nothing when the chat has none", async () => {
    const { manager, write, recaps, reopen } = await setup();
    try {
      write(JSON.stringify({ type: "user" }));
      await reopen();
      await new Promise((r) => setTimeout(r, 300));
      expect(recaps()).toEqual([]);
    } finally {
      manager.dispose();
    }
  });

  it("is nothing when the chat has no file at all", async () => {
    const { manager, recaps, reopen } = await setup();
    try {
      await reopen();
      await new Promise((r) => setTimeout(r, 300));
      expect(recaps()).toEqual([]);
    } finally {
      manager.dispose();
    }
  });

  it("is never looked for in an agent that keeps none, even if a file with that id is there", async () => {
    const { manager, write, recaps, reopen } = await setup({ claude: false });
    try {
      write(entry("r1"));
      await reopen();
      await new Promise((r) => setTimeout(r, 300));
      expect(recaps()).toEqual([]);
    } finally {
      manager.dispose();
    }
  });
});

describe("a recap that turns up while the chat is open", () => {
  it("is shown when the task ends", async () => {
    const { manager, id, write, recaps } = await setup();
    try {
      write(JSON.stringify({ type: "user" }));
      await manager.prompt(id, "m1", "hello", []);
      expect(recaps()).toEqual([]);
      write(entry("r1", "New recap."));
      await manager.prompt(id, "m2", "again", []);
      await vi.waitFor(() => expect(recaps()).toHaveLength(1));
      expect(recaps()[0]?.text).toBe("New recap.");
    } finally {
      manager.dispose();
    }
  });

  it("is shown once however often it is looked for", async () => {
    const { manager, id, write, recaps, reopen } = await setup();
    try {
      write(entry("r1"));
      await reopen();
      await vi.waitFor(() => expect(recaps()).toHaveLength(1));
      await manager.prompt(id, "m1", "one", []);
      await manager.prompt(id, "m2", "two", []);
      await new Promise((r) => setTimeout(r, 300));
      expect(recaps()).toHaveLength(1);
    } finally {
      manager.dispose();
    }
  });

  it("is shown again when it is a different recap, and not when it is the same", async () => {
    const { manager, id, write, add, recaps } = await setup();
    try {
      write(entry("r1"));
      await manager.prompt(id, "m1", "one", []);
      await vi.waitFor(() => expect(recaps().map((r) => r.id)).toEqual(["r1"]));
      add(entry("r2"));
      await manager.prompt(id, "m2", "two", []);
      await vi.waitFor(() => expect(recaps().map((r) => r.id)).toEqual(["r1", "r2"]));
    } finally {
      manager.dispose();
    }
  });

  it("does not make a second row when the chat shows a recap that it was told twice", async () => {
    const { manager, id, write, reopen } = await setup();
    try {
      write(entry("r1"));
      await reopen();
      await vi.waitFor(() =>
        expect(manager.snapshot(id)?.events.some((e) => e.type === "recap")).toBe(true),
      );
      // The chat is told by the same recap again (an event log of a chat that was forked, say).
      const events = manager.snapshot(id)!.events;
      const doubled = [...events, ...events.filter((e) => e.type === "recap")];
      expect(reduceAll(id, doubled).items.filter((i) => i.kind === "recap")).toHaveLength(1);
    } finally {
      manager.dispose();
    }
  });
});

describe("recaps in a shape that is not known", () => {
  it("are not shown, and the log says so once", async () => {
    const { manager, id, write, recaps, reopen, lines } = await setup();
    try {
      write(entry("r1", { now: "an object" }));
      await reopen();
      await manager.prompt(id, "m1", "one", []);
      await manager.prompt(id, "m2", "two", []);
      await vi.waitFor(() =>
        expect(lines.join("\n")).toContain("shape this extension does not know"),
      );
      // Each of the three looks (the chat opening, and two tasks ending) has had time to finish.
      await new Promise((r) => setTimeout(r, 400));
      expect(recaps()).toEqual([]);
      expect(lines.join("\n").match(/shape this extension does not know/g)).toHaveLength(1);
    } finally {
      manager.dispose();
    }
  });

  it("do not stop the chat from working", async () => {
    const { manager, id, write } = await setup();
    try {
      write("not json at all away_summary", "\u0000\u0001 garbage");
      await expect(manager.prompt(id, "m1", "still works", [])).resolves.toBeUndefined();
      expect(manager.snapshot(id)?.events.some((e) => e.type === "turn_end")).toBe(true);
    } finally {
      manager.dispose();
    }
  });
});
