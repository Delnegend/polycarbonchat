import { describe, expect, it, vi } from "vite-plus/test";

import type { SoundKind } from "../shared/attention";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("./fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./agent-manager");

/** An agent that, when prompted, does what `prompt` says (see the fake agent), and a record of the sounds asked for. */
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
  const sounds: SoundKind[] = [];
  manager.onSound = (kind) => sounds.push(kind);
  await manager.start("agent");
  const id = await manager.newSession("agent");
  return { manager, sounds, id };
}

describe("sounds for the moments a user is waiting for", () => {
  it("plays 'done' when the agent finishes a turn", async () => {
    const { manager, sounds, id } = await chat();
    await manager.prompt(id, "m1", "hello", []);
    expect(sounds).toEqual(["done"]);
    manager.dispose();
  });

  it("plays 'error' when the prompt fails, and not 'done'", async () => {
    const { manager, sounds, id } = await chat("error");
    await manager.prompt(id, "m1", "hello", []);
    expect(sounds).toEqual(["error"]);
    manager.dispose();
  });

  it("plays 'error' when the agent stops a turn for a reason other than finishing", async () => {
    for (const reason of ["refusal", "max_tokens"]) {
      const { manager, sounds, id } = await chat(reason);
      await manager.prompt(id, "m1", "hello", []);
      expect(sounds, reason).toEqual(["error"]);
      manager.dispose();
    }
  });

  it("is silent when the turn was stopped by the user", async () => {
    const { manager, sounds, id } = await chat("cancelled");
    await manager.prompt(id, "m1", "hello", []);
    expect(sounds).toEqual([]);
    manager.dispose();
  });

  it("plays 'input' when the agent asks for permission, then 'done' once it is answered", async () => {
    const { manager, sounds, id } = await chat("ask");
    const turn = manager.prompt(id, "m1", "hello", []);
    await vi.waitFor(() => expect(sounds).toEqual(["input"]));
    const request = manager.snapshot(id)!.events.find((e) => e.type === "permission_request");
    expect(request?.type === "permission_request" && request.requestId).toBeTruthy();
    manager.respondPermission(id, (request as { requestId: string }).requestId, "allow");
    await turn;
    expect(sounds).toEqual(["input", "done"]);
    manager.dispose();
  });

  it("plays 'error' when the agent dies in the middle of a turn, and never 'done'", async () => {
    const { manager, sounds, id } = await chat("die");
    await manager.prompt(id, "m1", "hello", []);
    expect(sounds).toContain("error");
    expect(sounds).not.toContain("done");
    manager.dispose();
  });

  it("is silent while nobody is waiting: starting the agent, opening and dropping new chats, listing history", async () => {
    const { manager, sounds, id } = await chat();
    await manager.discardIfEmpty(id);
    await manager.newSession("agent");
    await manager.listSessions("agent");
    await manager.discoverEfforts("agent");
    expect(sounds).toEqual([]);
    manager.dispose();
  });
});
