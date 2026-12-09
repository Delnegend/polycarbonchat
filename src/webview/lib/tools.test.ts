import { detailOf, type DetailPreset } from "@shared/detail";
import type { TimelineItem } from "@shared/session";
import { describe, expect, it } from "vite-plus/test";

import { hiddenActivity, toolView, type ToolItem } from "./tools";

const user: TimelineItem = { kind: "user", id: "u", text: "go", attachments: [] };
const running = (toolKind: "read" | "execute" | "edit", subject: string): ToolItem => ({
  kind: "tool",
  id: `t-${toolKind}`,
  title: subject,
  toolKind,
  status: "in_progress",
  content: [],
  locations: [],
  rawInput: toolKind === "execute" ? { command: subject } : { filePath: subject },
  startedAt: 0,
});

const label = (preset: DetailPreset, items: TimelineItem[]) =>
  hiddenActivity(items, detailOf(preset), true, undefined);

it("treats an agent's tool name as a literal title prefix", () => {
  const tool: ToolItem = {
    ...running("read", ""),
    toolKind: "other",
    name: "Find[Docs]",
    title: "find[docs]  Markdown files",
    rawInput: undefined,
  };
  expect(toolView(tool, undefined).subject).toBe("Markdown files");
  expect(toolView({ ...tool, title: "FindD Markdown files" }, undefined).subject).toBe(
    "FindD Markdown files",
  );
});

describe("hiddenActivity", () => {
  it("stays quiet when the chat already shows the step, so the words are not said twice", () => {
    // Detailed: commands stand on their own line, reads fold into a group that names what is live.
    expect(label("detailed", [user, running("execute", "bun test")])).toBeNull();
    expect(
      label("detailed", [user, running("read", "/a/b.ts"), running("read", "/a/c.ts")]),
    ).toBeNull();
    expect(label("everything", [user, running("execute", "bun test")])).toBeNull();
    expect(label("compact", [user, running("execute", "bun test")])).toBeNull();
  });

  it("names the step when the chat hides it", () => {
    expect(label("messages", [user, running("execute", "bun test")])).toBe("Running bun test");
    expect(label("quiet", [user, running("execute", "bun test")])).toBe("Running bun test");
  });

  it("says nothing when nothing is in progress", () => {
    expect(label("messages", [user])).toBeNull();
  });
});
