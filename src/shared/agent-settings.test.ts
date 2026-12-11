import { expect, it } from "vite-plus/test";

import { configuredAgents, editAgentConfigs, editableAgent } from "./agent-settings";
import type { AgentConfig } from "./protocol";

const original: AgentConfig = {
  id: "work",
  command: "/path with spaces/agent",
  args: ["--acp", "value with spaces", ""],
  env: { TOKEN: "stored-secret", KEEP: "keep-value", REMOVE: "old-value" },
};

it("rejects an order that would drop or duplicate an agent", () => {
  const current = [original, { id: "claude" }];
  for (const ids of [["claude"], ["work", "work"], ["claude", "unknown"]]) {
    expect(() =>
      editAgentConfigs(current, { kind: "reorder", ids, originalIds: ["work", "claude"] }),
    ).toThrow("The new order must include each configured agent once.");
  }
});

it("sends variable names to the editor and keeps other agents and variables when saving", () => {
  const snapshot = editableAgent(original);
  expect(snapshot).toMatchObject({ envNames: ["KEEP", "REMOVE", "TOKEN"] });
  expect(snapshot).not.toHaveProperty("env");

  const other = { id: "claude" };
  const { confirm, agents } = editAgentConfigs([original, other], {
    kind: "save",
    original: {
      envNames: snapshot.envNames,
      id: snapshot.id,
      command: snapshot.command,
      args: snapshot.args,
    },
    config: {
      id: original.id,
      name: "Work agent",
      command: original.command,
      args: original.args,
      env: { TOKEN: "replaced", EMPTY: "" },
    },
    removeEnv: ["REMOVE"],
  });
  expect(confirm).toBe("Save settings");
  expect(agents).toEqual([
    { ...original, name: "Work agent", env: { KEEP: "keep-value", TOKEN: "replaced", EMPTY: "" } },
    other,
  ]);
});

it("keeps the launch settings when editing only the name and icon, without confirmation", () => {
  const { id, command, args } = original;
  const { confirm, agents } = editAgentConfigs([original], {
    kind: "save",
    original: editableAgent(original),
    config: { id, command, args, name: "New name", icon: null },
    removeEnv: [],
  });
  expect(confirm).toBeNull();
  expect(agents).toEqual([{ ...original, name: "New name", icon: null }]);
});

it("rejects edits to a stale agent, including an agent whose ID has been changed elsewhere", () => {
  for (const saved of [
    { ...original, command: "new-command" },
    { ...original, id: "new-id" },
  ]) {
    expect(() =>
      editAgentConfigs([saved], {
        kind: "save",
        original: editableAgent(original),
        config: { id: original.id, command: "my-command" },
        removeEnv: [],
      }),
    ).toThrow("changed while you were editing");
  }
});

it.each([
  [{ id: "work", command: "agent" }, "already exists"],
  [{ id: "bad id", command: "agent" }, "agent ID"],
  [{ id: "new" }, "command"],
  [{ id: "new", command: "agent", env: { "A=B": "x" } }, "environment variable"],
  [{ id: "new", command: "agent", icon: "http://example.com/logo.svg" }, "HTTPS or data image URL"],
] satisfies [AgentConfig, string][])("validates a new agent (%j)", (config, message) => {
  expect(() => editAgentConfigs([original], { kind: "save", config, removeEnv: [] })).toThrow(
    message,
  );
});

it.each([
  [null, "Invalid agent edit."],
  [{ kind: "update" }, "Invalid agent edit."],
  [
    { kind: "save", config: { id: "new", command: "agent", args: [42] }, removeEnv: [] },
    "Each argument must be text.",
  ],
  [
    { kind: "save", config: { id: "new", command: "agent" }, removeEnv: "TOKEN" },
    "Invalid environment variables to remove.",
  ],
])("rejects a malformed edit (%j)", (edit, message) => {
  expect(() => editAgentConfigs([], edit)).toThrow(message);
});

it("keeps valid environment variable names that also exist on Object.prototype", () => {
  const env = { ["__proto__"]: "test", constructor: "test" };
  const { agents } = editAgentConfigs([], {
    kind: "save",
    config: { id: "agent", command: "agent", env },
    removeEnv: [],
  });
  expect(Object.entries(agents[0]!.env!)).toEqual(Object.entries(env));
});

it("allows a bundled adapter with no command", () => {
  const { agents } = editAgentConfigs([], { kind: "save", config: { id: "codex" }, removeEnv: [] });
  expect(agents).toEqual([{ id: "codex" }]);
});

it("loads valid settings even when nearby entries have malformed arguments or environment values", () => {
  expect(
    configuredAgents([
      { id: "bad-args", command: "agent", args: "acp" },
      original,
      { id: "bad-env", command: "agent", env: { TOKEN: 42 } },
      { id: "claude" },
      7,
    ]),
  ).toEqual([original, { id: "claude" }]);
});
