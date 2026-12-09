import type { TimelineItem } from "@shared/session";
import { describe, expect, it } from "vitest";

import { chatToMarkdown } from "./transcript";

const user = (
  text: string,
  attachments: Extract<TimelineItem, { kind: "user" }>["attachments"] = [],
): TimelineItem => ({
  kind: "user",
  id: `u-${text}`,
  text,
  attachments,
});
const assistant = (text: string): TimelineItem => ({
  kind: "assistant",
  id: `a-${text}`,
  text,
  images: [],
  startedAt: 0,
});
const tool = (patch: Partial<Extract<TimelineItem, { kind: "tool" }>>): TimelineItem => ({
  kind: "tool",
  id: `t-${patch.title}`,
  title: "x",
  toolKind: "execute",
  status: "completed",
  content: [],
  locations: [],
  startedAt: 0,
  ...patch,
});

describe("chatToMarkdown", () => {
  it("writes the title, then each message under who wrote it", () => {
    expect(chatToMarkdown("Fix login", [user("hi"), assistant("hello")], undefined)).toBe(
      "# Fix login\n\n## You\n\nhi\n\n## Agent\n\nhello\n",
    );
  });

  it("keeps what the agent wrote exactly, code blocks included", () => {
    const code = "```ts\nconst a = 1;\n```";
    expect(chatToMarkdown("T", [user("q"), assistant(`Here:\n\n${code}`)], undefined)).toContain(
      `Here:\n\n${code}`,
    );
  });

  it("puts the steps the agent took between its words as a list", () => {
    const md = chatToMarkdown(
      "T",
      [
        user("run it"),
        tool({ title: "bun test", rawInput: { command: "bun test" } }),
        tool({ title: "ls", rawInput: { command: "ls" }, status: "failed" }),
        assistant("done"),
      ],
      undefined,
    );
    expect(md).toContain("## Agent\n\n- Run `bun test`\n- Run `ls` (failed)\n\ndone");
  });

  it("shows a step relative to the working folder", () => {
    const md = chatToMarkdown(
      "T",
      [
        user("q"),
        tool({ toolKind: "read", title: "Read", locations: [{ path: "/w/app/src/a.ts" }] }),
      ],
      "/w/app",
    );
    expect(md).toContain("- Read `src/a.ts`");
  });

  it("does not let a step break out of its code span", () => {
    const md = chatToMarkdown(
      "T",
      [user("q"), tool({ title: "echo", rawInput: { command: "echo `date`" } })],
      undefined,
    );
    expect(md).toContain("- Run `echo 'date'`");
  });

  it("names the files attached to a message", () => {
    const md = chatToMarkdown(
      "T",
      [
        user("look", [
          { type: "file", path: "/a/b.ts", name: "b.ts" },
          { type: "image", name: "shot.png", mimeType: "image/png", data: "" },
        ]),
      ],
      undefined,
    );
    expect(md).toContain("_Attached: b.ts, shot.png_");
  });

  it("leaves out the agent's thinking", () => {
    const md = chatToMarkdown(
      "T",
      [
        user("q"),
        { kind: "thought", id: "th", text: "secret musings", startedAt: 0 },
        assistant("a"),
      ],
      undefined,
    );
    expect(md).not.toContain("secret musings");
  });

  it("quotes errors and notes interruptions", () => {
    const md = chatToMarkdown(
      "T",
      [
        user("q"),
        { kind: "error", id: "e", message: "boom\nline two" },
        { kind: "interrupted", id: "i" },
      ],
      undefined,
    );
    expect(md).toContain("> **Error:** boom\n> line two");
    expect(md).toContain("_Interrupted_");
  });

  it("starts a new Agent heading after each message from the user", () => {
    const md = chatToMarkdown(
      "T",
      [user("a"), assistant("b"), user("c"), assistant("d")],
      undefined,
    );
    expect(md.match(/## Agent/g)).toHaveLength(2);
    expect(md.match(/## You/g)).toHaveLength(2);
  });

  it("falls back to a plain title and ends with one line break", () => {
    const md = chatToMarkdown("  \n ", [], undefined);
    expect(md).toBe("# Chat\n");
  });

  it("skips an agent message with no words", () => {
    const md = chatToMarkdown("T", [user("q"), assistant("   ")], undefined);
    expect(md).not.toContain("## Agent");
  });
});

describe("chatToMarkdown and a recap", () => {
  it("quotes it, so it reads as the agent's note and not as something that was said", () => {
    const md = chatToMarkdown(
      "T",
      [user("hi"), { kind: "recap", id: "r", text: "Goal: ship.\nNext: release.", when: null }],
      undefined,
    );
    expect(md).toContain("> **Recap:** Goal: ship.\n> Next: release.");
  });
});
