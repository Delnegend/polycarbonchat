import { describe, expect, it, vi } from "vite-plus/test";

import type { Notice } from "../../shared/attention";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./index");

/** An agent that, when prompted, does what `prompt` says (see the fake agent), and a record of the notices asked for. */
async function chat(prompt?: string) {
  testAgents.current = [
    {
      id: "agent",
      name: "Agent",
      command: "bun",
      args: [fixture],
      env: { FAKE_MODE: "ok", ...(prompt ? { FAKE_PROMPT: prompt } : {}) },
    },
  ];
  const manager = new AgentManager(createContext(), createLog().log);
  const notices: Notice[] = [];
  manager.onNotice = (notice) => notices.push(notice);
  await manager.start("agent");
  const id = await manager.newSession("agent");
  return { manager, notices, id };
}

describe("notifications for the moments a user is waiting for", () => {
  it("says which chat finished", async () => {
    const { manager, notices, id } = await chat();
    await manager.prompt(id, "m1", "hello", []);
    expect(notices).toEqual([
      { kind: "done", title: "Done: New chat", body: "The agent has finished." },
    ]);
    manager.dispose();
  });

  it("names the chat by the title the agent gave it", async () => {
    const { manager, notices, id } = await chat();
    // The chat has a title, as a real agent gives one after the first message.
    manager.snapshot(id)!.events.push({
      type: "update",
      update: { sessionUpdate: "session_info_update", title: "Fix the login" },
      at: 1,
    });
    await manager.prompt(id, "m1", "hello", []);
    expect(notices.map((n) => n.title)).toEqual(["Done: Fix the login"]);
    manager.dispose();
  });

  it("says what the agent wants to run when it asks for permission", async () => {
    const { manager, notices, id } = await chat("ask");
    const turn = manager.prompt(id, "m1", "hello", []);
    await vi.waitFor(() => expect(notices).toHaveLength(1));
    expect(notices[0]).toEqual({
      kind: "input",
      title: "Needs your answer: New chat",
      body: "Run ls",
    });
    const request = manager.snapshot(id)!.events.find((e) => e.type === "permission_request");
    manager.respondPermission(id, (request as { requestId: string }).requestId, "allow");
    await turn;
    manager.dispose();
  });

  it("says what went wrong when the prompt fails", async () => {
    const { manager, notices, id } = await chat("error");
    await manager.prompt(id, "m1", "hello", []);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.kind).toBe("error");
    expect(notices[0]!.title).toBe("Problem: New chat");
    expect(notices[0]!.body).toContain("the model fell over");
    manager.dispose();
  });

  it("is silent when the user stopped the turn, and while nobody is waiting", async () => {
    const stopped = await chat("cancelled");
    await stopped.manager.prompt(stopped.id, "m1", "hello", []);
    await stopped.manager.listSessions("agent");
    expect(stopped.notices).toEqual([]);
    stopped.manager.dispose();
  });
});
