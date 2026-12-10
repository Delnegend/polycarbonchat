import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview } from "../../shared/protocol";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./index");

/**
 * A stand-in for the `opencode` program, found under that name so the extension takes it for OpenCode. Run as
 * `opencode api ...` it answers like OpenCode's server (and notes what it was asked in `calls`); anything else starts
 * the fake agent, so the same program is also the agent.
 */
function fakeOpencode(forkId: string) {
  const dir = mkdtempSync(join(tmpdir(), "polycarbonchat-oc-"));
  const calls = join(dir, "calls.txt");
  const messages = JSON.stringify({
    data: [
      { id: "msg_u2", type: "user", text: "second question" },
      { id: "msg_a1", type: "assistant" },
      { id: "msg_u1", type: "user", text: "first question" },
    ],
    cursor: { next: null },
  });
  const script = join(dir, "opencode");
  writeFileSync(
    script,
    `#!/bin/sh
if [ "$1" = "api" ]; then
  echo "$@" >> "${calls}"
  if [ "$2" = "GET" ]; then echo '${messages}'; else echo '{"data":{"id":"${forkId}"}}'; fi
  exit 0
fi
exec "${process.execPath}" "${fixture}" "$@"
`,
  );
  chmodSync(script, 0o755);
  return { script, asked: () => (existsSync(calls) ? readFileSync(calls, "utf8") : "") };
}

async function chat(env: Record<string, string> = {}) {
  const store = join(mkdtempSync(join(tmpdir(), "polycarbonchat-store-")), "sessions.json");
  const oc = fakeOpencode("fake-2");
  testAgents.current = [
    {
      id: "opencode",
      name: "OpenCode",
      command: oc.script,
      args: ["acp"],
      env: { FAKE_MODE: "persist", FAKE_STORE: store, ...env },
    },
  ];
  const { log, lines } = createLog();
  const manager = new AgentManager(createContext(), log);
  const messages: HostToWebview[] = [];
  manager.onMessage((m) => messages.push(m));
  await manager.start("opencode");
  const source = await manager.newSession("opencode");
  // The stand-in returns an agent-side fork that the extension has never opened.
  await manager.prompt(source, "m0", "first question", []);
  const target = "fake-2";
  const saved = JSON.parse(readFileSync(store, "utf8")) as unknown[];
  writeFileSync(
    store,
    JSON.stringify([
      ...saved,
      { id: target, state: { model: "think", effort: "high" }, used: true },
    ]),
  );
  return { manager, messages, source, target, lines, asked: oc.asked };
}

describe("editing a message by opening a new chat as it was before it (OpenCode)", () => {
  it("says OpenCode's messages are edited that way", async () => {
    const { manager } = await chat();
    try {
      expect(manager.agentStates()[0]?.editing).toBe("fork");
    } finally {
      manager.dispose();
    }
  });

  it("asks OpenCode for the message, forks before it, and loads that new chat", async () => {
    const { manager, source, target, lines, asked } = await chat();
    try {
      expect(manager.snapshot(target)).toBeNull();
      const id = await manager.editFork(source, 1, "first question");
      expect(id).toBe(target);
      const text = asked();
      expect(text).toContain(`GET /api/session/${source}/message?limit=100`);
      expect(text).toContain(`POST /api/session/${source}/fork -d {"before":"msg_u1"}`);
      expect(manager.snapshot(target)?.meta).toMatchObject({ agentId: "opencode", live: true });
      expect(manager.snapshot(target)?.events).toContainEqual(
        expect.objectContaining({
          type: "update",
          update: expect.objectContaining({ sessionUpdate: "user_message_chunk" }),
        }),
      );
      await vi.waitFor(() =>
        expect(lines.flatMap((chunk) => chunk.replace(/^\[opencode\] /, "").split("\n"))).toContain(
          `session-loaded ${target}`,
        ),
      );
    } finally {
      manager.dispose();
    }
  });

  it("leaves the chat that was edited as it was", async () => {
    const { manager, source } = await chat();
    try {
      await manager.editFork(source, 1, "first question");
      expect(manager.snapshot(source)?.events.some((e) => e.type === "user_prompt")).toBe(true);
      expect(manager.snapshot(source)?.events.some((e) => e.type === "rewound")).toBe(false);
    } finally {
      manager.dispose();
    }
  });

  it("makes nothing when the message is not the one OpenCode holds", async () => {
    const { manager, messages, source, asked } = await chat();
    try {
      await expect(manager.editFork(source, 0, "first question")).rejects.toThrow(
        "not the one shown here",
      );
      expect(asked()).not.toContain("POST");
      expect(messages.some((m) => m.type === "session/focus" && m.sessionId === "fake-2")).toBe(
        false,
      );
    } finally {
      manager.dispose();
    }
  });

  it("is refused for a chat that is not open", async () => {
    const { manager } = await chat();
    try {
      await expect(manager.editFork("nope", 0, "x")).rejects.toThrow("no longer open");
    } finally {
      manager.dispose();
    }
  });

  it("is refused for an agent that edits another way", async () => {
    testAgents.current = [
      { id: "plain", name: "Plain", command: "bun", args: [fixture], env: { FAKE_MODE: "ok" } },
    ];
    const manager = new AgentManager(createContext(), createLog().log);
    try {
      const id = await manager.newSession("plain");
      await expect(manager.editFork(id, 0, "x")).rejects.toThrow(
        "cannot go back to an earlier message",
      );
    } finally {
      manager.dispose();
    }
  });
});
