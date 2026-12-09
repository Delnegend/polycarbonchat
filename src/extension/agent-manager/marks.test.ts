import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vite-plus/test";

import { markKey } from "../../shared/marks";
import type { HostToWebview } from "../../shared/protocol";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const { AgentManager } = await import("./index");

function manager(context = createContext()) {
  testAgents.current = [];
  const m = new AgentManager(context, createLog().log);
  const messages: HostToWebview[] = [];
  m.onMessage((message) => messages.push(message));
  const marksSent = () => messages.filter((x) => x.type === "marks");
  return { m, messages, marksSent, context };
}

describe("the names and pins of chats", () => {
  it("starts with none", () => {
    const { m } = manager();
    expect(m.getInit().marks).toEqual({ pinned: [], names: {} });
    m.dispose();
  });

  it("pins a chat, tells every chat view, and shows it in what a new view is told", () => {
    const { m, marksSent } = manager();
    m.pinChat("claude", "s1", true);
    const key = markKey("claude", "s1");
    expect(marksSent().at(-1)).toEqual({ type: "marks", marks: { pinned: [key], names: {} } });
    expect(m.getInit().marks.pinned).toEqual([key]);
    m.dispose();
  });

  it("unpins", () => {
    const { m } = manager();
    m.pinChat("claude", "s1", true);
    m.pinChat("claude", "s1", false);
    expect(m.getInit().marks.pinned).toEqual([]);
    m.dispose();
  });

  it("names a chat, tidying the name, and takes the name away when it is empty", () => {
    const { m } = manager();
    m.renameChat("claude", "s1", "  Fix   the login \n");
    const key = markKey("claude", "s1");
    expect(m.getInit().marks.names).toEqual({ [key]: "Fix the login" });
    m.renameChat("claude", "s1", "   ");
    expect(m.getInit().marks.names).toEqual({});
    m.renameChat("claude", "s1", "Again");
    m.renameChat("claude", "s1", null);
    expect(m.getInit().marks.names).toEqual({});
    m.dispose();
  });

  it("keeps two agents' chats with the same id apart", () => {
    const { m } = manager();
    m.pinChat("one", "same", true);
    expect(m.getInit().marks.pinned).toEqual([markKey("one", "same")]);
    expect(m.getInit().marks.pinned).not.toContain(markKey("two", "same"));
    m.dispose();
  });

  it("is remembered by the next window", () => {
    const first = manager();
    first.m.pinChat("claude", "s1", true);
    first.m.renameChat("claude", "s1", "Kept");
    const second = manager(first.context);
    expect(second.m.getInit().marks).toEqual({
      pinned: [markKey("claude", "s1")],
      names: { [markKey("claude", "s1")]: "Kept" },
    });
    first.m.dispose();
    second.m.dispose();
  });

  it("survives a corrupt saved value instead of failing to start", () => {
    const context = createContext();
    void (
      context as { globalState: { update(k: string, v: unknown): Promise<void> } }
    ).globalState.update("chatMarks", { pinned: 7, names: "no" });
    const { m } = manager(context);
    expect(m.getInit().marks).toEqual({ pinned: [], names: {} });
    m.dispose();
  });

  it("deletes unopened history and forgets only the owning agent's name and pin", async () => {
    const dir = mkdtempSync(join(tmpdir(), "polycarbonchat-delete-"));
    const store = join(dir, "store.json");
    const sessionId = "older-chat";
    writeFileSync(
      store,
      JSON.stringify([{ id: sessionId, state: { model: "fast", effort: "low" }, used: true }]),
    );
    const messages: HostToWebview[] = [];
    testAgents.current = [
      {
        id: "opencode",
        command: "bun",
        args: [new URL("../fixtures/fake-agent.ts", import.meta.url).pathname],
        env: { FAKE_MODE: "persist", FAKE_STORE: store, FAKE_DELETE: "on" },
      },
    ];
    const m = new AgentManager(createContext(), createLog().log);
    m.onMessage((message) => messages.push(message));
    try {
      await m.start("opencode");
      await m.listSessions("opencode");
      const history = () => messages.findLast((x) => x.type === "sessions")?.sessions;
      expect(history()?.map((s) => s.sessionId)).toContain(sessionId);
      expect(m.snapshot(sessionId)).toBeNull();
      m.pinChat("opencode", sessionId, true);
      m.renameChat("opencode", sessionId, "Gone soon");
      m.pinChat("claude", sessionId, true);
      await expect(m.deleteSession("claude", sessionId)).rejects.toThrow(
        "not in the agent's history",
      );
      await m.deleteSession("opencode", sessionId);
      expect(history()?.map((s) => s.sessionId)).not.toContain(sessionId);
      await m.listSessions("opencode");
      expect(history()?.map((s) => s.sessionId)).not.toContain(sessionId);
      expect(m.getInit().marks).toEqual({ pinned: [markKey("claude", sessionId)], names: {} });
    } finally {
      m.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
