import type { HostToWebview } from "@shared/protocol";
import { afterEach, expect, it, vi } from "vite-plus/test";

async function setup(search = "") {
  vi.stubGlobal("location", { search });
  vi.resetModules();
  // The module reads ?more at import time, so load a fresh host after installing the test URL.
  const { createMockHost } = await import("./mock-host");
  const messages: HostToWebview[] = [];
  return { send: createMockHost((message) => messages.push(message)), messages };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const OPUS = "anthropic/claude-opus-5-5";
const PICKLE = "opencode/big-pickle";

it("remembers offered config choices per agent without resetting Ultracode on model changes", async () => {
  const { send, messages } = await setup("?more=1");
  const open = (agentId: string) => {
    send({ type: "session/new", agentId });
    const snapshot = messages.findLast((m) => m.type === "session/snapshot");
    if (!snapshot) throw new Error("No new chat snapshot");
    return snapshot;
  };
  const {
    meta: { sessionId },
  } = open("opencode");
  send({ type: "session/config", sessionId, configId: "ultracode", value: "on" });
  send({
    type: "session/model",
    sessionId,
    configId: "model",
    value: OPUS,
    effort: { configId: "effort", value: "high" },
  });
  const afterChoice = messages.findLast((m) => m.type === "session/events")?.events.at(-1);
  expect(afterChoice).toMatchObject({
    update: {
      configOptions: expect.arrayContaining([
        expect.objectContaining({ id: "ultracode", currentValue: "on" }),
        expect.objectContaining({ id: "effort", currentValue: "high" }),
      ]),
    },
  });

  send({
    type: "session/model",
    sessionId,
    configId: "model",
    value: PICKLE,
    effort: { configId: "effort", value: "low" },
  });
  const withoutEffort = messages.findLast((m) => m.type === "session/events")?.events.at(-1);
  if (
    withoutEffort?.type !== "update" ||
    withoutEffort.update.sessionUpdate !== "config_option_update"
  ) {
    throw new Error("No config update for non-thinking model");
  }
  expect(withoutEffort.update.configOptions.some((o) => o.id === "effort")).toBe(false);
  send({
    type: "session/model",
    sessionId,
    configId: "model",
    value: OPUS,
    effort: { configId: "ultracode", value: "off" },
  });
  send({
    type: "session/model",
    sessionId,
    configId: "model",
    value: OPUS,
    effort: { configId: "effort", value: "invalid" },
  });
  send({ type: "session/model", sessionId, configId: "ultracode", value: "off" });
  send({ type: "session/model", sessionId, configId: "model", value: "not-an-offered-model" });
  expect(messages.findLast((m) => m.type === "prefs")?.prefs.defaults).toEqual({
    "opencode:model": OPUS,
    "opencode:effort": "high",
    "opencode:ultracode": "on",
  });

  expect(open("opencode").events.find((e) => e.type === "ready")?.configOptions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "ultracode", currentValue: "on" }),
      expect.objectContaining({ id: "model", currentValue: OPUS }),
      expect.objectContaining({ id: "effort", currentValue: "high" }),
    ]),
  );
  expect(open("claude").events.find((e) => e.type === "ready")?.configOptions).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: "ultracode", currentValue: "off" })]),
  );
});

it("rejects unoffered legacy modes without remembering them as config defaults", async () => {
  const { send, messages } = await setup();
  send({ type: "session/new", agentId: "opencode" });
  const focus = messages.findLast((m) => m.type === "session/focus");
  if (!focus) throw new Error("No focused chat");
  send({ type: "session/mode", sessionId: focus.sessionId, modeId: "plan" });
  send({ type: "session/mode", sessionId: focus.sessionId, modeId: "invalid" });
  expect(messages.filter((m) => m.type === "session/events").flatMap((m) => m.events)).toEqual([
    expect.objectContaining({
      update: { sessionUpdate: "current_mode_update", currentModeId: "plan" },
    }),
  ]);
  expect(messages.some((m) => m.type === "prefs")).toBe(false);
});

it("scans and saves fixture agents, keeping the first agent as the default after adding more", async () => {
  const { send, messages } = await setup("?agents=0");
  send({ type: "ready" });
  send({ type: "agents/scan" });
  expect(messages.findLast((m) => m.type === "agents/found")?.suggestions).toContainEqual(
    expect.objectContaining({ id: "cline", command: "/home/me/.local/bin/cline", added: false }),
  );
  send({ type: "agents/dismiss", ids: ["agy"] });
  send({ type: "agents/add", ids: ["cline", "agy", "goose"] });
  send({ type: "agents/add", ids: ["opencode", "cline"] });
  const state = messages.findLast((m) => m.type === "agents");
  expect(state?.defaultAgentId).toBe("goose");
  expect(state?.agents.map((agent) => agent.id)).toEqual(["goose", "cline", "opencode"]);
  expect(
    messages
      .findLast((m) => m.type === "agents/found")
      ?.suggestions.filter((s) => !s.added)
      .map((s) => s.id),
  ).toEqual(["codev"]);
  send({ type: "ready" });
  expect(messages.findLast((m) => m.type === "init")?.defaultAgentId).toBe("goose");
  expect(messages.some((m) => m.type === "session/focus")).toBe(false);
});

it("handles agent settings and closes a removed agent's open chat", async () => {
  const { send, messages } = await setup("?agents=0");
  send({ type: "ready" });
  send({ type: "agent-settings/read" });
  const settings = () =>
    messages.findLast((message) => message.type === "agent-settings")?.settings;
  expect(settings()?.agents).toEqual([]);
  send({ type: "agents/dismiss", ids: ["codev"] });
  send({ type: "agents/scan", includeDismissed: true });
  expect(messages.findLast((message) => message.type === "agents/found")).toMatchObject({
    includeDismissed: true,
    suggestions: expect.arrayContaining([expect.objectContaining({ id: "codev", added: false })]),
  });
  send({ type: "agent-settings/change", requestId: "add", change: { kind: "add", id: "codev" } });
  expect(settings()?.agents).toEqual([
    expect.objectContaining({ id: "codev", command: "codev", args: ["acp"] }),
  ]);
  expect(messages.findLast((m) => m.type === "agents")?.defaultAgentId).toBe("codev");
  send({ type: "session/new", agentId: "codev" });
  const focus = messages.findLast((m) => m.type === "session/focus");
  expect(focus?.sessionId).toBeTruthy();
  send({
    type: "agent-settings/change",
    requestId: "remove",
    change: { kind: "remove", id: "codev" },
  });
  expect(messages).toContainEqual({ type: "session/removed", sessionId: focus?.sessionId });
  expect(settings()?.agents).toEqual([]);
  expect(messages.at(-1)).toEqual({
    type: "agent-settings/result",
    requestId: "remove",
    saved: true,
  });
});

it("lets the sign-in fixture become ready only with its offered method", async () => {
  vi.useFakeTimers();
  const { send, messages } = await setup();
  const status = () => messages.findLast((m) => m.type === "agent")?.agent.status;
  send({ type: "agent/start", agentId: "aider" });
  vi.runAllTimers();
  send({ type: "agent/authenticate", agentId: "aider", methodId: "unoffered" });
  expect(status()).toBe("auth_required");
  send({ type: "agent/authenticate", agentId: "aider", methodId: "login" });
  expect(status()).toBe("ready");
  send({ type: "agent/restart", agentId: "aider" });
  vi.runAllTimers();
  expect(status()).toBe("ready");
});

it("uses fuzzy fixture search and gives feedback for actions that need VS Code", async () => {
  const { send, messages } = await setup();
  send({ type: "files/search", reqId: 1, query: "  grt  " });
  expect(messages.findLast((m) => m.type === "files/results")).toMatchObject({
    reqId: 1,
    files: [expect.objectContaining({ name: "greet.ts" })],
  });
  send({ type: "files/search", reqId: 2, query: " " });
  expect(messages.findLast((m) => m.type === "files/results")?.files.slice(0, 2)).toEqual([
    expect.objectContaining({ name: "greet.ts", open: true }),
    expect.objectContaining({ name: "index.ts", open: true }),
  ]);
  send({ type: "file/open", path: "/fake/greet.ts" });
  send({ type: "editor/open" });
  expect(messages.filter((m) => m.type === "toast").map((m) => m.message)).toEqual([
    expect.stringContaining("/fake/greet.ts"),
    expect.stringContaining("the VS Code editor"),
  ]);
});

it("keeps marks separate by agent and favorites separate from remembered choices", async () => {
  const { send, messages } = await setup("?agents=0");
  send({ type: "marks/pin", agentId: "goose", sessionId: "same", pinned: true });
  send({ type: "marks/rename", agentId: "cline", sessionId: "same", name: "  My\n chat " });
  send({
    type: "prefs/favorite",
    agentId: "goose",
    configId: "model",
    value: OPUS,
    favorite: true,
  });
  send({
    type: "prefs/favorite",
    agentId: "goose",
    configId: "model",
    value: OPUS,
    favorite: true,
  });
  send({ type: "ready" });
  const init = messages.findLast((m) => m.type === "init");
  expect(init?.marks).toEqual({
    pinned: ['["goose","same"]'],
    names: { '["cline","same"]': "My chat" },
  });
  expect(init?.prefs).toMatchObject({ favorites: { "goose:model": [OPUS] }, defaults: {} });
});
