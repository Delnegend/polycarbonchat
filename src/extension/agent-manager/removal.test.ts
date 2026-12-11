import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, vi } from "vite-plus/test";

import type { HostToWebview } from "../../shared/protocol";
import { changeSettings, createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./index");

it("stops a removed agent, closes its waiting chat, and leaves the agent's history intact", async () => {
  const root = await mkdtemp(join(tmpdir(), "polycarbonchat-removal-"));
  const entry = {
    id: "agent",
    command: "bun",
    args: [fixture],
    env: {
      FAKE_MODE: "persist",
      FAKE_STORE: join(root, "history.json"),
      FAKE_PROMPT: "ask",
      FAKE_DELETE: "on",
    },
  };
  const other = { id: "other", command: "bun", args: [fixture] };
  testAgents.current = [entry, other];
  const manager = new AgentManager(createContext(), createLog().log);
  const posted: HostToWebview[] = [];
  manager.onMessage((message) => posted.push(message));
  try {
    const chat = await manager.newSession("agent");
    const turn = manager.prompt(chat, "prompt", "hello", []);
    await vi.waitFor(() =>
      expect(
        manager.snapshot(chat)?.events.some((event) => event.type === "permission_request"),
      ).toBe(true),
    );
    await manager.listSessions("agent");
    expect(posted.findLast((message) => message.type === "sessions")?.sessions).toEqual([
      expect.objectContaining({ sessionId: chat, live: true }),
    ]);

    testAgents.current = [other, entry];
    changeSettings("polycarbonchat.agents");
    expect(manager.agentStates().map((agent) => agent.id)).toEqual(["other", "agent"]);
    expect(manager.defaultAgentId()).toBe("other");
    expect(posted.at(-1)).toMatchObject({
      type: "agents",
      defaultAgentId: "other",
      selectDefault: true,
    });
    expect(manager.snapshot(chat)?.meta.agentId).toBe("agent");

    testAgents.current = [other];
    changeSettings("polycarbonchat.agents");
    await turn;
    expect(manager.snapshot(chat)).toBeNull();
    expect(posted).toContainEqual({ type: "session/removed", sessionId: chat });
    expect(posted).toContainEqual({ type: "sessions", agentId: "agent", sessions: [] });
    expect(manager.agentStates().map((agent) => agent.id)).toEqual(["other"]);

    testAgents.current = [entry, other];
    changeSettings("polycarbonchat.agents");
    await manager.start("agent");
    await manager.listSessions("agent");
    expect(posted.findLast((message) => message.type === "sessions")?.sessions).toEqual([
      expect.objectContaining({ sessionId: chat, live: false }),
    ]);
  } finally {
    manager.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

it("does not publish a late start or a chat after the agent is removed", async () => {
  testAgents.current = [
    {
      id: "agent",
      command: "bun",
      args: ["-e", 'console.error("initializing"); process.stdin.resume()'],
    },
  ];
  const { log, lines } = createLog();
  const manager = new AgentManager(createContext(), log);
  const posted: HostToWebview[] = [];
  manager.onMessage((message) => posted.push(message));
  try {
    const opening = expect(manager.newSession("agent")).rejects.toThrow("no longer configured");
    await vi.waitFor(() => expect(lines).toContain("[agent] initializing"));
    testAgents.current = [];
    changeSettings("polycarbonchat.agents");
    await opening;
    expect(manager.getInit()).toMatchObject({ agents: [], sessions: [] });
    expect(posted.at(-1)).toEqual({ type: "agents", agents: [], defaultAgentId: null });
  } finally {
    manager.dispose();
  }
});
