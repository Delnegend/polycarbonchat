import { describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview } from "../../shared/protocol";
import { reduceAll } from "../../shared/session";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./index");

async function chat(env: Record<string, string> = {}) {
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
  const messages: HostToWebview[] = [];
  manager.onMessage((m) => messages.push(m));
  await manager.start("agent");
  const id = await manager.newSession("agent");
  await manager.prompt(id, "m1", "first question", []);
  return { manager, messages, lines, id };
}

describe("forking a chat", () => {
  it("makes a new chat, asks the agent to fork its own, and shows the same history", async () => {
    const { manager, messages, lines, id } = await chat();
    try {
      const forked = await manager.forkSession(id);
      expect(forked).not.toBe(id);
      // The agent's log can arrive a moment after its answer, so wait for it.
      await vi.waitFor(() =>
        expect(lines.some((l) => l.includes(`session-forked ${id} -> ${forked}`))).toBe(true),
      );

      const snapshot = messages.find(
        (m) => m.type === "session/snapshot" && m.meta.sessionId === forked,
      );
      expect(snapshot?.type === "session/snapshot" && snapshot.meta).toMatchObject({
        agentId: "agent",
        live: true,
      });
      const copied = reduceAll(
        forked,
        snapshot?.type === "session/snapshot" ? snapshot.events : [],
      );
      expect(copied.items.map((i) => [i.kind, i.kind === "user" ? i.text : ""])).toEqual([
        ["user", "first question"],
      ]);
      // The old chat is left as it was.
      expect(manager.snapshot(id)?.events.some((e) => e.type === "user_prompt")).toBe(true);
    } finally {
      manager.dispose();
    }
  });

  it("brings the new chat into view, after it exists", async () => {
    const { manager, messages, id } = await chat();
    try {
      const forked = await manager.forkSession(id);
      const order = messages
        .filter(
          (m) =>
            (m.type === "session/snapshot" && m.meta.sessionId === forked) ||
            (m.type === "session/focus" && m.sessionId === forked),
        )
        .map((m) => m.type);
      expect(order).toEqual(["session/snapshot", "session/focus"]);
    } finally {
      manager.dispose();
    }
  });

  it("gives the new chat the agent's starting settings, and keeps working in it", async () => {
    const { manager, id } = await chat();
    try {
      const forked = await manager.forkSession(id);
      const state = reduceAll(forked, manager.snapshot(forked)?.events ?? []);
      expect(state.configOptions.map((o) => o.id)).toContain("model");
      await manager.prompt(forked, "m2", "second question", []);
      const after = reduceAll(forked, manager.snapshot(forked)?.events ?? []);
      expect(after.items.filter((i) => i.kind === "user")).toHaveLength(2);
      // The chat it came from did not get the new message.
      expect(manager.snapshot(id)?.events.filter((e) => e.type === "user_prompt")).toHaveLength(1);
    } finally {
      manager.dispose();
    }
  });

  it("opens idle after a failed turn, without showing the source error", async () => {
    const { manager, id } = await chat({ FAKE_PROMPT: "error" });
    try {
      expect(manager.snapshot(id)?.events.some((event) => event.type === "error")).toBe(true);
      const forked = await manager.forkSession(id);
      const state = reduceAll(forked, manager.snapshot(forked)?.events ?? []);
      expect(state.running).toBe(false);
      expect(state.items.map((item) => item.kind)).toEqual(["user"]);
      await manager.prompt(forked, "m2", "second question", []);
      const after = reduceAll(forked, manager.snapshot(forked)?.events ?? []);
      expect(after.items.map((item) => item.kind)).toEqual(["user", "user", "error"]);
      expect(after.running).toBe(false);
    } finally {
      manager.dispose();
    }
  });

  it("says so when the agent cannot fork, and makes no new chat", async () => {
    const { manager, messages, id } = await chat({ FAKE_FORK: "off" });
    try {
      const before = messages.filter((m) => m.type === "session/snapshot").length;
      await expect(manager.forkSession(id)).rejects.toThrow("cannot fork a chat");
      expect(messages.filter((m) => m.type === "session/snapshot")).toHaveLength(before);
    } finally {
      manager.dispose();
    }
  });

  it("says so when the chat is no longer open", async () => {
    const { manager } = await chat();
    try {
      await expect(manager.forkSession("nothing")).rejects.toThrow("no longer open");
    } finally {
      manager.dispose();
    }
  });

  it("makes one copy when asked again while the first is being made, and answers both with it", async () => {
    const { manager, lines, id } = await chat();
    try {
      const [first, second, third] = await Promise.all([
        manager.forkSession(id),
        manager.forkSession(id),
        manager.forkSession(id),
      ]);
      expect(second).toBe(first);
      expect(third).toBe(first);
      await vi.waitFor(() => expect(lines.join("\n")).toContain("session-forked"));
      expect(lines.join("\n").match(/session-forked/g)).toHaveLength(1);
    } finally {
      manager.dispose();
    }
  });

  it("makes a new copy for a fork asked for after the first is done", async () => {
    const { manager, id } = await chat();
    try {
      const first = await manager.forkSession(id);
      const second = await manager.forkSession(id);
      expect(second).not.toBe(first);
    } finally {
      manager.dispose();
    }
  });

  it("gives each copy a title of its own, so they can be told apart in the history", async () => {
    const { manager, messages, id } = await chat();
    try {
      // The chat has a title, as a real agent gives one after the first message.
      const titled = manager.snapshot(id)!.events;
      titled.push({
        type: "update",
        update: { sessionUpdate: "session_info_update", title: "Fix the login" },
        at: 1,
      });
      const first = await manager.forkSession(id);
      const second = await manager.forkSession(id);
      const third = await manager.forkSession(first);
      const title = (sessionId: string) =>
        reduceAll(sessionId, manager.snapshot(sessionId)?.events ?? []).title;
      expect(title(first)).toBe("Fix the login (fork)");
      expect(title(second)).toBe("Fix the login (fork 2)");
      // A fork of a fork goes on from the count, and does not stack another ending.
      expect(title(third)).toBe("Fix the login (fork 3)");
      // The chat it came from keeps its own title.
      expect(title(id)).toBe("Fix the login");
      // And the history menu, which reads the title the host sent, says the same.
      const sent = messages.flatMap((m) => (m.type === "session/snapshot" ? [m.meta] : []));
      expect(sent.find((m) => m.sessionId === second)?.title).toBe("Fix the login (fork 2)");
    } finally {
      manager.dispose();
    }
  });

  it("can fork again after one fork failed", async () => {
    const { manager, id } = await chat();
    try {
      await expect(manager.forkSession("nothing")).rejects.toThrow("no longer open");
      await expect(manager.forkSession("nothing")).rejects.toThrow("no longer open");
      expect(await manager.forkSession(id)).toBeTruthy();
    } finally {
      manager.dispose();
    }
  });
});
