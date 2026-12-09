import { describe, expect, it, vi } from "vite-plus/test";

import type { Attachment } from "../../shared/protocol";
import { AgentManager } from "./index";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => {
  // Vitest hoists this factory before static imports; the test helper must be loaded inside it.
  const { createVscodeMock } = await import("./test-support");
  return createVscodeMock();
});

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;

const attachments: Attachment[] = [
  { type: "file", path: "/project/hello world.ts", name: "hello world.ts" },
  {
    type: "selection",
    path: "/project/hello world.ts",
    name: "hello world.ts",
    startLine: 4,
    endLine: 6,
    text: "const greeting = 'hello';",
  },
  { type: "image", name: "screenshot.png", data: "cG5n", mimeType: "image/png" },
];

const link = {
  type: "resource_link",
  uri: "file:///project/hello%20world.ts",
  name: "hello world.ts",
};

describe("prompt attachments at the ACP boundary", () => {
  it.each([
    [
      "on",
      [
        { type: "text", text: "Explain this" },
        link,
        {
          type: "resource",
          resource: {
            uri: "file:///project/hello%20world.ts#L4-6",
            mimeType: "text/plain",
            text: "const greeting = 'hello';",
          },
        },
        { type: "image", data: "cG5n", mimeType: "image/png" },
      ],
    ],
    [
      "off",
      [
        {
          type: "text",
          text: "Explain this\n\n`/project/hello world.ts:4-6`\n```\nconst greeting = 'hello';\n```",
        },
        link,
      ],
    ],
  ] as const)(
    "sends the useful blocks with image and embedded context %s",
    async (capabilities, expected) => {
      testAgents.current = [
        { id: "agent", command: "bun", args: [fixture], env: { FAKE_ATTACH: capabilities } },
      ];
      const { log, lines } = createLog();
      const manager = new AgentManager(createContext(), log);
      try {
        const id = await manager.newSession("agent");
        await manager.prompt(id, "m1", "Explain this", attachments);
        const prefix = "[agent] prompt-blocks=";
        await vi.waitFor(() => {
          const entry = lines.find((line) => line.startsWith(prefix));
          expect(entry && JSON.parse(entry.slice(prefix.length))).toEqual(expected);
        });
      } finally {
        manager.dispose();
      }
    },
  );
});
