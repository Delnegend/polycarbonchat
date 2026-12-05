import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview } from "../shared/protocol";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("./fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./agent-manager");

type Saved = { id: string; state: { model: string; effort: string }; used: boolean };

/**
 * An agent like Oh My Pi: it writes a chat to its history the moment one is created, can reopen and close chats,
 * but cannot delete them. A chat that is created and not used is therefore in its history for good, which is
 * where the "New chat" entries in Cairn's history came from.
 */
function world(mode: "persist" | "persist-delete" | "ok" = "persist") {
  const store = join(mkdtempSync(join(tmpdir(), "cairn-blank-")), "store.json");
  testAgents.current = [
    {
      id: "omp",
      name: "Oh My Pi",
      command: "bun",
      args: [fixture],
      env: { FAKE_MODE: mode, FAKE_STORE: store },
    },
  ];
  // VS Code keeps this between windows, so it is shared by every manager made here, like a restart.
  const context = createContext();
  const chats = (): Saved[] => {
    try {
      return JSON.parse(readFileSync(store, "utf8")) as Saved[];
    } catch {
      return [];
    }
  };
  const open = () => {
    const { log, lines } = createLog();
    const manager = new AgentManager(context, log);
    const messages: HostToWebview[] = [];
    manager.onMessage((m) => messages.push(m));
    return { manager, lines, messages };
  };
  return { chats, open };
}

describe("an agent that cannot delete chats", () => {
  it("is left with one empty chat, however many times a new chat is started and dropped", async () => {
    const { chats, open } = world();
    const { manager } = open();
    await manager.start("omp");
    const ids = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const id = await manager.newSession("omp");
      ids.add(id);
      await manager.discardIfEmpty(id);
    }
    expect(chats()).toHaveLength(1);
    // It is the same chat each time, taken up again.
    expect(ids.size).toBe(1);
    manager.dispose();
  });

  it("takes up the same empty chat after a restart instead of opening another", async () => {
    const { chats, open } = world();
    const first = open();
    await first.manager.start("omp");
    const id = await first.manager.newSession("omp");
    first.manager.dispose();

    for (let restart = 0; restart < 3; restart++) {
      const next = open();
      await next.manager.start("omp");
      expect(await next.manager.newSession("omp")).toBe(id);
      next.manager.dispose();
    }
    expect(chats()).toHaveLength(1);
  });

  it("does not open another chat just to look up the models on every start", async () => {
    const { chats, open } = world();
    // The first run has to try each model, which takes a chat of its own, once.
    const first = open();
    await first.manager.start("omp");
    await first.manager.discoverEfforts("omp");
    first.manager.dispose();
    const afterFirst = chats().length;
    expect(afterFirst).toBeLessThanOrEqual(2);

    // After that, every start only reads the cached answer.
    for (let restart = 0; restart < 4; restart++) {
      const next = open();
      await next.manager.start("omp");
      await next.manager.discoverEfforts("omp");
      next.manager.dispose();
    }
    expect(chats()).toHaveLength(afterFirst);
  });

  it("makes a new empty chat only once the last one has been used", async () => {
    const { chats, open } = world();
    const { manager } = open();
    await manager.start("omp");
    const first = await manager.newSession("omp");
    await manager.prompt(first, "m1", "hello", []);
    const second = await manager.newSession("omp");
    expect(second).not.toBe(first);
    expect(chats()).toHaveLength(2);
    // Used chats are never taken up as empty ones again.
    await manager.discardIfEmpty(second);
    expect(await manager.newSession("omp")).toBe(second);
    manager.dispose();
  });

  it("does not list the empty chat in the history, but lists chats that were used", async () => {
    const { open } = world();
    const { manager, messages } = open();
    await manager.start("omp");
    const used = await manager.newSession("omp");
    await manager.prompt(used, "m1", "hello", []);
    await manager.newSession("omp");

    await manager.listSessions("omp");
    const listed = messages.findLast((m) => m.type === "sessions");
    expect(listed?.type === "sessions" && listed.sessions.map((s) => s.sessionId)).toEqual([used]);
    manager.dispose();
  });

  it("leaves the empty chat as it found it after reading each model's options", async () => {
    const { chats, open } = world();
    const { manager } = open();
    await manager.start("omp");
    await manager.discoverEfforts("omp");
    const id = await manager.newSession("omp");
    // The agent's default model, not the last one that was tried.
    expect(chats().find((c) => c.id === id)?.state.model).toBe("fast");
    manager.dispose();
  });

  it("starts a new empty chat if the kept one has disappeared", async () => {
    const { chats, open } = world();
    const first = open();
    await first.manager.start("omp");
    const id = await first.manager.newSession("omp");
    first.manager.dispose();
    // The agent's history is wiped, as if the user cleared it.
    const { writeFileSync } = await import("node:fs");
    const store = (testAgents.current[0]!.env as Record<string, string>).FAKE_STORE!;
    writeFileSync(store, "[]");

    const next = open();
    await next.manager.start("omp");
    const again = await next.manager.newSession("omp");
    expect(chats()).toHaveLength(1);
    expect(again).toBeTypeOf("string");
    expect(id).toBeTypeOf("string");
    next.manager.dispose();
  });
});

describe("an agent that can delete chats", () => {
  it("deletes the empty chat a window left open when it died, if it cannot be reopened", async () => {
    const { chats, open } = world("persist-delete");
    // The first window opens an empty chat and dies without tidying up.
    const first = open();
    await first.manager.start("omp");
    await first.manager.newSession("omp");
    first.manager.dispose();
    expect(chats()).toHaveLength(1);

    // The next one cannot reopen it (this agent offers no way to), so it deletes it rather than leave it.
    const next = open();
    await next.manager.start("omp");
    await next.manager.newSession("omp");
    expect(chats()).toHaveLength(1);
    expect(next.lines.filter((l) => l.includes("session-deleted"))).toHaveLength(1);
    next.manager.dispose();
  });

  it("never deletes, or reuses, a chat that has been written in since", async () => {
    const { chats, open } = world("persist-delete");
    const first = open();
    await first.manager.start("omp");
    const id = await first.manager.newSession("omp");
    first.manager.dispose();

    // Someone used that chat in another tool in the meantime.
    const { writeFileSync } = await import("node:fs");
    const store = (testAgents.current[0]!.env as Record<string, string>).FAKE_STORE!;
    writeFileSync(store, JSON.stringify(chats().map((c) => ({ ...c, used: true }))));

    const next = open();
    await next.manager.start("omp");
    const again = await next.manager.newSession("omp");
    expect(again).not.toBe(id);
    expect(next.lines.some((l) => l.includes("session-deleted"))).toBe(false);
    // Its content is untouched, and it is a normal chat in the history now.
    expect(chats().find((c) => c.id === id)?.used).toBe(true);
    await next.manager.listSessions("omp");
    const listed = next.messages.findLast((m) => m.type === "sessions");
    expect(listed?.type === "sessions" && listed.sessions.map((s) => s.sessionId)).toEqual([id]);
    next.manager.dispose();
  });

  it("still deletes an empty chat that is dropped, and leaves nothing in its history", async () => {
    const { open } = world("ok");
    const { manager, lines } = open();
    await manager.start("omp");
    const id = await manager.newSession("omp");
    await manager.discardIfEmpty(id);
    expect(lines.filter((l) => l.includes("session-deleted"))).toHaveLength(1);
    manager.dispose();
  });
});
