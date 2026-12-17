import type { SessionEventBody } from "@shared/protocol";

import MARKDOWN_SAMPLE from "../markdown-sample.md?raw";
import { MERMAID_SAMPLES } from "../mermaid-samples";
import { CWD, greetEdit, OLD_CODE, SAMPLE_PNG } from "./fixtures";
import { COMMANDS, READY } from "./session-config";

function richScript(): SessionEventBody[] {
  const update = (
    u: Extract<SessionEventBody, { type: "update" }>["update"],
  ): SessionEventBody => ({
    type: "update",
    update: u,
  });
  return [
    READY,
    COMMANDS,
    {
      type: "user_prompt",
      messageId: "m1",
      text: "Convert src/greet.js to TypeScript and make the functions return strings instead of logging. Then run the tests.",
      attachments: [
        { type: "file", path: `${CWD}/src/greet.js`, name: "greet.js" },
        {
          type: "selection",
          path: `${CWD}/src/index.ts`,
          name: "index.ts",
          startLine: 12,
          endLine: 20,
          text: "",
        },
        { type: "image", name: "screenshot.png", mimeType: "image/png", data: SAMPLE_PNG },
      ],
    },
    update({ sessionUpdate: "session_info_update", title: "Convert greet.js to TypeScript" }),
    update({
      sessionUpdate: "agent_thought_chunk",
      content: {
        type: "text",
        text: "The user wants **greet.js** converted. I should read the file first, look at how it is imported, then rewrite it with explicit types.",
      },
    }),
    update({
      sessionUpdate: "tool_call",
      toolCallId: "t1",
      title: "read",
      kind: "read",
      status: "completed",
      locations: [{ path: `${CWD}/src/greet.js` }],
      rawInput: { path: `${CWD}/src/greet.js` },
      content: [
        {
          type: "content",
          content: { type: "text", text: `1: ${OLD_CODE.split("\n").join("\n2: ")}` },
        },
      ],
    }),
    update({
      sessionUpdate: "tool_call",
      toolCallId: "t2",
      title: "grep",
      kind: "search",
      status: "completed",
      rawInput: { pattern: 'from "./greet"' },
    }),
    update({
      sessionUpdate: "tool_call",
      toolCallId: "t3",
      title: "read",
      kind: "read",
      status: "completed",
      locations: [{ path: `${CWD}/src/index.ts`, line: 1 }],
    }),
    update({
      sessionUpdate: "agent_message_chunk",
      messageId: "a1",
      content: {
        type: "text",
        text: "Two files use it. I'll rewrite `src/greet.js` as TypeScript, keeping the same exports so `src/index.ts` keeps working.",
      },
    }),
    update(greetEdit("t4", "completed")),
    update({
      sessionUpdate: "tool_call",
      toolCallId: "t5",
      title: "bash",
      kind: "execute",
      status: "completed",
      rawInput: { command: "bun test", description: "Run the test suite" },
      content: [{ type: "terminal", terminalId: "term-1" }],
    }),
    {
      type: "terminal",
      terminal: {
        terminalId: "term-1",
        command: "bun test",
        output:
          "\u001b[1mbun test\u001b[0m v1.4.4\n\nsrc/greet.test.ts:\n\u001b[32m✓\u001b[0m greet returns a greeting [0.4ms]\n\u001b[32m✓\u001b[0m farewell returns a goodbye [0.1ms]\n\n 2 pass\n 0 fail\nRan 2 tests across 1 file. [18.00ms]\n",
        truncated: false,
        exitStatus: { exitCode: 0 },
      },
    },
    update({
      sessionUpdate: "plan",
      entries: [
        { content: "Read greet.js and its callers", priority: "high", status: "completed" },
        { content: "Rewrite as TypeScript", priority: "high", status: "completed" },
        { content: "Run the tests", priority: "medium", status: "completed" },
        { content: "Update the README example", priority: "low", status: "pending" },
      ],
    }),
    update({
      sessionUpdate: "agent_message_chunk",
      messageId: "a2",
      content: {
        type: "text",
        text: [
          "Done. `src/greet.js` is now `src/greet.ts` and both functions **return** a string:",
          "",
          "```ts",
          "export function greet(name: string): string {",
          "  return `Hello, ${name}!`;",
          "}",
          "```",
          "",
          "| Check | Result |",
          "| --- | --- |",
          "| Tests | 2 passed |",
          "| Type check | clean |",
          "",
          "- Callers in `src/index.ts:12` already used the return value, so nothing else changed.",
          "- The README example still logs the result; say the word and I'll update it.",
        ].join("\n"),
      },
    }),
    update({
      sessionUpdate: "usage_update",
      used: 18420,
      size: 200000,
      cost: { amount: 0.0421, currency: "USD" },
    }),
    { type: "turn_end", stopReason: "end_turn" },
  ];
}

/** A chat whose answers are all showcase material, so every kind of formatting can be looked at in one place. */
function showcaseScript(
  title: string,
  prompt: string,
  answers: { id: string; text: string }[],
): SessionEventBody[] {
  return [
    READY,
    { type: "user_prompt", messageId: "m1", text: prompt, attachments: [] },
    { type: "update", update: { sessionUpdate: "session_info_update", title } },
    ...answers.map(({ id, text }): SessionEventBody => ({
      type: "update",
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: id,
        content: { type: "text", text },
      },
    })),
    { type: "turn_end", stopReason: "end_turn" },
  ];
}

/** Every kind of markdown in one answer. */
function markdownScript(): SessionEventBody[] {
  return showcaseScript(
    "Every kind of markdown",
    [
      "Show me every kind of **Markdown** you can write, including inline math like $a^2 + b^2 = c^2$ and a displayed equation:",
      "",
      "$$",
      String.raw`\sum_{k=1}^{n} k = \frac{n(n+1)}{2}`,
      "$$",
    ].join("\n"),
    [{ id: "md", text: MARKDOWN_SAMPLE }],
  );
}

/** One answer per Mermaid diagram type, each a fenced `mermaid` block under a heading. */
function mermaidScript(): SessionEventBody[] {
  return showcaseScript(
    "Every kind of Mermaid chart",
    "Draw one of every kind of Mermaid diagram.",
    MERMAID_SAMPLES.map(({ name, code }, index) => ({
      id: `mermaid-${index}`,
      text: `### ${name}\n\n\`\`\`mermaid\n${code}\n\`\`\``,
    })),
  );
}

/**
 * The one chat the harness opens with, so there is a single place to look at everything: a long answer with
 * attachments, thinking, tools, a diff, a table and the plan; every kind of markdown; and one of every Mermaid
 * diagram. All of it is finished. The live run (see `playSubagents`) is started after it, so the chat ends
 * mid-turn with helpers working and a permission question waiting.
 */
export function everythingScript(): SessionEventBody[] {
  // Each script starts with the same settings; one is enough.
  const withoutReady = (script: SessionEventBody[]) => script.filter((e) => e.type !== "ready");
  return [
    READY,
    {
      type: "update",
      update: {
        sessionUpdate: "user_message_chunk",
        messageId: "workspace-reminder",
        content: {
          type: "text",
          text: "<system-reminder>\nThe workspace uses Bun. Run `bun test` before handing back changes.\n</system-reminder>",
        },
      },
    },
    {
      type: "update",
      update: {
        sessionUpdate: "user_message_chunk",
        messageId: "jobs-notice",
        content: {
          type: "text",
          text: '<system-notice id="jobs">2 background jobs have completed.\n\nThe build and test jobs are ready to review.\n</system-notice>',
        },
      },
    },
    ...withoutReady(richScript()),
    ...withoutReady(markdownScript()),
    ...withoutReady(mermaidScript()),
    // A problem some agents report as a plain reply that opens with a warning sign.
    {
      type: "update",
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "quota-warning",
        content: {
          type: "text",
          text: "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 59h34m36s.",
        },
      },
    },
    { type: "update", update: { sessionUpdate: "session_info_update", title: "Everything" } },
  ];
}

/** What the live run at the end of the combined chat is asked. */
export const LIVE_PROMPT =
  "Check how errors are handled in the API layer and make sure the tests still pass.";

/** What a chat opened from the history shows: one old exchange. */
export function earlierChatScript(meta: {
  agentId: string;
  title: string;
  updatedAt: string;
}): SessionEventBody[] {
  const events: SessionEventBody[] = [
    READY,
    COMMANDS,
    {
      type: "update",
      update: {
        sessionUpdate: "user_message_chunk",
        messageId: "earlier-request",
        content: { type: "text", text: `${meta.title}.` },
      },
    },
    {
      type: "update",
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "earlier-reply",
        content: {
          type: "text",
          text: `I finished the earlier request: ${meta.title.toLowerCase()}.`,
        },
      },
    },
  ];
  if (meta.agentId === "claude") {
    events.push({
      type: "recap",
      id: "mock-recap",
      text: `Goal: ${meta.title}. The requested work is complete; the next step is to review it.`,
      when: meta.updatedAt,
    });
  }
  return events;
}

/** What a new, empty chat starts with. */
export const blankScript = (): SessionEventBody[] => [READY, COMMANDS];
