import { describe, expect, it, vi } from "vite-plus/test";

import type { AgentConfig } from "../../shared/protocol";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const agents: AgentConfig[] = [
  { id: "signed-in", name: "Signed in", command: "bun", args: [fixture], env: { FAKE_MODE: "ok" } },
  {
    id: "signed-out",
    name: "Signed out",
    command: "bun",
    args: [fixture],
    env: { FAKE_MODE: "auth" },
  },
  { id: "missing", name: "Missing", command: "polycarbonchat-test-no-such-program" },
];
testAgents.current = agents;

const { AgentManager } = await import("./index");

describe("agent status after starting", () => {
  it("is ready when the agent will open a session, and the first chat reuses that session", async () => {
    const { log, lines } = createLog();
    const manager = new AgentManager(createContext(), log);
    await manager.start("signed-in");
    expect(manager.agentStates().find((a) => a.id === "signed-in")?.status).toBe("ready");
    const created = () => lines.filter((l) => l.includes("session-created")).length;
    // The agent's own output arrives a moment after the call that caused it, longer on a busy machine.
    await vi.waitFor(() => expect(created()).toBe(1));

    const first = await manager.newSession("signed-in");
    expect(created()).toBe(1); // no second session was opened

    // Asking again while that chat is still empty gives the same chat: there is no use for a second empty one.
    expect(await manager.newSession("signed-in")).toBe(first);
    expect(created()).toBe(1);

    // Once it has been used, a new chat is a new session.
    await manager.prompt(first, "m1", "hello", []);
    expect(await manager.newSession("signed-in")).not.toBe(first);
    await vi.waitFor(() => expect(created()).toBe(2));
    manager.dispose();
  });

  it("discards an untouched chat, but never one that has been used", async () => {
    const { log, lines } = createLog();
    const manager = new AgentManager(createContext(), log);
    const unused = await manager.newSession("signed-in");
    await manager.discardIfEmpty(unused);
    expect(manager.snapshot(unused)).toBeNull();
    // The agent says so on its own output, which arrives a moment later.
    await vi.waitFor(() => expect(lines.some((l) => l.includes("session-deleted"))).toBe(true));

    const used = await manager.newSession("signed-in");
    await manager.prompt(used, "m1", "hello", []);
    await manager.discardIfEmpty(used);
    expect(manager.snapshot(used)).not.toBeNull();
    manager.dispose();
  });

  it("tidies up unused chats on shutdown, but keeps ones that were used", async () => {
    const { log, lines } = createLog();
    const manager = new AgentManager(createContext(), log);
    await manager.start("signed-in"); // leaves the sign-in check session waiting for a first chat
    const deleted = () => lines.filter((l) => l.includes("session-deleted")).length;

    const used = await manager.newSession("signed-in"); // takes over that session
    await manager.prompt(used, "m1", "hello", []);
    await manager.newSession("signed-in"); // a fresh one, still untouched

    await manager.shutdown();
    // Only the untouched one. (The agent says so on its own output, which arrives a moment later.)
    await vi.waitFor(() => expect(deleted()).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(deleted()).toBe(1);
    expect(manager.snapshot(used)).not.toBeNull();
    manager.dispose();
  });

  it("asks for sign-in when the agent refuses to open a session", async () => {
    const manager = new AgentManager(createContext(), createLog().log);
    await manager.start("signed-out");
    const state = manager.agentStates().find((a) => a.id === "signed-out");
    expect(state?.status).toBe("auth_required");
    expect(state?.authMethods?.[0]?.name).toBe("Sign in");
    manager.dispose();
  });

  it("says the program is missing when it cannot be found", async () => {
    const manager = new AgentManager(createContext(), createLog().log);
    await expect(manager.start("missing")).rejects.toThrow(/Could not find/);
    const state = manager.agentStates().find((a) => a.id === "missing");
    expect(state?.status).toBe("error");
    expect(state?.error).toContain("polycarbonchat-test-no-such-program");
    manager.dispose();
  });

  it("does not raise an error when history is requested from a signed-out agent", async () => {
    const manager = new AgentManager(createContext(), createLog().log);
    await manager.start("signed-out");
    await expect(manager.listSessions("signed-out")).resolves.toBeUndefined();
    manager.dispose();
  });
});

describe("agents in the settings", () => {
  it("get their name and icon worked out when the settings leave them out", async () => {
    const original = testAgents.current;
    testAgents.current = [
      { id: "claude", command: "polycarbonchat-test-no-such-program" },
      { id: "my-agent", command: "polycarbonchat-test-no-such-program" },
      { id: "work", name: "Work bot", icon: null, command: "polycarbonchat-test-no-such-program" },
    ];
    try {
      const manager = new AgentManager(createContext(), createLog().log);
      const states = manager.agentStates().map(({ id, name, icon }) => ({ id, name, icon }));
      expect(states).toEqual([
        { id: "claude", name: "Claude Code", icon: "claude" },
        { id: "my-agent", name: "My Agent", icon: null },
        { id: "work", name: "Work bot", icon: null },
      ]);
      manager.dispose();
    } finally {
      testAgents.current = original;
    }
  });
});
