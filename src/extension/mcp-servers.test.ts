import { expect, it, vi } from "vite-plus/test";

import { mcpServersFor } from "./mcp-servers";

vi.mock("vscode", () => ({ workspace: {}, ConfigurationTarget: { Global: 1, Workspace: 2 } }));

const setting = [
  { name: "local", command: "run", args: ["a"], env: { K: "v" } },
  { name: "web", url: "https://example.com/mcp", headers: { Authorization: "t" } },
  { name: "old", type: "sse", url: "https://example.com/sse" },
  { name: "off", command: "x", enabled: false },
];

it("gives an agent the programs, and the web servers only of kinds it accepts", () => {
  expect(mcpServersFor(setting, { mcpCapabilities: { http: true } }).map((s) => s.name)).toEqual([
    "local",
    "web",
  ]);
  expect(mcpServersFor(setting, { mcpCapabilities: { sse: true } }).map((s) => s.name)).toEqual([
    "local",
    "old",
  ]);
  expect(mcpServersFor(setting, undefined).map((s) => s.name)).toEqual(["local"]);
});

it("puts variables and headers in the shape ACP wants", () => {
  const [local, web] = mcpServersFor(setting, { mcpCapabilities: { http: true } });
  expect(local).toEqual({
    name: "local",
    command: "run",
    args: ["a"],
    env: [{ name: "K", value: "v" }],
  });
  expect(web).toEqual({
    type: "http",
    name: "web",
    url: "https://example.com/mcp",
    headers: [{ name: "Authorization", value: "t" }],
  });
});
