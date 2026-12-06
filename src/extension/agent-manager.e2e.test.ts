/**
 * Runs the real session manager against a real ACP agent, with a tiny stand-in for the `vscode` API.
 * Skipped unless POLYCARBONCHAT_E2E=1, because it talks to a live agent (and so to a model).
 *   POLYCARBONCHAT_E2E=1 POLYCARBONCHAT_E2E_COMMAND=opencode POLYCARBONCHAT_E2E_ARGS=acp vp test src/extension
 */
import { describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview, SessionEvent } from "../shared/protocol";
import { reduceAll } from "../shared/session";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());
testAgents.current = [
  {
    id: "agent",
    name: "Agent",
    command: process.env.POLYCARBONCHAT_E2E_COMMAND ?? "opencode",
    args: (process.env.POLYCARBONCHAT_E2E_ARGS ?? "acp").split(" "),
  },
];

const { AgentManager } = await import("./agent-manager");

function waitFor(events: HostToWebview[], predicate: (m: HostToWebview) => boolean, ms: number) {
  return new Promise<void>((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (events.some(predicate)) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > ms) {
        clearInterval(timer);
        reject(new Error("timed out waiting for the agent"));
      }
    }, 100);
  });
}

describe.runIf(process.env.POLYCARBONCHAT_E2E === "1")("AgentManager against a real agent", () => {
  it("starts, chats, lists, closes and reopens a session", async () => {
    const manager = new AgentManager(createContext(), createLog().log);
    const messages: HostToWebview[] = [];
    manager.onMessage((m) => messages.push(m));

    const sessionId = await manager.newSession("agent");
    expect(manager.agentStates()[0]?.status).toBe("ready");

    await manager.prompt(sessionId, "m1", "Reply with exactly the single word: pong", []);
    await waitFor(
      messages,
      (m) => m.type === "session/events" && m.events.some((e) => e.type === "turn_end"),
      120_000,
    );

    const snapshot = manager.snapshot(sessionId)!;
    const state = reduceAll(sessionId, snapshot.events);
    const reply = state.items
      .filter((i) => i.kind === "assistant")
      .map((i) => (i.kind === "assistant" ? i.text : ""))
      .join("");
    console.log(
      "reply:",
      JSON.stringify(reply),
      "| items:",
      state.items.map((i) => i.kind).join(","),
    );
    expect(state.items[0]?.kind).toBe("user");
    expect(reply.toLowerCase()).toContain("pong");
    expect(state.running).toBe(false);

    await manager.listSessions("agent");
    const listed = messages.findLast((m) => m.type === "sessions");
    expect(
      listed?.type === "sessions" && listed.sessions.some((s) => s.sessionId === sessionId),
    ).toBe(true);

    await manager.closeSession(sessionId);
    expect(manager.snapshot(sessionId)).toBeNull();

    await manager.openSession("agent", sessionId);
    await new Promise((r) => setTimeout(r, 500));
    const reopened = reduceAll(sessionId, manager.snapshot(sessionId)!.events as SessionEvent[]);
    console.log("reopened items:", reopened.items.map((i) => i.kind).join(","));
    expect(reopened.items.some((i) => i.kind === "user")).toBe(true);
    expect(reopened.items.some((i) => i.kind === "assistant")).toBe(true);

    await manager.deleteSession("agent", sessionId);
    manager.dispose();
  }, 240_000);

  it("remembers the chosen model for new chats and stores favorites", async () => {
    const manager = new AgentManager(createContext(), createLog().log);
    const messages: HostToWebview[] = [];
    manager.onMessage((m) => messages.push(m));

    const first = await manager.newSession("agent");
    const modelOf = (id: string) => {
      const state = reduceAll(id, manager.snapshot(id)!.events);
      return state.configOptions.find((o) => o.category === "model");
    };
    const option = modelOf(first);
    expect(option?.type).toBe("select");
    if (option?.type !== "select") return;
    const values = option.options
      .flatMap((o) => ("group" in o ? o.options : [o]))
      .map((o) => o.value);
    const other = values.find((v) => v !== option.currentValue)!;

    await manager.setConfig(first, option.id, other);
    expect(modelOf(first)?.currentValue).toBe(other);

    manager.setFavorite("agent", option.id, other, true);
    const prefs = messages.findLast((m) => m.type === "prefs");
    expect(prefs?.type === "prefs" && prefs.prefs.favorites[`agent:${option.id}`]).toEqual([other]);
    expect(prefs?.type === "prefs" && prefs.prefs.defaults[`agent:${option.id}`]).toBe(other);

    const second = await manager.newSession("agent");
    console.log("new chat model:", modelOf(second)?.currentValue, "| chosen:", other);
    expect(modelOf(second)?.currentValue).toBe(other);

    await manager.deleteSession("agent", first);
    await manager.deleteSession("agent", second);
    manager.dispose();
  }, 120_000);

  it("learns which models offer reasoning levels, and leaves no chat behind", async () => {
    const manager = new AgentManager(createContext(), createLog().log);
    const messages: HostToWebview[] = [];
    manager.onMessage((m) => messages.push(m));
    await manager.start("agent");
    await manager.discoverEfforts("agent");

    const done = messages.findLast((m) => m.type === "efforts" && m.done);
    expect(done?.type).toBe("efforts");
    if (done?.type !== "efforts") return;
    const known = Object.values(done.efforts);
    console.log(
      `models: ${known.length} | with reasoning levels: ${known.filter(Boolean).length} | without: ${known.filter((e) => e === null).length}`,
    );
    expect(known.length).toBeGreaterThan(1);
    expect(known.some((e) => e === null)).toBe(true);
    expect(known.some((e) => e && e.options.length > 0)).toBe(true);
    await manager.shutdown(); // what VS Code runs on exit
    manager.dispose();
  }, 180_000);
});
