import { describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview } from "../../shared/protocol";
import { reduceAll } from "../../shared/session";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
testAgents.current = [
  { id: "fake", name: "Fake", command: "bun", args: [fixture], env: { FAKE_MODE: "subagent" } },
];

const { AgentManager } = await import("./index");

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 25));
  expect(check()).toBe(true);
}

describe("subagents", () => {
  it("keeps a subagent's traffic with its chat and answers its permission request there", async () => {
    const { log, lines } = createLog();
    const manager = new AgentManager(createContext(), log);
    const messages: HostToWebview[] = [];
    manager.onMessage((m) => messages.push(m));
    await manager.start("fake");
    const id = await manager.newSession("fake");
    const state = () => reduceAll(id, manager.snapshot(id)!.events);

    const prompt = manager.prompt(id, "m1", "go", []);
    // The subagent asks, but the question is shown on the chat the user is looking at.
    await until(() => state().permissions.length === 1);
    expect(state().permissions[0]?.toolCall.toolCallId).toBe("child-tool");
    expect(state().subagents[`${id}-child`]?.work).toBe("running");

    manager.respondPermission(id, state().permissions[0]!.requestId, "allow");
    await prompt;

    const done = state();
    const sub = done.subagents[`${id}-child`];
    expect(sub).toMatchObject({ title: "Explore", cancellable: true, work: "idle" });
    expect(sub?.view.items).toMatchObject([{ kind: "assistant", text: "found it" }]);
    // None of it leaks into the chat's own messages.
    expect(done.items.some((i) => i.kind === "assistant")).toBe(false);
    // The agent says so on its own output, which arrives a moment later.
    await until(() => lines.includes("[fake] permission=selected"));
    // No session of its own is shown for the subagent.
    expect(messages.filter((m) => m.type === "session/events" && m.sessionId !== id)).toHaveLength(
      0,
    );
    manager.dispose();
  });

  it("stops only the subagent, and only if it belongs to the chat", async () => {
    const { log, lines } = createLog();
    const manager = new AgentManager(createContext(), log);
    await manager.start("fake");
    const id = await manager.newSession("fake");
    const prompt = manager.prompt(id, "m1", "go", []);
    const state = () => reduceAll(id, manager.snapshot(id)!.events);
    await until(() => state().permissions.length === 1);

    await manager.cancel(id, "someone-elses-child");
    await manager.cancel(id, `${id}-child`);
    await until(() => lines.includes(`[fake] cancel=${id}-child`));
    expect(lines).not.toContain("[fake] cancel=someone-elses-child");
    // The chat's own permission request is untouched by stopping a subagent.
    expect(state().permissions).toHaveLength(1);

    manager.respondPermission(id, state().permissions[0]!.requestId, null);
    await prompt;
    manager.dispose();
  });
});
