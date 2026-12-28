import { describe, expect, it, vi } from "vite-plus/test";

import type { AgentConnection } from "../agent-connection";
import { claude, REWIND_REFUSALS } from "./claude";
import { harnessFor } from "./index";

describe("claude.matches", () => {
  it("knows the adapter however it is launched", () => {
    for (const config of [
      { id: "claude" },
      { id: "claude", command: "bunx", args: ["@agentclientprotocol/claude-agent-acp"] },
      {
        id: "claude",
        command: "npx",
        args: ["-y", "@agentclientprotocol/claude-agent-acp@latest"],
      },
      { id: "claude", command: "claude-agent-acp" },
      { id: "claude", command: "/home/me/.bun/bin/claude-agent-acp", args: [] },
      { id: "old", command: "npx", args: ["@zed-industries/claude-code-acp"] },
    ]) {
      expect(harnessFor({ config })?.id).toBe("claude");
    }
  });

  it("does not take other agents for it", () => {
    for (const config of [
      { id: "claude", command: "claude" },
      { id: "x", command: "npx", args: ["@zed-industries/codex-acp"] },
      { id: "x", command: "opencode", args: ["acp"] },
    ]) {
      expect(claude.matches({ config })).toBe(false);
    }
  });
});

describe("claude's handshake", () => {
  it("declares the three extras that are used, and no more", () => {
    expect(claude.clientMeta).toEqual({
      jetbrains: {
        air: { version: 1, capabilities: ["sessionRewind", "agentFileChangeReport", "asyncTasks"] },
      },
    });
  });

  it("asks for a file report with each message, under an id that is new every time", () => {
    const ids = [claude.promptMeta!(), claude.promptMeta!()].map(
      (meta) =>
        (meta as { jetbrains: { air: { agentFileChangeReportRequest: { requestId: string } } } })
          .jetbrains.air.agentFileChangeReportRequest.requestId,
    );
    expect(ids[0]).not.toBe(ids[1]);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
  });

  it("sends the request in the shape the adapter reads: version 1, and only version and id", () => {
    const meta = claude.promptMeta!() as {
      jetbrains: {
        air: { version: number; agentFileChangeReportRequest: Record<string, unknown> };
      };
    };
    expect(meta.jetbrains.air.version).toBe(1);
    expect(Object.keys(meta.jetbrains.air.agentFileChangeReportRequest).sort()).toEqual([
      "requestId",
      "version",
    ]);
    expect(meta.jetbrains.air.agentFileChangeReportRequest.version).toBe(1);
  });
});

describe("claude.rewind", () => {
  const conn = (answer: unknown) => {
    const request = vi.fn(async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    return { conn: { agent: { request } } as unknown as AgentConnection, request };
  };

  it("asks for the custom call with the chat and the position", async () => {
    const { conn: c, request } = conn({ rewound: true });
    await claude.rewind!(c, "s1", "before:u9");
    expect(request).toHaveBeenCalledWith("_session/rewind", {
      sessionId: "s1",
      cursorId: "before:u9",
    });
  });

  it("is done when the agent says it rewound", async () => {
    await expect(claude.rewind!(conn({ rewound: true }).conn, "s", "c")).resolves.toBeUndefined();
  });

  it("says why in plain words when the agent would not", async () => {
    for (const [reason, text] of Object.entries(REWIND_REFUSALS)) {
      await expect(claude.rewind!(conn({ rewound: false, reason }).conn, "s", "c")).rejects.toThrow(
        text,
      );
    }
  });

  it("says something plain when it would not and gave no known reason", async () => {
    await expect(claude.rewind!(conn({ rewound: false }).conn, "s", "c")).rejects.toThrow(
      "The agent would not go back to that message.",
    );
    await expect(
      claude.rewind!(conn({ rewound: false, reason: "??" }).conn, "s", "c"),
    ).rejects.toThrow("The agent would not go back to that message.");
  });

  it("passes on an error of the call itself", async () => {
    await expect(
      claude.rewind!(conn(new Error("Method not found")).conn, "s", "c"),
    ).rejects.toThrow("Method not found");
  });
});
