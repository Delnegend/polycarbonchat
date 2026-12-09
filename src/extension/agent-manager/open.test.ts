import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vite-plus/test";

import { AgentManager } from "./index";
import { createContext, createLog, testAgents } from "./test-support";

// Vitest hoists this factory above the imports, so load the mock inside it.
vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const agentId = "agent";
const sessionId = "earlier";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "polycarbonchat-open-"));
  const store = join(dir, "sessions.json");
  testAgents.current = [
    {
      id: agentId,
      name: "Agent",
      command: "bun",
      args: [fixture],
      env: { FAKE_MODE: "persist", FAKE_STORE: store },
    },
  ];
  const { log, lines } = createLog();
  const manager = new AgentManager(createContext(), log);
  return {
    manager,
    lines,
    seed: () =>
      writeFileSync(
        store,
        JSON.stringify([{ id: sessionId, used: true, state: { model: "fast", effort: "low" } }]),
      ),
    dispose: () => {
      manager.dispose();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe("opening a live chat", () => {
  it("loads once and waits for replay even when another request arrives after registration", async () => {
    const { manager, lines, seed, dispose } = setup();
    try {
      seed();
      let registrations = 0;
      let duringReplay: Promise<string[] | undefined> | undefined;
      const transcriptSeenBy = async (request: Promise<void>) => {
        await request;
        return manager
          .snapshot(sessionId)
          ?.events.map((e) => (e.type === "update" ? e.update.sessionUpdate : e.type));
      };
      manager.onMessage((m) => {
        if (m.type !== "session/snapshot" || m.meta.sessionId !== sessionId) return;
        registrations++;
        // A view can request this chat as soon as the host tells it there's a record.
        duringReplay ??= transcriptSeenBy(manager.openSession(agentId, sessionId));
      });
      const first = transcriptSeenBy(manager.openSession(agentId, sessionId));
      const second = transcriptSeenBy(manager.openSession(agentId, sessionId));
      const transcripts = await Promise.all([first, second]);
      expect(transcripts).toEqual([
        ["user_message_chunk", "ready"],
        ["user_message_chunk", "ready"],
      ]);
      await expect(duringReplay).resolves.toEqual(["user_message_chunk", "ready"]);
      expect(registrations).toBe(1);
      await vi.waitFor(() =>
        expect(lines.filter((line) => line.includes(`session-loaded ${sessionId}`))).toHaveLength(
          1,
        ),
      );
    } finally {
      dispose();
    }
  });

  it("rejects every caller when replay fails and allows a subsequent retry", async () => {
    const { manager, seed, dispose } = setup();
    try {
      const results = await Promise.allSettled([
        manager.openSession(agentId, sessionId),
        manager.openSession(agentId, sessionId),
      ]);
      expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
      expect(manager.snapshot(sessionId)).toBeNull();
      seed();
      await manager.openSession(agentId, sessionId);
      expect(manager.snapshot(sessionId)?.events.at(-1)).toMatchObject({ type: "ready" });
    } finally {
      dispose();
    }
  });
});
