import { afterEach, expect, it, vi } from "vite-plus/test";

import { AgentManager } from "./index";
import { createTestManager, fakeAgent, testSettings } from "./test-support";

// Vitest hoists this factory above the imports, so load the mock inside it.
vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

afterEach(() => {
  for (const key of Object.keys(testSettings)) delete testSettings[key];
});

/** What the fake agent was told about MCP servers each time it opened a chat. */
async function told(env: Record<string, string> = {}, count = 1) {
  const { manager, lines } = createTestManager(AgentManager, [fakeAgent(env)]);
  await manager.start("agent");
  await manager.newSession("agent");
  const reported = () =>
    lines
      .flatMap((l) => l.split("\n"))
      .flatMap((l) => {
        const found = /mcp-servers=(.*)$/.exec(l);
        return found ? [JSON.parse(found[1]!) as Array<Record<string, any>>] : [];
      });
  await vi.waitFor(() => expect(reported().length).toBeGreaterThanOrEqual(count), {
    timeout: 4000,
  });
  manager.dispose();
  return reported();
}

it("gives a new chat the servers the user configured, with the browser tools beside them", async () => {
  testSettings.mcpServers = [
    { name: "local", command: "run", args: ["a"], env: { K: "v" } },
    { name: "web", url: "https://example.com/mcp", headers: { Authorization: "t" } },
    { name: "off", command: "x", enabled: false },
  ];
  testSettings.browser = true;
  const [first] = await told();
  expect(first?.map((s) => s.name)).toEqual(["local", "web", "polycarbonchat-browser"]);
  expect(first?.[0]).toEqual({
    name: "local",
    command: "run",
    args: ["a"],
    env: [{ name: "K", value: "v" }],
  });
  expect(first?.[1]).toMatchObject({
    type: "http",
    headers: [{ name: "Authorization", value: "t" }],
  });
});

it("leaves out a web server for an agent that cannot use one, but still gives it the program", async () => {
  testSettings.mcpServers = [
    { name: "local", command: "run" },
    { name: "web", url: "https://example.com/mcp" },
  ];
  const [first] = await told({ FAKE_MCP: "off" });
  expect(first?.map((s) => s.name)).toEqual(["local"]);
});

it("tells the agent nothing when no server is configured", async () => {
  expect(await told()).toEqual([[]]);
});
