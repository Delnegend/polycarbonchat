import { describe, expect, it, vi } from "vite-plus/test";

import { reduceAll } from "../../shared/session";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./index");

function manager(env: Record<string, string> = {}) {
  testAgents.current = [
    {
      id: "agent",
      name: "Agent",
      command: "bun",
      args: [fixture],
      env: { FAKE_MODE: "ok", ...env },
    },
  ];
  return new AgentManager(createContext(), createLog().log);
}

const commandsOf = (m: InstanceType<typeof AgentManager>, id: string) =>
  reduceAll(id, m.snapshot(id)?.events ?? []).commands.map((c) => c.name);

describe("slash commands the agent announces for a new chat", () => {
  it("are kept when the agent says them right behind the answer that creates the chat", async () => {
    const m = manager({ FAKE_COMMANDS: "after" });
    try {
      const id = await m.newSession("agent");
      await vi.waitFor(() => expect(commandsOf(m, id)).toEqual(["init", "review"]));
    } finally {
      m.dispose();
    }
  });

  it("are kept when the agent says them before the answer that creates the chat, when the chat is not known yet", async () => {
    const m = manager({ FAKE_COMMANDS: "before" });
    try {
      const id = await m.newSession("agent");
      await vi.waitFor(() => expect(commandsOf(m, id)).toEqual(["init", "review"]));
    } finally {
      m.dispose();
    }
  });

  it("are not made up when the agent announces none", async () => {
    const m = manager();
    try {
      const id = await m.newSession("agent");
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(commandsOf(m, id)).toEqual([]);
    } finally {
      m.dispose();
    }
  });
});
