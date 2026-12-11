import { describe, expect, it, vi } from "vite-plus/test";
import type { ExtensionContext } from "vscode";

import { modelOptionOf, selectValues } from "../../shared/efforts";
import { prefKey, type HostToWebview } from "../../shared/protocol";
import { reduceAll } from "../../shared/session";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
testAgents.current = [
  { id: "fake", name: "Fake", command: "bun", args: [fixture], env: { FAKE_MODE: "ok" } },
];

const { AgentManager } = await import("./index");

function setup() {
  const { log, lines } = createLog();
  const manager = new AgentManager(createContext(), log);
  const messages: HostToWebview[] = [];
  manager.onMessage((m) => messages.push(m));
  const state = (id: string) => reduceAll(id, manager.snapshot(id)!.events);
  const option = (id: string, category: string) =>
    state(id).configOptions.find((o) => o.category === category);
  return { manager, messages, lines, state, option };
}

describe("reasoning levels per model", () => {
  it("learns which models offer reasoning levels, using a chat it throws away", async () => {
    const { manager, messages, lines } = setup();
    await manager.start("fake");
    await manager.discoverEfforts("fake");

    const done = messages.findLast((m) => m.type === "efforts" && m.done);
    expect(done?.type === "efforts" && done.efforts).toEqual({
      fast: null,
      think: {
        configId: "effort",
        name: "Reasoning",
        options: [
          { value: "low", name: "Low", description: undefined },
          { value: "high", name: "High", description: undefined },
        ],
      },
      think2: expect.objectContaining({ configId: "effort" }),
    });
    // The probe chat is gone again.
    // (The agent says so on its own output, which arrives a moment later.)
    await vi.waitFor(() =>
      expect(lines.filter((l) => l.includes("session-deleted"))).toHaveLength(1),
    );
    manager.dispose();
  });

  it("remembers what it learned, and does not probe again", async () => {
    const context = createContext();
    const first = new AgentManager(context, createLog().log);
    await first.start("fake");
    await first.discoverEfforts("fake");
    first.dispose();

    const { log, lines } = createLog();
    const second = new AgentManager(context, log);
    expect(Object.keys(second.getInit().efforts.fake ?? {})).toEqual(["fast", "think", "think2"]);
    await second.start("fake");
    await second.discoverEfforts("fake");
    // Opening the probe chat is enough to see the model list is unchanged: no model was switched.
    expect(lines.some((l) => l.startsWith("[fake] set model="))).toBe(false);
    second.dispose();
  });

  it("sets the model and then the reasoning level on that model", async () => {
    const { manager, option } = setup();
    const id = await manager.newSession("fake");
    await manager.setModel(id, "model", "think", { configId: "effort", value: "high" });
    expect(option(id, "model")?.currentValue).toBe("think");
    expect(option(id, "thought_level")?.currentValue).toBe("high");
    manager.dispose();
  });

  it("skips the reasoning level when the new model does not offer it", async () => {
    const { manager, option } = setup();
    const id = await manager.newSession("fake");
    await manager.setModel(id, "model", "fast", { configId: "effort", value: "high" });
    expect(option(id, "model")?.currentValue).toBe("fast");
    expect(option(id, "thought_level")).toBeUndefined();
    manager.dispose();
  });

  it("restores both the model and the reasoning level in a new chat", async () => {
    const { manager, option } = setup();
    const first = await manager.newSession("fake");
    await manager.setModel(first, "model", "think2", { configId: "effort", value: "high" });

    const second = await manager.newSession("fake");
    expect(option(second, "model")?.currentValue).toBe("think2");
    expect(option(second, "thought_level")?.currentValue).toBe("high");
    manager.dispose();
  });
});

it("hides inherited models only for CoDev, even when it calls itself OpenCode", async () => {
  const env = { FAKE_NAME: "OpenCode", FAKE_CODEV_MODELS: "on" };
  const previous = testAgents.current;
  testAgents.current = [
    { id: "codev", command: "bun", args: [fixture], env },
    { id: "opencode", command: "bun", args: [fixture], env: { ...env, FAKE_UUID: "on" } },
  ];
  const context: ExtensionContext = createContext();
  await context.globalState.update("prefs", {
    defaults: { [prefKey("codev", "model")]: "opencode/flint-v1.1-free" },
  });
  const { log, lines } = createLog();
  const manager = new AgentManager(context, log);
  try {
    const model = (id: string) =>
      modelOptionOf(reduceAll(id, manager.snapshot(id)!.events).configOptions)!;
    const codev = await manager.newSession("codev");
    expect(model(codev).currentValue).toBe("opencode/big-pickle");
    expect(selectValues(model(codev)).map((o) => o.value)).toEqual([
      "codev/model",
      "custom/big-pickle",
    ]);

    await manager.setModel(codev, "model", "codev/model");
    expect(model(codev).currentValue).toBe("codev/model");
    expect(selectValues(model(codev)).map((o) => o.value)).toEqual([
      "codev/model",
      "custom/big-pickle",
    ]);

    await manager.discoverEfforts("codev");
    await vi.waitFor(() =>
      expect(lines.filter((line) => line.includes("set model="))).toEqual([
        "[codev] set model=codev/model",
        "[codev] set model=codev/model",
        "[codev] set model=custom/big-pickle",
      ]),
    );

    const opencode = await manager.newSession("opencode");
    expect(selectValues(model(opencode)).map((o) => o.value)).toEqual([
      "opencode/big-pickle",
      "opencode/flint-v1.1-free",
      "codev/model",
      "custom/big-pickle",
    ]);
  } finally {
    manager.dispose();
    testAgents.current = previous;
  }
});
