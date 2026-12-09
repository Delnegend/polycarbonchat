import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { harnessFor } from ".";
import type { SessionMeta } from "../../shared/protocol";
import { omp, ompChatIsEmpty, ompSessionsDir } from "./omp";

const record = (type: string, extra: object = {}) => JSON.stringify({ type, id: "x", ...extra });
const file = (...lines: string[]) => lines.join("\n") + "\n";

const setup = [
  record("title", { title: "" }),
  record("session", { cwd: "/w" }),
  record("model_change", { model: "m" }),
  record("thinking_level_change", { thinkingLevel: "high" }),
];

describe("ompChatIsEmpty", () => {
  it("is true for a chat that is only setup", () => {
    expect(ompChatIsEmpty(file(...setup))).toBe(true);
    expect(
      ompChatIsEmpty(file(...setup, record("service_tier_change", { serviceTier: "x" }))),
    ).toBe(true);
  });

  it("ignores the note Oh My Pi adds each time a chat is opened, however many there are", () => {
    const opened = Array.from({ length: 50 }, () =>
      record("custom", { customType: "session_activation" }),
    );
    expect(ompChatIsEmpty(file(...setup, ...opened))).toBe(true);
  });

  it("is false once there is a message, whoever wrote it", () => {
    expect(ompChatIsEmpty(file(...setup, record("message", { role: "user" })))).toBe(false);
    expect(ompChatIsEmpty(file(...setup, record("custom_message")))).toBe(false);
  });

  it("is false for anything it does not recognise, so a real chat is never hidden by mistake", () => {
    // A chat that called a model but saved no message has usage records.
    expect(ompChatIsEmpty(file(...setup, record("model_usage")))).toBe(false);
    expect(ompChatIsEmpty(file(...setup, record("custom", { customType: "something_else" })))).toBe(
      false,
    );
    expect(ompChatIsEmpty(file(...setup, record("compaction")))).toBe(false);
  });

  it("is false for a file it cannot read or that is not a chat", () => {
    expect(ompChatIsEmpty("")).toBe(false);
    expect(ompChatIsEmpty("\n\n")).toBe(false);
    expect(ompChatIsEmpty(file(...setup, "{ not json"))).toBe(false);
    expect(ompChatIsEmpty(file(...setup, JSON.stringify({ no: "type" })))).toBe(false);
    expect(ompChatIsEmpty(file(...setup, "42"))).toBe(false);
  });
});

const agent = (
  extra: { args?: string[]; env?: Record<string, string>; command?: string } = {},
) => ({
  config: {
    id: "omp",
    command: extra.command ?? "omp",
    args: extra.args ?? ["acp"],
    env: extra.env,
  },
  info: { name: "omp" },
});

describe("ompSessionsDir", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is under the user's home by default", () => {
    vi.stubEnv("PI_CODING_AGENT_DIR", "");
    vi.stubEnv("OMP_PROFILE", "");
    expect(ompSessionsDir(agent(), "/home/me")).toBe("/home/me/.omp/agent/sessions");
  });

  it("follows PI_CODING_AGENT_DIR, from the agent's settings first and then the environment", () => {
    vi.stubEnv("OMP_PROFILE", "");
    vi.stubEnv("PI_CODING_AGENT_DIR", "/from/env");
    expect(ompSessionsDir(agent(), "/home/me")).toBe("/from/env/sessions");
    expect(
      ompSessionsDir(agent({ env: { PI_CODING_AGENT_DIR: "/from/settings" } }), "/home/me"),
    ).toBe("/from/settings/sessions");
  });

  it("follows --session-dir, both ways of writing it", () => {
    vi.stubEnv("OMP_PROFILE", "");
    expect(ompSessionsDir(agent({ args: ["acp", "--session-dir", "/custom"] }), "/home/me")).toBe(
      "/custom",
    );
    expect(ompSessionsDir(agent({ args: ["acp", "--session-dir=/custom"] }), "/home/me")).toBe(
      "/custom",
    );
  });

  it("gives up when a profile is in use, because it does not know where that keeps its chats", () => {
    vi.stubEnv("OMP_PROFILE", "");
    expect(ompSessionsDir(agent({ args: ["acp", "--profile", "work"] }), "/home/me")).toBeNull();
    expect(ompSessionsDir(agent({ args: ["acp", "--profile=work"] }), "/home/me")).toBeNull();
    expect(ompSessionsDir(agent({ env: { OMP_PROFILE: "work" } }), "/home/me")).toBeNull();
  });
});

describe("harnessFor", () => {
  it("recognises Oh My Pi by what it calls itself, or by how it is launched", () => {
    expect(harnessFor({ config: { id: "x", command: "bun" }, info: { name: "omp" } })?.id).toBe(
      "omp",
    );
    expect(
      harnessFor({ config: { id: "x", command: "/home/me/.bun/bin/omp", args: ["acp"] } })?.id,
    ).toBe("omp");
    expect(harnessFor({ config: { id: "x", command: "C:\\tools\\omp.exe" } })?.id).toBe("omp");
  });

  it("leaves other agents alone", () => {
    expect(
      harnessFor({ config: { id: "claude", command: "npx" }, info: { name: "claude-agent-acp" } }),
    ).toBeUndefined();
    expect(harnessFor({ config: { id: "x", command: "/usr/bin/ompx" } })).toBeUndefined();
    expect(harnessFor({ config: { id: "codex", command: "codex-acp" } })).toBeUndefined();
  });
});

describe("omp.filterHistory", () => {
  /** A folder laid out like Oh My Pi's: one folder per project, one file per chat, named by time and id. */
  function storage(chats: Record<string, { folder: string; content: string }>) {
    const root = mkdtempSync(join(tmpdir(), "polycarbonchat-omp-"));
    for (const [id, { folder, content }] of Object.entries(chats)) {
      mkdirSync(join(root, "sessions", folder), { recursive: true });
      writeFileSync(
        join(root, "sessions", folder, `2026-12-05T20-00-00-000Z_${id}.jsonl`),
        content,
      );
    }
    return root;
  }
  const meta = (sessionId: string, live = false): SessionMeta => ({
    sessionId,
    agentId: "omp",
    cwd: "/w",
    live,
  });
  const ids = (sessions: SessionMeta[]) => sessions.map((s) => s.sessionId);

  it("hides chats with nothing in them and keeps the rest", async () => {
    const root = storage({
      empty: { folder: "-projects-a", content: file(...setup) },
      opened: {
        folder: "-projects-a",
        content: file(...setup, record("custom", { customType: "session_activation" })),
      },
      talked: {
        folder: "-projects-b",
        content: file(...setup, record("message", { role: "user" })),
      },
      mystery: { folder: "-projects-b", content: file(...setup, record("model_usage")) },
    });
    const all = ["empty", "opened", "talked", "mystery"].map((id) => meta(id));
    const shown = await omp.filterHistory!(all, agent({ env: { PI_CODING_AGENT_DIR: root } }));
    expect(ids(shown)).toEqual(["talked", "mystery"]);
  });

  it("never hides a chat that is open now, or one it cannot find a file for", async () => {
    const root = storage({ empty: { folder: "-p", content: file(...setup) } });
    const all = [meta("empty", true), meta("nofile")];
    const shown = await omp.filterHistory!(all, agent({ env: { PI_CODING_AGENT_DIR: root } }));
    expect(ids(shown)).toEqual(["empty", "nofile"]);
  });

  it("keeps a large file whose prefix has no prompt", async () => {
    const big = file(...setup) + " ".repeat(70 * 1024);
    const root = storage({ big: { folder: "-p", content: big } });
    const shown = await omp.filterHistory!(
      [meta("big")],
      agent({ env: { PI_CODING_AGENT_DIR: root } }),
    );
    expect(ids(shown)).toEqual(["big"]);
  });

  it("uses an early text prompt in a large file, not injected context or attachment data", async () => {
    const root = storage({
      big: {
        folder: "-p",
        content: file(
          ...setup,
          record("custom_message", { content: "Environment context" }),
          record("message", {
            message: { role: "user", content: [{ type: "image", data: "abc" }] },
          }),
          record("message", {
            message: {
              role: "user",
              content: [{ type: "text", text: "  Update the README\nDetails" }],
            },
          }),
          record("message", { message: { role: "assistant", content: "a".repeat(70 * 1024) } }),
        ),
      },
    });
    const all = [{ ...meta("big"), title: "New session" }];
    const shown = await omp.filterHistory!(all, agent({ env: { PI_CODING_AGENT_DIR: root } }));
    expect(shown).toEqual([{ ...all[0], promptTitle: "Update the README" }]);
  });

  it("leaves an agent title in place and skips a prompt record cut off by the read limit", async () => {
    const prompt = record("message", { message: { role: "user", content: "a".repeat(70 * 1024) } });
    const root = storage({
      named: {
        folder: "-p",
        content: file(
          ...setup,
          record("message", { message: { role: "user", content: "A prompt" } }),
        ),
      },
      cut: { folder: "-p", content: file(...setup, prompt) },
    });
    const all = [{ ...meta("named"), title: "Named by OMP" }, meta("cut")];
    expect(await omp.filterHistory!(all, agent({ env: { PI_CODING_AGENT_DIR: root } }))).toEqual(
      all,
    );
  });

  it("finds a prompt in a flat custom session directory", async () => {
    const root = mkdtempSync(join(tmpdir(), "polycarbonchat-omp-flat-"));
    writeFileSync(
      join(root, "2026-12-05T20-00-00-000Z_chat.jsonl"),
      file(...setup, record("message", { message: { role: "user", content: "Custom folder" } })),
    );
    const shown = await omp.filterHistory!(
      [meta("chat")],
      agent({ args: ["acp", "--session-dir", root] }),
    );
    expect(shown).toEqual([{ ...meta("chat"), promptTitle: "Custom folder" }]);
  });

  it("shows everything when Oh My Pi's folder is not where it was expected", async () => {
    const all = [meta("a"), meta("b")];
    const missing = join(tmpdir(), "polycarbonchat-no-such-folder-xyz");
    expect(
      ids(await omp.filterHistory!(all, agent({ env: { PI_CODING_AGENT_DIR: missing } }))),
    ).toEqual(["a", "b"]);
    expect(
      ids(await omp.filterHistory!(all, agent({ args: ["acp", "--profile", "work"] }))),
    ).toEqual(["a", "b"]);
  });

  it("deletes nothing", async () => {
    const root = storage({ empty: { folder: "-p", content: file(...setup) } });
    await omp.filterHistory!([meta("empty")], agent({ env: { PI_CODING_AGENT_DIR: root } }));
    const { readdirSync } = await import("node:fs");
    expect(readdirSync(join(root, "sessions", "-p"))).toHaveLength(1);
  });
});
