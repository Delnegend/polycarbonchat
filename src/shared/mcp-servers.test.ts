import { expect, it } from "vite-plus/test";

import {
  configuredMcpServers,
  describeMcpSettings,
  editMcpServers,
  editableMcpServer,
} from "./mcp-servers";

const github = {
  name: "github",
  type: "stdio",
  command: "npx",
  args: ["-y", "server"],
  env: { TOKEN: "secret", KEEP: "keep" },
};
const docs = {
  name: "docs",
  url: "https://docs.example.com/mcp",
  headers: { Authorization: "Bearer x" },
};

it("reads a program or a web address, and guesses the type when it is left out", () => {
  expect(configuredMcpServers([github, docs]).map((s) => [s.name, s.type, s.enabled])).toEqual([
    ["github", "stdio", true],
    ["docs", "http", true],
  ]);
  expect(configuredMcpServers([{ name: "x", command: "run", enabled: false }])[0]?.enabled).toBe(
    false,
  );
});

it("skips entries that cannot be used, and says why without repeating their values", () => {
  const broken = [
    { name: "a" },
    { name: "b", url: "ftp://nope", headers: { Token: "do-not-leak" } },
    { name: "polycarbonchat-browser", command: "x" },
    { command: "x" },
    "text",
  ];
  expect(configuredMcpServers(broken)).toEqual([]);
  const { problems } = describeMcpSettings([github, ...broken], false);
  expect(problems).toHaveLength(broken.length);
  expect(JSON.stringify(problems)).not.toContain("do-not-leak");
  expect(describeMcpSettings("nope", false).problems).toEqual([
    "The MCP servers setting must be a list.",
  ]);
});

it("sends names but never the values of variables to the editor", () => {
  const [server] = describeMcpSettings([github], false).servers;
  expect(server).toMatchObject({ name: "github", variableNames: ["KEEP", "TOKEN"] });
  expect(JSON.stringify(server)).not.toContain("secret");
  expect(editableMcpServer(configuredMcpServers([docs])[0]!).variableNames).toEqual([
    "Authorization",
  ]);
});

it("keeps other servers, and the stored values the form left alone, when saving", () => {
  const original = describeMcpSettings([github, docs], false).servers[0]!;
  const { servers, confirm } = editMcpServers([github, docs], {
    kind: "save",
    original,
    removeVariables: ["KEEP"],
    config: {
      name: "github",
      type: "stdio",
      command: "npx",
      args: ["-y", "other"],
      variables: { NEW: "1" },
    },
  });
  expect(confirm).toBe("Save and allow this program");
  expect(servers[1]).toBe(docs);
  expect(servers[0]).toEqual({
    name: "github",
    type: "stdio",
    command: "npx",
    args: ["-y", "other"],
    env: { TOKEN: "secret", NEW: "1" },
  });
});

it("adds a server, and refuses a duplicate or an unsafe name", () => {
  const add = (name: string) =>
    editMcpServers([github], {
      kind: "save",
      removeVariables: [],
      config: { name, type: "http", url: "https://example.com/mcp", variables: {} },
    });
  expect(add("new-one").servers).toHaveLength(2);
  expect(() => add("github")).toThrow("already exists");
  expect(() => add("bad name")).toThrow("letters, numbers");
  expect(() => add("polycarbonchat-browser")).toThrow("built-in browser");
  expect(() => add("__proto__")).toThrow("letters, numbers");
});

it("refuses a save when the server changed while the form was open", () => {
  const original = describeMcpSettings([github], false).servers[0]!;
  expect(() =>
    editMcpServers([{ ...github, command: "changed" }], {
      kind: "save",
      original,
      removeVariables: [],
      config: { name: "github", type: "stdio", command: "npx", args: [], variables: {} },
    }),
  ).toThrow("changed while you were editing");
});

it("drops variables that cannot move to the new kind of server", () => {
  const original = describeMcpSettings([github], false).servers[0]!;
  const { servers } = editMcpServers([github], {
    kind: "save",
    original,
    removeVariables: [],
    config: { name: "github", type: "http", url: "https://example.com/mcp", variables: {} },
  });
  expect(servers).toEqual([{ name: "github", type: "http", url: "https://example.com/mcp" }]);
});

it("switches a server off and on without touching its stored values", () => {
  const off = editMcpServers([github], { kind: "toggle", name: "github", enabled: false }).servers;
  expect(off[0]).toEqual({ ...github, enabled: false });
  const on = editMcpServers(off, { kind: "toggle", name: "github", enabled: true }).servers;
  expect(on[0]).toEqual(github);
  expect(() => editMcpServers([github], { kind: "toggle", name: "nope", enabled: true })).toThrow(
    "not found",
  );
});

it("removes a server by name and leaves the rest", () => {
  expect(editMcpServers([github, docs], { kind: "remove", name: "github" }).servers).toEqual([
    docs,
  ]);
  expect(() => editMcpServers([github], { kind: "remove", name: "nope" })).toThrow("not found");
});
