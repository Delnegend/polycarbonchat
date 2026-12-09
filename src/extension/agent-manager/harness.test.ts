import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview } from "../../shared/protocol";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./index");

const line = (type: string, extra: object = {}) => JSON.stringify({ type, ...extra });
const EMPTY = [line("title", { title: "" }), line("session", { cwd: "/w" })].join("\n") + "\n";
const TALKED =
  EMPTY +
  line("message", { message: { role: "user", content: "Fix the history\nMore detail" } }) +
  "\n";

/**
 * An agent that calls itself `name` and already has two chats from earlier: one nobody wrote in, and one with a
 * conversation. Its chat files are laid out as Oh My Pi lays them out.
 */
function world(name: string) {
  const dir = mkdtempSync(join(tmpdir(), "polycarbonchat-harness-"));
  const store = join(dir, "store.json");
  const chats = [
    { id: "fake-1", state: { model: "fast", effort: "low" }, used: false },
    { id: "fake-2", state: { model: "fast", effort: "low" }, used: true },
  ];
  writeFileSync(store, JSON.stringify(chats));
  mkdirSync(join(dir, "agent", "sessions", "-projects-demo"), { recursive: true });
  for (const [id, content] of [
    ["fake-1", EMPTY],
    ["fake-2", TALKED],
  ] as const) {
    writeFileSync(
      join(dir, "agent", "sessions", "-projects-demo", `2026-12-05T20-00-00-000Z_${id}.jsonl`),
      content,
    );
  }
  testAgents.current = [
    {
      id: "agent",
      name: "Agent",
      command: "bun",
      args: [fixture],
      env: {
        FAKE_MODE: "persist",
        FAKE_STORE: store,
        FAKE_NAME: name,
        PI_CODING_AGENT_DIR: join(dir, "agent"),
      },
    },
  ];
  const manager = new AgentManager(createContext(), createLog().log);
  const messages: HostToWebview[] = [];
  manager.onMessage((m) => messages.push(m));
  const history = async () => {
    await manager.start("agent");
    await manager.listSessions("agent");
    const listed = messages.findLast((m) => m.type === "sessions");
    return listed?.type === "sessions" ? listed.sessions : [];
  };
  return { manager, history };
}

describe("history for an agent with special treatment", () => {
  it("shows a prompt label for unopened OMP history and leaves out empty chats", async () => {
    const { manager, history } = world("omp");
    expect(await history()).toMatchObject([
      { sessionId: "fake-2", live: false, promptTitle: "Fix the history" },
    ]);
    manager.dispose();
  });

  it("lists everything for any other agent", async () => {
    const { manager, history } = world("some-other-agent");
    // (The empty chat PolycarbonChat keeps ready is hidden for every agent.)
    const listed = await history();
    expect(listed.map((s) => s.sessionId).sort()).toEqual(["fake-1", "fake-2"]);
    expect(listed.find((s) => s.sessionId === "fake-2")?.promptTitle).toBeUndefined();
    manager.dispose();
  });
});
