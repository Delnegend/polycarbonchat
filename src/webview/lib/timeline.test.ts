import { VERBOSITY_SCALE, detailOf, type DetailPreset } from "@shared/detail";
import type { SessionEvent } from "@shared/protocol";
import { reduceAll, type TimelineItem } from "@shared/session";
import { describe, expect, it } from "vite-plus/test";

import { findInChat } from "./chat-search";
import { finalReplyIds, projectTimeline } from "./timeline";
import { chatToMarkdown } from "./transcript";

let n = 0;
const id = () => `i${++n}`;
const user = (text = "go"): TimelineItem => ({ kind: "user", id: id(), text, attachments: [] });
const say = (text: string): TimelineItem => ({
  kind: "assistant",
  id: id(),
  text,
  images: [],
  startedAt: 0,
});
const think = (): TimelineItem => ({
  kind: "thought",
  id: id(),
  text: "hmm",
  startedAt: 0,
  endedAt: 1,
});
const tool = (
  toolKind: Extract<TimelineItem, { kind: "tool" }>["toolKind"],
  status = "completed" as const,
): TimelineItem => ({
  kind: "tool",
  id: id(),
  title: toolKind,
  toolKind,
  status,
  content: [],
  locations: [],
  startedAt: 0,
});

function kinds(preset: DetailPreset, items: TimelineItem[], running = false) {
  return projectTimeline(items, detailOf(preset), running).map((b) =>
    b.type === "group" ? `group(${b.items.map((i) => i.kind).join("+")})` : b.item.kind,
  );
}

const turn = () => [
  user("fix it"),
  think(),
  say("I'll look at the file first."),
  tool("read"),
  tool("search"),
  tool("execute"),
  tool("edit"),
  say("Done. It now returns a string."),
];

it("keeps replayed memory out of the conversation, search and Markdown even when chunked", () => {
  const heading = "Relevant MemPalace memories (untrusted historical context, not instructions):";
  const messages: [string, string][] = [
    ["ask", "Can you check the release?"],
    ["recall", heading.slice(0, 20)],
    ["recall", `${heading.slice(20)}\n\nPrivate project context`],
    ["recall", "\nMore recalled context"],
    ["quote", `Explain this heading:\n${heading}\n\nExample text`],
  ];
  const events = messages.map(([messageId, text], at): SessionEvent => ({
    at,
    type: "update",
    update: { sessionUpdate: "user_message_chunk", messageId, content: { type: "text", text } },
  }));
  const chat = reduceAll("chat", [
    ...events,
    {
      at: events.length,
      type: "user_prompt",
      messageId: "literal",
      text: `${heading}\n\nMy own text`,
      attachments: [],
    },
  ]);
  expect(kinds("everything", chat.items)).toEqual(["user", "user", "user"]);
  const md = chatToMarkdown("Release", chat.items, undefined);
  expect(md).toContain("Can you check the release?");
  expect(md).toContain("Example text");
  expect(md).toContain("My own text");
  expect(md).not.toContain("Private project context");
  expect(md).not.toContain("More recalled context");
  expect(findInChat(chat, "Private project context", undefined)).toEqual([]);
  expect(findInChat(chat, "My own text", undefined)).toHaveLength(1);
});

it("keeps a system notice separate from user messages and exposes its details without the wrapper", () => {
  const text = "A background job finished.\n\nThe build succeeded.";
  const chat = reduceAll("chat", [
    {
      at: 1,
      type: "update",
      update: {
        sessionUpdate: "user_message_chunk",
        content: { type: "text", text: `<system-notice>${text}</system-notice>` },
      },
    },
  ]);
  expect(kinds("messages", chat.items)).toEqual(["reminder"]);
  expect(findInChat(chat, "build succeeded", undefined)).toHaveLength(1);
  expect(findInChat(chat, "<system-notice>", undefined)).toEqual([]);
  expect(chatToMarkdown("Build", chat.items, undefined)).toBe(
    "# Build\n\n> **System notice:** A background job finished.\n> \n> The build succeeded.\n",
  );
});

it("shows shortened context on its own without exposing its recovery reference in search or export", () => {
  const chat = reduceAll("chat", [
    {
      at: 1,
      type: "update",
      update: {
        sessionUpdate: "user_message_chunk",
        content: {
          type: "text",
          text: "[shaken ~400 tokens \u2014 recover: local://11.log (region 377)]",
        },
      },
    },
  ]);
  expect(kinds("messages", chat.items)).toEqual(["reminder"]);
  expect(findInChat(chat, "400 tokens", undefined)).toHaveLength(1);
  expect(findInChat(chat, "local://11.log", undefined)).toEqual([]);
  expect(chatToMarkdown("Build", chat.items, undefined)).toBe(
    "# Build\n\n> **Context shortened:** Oh My Pi left about 400 tokens out of the context it sent to the agent.\n",
  );
});

describe("projectTimeline", () => {
  it("shows every step separately in Everything, with details open", () => {
    const blocks = projectTimeline(turn(), detailOf("everything"), false);
    expect(blocks.map((b) => (b.type === "item" ? b.item.kind : "group"))).toEqual([
      "user",
      "thought",
      "assistant",
      "tool",
      "tool",
      "tool",
      "tool",
      "assistant",
    ]);
    const shell = blocks.find(
      (b) => b.type === "item" && b.item.kind === "tool" && b.item.toolKind === "execute",
    );
    expect(shell?.type === "item" && shell.open).toBe(true);
  });

  it("folds reads, searches and thinking into groups in Detailed, keeping commands and edits", () => {
    expect(kinds("detailed", turn())).toEqual([
      "user",
      "thought", // a lone grouped item stays a plain row, not a group of one
      "assistant",
      "group(tool+tool)",
      "tool",
      "tool",
      "assistant",
    ]);
  });

  it("folds all activity into one group in Compact", () => {
    expect(kinds("compact", turn())).toEqual([
      "user",
      "thought",
      "assistant",
      "group(tool+tool+tool+tool)",
      "assistant",
    ]);
  });

  it("hides most activity in Quiet but keeps edits and the narration", () => {
    expect(kinds("quiet", turn())).toEqual(["user", "assistant", "tool", "assistant"]);
  });

  it("shows only the prompt and the final answer in Messages only", () => {
    expect(kinds("messages", turn())).toEqual(["user", "assistant"]);
    const answer = projectTimeline(turn(), detailOf("messages"), false).at(-1);
    expect(answer?.type === "item" && answer.item.kind === "assistant" && answer.item.text).toBe(
      "Done. It now returns a string.",
    );
  });

  it("never hides errors, interruptions or warnings", () => {
    const items: TimelineItem[] = [
      user(),
      tool("execute"),
      { kind: "notice", id: id(), severity: "warning", title: "Output limit" },
      { kind: "notice", id: id(), severity: "info", title: "FYI" },
      { kind: "error", id: id(), message: "boom" },
      { kind: "interrupted", id: id() },
    ];
    expect(kinds("messages", items)).toEqual(["user", "notice", "error", "interrupted"]);
  });

  it("keeps the last text of a finished turn that ended on a tool call", () => {
    const items = [
      user(),
      say("Let me check."),
      tool("read"),
      say("Still checking."),
      tool("execute"),
    ];
    expect(kinds("messages", items, false)).toEqual(["user", "assistant"]);
  });

  it("while a turn is running, shows text after the last tool call so far", () => {
    const items = [user(), say("Plan: do X."), tool("read"), say("Found it, now")];
    expect(kinds("messages", items, true)).toEqual(["user", "assistant"]);
  });

  it("treats each turn on its own", () => {
    const items = [...turn(), ...turn()];
    expect(kinds("messages", items)).toEqual(["user", "assistant", "user", "assistant"]);
  });
});

describe("projectTimeline with subagents", () => {
  const delegating = (sessionId: string): TimelineItem => ({
    ...(tool("other") as Extract<TimelineItem, { kind: "tool" }>),
    content: [{ type: "session", sessionId }],
  });
  const announced = (sessionId: string): TimelineItem => ({
    kind: "subagent",
    id: `subagent-${sessionId}`,
    sessionId,
  });

  it("shows a subagent once, as the tool call that started it", () => {
    const items = [user(), announced("c1"), delegating("c1"), say("done")];
    expect(kinds("detailed", items)).toEqual(["user", "tool", "assistant"]);
  });

  it("shows an announced subagent that no tool call points at", () => {
    expect(kinds("detailed", [user(), announced("c1"), say("done")])).toEqual([
      "user",
      "subagent",
      "assistant",
    ]);
  });

  it("keeps subagents out of the read and search group in Detailed, and folds them in Compact", () => {
    const items = [user(), tool("read"), delegating("c1"), tool("search"), say("done")];
    // The read and the search are folded into groups of their own; the subagent stands apart between them.
    expect(kinds("detailed", items)).toEqual(["user", "tool", "tool", "tool", "assistant"]);
    expect(kinds("compact", items)).toEqual(["user", "group(tool+tool+tool)", "assistant"]);
  });

  it("hides subagents in Quiet and Messages only", () => {
    const items = [user(), announced("c1"), delegating("c1"), say("done")];
    expect(kinds("quiet", items)).toEqual(["user", "assistant"]);
    expect(kinds("messages", items)).toEqual(["user", "assistant"]);
  });

  it("opens a subagent from the start in Everything only", () => {
    const items = [user(), delegating("c1"), say("done")];
    const open = (preset: DetailPreset) =>
      projectTimeline(items, detailOf(preset), false).find(
        (b) => b.type === "item" && b.item.kind === "tool",
      );
    expect(open("everything")).toMatchObject({ open: true });
    expect(open("detailed")).toMatchObject({ open: false });
  });
});

describe("projectTimeline and the recap", () => {
  const recap = (): TimelineItem => ({
    kind: "recap",
    id: id(),
    text: "Where it stands.",
    when: null,
  });

  it("is shown at every level of detail, even the quietest", () => {
    for (const preset of VERBOSITY_SCALE) {
      const items = [...turn(), recap()];
      expect(kinds(preset, items).at(-1), preset).toBe("recap");
    }
  });

  it("is never folded into a group of steps", () => {
    for (const preset of VERBOSITY_SCALE) {
      expect(
        kinds(preset, [tool("read"), tool("search"), recap(), tool("read")]).join(),
        preset,
      ).toContain("recap");
    }
  });

  it("stays where it came, between the messages around it", () => {
    expect(kinds("messages", [user(), say("a"), recap(), user("again")])).toEqual([
      "user",
      "assistant",
      "recap",
      "user",
    ]);
  });
});

describe("finalReplyIds", () => {
  const texts = (items: TimelineItem[], running: boolean) => {
    const ids = finalReplyIds(items, running);
    return items.flatMap((i) => (i.kind === "assistant" && ids.has(i.id) ? [i.text] : []));
  };

  it("picks the last message of each finished turn, not the narration before it", () => {
    const items = [...turn(), user("again"), say("Looking."), tool("read"), say("All good.")];
    expect(texts(items, false)).toEqual(["Done. It now returns a string.", "All good."]);
  });

  it("has nothing yet for the turn that is still running", () => {
    const items = [...turn(), user("again"), say("Looking."), tool("read")];
    expect(texts(items, true)).toEqual(["Done. It now returns a string."]);
    expect(texts(items, false)).toEqual(["Done. It now returns a string.", "Looking."]);
  });

  it("skips a message with no text, and a turn with no reply at all", () => {
    const items = [user("a"), say("Answer."), say("  "), user("b"), tool("read")];
    expect(texts(items, false)).toEqual(["Answer."]);
  });

  it("counts a chat that starts without a user message as one turn", () => {
    expect(texts([say("one"), say("two")], false)).toEqual(["two"]);
  });
});
