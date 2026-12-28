import { describe, expect, it, vi } from "vite-plus/test";

import type { SessionEvent } from "../../shared/protocol";
import { reduceAll } from "../../shared/session";
import { AgentManager } from "./index";
import { createTestManager, fakeAgentPath } from "./test-support";

vi.mock("vscode", async () => {
  // Vitest hoists this factory before static imports; the test helper must be loaded inside it.
  const { createVscodeMock } = await import("./test-support");
  return createVscodeMock();
});

/** The chat as the view would show it, from everything the manager has told it. */
function watch(manager: AgentManager) {
  const events: SessionEvent[] = [];
  manager.onMessage((m) => {
    if (m.type === "session/events") events.push(...m.events);
  });
  return () => reduceAll("chat", events);
}

describe("work the agent leaves running", () => {
  it("is listed, shows a turn of its own as working, and can be stopped", async () => {
    const { manager } = createTestManager(AgentManager, [
      { id: "agent", command: "bun", args: [fakeAgentPath], env: { FAKE_PROMPT: "background" } },
    ]);
    const state = watch(manager);
    try {
      const id = await manager.newSession("agent");
      await manager.prompt(id, "m1", "Run it in the background", []);
      await vi.waitFor(() => expect(state().running).toBe(true));
      expect(state().tasks).toEqual([{ id: "shell-1", name: "sleep 60", canStop: true }]);

      // Stop, on a turn the agent started itself, ends it as stopped.
      await manager.cancel(id);
      await vi.waitFor(() => expect(state().running).toBe(false));
      expect(state().items.at(-1)?.kind).toBe("interrupted");

      await manager.stopTask(id, "shell-1");
      await vi.waitFor(() => expect(state().tasks).toEqual([]));
    } finally {
      manager.dispose();
    }
  });

  it("is forgotten when the agent restarts", async () => {
    const { manager } = createTestManager(AgentManager, [
      { id: "agent", command: "bun", args: [fakeAgentPath], env: { FAKE_PROMPT: "background" } },
    ]);
    const state = watch(manager);
    try {
      const id = await manager.newSession("agent");
      await manager.prompt(id, "m1", "Run it in the background", []);
      await vi.waitFor(() => expect(state().running).toBe(true));
      await manager.restart("agent");
      expect(state()).toMatchObject({ running: false, tasks: [] });
    } finally {
      manager.dispose();
    }
  });
});
