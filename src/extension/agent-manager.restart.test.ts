import { describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview } from "../shared/protocol";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("./fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./agent-manager");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every error written into a chat, from the messages the manager sent. */
function errors(messages: HostToWebview[]): string[] {
  return messages.flatMap((m) =>
    m.type === "session/events"
      ? m.events.flatMap((e) => (e.type === "error" ? [e.message] : []))
      : [],
  );
}

function manager(env: Record<string, string> = {}) {
  testAgents.current = [{ id: "agent", name: "Agent", command: "bun", args: [fixture], env }];
  const m = new AgentManager(createContext(), createLog().log);
  const messages: HostToWebview[] = [];
  m.onMessage((message) => messages.push(message));
  return { m, messages, status: () => m.agentStates()[0]?.status };
}

describe("restarting an agent", () => {
  it("is not an error: the process it stops on purpose is not reported as having crashed", async () => {
    const { m, messages, status } = manager();
    try {
      await m.newSession("agent");
      await m.restart("agent");
      expect(status()).toBe("ready");
      // The old process ends a moment after it is told to stop, which is after the new one has started.
      await sleep(600);
      expect(errors(messages)).toEqual([]);
      expect(status()).toBe("ready");
    } finally {
      m.dispose();
    }
  });

  it("keeps working after several restarts in a row, and the chats are not told anything went wrong", async () => {
    const { m, messages, status } = manager();
    try {
      await m.newSession("agent");
      for (let i = 0; i < 3; i++) await m.restart("agent");
      await sleep(600);
      expect(errors(messages)).toEqual([]);
      expect(status()).toBe("ready");
      // The new process is the one in use: it can open a chat (an unused one is reused, not made again).
      expect(await m.newSession("agent")).toBeTruthy();
      expect(status()).toBe("ready");
    } finally {
      m.dispose();
    }
  });

  it("still reports an agent that really does die by itself", async () => {
    const { m, messages, status } = manager({ FAKE_PROMPT: "die" });
    try {
      const chat = await m.newSession("agent");
      await m.prompt(chat, "m1", "hello", []).catch(() => undefined);
      await sleep(600);
      expect(errors(messages).some((e) => e.startsWith("The agent process ended"))).toBe(true);
      expect(status()).toBe("error");
    } finally {
      m.dispose();
    }
  });
});
