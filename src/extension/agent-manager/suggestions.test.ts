import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { activeNextPrompt, reduceAll } from "../../shared/session";
import { AgentManager } from "./index";
import { createTestManager, fakeAgent, testSettings } from "./test-support";

// Vitest hoists this factory above the imports, so load the mock inside it.
vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

/** A chat with an agent that, after each turn, says what it expects the user to send next (see the fake agent). */
async function chat(env: Record<string, string> = { FAKE_SUGGEST: "on" }) {
  const { manager, lines } = createTestManager(AgentManager, [fakeAgent(env)]);
  await manager.start("agent");
  const id = await manager.newSession("agent");
  const events = () => manager.snapshot(id)?.events ?? [];
  const state = () => reduceAll(id, events());
  return { manager, id, lines, events, state };
}

afterEach(() => delete testSettings.promptSuggestions);

describe("the agent's guess at what the user will say next", () => {
  it("is asked for by default: the agent is told the chat can offer one", async () => {
    const { manager, lines } = await chat();
    try {
      await vi.waitFor(() => expect(lines.join("")).toContain("client-suggestions={}"));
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
    const { manager, id, events, state } = await chat();
    try {
      await manager.prompt(id, "m1", "hello", []);
      await vi.waitFor(() => expect(state().nextPrompt).toBe("Run the tests"));
      await manager.prompt(id, "m2", "Run the tests", []);

      // The agent can offer another suggestion in the second turn, so stop at the user's prompt.
      const history = events();
      const secondPrompt = history.findIndex(
        (e) => e.type === "user_prompt" && e.messageId === "m2",
      );
      expect(secondPrompt).toBeGreaterThan(0);
      expect(reduceAll(id, history.slice(0, secondPrompt)).nextPrompt).toBe("Run the tests");
      expect(reduceAll(id, history.slice(0, secondPrompt + 1)).nextPrompt).toBeNull();
    } finally {
      manager.dispose();
    }
  });

  it.each([
    { reason: "the setting is off", disabled: true },
    { reason: "the agent makes none", disabled: false },
  ])("does not come when $reason", async ({ disabled }) => {
    if (disabled) testSettings.promptSuggestions = false;
    const { manager, id, lines, state } = await chat(disabled ? { FAKE_SUGGEST: "on" } : {});
    try {
      const offer = disabled ? "null" : "{}";
      await vi.waitFor(() => expect(lines.join("")).toContain(`client-suggestions=${offer}`));
      await manager.prompt(id, "m1", "hello", []);
      expect(state().nextPrompt).toBeNull();
    } finally {
      manager.dispose();
    }
  });
});
