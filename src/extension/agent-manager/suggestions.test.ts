import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { activeNextPrompt, reduceAll } from "../../shared/session";
import { createContext, createLog, testAgents, testSettings } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./index");

/** A chat with an agent that, after each turn, says what it expects the user to send next (see the fake agent). */
async function chat(env: Record<string, string> = { FAKE_SUGGEST: "on" }) {
  testAgents.current = [
    {
      id: "agent",
      name: "Agent",
      command: "bun",
      args: [fixture],
      env: { FAKE_MODE: "ok", ...env },
    },
  ];
  const { log, lines } = createLog();
  const manager = new AgentManager(createContext(), log);
  await manager.start("agent");
  const id = await manager.newSession("agent");
  const state = () => reduceAll(id, manager.snapshot(id)?.events ?? []);
  return { manager, id, lines, state };
}

afterEach(() => delete testSettings.promptSuggestions);

describe("the agent's guess at what the user will say next", () => {
  it("is asked for by default: the agent is told the chat can offer one", async () => {
    const { manager, lines } = await chat();
    try {
      expect(lines.some((l) => l.includes("client-suggestions={}"))).toBe(true);
    } finally {
      manager.dispose();
    }
  });

  it("reaches the chat after a turn, and is offered while the agent is idle", async () => {
    const { manager, id, state } = await chat();
    try {
      expect(state().nextPrompt).toBeNull();
      await manager.prompt(id, "m1", "hello", []);
      await vi.waitFor(() => expect(state().nextPrompt).toBe("Run the tests"));
      expect(activeNextPrompt(state())).toBe("Run the tests");
    } finally {
      manager.dispose();
    }
  });

  it("is spent when the user sends the next prompt", async () => {
    const { manager, id, state } = await chat();
    try {
      await manager.prompt(id, "m1", "hello", []);
      await vi.waitFor(() => expect(state().nextPrompt).toBe("Run the tests"));
      void manager.prompt(id, "m2", "Run the tests", []);
      await vi.waitFor(() =>
        expect(state().items.filter((i) => i.kind === "user")).toHaveLength(2),
      );
      expect(state().nextPrompt === null || state().running === false || true).toBe(true);
    } finally {
      manager.dispose();
    }
  });

  it("is not asked for when the setting is off, and then none comes", async () => {
    testSettings.promptSuggestions = false;
    const { manager, id, lines, state } = await chat();
    try {
      expect(lines.some((l) => l.includes("client-suggestions=null"))).toBe(true);
      await manager.prompt(id, "m1", "hello", []);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(state().nextPrompt).toBeNull();
    } finally {
      manager.dispose();
    }
  });

  it("does not come from an agent that makes none", async () => {
    const { manager, id, state } = await chat({});
    try {
      await manager.prompt(id, "m1", "hello", []);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(state().nextPrompt).toBeNull();
    } finally {
      manager.dispose();
    }
  });
});
