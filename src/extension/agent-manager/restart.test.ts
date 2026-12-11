import { describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview } from "../../shared/protocol";
import { changeSettings, createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./index");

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
  it("shows a changed display name immediately and applies launch changes on restart", async () => {
    const { m } = manager({ FAKE_NAME: "before" });
    try {
      const running = await m.start("agent");
      testAgents.current = [
        {
          id: "agent",
          name: "New name",
          command: "bun",
          args: [fixture],
          env: { FAKE_NAME: "after" },
        },
      ];
      changeSettings("polycarbonchat.agents");
      expect(m.agentStates()[0]).toMatchObject({ name: "New name", info: { name: "before" } });
      expect(await m.start("agent")).toBe(running);
      await m.restart("agent");
      expect(m.agentStates()[0]).toMatchObject({ name: "New name", info: { name: "after" } });
    } finally {
      m.dispose();
    }
  });

  it("uses the saved launch settings when restarted during startup", async () => {
    const { m } = manager({ FAKE_NAME: "before" });
    try {
      const starting = expect(m.start("agent")).rejects.toThrow("restarted during startup");
      testAgents.current = [
        { id: "agent", command: "bun", args: [fixture], env: { FAKE_NAME: "after" } },
      ];
      changeSettings("polycarbonchat.agents");
      await m.restart("agent");
      await starting;
      expect(m.agentStates()[0]).toMatchObject({ status: "ready", info: { name: "after" } });
    } finally {
      m.dispose();
    }
  });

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
      const chat = await m.newSession("agent");
      for (let i = 0; i < 3; i++) await m.restart("agent");
      await sleep(600);
      expect(errors(messages)).toEqual([]);
      expect(status()).toBe("ready");
      // An unused chat from the stopped process must not take prompts before the new process opens it.
      expect(m.snapshot(chat)).toBeNull();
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
