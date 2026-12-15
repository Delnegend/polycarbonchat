import { describe, expect, it, vi } from "vite-plus/test";

import { reduceAll } from "../../shared/session";
import { AgentManager } from "./index";
import { createTestManager, fakeAgent } from "./test-support";

// Vitest hoists this factory above the imports, so load the mock inside it.
vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const commandsOf = (m: AgentManager, id: string) =>
  reduceAll(id, m.snapshot(id)?.events ?? []).commands.map((c) => c.name);

describe("slash commands the agent announces for a new chat", () => {
  it.each(["before", "after"])(
    "are kept when announced %s the answer that creates the chat",
    async (order) => {
      const { manager } = createTestManager(AgentManager, [fakeAgent({ FAKE_COMMANDS: order })]);
      try {
        const id = await manager.newSession("agent");
        await vi.waitFor(() => expect(commandsOf(manager, id)).toEqual(["init", "review"]));
      } finally {
        manager.dispose();
      }
    },
  );

  it("are not made up when the agent announces none", async () => {
    const { manager } = createTestManager(AgentManager, [fakeAgent()]);
    try {
      const id = await manager.newSession("agent");
      expect(commandsOf(manager, id)).toEqual([]);
      // A completed turn gives updates sent around session creation time to arrive.
      await manager.prompt(id, "m1", "hello", []);
      expect(commandsOf(manager, id)).toEqual([]);
    } finally {
      manager.dispose();
    }
  });
});
