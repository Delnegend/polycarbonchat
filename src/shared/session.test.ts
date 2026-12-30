import { describe, expect, it } from "vite-plus/test";

import type { SessionEvent, SessionEventBody } from "./protocol";
import { activeNextPrompt, appendEvent, reduceAll } from "./session";

let clock = 1000;
const ev = (body: SessionEventBody): SessionEvent => ({ ...body, at: (clock += 10) });
const chunk = (text: string, messageId?: string): SessionEvent =>
  ev({
    type: "update",
    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text }, messageId },
  });

describe("reduceSession", () => {
  it("starts a turn from a user prompt", () => {
    const state = reduceAll("s", [
      ev({ type: "user_prompt", messageId: "m1", text: "hi", attachments: [] }),
    ]);
    expect(state.running).toBe(true);
    expect(state.items).toMatchObject([{ kind: "user", text: "hi" }]);
  });

  it("joins streamed text into one assistant message", () => {
    const state = reduceAll("s", [chunk("Hel"), chunk("lo")]);
    expect(state.items).toHaveLength(1);
    expect(state.items[0]).toMatchObject({ kind: "assistant", text: "Hello" });
  });

  it("starts a new assistant message when the message id changes or a tool interrupts", () => {
    const withIds = reduceAll("s", [chunk("a", "1"), chunk("b", "2")]);
    expect(withIds.items).toHaveLength(2);

    const withTool = reduceAll("s", [
      chunk("before"),
      ev({
        type: "update",
        update: { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read a.ts", kind: "read" },
      }),
      chunk("after"),
    ]);
    expect(withTool.items.map((i) => i.kind)).toEqual(["assistant", "tool", "assistant"]);
  });

  it("does not repeat an error the agent streamed as a reply", () => {
    const state = reduceAll("s", [
      ev({ type: "user_prompt", messageId: "m1", text: "hi", attachments: [] }),
      chunk("400 BadRequestError: the model fell over"),
      ev({ type: "error", message: "400 BadRequestError: the model fell over" }),
    ]);
    expect(state.items.map((i) => i.kind)).toEqual(["user", "error"]);
    expect(state.running).toBe(false);
  });

  it("keeps a streamed reply that is not the error itself", () => {
    const state = reduceAll("s", [
      ev({ type: "user_prompt", messageId: "m1", text: "hi", attachments: [] }),
      chunk("Partial answer before the failure"),
      ev({ type: "error", message: "the model fell over" }),
    ]);
    expect(state.items.map((i) => i.kind)).toEqual(["user", "assistant", "error"]);
  });

  it("drops a streamed reply that only wraps the error message", () => {
    const state = reduceAll("s", [
      ev({ type: "user_prompt", messageId: "m1", text: "hi", attachments: [] }),
      chunk("400 Codex content is not supported by this translated provider"),
      ev({
        type: "error",
        message:
          "Internal error: Provider request failed: 400 Codex content is not supported by this translated provider (type=invalid_request_error param=unsupported_parameter)",
      }),
    ]);
    expect(state.items.map((i) => i.kind)).toEqual(["user", "error"]);
  });

  it("drops the streamed failure sitting behind a stop notice of the same turn", () => {
    const state = reduceAll("s", [
      ev({ type: "user_prompt", messageId: "m1", text: "hi", attachments: [] }),
      ev({
        type: "update",
        update: { sessionUpdate: "tool_call", toolCallId: "t1", title: "Run", kind: "execute" },
      }),
      chunk("400 BadRequestError: the model fell over"),
      ev({ type: "turn_end", stopReason: "refusal" }),
      ev({
        type: "error",
        message: "Internal error: 400 BadRequestError: the model fell over (type=400)",
      }),
    ]);
    expect(state.items.map((i) => i.kind)).toEqual(["user", "tool", "notice", "error"]);
  });

  it("keeps a genuine answer that sits behind a stop notice", () => {
    const state = reduceAll("s", [
      ev({ type: "user_prompt", messageId: "m1", text: "hi", attachments: [] }),
      ev({
        type: "update",
        update: { sessionUpdate: "tool_call", toolCallId: "t1", title: "Run", kind: "execute" },
      }),
      chunk("Here is what I found"),
      ev({ type: "turn_end", stopReason: "refusal" }),
      ev({
        type: "error",
        message: "Internal error: 400 BadRequestError: the model fell over (type=400)",
      }),
    ]);
    expect(state.items.map((i) => i.kind)).toEqual([
      "user",
      "tool",
      "assistant",
      "notice",
      "error",
    ]);
  });

  it("drops the streamed failure even when the error re-escapes its quotes", () => {
    // A failure carried through JSON arrives with every quote re-escaped (`\"`), so a plain
    // substring match misses it and the chat showed the failure twice.
    const provider = `400 litellm.BadRequestError: Hosted_vllmException - {"error":{"message":"Invalid JSON data: field 'body.input' refused","code":400}} No fallback model group found.`;
    const state = reduceAll("s", [
      ev({ type: "user_prompt", messageId: "m1", text: "hi", attachments: [] }),
      chunk(provider),
      ev({
        type: "error",
        message: `Internal error: Provider request failed: ${provider.replace(/"/g, '\\"')}`,
      }),
    ]);
    expect(state.items.map((i) => i.kind)).toEqual(["user", "error"]);
  });

  it("merges tool call updates into the original call", () => {
    const state = reduceAll("s", [
      ev({
        type: "update",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t1",
          title: "Run tests",
          kind: "execute",
          status: "in_progress",
        },
      }),
      ev({
        type: "update",
        update: { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" },
      }),
    ]);
    expect(state.items).toHaveLength(1);
    expect(state.items[0]).toMatchObject({
      kind: "tool",
      title: "Run tests",
      toolKind: "execute",
      status: "completed",
    });
  });

  it("creates a tool item from an update that arrives without a call", () => {
    const state = reduceAll("s", [
      ev({
        type: "update",
        update: { sessionUpdate: "tool_call_update", toolCallId: "x", status: "failed" },
      }),
    ]);
    expect(state.items[0]).toMatchObject({ kind: "tool", id: "x", status: "failed" });
  });

  it("closes thinking when other content arrives", () => {
    const state = reduceAll("s", [
      ev({
        type: "update",
        update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hmm" } },
      }),
      chunk("answer"),
    ]);
    expect(state.items[0]).toMatchObject({ kind: "thought", text: "hmm" });
    expect(state.items[0]).toHaveProperty("endedAt");
  });

  it("marks running tools as cancelled and adds a marker when a turn is cancelled", () => {
    const state = reduceAll("s", [
      ev({ type: "user_prompt", messageId: "m", text: "go", attachments: [] }),
      ev({
        type: "update",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t",
          title: "sleep",
          status: "in_progress",
        },
      }),
      ev({ type: "turn_end", stopReason: "cancelled" }),
    ]);
    expect(state.running).toBe(false);
    expect(state.items.find((i) => i.kind === "tool")).toMatchObject({ status: "cancelled" });
    expect(state.items.at(-1)?.kind).toBe("interrupted");
  });

  it("tracks permissions until they resolve", () => {
    const request = ev({
      type: "permission_request",
      requestId: "r1",
      toolCall: { toolCallId: "t" },
      options: [{ optionId: "ok", name: "Allow", kind: "allow_once" }],
    });
    const open = reduceAll("s", [request]);
    expect(open.permissions).toHaveLength(1);
    const closed = reduceAll("s", [request, ev({ type: "permission_resolved", requestId: "r1" })]);
    expect(closed.permissions).toHaveLength(0);
  });

  it("applies mode, title, plan and usage updates", () => {
    const state = reduceAll("s", [
      ev({
        type: "ready",
        modes: {
          currentModeId: "ask",
          availableModes: [
            { id: "ask", name: "Ask" },
            { id: "code", name: "Code" },
          ],
        },
      }),
      ev({
        type: "update",
        update: { sessionUpdate: "current_mode_update", currentModeId: "code" },
      }),
      ev({ type: "update", update: { sessionUpdate: "session_info_update", title: "Fix bug" } }),
      ev({
        type: "update",
        update: {
          sessionUpdate: "plan",
          entries: [{ content: "a", priority: "high", status: "pending" }],
        },
      }),
      ev({ type: "update", update: { sessionUpdate: "usage_update", used: 10, size: 100 } }),
    ]);
    expect(state.modes?.currentModeId).toBe("code");
    expect(state.title).toBe("Fix bug");
    expect(state.plan?.entries).toHaveLength(1);
    expect(state.usage).toMatchObject({ used: 10, size: 100 });
  });
});

describe("appendEvent", () => {
  it("folds consecutive text chunks and keeps the reduced result identical", () => {
    const events = [chunk("a"), chunk("b"), chunk("c")];
    const log: SessionEvent[] = [];
    for (const e of events) appendEvent(log, e);
    expect(log).toHaveLength(1);
    expect(reduceAll("s", log).items).toEqual(reduceAll("s", events).items);
  });

  it("keeps only the latest snapshot of each terminal", () => {
    const log: SessionEvent[] = [];
    const snap = (output: string) =>
      ev({
        type: "terminal",
        terminal: { terminalId: "t", command: "ls", output, truncated: false },
      });
    appendEvent(log, snap("a"));
    appendEvent(log, snap("ab"));
    expect(log).toHaveLength(1);
  });
});

describe("subagents", () => {
  const announce = (id: string, extra: object = {}, subagentId?: string): SessionEvent =>
    ev({
      type: "update",
      subagentId,
      update: { sessionUpdate: "subagent_update", sessionId: id, title: "Explore", ...extra },
    });
  const inChild = (id: string, update: object): SessionEvent =>
    ev({ type: "update", subagentId: id, update: update as never });
  const childText = (id: string, text: string): SessionEvent =>
    inChild(id, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

  it("keeps a subagent's steps apart from the chat's own", () => {
    const state = reduceAll("s", [
      announce("c1", { state: { state: "running" } }),
      childText("c1", "looking"),
      chunk("parent says"),
    ]);
    expect(state.subagents.c1).toMatchObject({ title: "Explore", work: "running", parentId: "s" });
    expect(state.subagents.c1?.view.items).toMatchObject([{ kind: "assistant", text: "looking" }]);
    expect(state.items.filter((i) => i.kind === "assistant")).toMatchObject([
      { text: "parent says" },
    ]);
  });

  it("lists a new subagent in the chat once, even if it is announced again", () => {
    const state = reduceAll("s", [announce("c1"), announce("c1", { title: "Renamed" })]);
    expect(state.items.filter((i) => i.kind === "subagent")).toHaveLength(1);
    expect(state.subagents.c1?.title).toBe("Renamed");
  });

  it("keeps what it already knew when an update leaves a field out, and clears it on null", () => {
    const first = announce("c1", { description: "Finds files", capabilities: { cancel: {} } });
    const second = ev({
      type: "update",
      update: { sessionUpdate: "subagent_update", sessionId: "c1" },
    });
    let state = reduceAll("s", [first, second]);
    expect(state.subagents.c1).toMatchObject({
      title: "Explore",
      description: "Finds files",
      cancellable: true,
    });
    state = reduceAll("s", [
      first,
      ev({
        type: "update",
        update: { sessionUpdate: "subagent_update", sessionId: "c1", capabilities: null },
      }),
    ]);
    expect(state.subagents.c1?.cancellable).toBe(false);
  });

  it("puts a nested subagent under the subagent that started it", () => {
    const state = reduceAll("s", [
      announce("c1"),
      announce("g1", {}, "c1"),
      childText("g1", "deep"),
    ]);
    expect(state.subagents.g1).toMatchObject({ parentId: "c1" });
    expect(state.items.some((i) => i.kind === "subagent")).toBe(true);
    expect(state.subagents.c1?.view.items.some((i) => i.kind === "subagent")).toBe(true);
    expect(state.subagents.g1?.view.items).toMatchObject([{ text: "deep" }]);
  });

  it("shows the task it was given as its first line, and not what it sent back", () => {
    const state = reduceAll("s", [
      announce("c1"),
      inChild("c1", {
        sessionUpdate: "session_message",
        messageId: "m1",
        senderSessionId: "s",
        recipientSessionId: "c1",
        content: [{ type: "text", text: "Find the config" }],
      }),
      inChild("c1", {
        sessionUpdate: "session_message",
        messageId: "m2",
        senderSessionId: "c1",
        recipientSessionId: "s",
      }),
      inChild("c1", {
        sessionUpdate: "session_message_chunk",
        messageId: "m2",
        content: { type: "text", text: "Found it" },
      }),
    ]);
    expect(state.subagents.c1?.view.items).toMatchObject([
      { kind: "user", text: "Find the config" },
    ]);
  });

  it("ignores updates for a subagent it was never told about", () => {
    const state = reduceAll("s", [childText("ghost", "hi")]);
    expect(state.subagents).toEqual({});
    expect(state.items).toEqual([]);
  });

  it("stops treating a subagent as working when the turn ends", () => {
    const state = reduceAll("s", [
      announce("c1", { state: { state: "running" } }),
      inChild("c1", {
        sessionUpdate: "tool_call",
        toolCallId: "t",
        title: "Run",
        status: "in_progress",
      }),
      ev({ type: "turn_end", stopReason: "cancelled" }),
    ]);
    expect(state.subagents.c1?.work).toBe("unknown");
    expect(state.subagents.c1?.view.items[0]).toMatchObject({ status: "cancelled" });
  });

  it("reads the stop reason and error a subagent reports", () => {
    const state = reduceAll("s", [
      announce("c1", {
        state: { state: "idle", stopReason: "error", error: { code: 1, message: "boom" } },
      }),
    ]);
    expect(state.subagents.c1).toMatchObject({ work: "idle", stopReason: "error", error: "boom" });
  });

  it("does not fold chunks from different sessions into one message", () => {
    const log: SessionEvent[] = [];
    appendEvent(log, childText("c1", "a"));
    appendEvent(log, chunk("b"));
    appendEvent(log, childText("c1", "c"));
    expect(log).toHaveLength(3);
    const log2: SessionEvent[] = [];
    appendEvent(log2, childText("c1", "a"));
    appendEvent(log2, childText("c1", "b"));
    expect(log2).toHaveLength(1);
  });
});

const readyWithModel = () =>
  ev({
    type: "ready",
    modes: {
      currentModeId: "build",
      availableModes: [
        { id: "build", name: "Build" },
        { id: "plan", name: "Plan" },
      ],
    },
    configOptions: [
      {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: "gpt",
        options: [{ value: "gpt", name: "GPT-6.2-Sol (OpenAI Codex)" }],
      },
    ],
  });

describe("what a sent message remembers", () => {
  const prompt = (text: string) =>
    ev({ type: "user_prompt", messageId: text, text, attachments: [] });

  it("knows the mode and model it was sent in", () => {
    const state = reduceAll("s", [readyWithModel(), prompt("hi")]);
    expect(state.items[0]).toMatchObject({
      kind: "user",
      mode: "Build",
      model: "GPT-6.2-Sol (OpenAI Codex)",
    });
  });

  it("keeps what each message was sent in when the mode changes afterwards", () => {
    const state = reduceAll("s", [
      readyWithModel(),
      prompt("one"),
      ev({ type: "turn_end", stopReason: "end_turn" }),
      ev({
        type: "update",
        update: { sessionUpdate: "current_mode_update", currentModeId: "plan" },
      }),
      prompt("two"),
    ]);
    expect(state.items.map((i) => (i.kind === "user" ? i.mode : null)).filter(Boolean)).toEqual([
      "Build",
      "Plan",
    ]);
  });

  it("has nothing to say about a message that was replayed from the agent's history", () => {
    const state = reduceAll("s", [
      readyWithModel(),
      ev({
        type: "update",
        update: {
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text: "an old question" },
          messageId: "old",
        },
      }),
    ]);
    const [item] = state.items;
    expect(item).toMatchObject({ kind: "user", text: "an old question" });
    expect(item).not.toHaveProperty("mode");
    expect(item).not.toHaveProperty("model");
  });

  it("leaves the mode and model out when the agent offers neither", () => {
    const state = reduceAll("s", [prompt("hi")]);
    expect(state.items[0]).toMatchObject({ kind: "user", text: "hi" });
    expect((state.items[0] as { mode?: string }).mode).toBeUndefined();
    expect((state.items[0] as { model?: string }).model).toBeUndefined();
  });
});

describe("what an agent's reply remembers", () => {
  const prompt = () => ev({ type: "user_prompt", messageId: "m", text: "hi", attachments: [] });
  const reply = (text: string, messageId?: string) =>
    ev({
      type: "update",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text }, messageId },
    });

  it("knows the mode and model it was written in, during a turn", () => {
    const state = reduceAll("s", [readyWithModel(), prompt(), reply("hello")]);
    expect(state.items[1]).toMatchObject({
      kind: "assistant",
      mode: "Build",
      model: "GPT-6.2-Sol (OpenAI Codex)",
    });
  });

  it("keeps the mode and model of each reply when they change between turns", () => {
    const state = reduceAll("s", [
      readyWithModel(),
      prompt(),
      reply("one", "a"),
      ev({ type: "turn_end", stopReason: "end_turn" }),
      ev({
        type: "update",
        update: { sessionUpdate: "current_mode_update", currentModeId: "plan" },
      }),
      prompt(),
      reply("two", "b"),
    ]);
    const modesOfReplies = state.items.flatMap((i) => (i.kind === "assistant" ? [i.mode] : []));
    expect(modesOfReplies).toEqual(["Build", "Plan"]);
  });

  it("has none of them for a reply replayed from the agent's history, outside any turn", () => {
    const state = reduceAll("s", [readyWithModel(), reply("an old answer", "old")]);
    const [item] = state.items;
    expect(item).toMatchObject({ kind: "assistant", text: "an old answer" });
    expect(item).not.toHaveProperty("mode");
    expect(item).not.toHaveProperty("model");
  });

  it("keeps one reply's details when more of it arrives, and does not mix replies up", () => {
    const state = reduceAll("s", [readyWithModel(), prompt(), reply("Hel", "a"), reply("lo", "a")]);
    expect(state.items[1]).toMatchObject({ text: "Hello", mode: "Build" });
  });
});

describe("how long a task took", () => {
  const at = (t: number, body: SessionEventBody): SessionEvent => ({ ...body, at: t });
  const ask = (t: number, text = "q") =>
    at(t, { type: "user_prompt", messageId: text, text, attachments: [] });
  const say = (t: number, text: string, messageId: string) =>
    at(t, {
      type: "update",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text }, messageId },
    });
  const tool = (t: number) =>
    at(t, {
      type: "update",
      update: { sessionUpdate: "tool_call", toolCallId: `t${t}`, title: "Run", kind: "execute" },
    });
  const end = (t: number, stopReason: "end_turn" | "cancelled" | "max_tokens" = "end_turn") =>
    at(t, { type: "turn_end", stopReason });
  const took = (events: SessionEvent[]) =>
    reduceAll("s", events).items.flatMap((i) => (i.kind === "assistant" ? [i.tookMs] : []));

  it("is put on the reply that closes a task, measured from the question to the end", () => {
    expect(took([ask(1000), say(2000, "done", "a"), end(13_000)])).toEqual([12_000]);
  });

  it("is put only on the last reply when the agent speaks several times along the way", () => {
    const events = [
      ask(0),
      say(1000, "Let me look.", "a"),
      tool(2000),
      say(3000, "Now I will change it.", "b"),
      tool(4000),
      say(5000, "All done.", "c"),
      end(9000),
    ];
    expect(took(events)).toEqual([undefined, undefined, 9000]);
  });

  it("belongs to each task: the second question's reply is timed from the second question", () => {
    const events = [
      ask(0),
      say(1000, "one", "a"),
      end(5000),
      ask(10_000),
      say(11_000, "two", "b"),
      end(14_000),
    ];
    expect(took(events)).toEqual([5000, 4000]);
  });

  it("is not put on a task that did not complete: stopped by the user, or cut short", () => {
    expect(took([ask(0), say(1000, "partial", "a"), end(2000, "cancelled")])).toEqual([undefined]);
    expect(took([ask(0), say(1000, "partial", "a"), end(2000, "max_tokens")])).toEqual([undefined]);
  });

  it("is not put on a task that ended with no reply from the agent", () => {
    const state = reduceAll("s", [ask(0), tool(1000), end(3000)]);
    expect(state.items.some((i) => i.kind === "assistant" && i.tookMs !== undefined)).toBe(false);
  });

  it("is not put on an old reply, when a new question got no reply", () => {
    expect(took([ask(0), say(1000, "old", "a"), end(2000), ask(5000), end(6000)])).toEqual([2000]);
  });

  it("is not known for a chat replayed from the agent's history, which has no turns here", () => {
    const events = [say(1000, "an old answer", "old"), end(2000)];
    expect(took(events)).toEqual([undefined]);
  });

  it("is only set when the turn ends, so a task still running has no time yet", () => {
    expect(took([ask(0), say(1000, "working on it", "a")])).toEqual([undefined]);
  });
});

describe("questions in the shape of a form", () => {
  const question = (requestId: string, message = "Which one?"): SessionEventBody => ({
    type: "elicitation_request",
    request: { requestId, mode: "form", message, fields: [] },
  });

  it("wait in the chat until they are answered", () => {
    const state = reduceAll("s", [ev(question("q1"))]);
    expect(state.elicitations.map((q) => q.requestId)).toEqual(["q1"]);
    expect(
      reduceAll("s", [ev(question("q1")), ev({ type: "elicitation_resolved", requestId: "q1" })])
        .elicitations,
    ).toEqual([]);
  });

  it("queue in the order they were asked, and a question asked again replaces itself", () => {
    const state = reduceAll("s", [
      ev(question("q1")),
      ev(question("q2")),
      ev(question("q1", "Which one, really?")),
    ]);
    expect(state.elicitations.map((q) => [q.requestId, q.message])).toEqual([
      ["q2", "Which one?"],
      ["q1", "Which one, really?"],
    ]);
  });

  it("are dropped when the turn ends or fails, as the question is moot", () => {
    expect(
      reduceAll("s", [ev(question("q1")), ev({ type: "turn_end", stopReason: "cancelled" })])
        .elicitations,
    ).toEqual([]);
    expect(
      reduceAll("s", [ev(question("q1")), ev({ type: "error", message: "boom" })]).elicitations,
    ).toEqual([]);
  });

  it("do not make a chat look empty", () => {
    const state = reduceAll("s", [ev(question("q1"))]);
    expect(state.items).toEqual([]);
    expect(state.elicitations).toHaveLength(1);
  });
});

describe("the agent's guess at what the user will say next", () => {
  const suggest = (...texts: string[]): SessionEvent =>
    ev({
      type: "update",
      update: {
        sessionUpdate: "prompt_suggestions_update",
        suggestions: texts.map((text) => ({ prompt: [{ type: "text" as const, text }] })),
      },
    });
  const prompt = (text = "hi") =>
    ev({ type: "user_prompt", messageId: "m", text, attachments: [] });

  it("starts with none, and is the first suggestion the agent gives", () => {
    expect(reduceAll("s", []).nextPrompt).toBeNull();
    expect(reduceAll("s", [suggest("Run the tests", "Show the diff")]).nextPrompt).toBe(
      "Run the tests",
    );
  });

  it("is replaced by a newer list, and taken back by an empty one", () => {
    expect(reduceAll("s", [suggest("a"), suggest("b")]).nextPrompt).toBe("b");
    expect(reduceAll("s", [suggest("a"), suggest()]).nextPrompt).toBeNull();
  });

  it("uses the text of a suggestion, joined by line breaks, and passes over one with none", () => {
    const state = reduceAll("s", [
      ev({
        type: "update",
        update: {
          sessionUpdate: "prompt_suggestions_update",
          suggestions: [
            { prompt: [{ type: "text", text: "   " }] },
            { prompt: [{ type: "image", data: "x", mimeType: "image/png" }] },
            {
              prompt: [
                { type: "text", text: "First line" },
                { type: "resource_link", name: "f", uri: "file:///f" },
                { type: "text", text: "Second line" },
              ],
            },
          ],
        },
      }),
    ]);
    expect(state.nextPrompt).toBe("First line\nSecond line");
  });

  it("is spent when the user sends a prompt, and not when a turn ends", () => {
    expect(reduceAll("s", [suggest("Run the tests"), prompt()]).nextPrompt).toBeNull();
    // It can arrive just before or just after the turn ends, so the end of a turn must not clear it.
    const ended = reduceAll("s", [
      prompt(),
      ev({ type: "turn_end", stopReason: "end_turn" }),
      suggest("Go on"),
    ]);
    expect(ended.nextPrompt).toBe("Go on");
    const before = reduceAll("s", [
      prompt(),
      suggest("Go on"),
      ev({ type: "turn_end", stopReason: "end_turn" }),
    ]);
    expect(before.nextPrompt).toBe("Go on");
  });

  it("ignores what a helper says the user will say next", () => {
    const state = reduceAll("s", [
      ev({
        type: "update",
        subagentId: "child",
        update: {
          sessionUpdate: "prompt_suggestions_update",
          suggestions: [{ prompt: [{ type: "text", text: "no" }] }],
        },
      }),
    ]);
    expect(state.nextPrompt).toBeNull();
  });

  it("is offered only while the agent is idle and nothing is asking for the user", () => {
    const idle = reduceAll("s", [
      prompt(),
      ev({ type: "turn_end", stopReason: "end_turn" }),
      suggest("Run the tests"),
    ]);
    expect(activeNextPrompt(idle)).toBe("Run the tests");
    // Working: a prediction that arrives now is not offered until the work is over.
    const working = reduceAll("s", [prompt(), suggest("Run the tests")]);
    expect(working.nextPrompt).not.toBeNull();
    expect(activeNextPrompt(working)).toBeNull();
    const asked = reduceAll("s", [
      suggest("Run the tests"),
      ev({
        type: "permission_request",
        requestId: "p",
        toolCall: { toolCallId: "t" },
        options: [],
      }),
    ]);
    expect(activeNextPrompt(asked)).toBeNull();
    const form = reduceAll("s", [
      suggest("Run the tests"),
      ev({
        type: "elicitation_request",
        request: { requestId: "q", mode: "form", message: "?", fields: [] },
      }),
    ]);
    expect(activeNextPrompt(form)).toBeNull();
  });
});

const cursor = (
  cursorId: string,
  anchor: Record<string, unknown> | undefined,
  capabilities?: Record<string, unknown> | null,
): SessionEvent =>
  ev({
    type: "update",
    update: { sessionUpdate: "cursor_update", cursorId, anchor, capabilities } as never,
  });
const user = (text: string, messageId?: string): SessionEvent =>
  ev({
    type: "update",
    update: { sessionUpdate: "user_message_chunk", content: { type: "text", text }, messageId },
  });
const prompt = (text: string): SessionEvent =>
  ev({ type: "user_prompt", messageId: `m-${text}`, text, attachments: [] });
const userItems = (state: ReturnType<typeof reduceAll>) =>
  state.items.flatMap((i) => (i.kind === "user" ? [i] : []));

describe("Oh My Pi background job reports", () => {
  it.each([
    "flatpak-run failed after 40.0s: set -e; flatpak run x\necho done",
    "build failed (exit code 2) after 1m 5s: make",
    "tests finished after 500ms",
    "dev-server was cancelled: bun run dev",
    "a finished: one\nBackground job b finished: two",
  ])("shows %j as a job notice, not as the user's message", (report) => {
    const state = reduceAll("s", [prompt("go"), user(`Background job ${report}`, "j1")]);
    expect(state.items).toMatchObject([
      { kind: "user", text: "go" },
      { kind: "reminder", title: "Background job", text: report },
    ]);
  });

  it("leaves a sentence about background jobs, and a typed prompt, as the user's", () => {
    const asked = "Background job handling finished yet?";
    const typed = "Background job build finished: make";
    const state = reduceAll("s", [user(asked, "u1"), prompt(typed)]);
    expect(userItems(state).map((item) => item.text)).toEqual([asked, typed]);
  });
});

describe("replayed system reminders", () => {
  const body = "Use Bun.\nKeep the tests green.";
  const wrapped = `<system-reminder>\n${body}\n</system-reminder>`;

  it("separates an injected reminder split across chunks from the surrounding conversation", () => {
    const state = reduceAll("s", [
      user("one", "u1"),
      user(wrapped.slice(0, 10), "r1"),
      user(wrapped.slice(10), "r1"),
      chunk("answer"),
    ]);
    expect(state.items).toMatchObject([
      { kind: "user", text: "one" },
      { kind: "reminder", text: body },
      { kind: "assistant", text: "answer" },
    ]);
  });

  it("collects an attributed system notice and its nested result during a turn", () => {
    const text = "2 background jobs have completed.\n<task-result>All checks passed.</task-result>";
    const state = reduceAll("s", [
      prompt("check it"),
      user('<system-notice id="jobs">', "n1"),
      user(`${text}</system-notice>`, "n1"),
    ]);
    expect(state.items).toMatchObject([
      { kind: "user", text: "check it" },
      { kind: "reminder", title: "System notice", text },
    ]);
  });

  it("recognizes a standalone shortened-context marker even when sent in chunks during a turn", () => {
    const marker = "[shaken ~400 tokens \u2014 recover: local://11.log (region 377)]";
    const state = reduceAll("s", [
      prompt("continue"),
      user(marker.slice(0, 21), "context"),
      user(marker.slice(21), "context"),
      chunk("answer"),
    ]);
    expect(state.items).toMatchObject([
      { kind: "user", text: "continue" },
      {
        kind: "reminder",
        title: "Context shortened",
        text: "Oh My Pi left about 400 tokens out of the context it sent to the agent.",
      },
      { kind: "assistant", text: "answer" },
    ]);
  });

  it("keeps a typed marker, a quoted marker, and a replay with an attachment as user messages", () => {
    const marker = "[shaken ~400 tokens \u2014 recover: local://11.log (region 377)]";
    const quoted = `Explain this: ${marker}`;
    const state = reduceAll("s", [
      user(quoted, "quote"),
      user(marker, "attached"),
      ev({
        type: "update",
        update: {
          sessionUpdate: "user_message_chunk",
          messageId: "attached",
          content: { type: "resource_link", uri: "file:///w/note.txt", name: "note.txt" },
        },
      }),
      prompt(marker),
    ]);
    expect(state.items).toMatchObject([
      { kind: "user", text: quoted },
      { kind: "user", text: marker, attachments: [{ path: "/w/note.txt" }] },
      { kind: "user", text: marker },
    ]);
  });

  it("keeps a user-submitted notice example and mixed or incomplete wrappers as user text", () => {
    const examples = [
      "<system-notice>Completed.</system-notice>",
      "<system-notice>Incomplete.",
      "Explain this: <system-notice>Completed.</system-notice>",
    ];
    const state = reduceAll("s", [
      prompt(examples[0]!),
      user(examples[1]!, "u2"),
      user(examples[2]!, "u3"),
    ]);
    expect(userItems(state).map((item) => item.text)).toEqual(examples);
  });

  it("keeps literal tags in prompts and in replayed messages with surrounding words", () => {
    const replayed = `Explain this:\n${wrapped}`;
    const state = reduceAll("s", [user(replayed, "u1"), prompt(wrapped)]);
    expect(userItems(state).map((item) => item.text)).toEqual([replayed, wrapped]);
  });

  it("keeps a replayed user message intact if a later chunk adds text outside the wrapper", () => {
    const state = reduceAll("s", [user(wrapped, "u1"), user("\nCan you explain?", "u1")]);
    expect(userItems(state).map((item) => item.text)).toEqual([`${wrapped}\nCan you explain?`]);
  });
});

describe("positions the agent announces", () => {
  it("puts a position before a named message on that message, as a replay announces them", () => {
    const state = reduceAll("s", [
      user("one", "u1"),
      user("two", "u2"),
      cursor(
        "before:u2",
        { type: "user_message", messageId: "u2", position: "before" },
        { fork: {}, rewind: {} },
      ),
    ]);
    expect(userItems(state).map((u) => u.cursor)).toEqual([
      undefined,
      { id: "before:u2", rewind: true },
    ]);
  });

  it("says the agent cannot rewind to a position that only offers a fork", () => {
    const state = reduceAll("s", [
      user("one", "u1"),
      cursor(
        "before:u1",
        { type: "user_message", messageId: "u1", position: "before" },
        { fork: {} },
      ),
    ]);
    expect(userItems(state)[0]?.cursor).toEqual({ id: "before:u1", rewind: false });
  });

  it("puts a position announced as a message is sent on the latest message that has none", () => {
    const state = reduceAll("s", [
      prompt("one"),
      prompt("two"),
      cursor(
        "before:x",
        { type: "agent_message", messageId: "a1", position: "after" },
        { rewind: {} },
      ),
    ]);
    expect(userItems(state).map((u) => u.cursor)).toEqual([
      undefined,
      { id: "before:x", rewind: true },
    ]);
  });

  it("does not move a position onto a message that has one already", () => {
    const state = reduceAll("s", [
      prompt("one"),
      cursor("c1", { type: "tool_call", toolCallId: "t", position: "after" }, { rewind: {} }),
      cursor("c2", { type: "tool_call", toolCallId: "t", position: "after" }, { rewind: {} }),
    ]);
    expect(userItems(state)[0]?.cursor?.id).toBe("c1");
  });

  it("changes only what the agent can do when it says more of a position it already announced", () => {
    const state = reduceAll("s", [
      user("one", "u1"),
      cursor(
        "before:u1",
        { type: "user_message", messageId: "u1", position: "before" },
        { rewind: {} },
      ),
      cursor("before:u1", undefined, { fork: {} }),
    ]);
    expect(userItems(state)[0]?.cursor).toEqual({ id: "before:u1", rewind: false });
  });

  it("leaves what it can do alone when the update says nothing about it", () => {
    const state = reduceAll("s", [
      user("one", "u1"),
      cursor(
        "before:u1",
        { type: "user_message", messageId: "u1", position: "before" },
        { rewind: {} },
      ),
      cursor("before:u1", undefined, undefined),
    ]);
    expect(userItems(state)[0]?.cursor?.rewind).toBe(true);
  });

  it("ignores a position for a message it does not have, or before any message", () => {
    expect(
      reduceAll("s", [cursor("c", { type: "user_message", messageId: "zz", position: "before" })])
        .items,
    ).toEqual([]);
    expect(
      reduceAll("s", [cursor("c", { type: "tool_call", toolCallId: "t", position: "after" })])
        .items,
    ).toEqual([]);
  });
});

describe("a chat rewound to a message", () => {
  const chat = () => [
    prompt("one"),
    chunk("answer one"),
    prompt("two"),
    chunk("answer two"),
    prompt("three"),
    chunk("answer three"),
  ];

  it("loses that message of the user and everything after it", () => {
    const state = reduceAll("s", [...chat(), ev({ type: "rewound", userIndex: 1 })]);
    expect(
      state.items.map((i) => (i.kind === "user" || i.kind === "assistant" ? i.text : i.kind)),
    ).toEqual(["one", "answer one"]);
  });

  it("can rewind to the first message, which empties the chat", () => {
    expect(reduceAll("s", [...chat(), ev({ type: "rewound", userIndex: 0 })]).items).toEqual([]);
  });

  it("is idle afterwards: nothing runs and nothing waits", () => {
    const state = reduceAll("s", [
      ...chat(),
      ev({
        type: "permission_request",
        requestId: "p",
        toolCall: { toolCallId: "t" },
        options: [],
      }),
      ev({ type: "rewound", userIndex: 2 }),
    ]);
    expect(state.running).toBe(false);
    expect(state.turnStartedAt).toBeNull();
    expect(state.permissions).toEqual([]);
    expect(state.nextPrompt).toBeNull();
  });

  it("can be followed by a new message, which is the first after the cut", () => {
    const state = reduceAll("s", [
      ...chat(),
      ev({ type: "rewound", userIndex: 1 }),
      prompt("two again"),
    ]);
    expect(userItems(state).map((u) => u.text)).toEqual(["one", "two again"]);
    expect(state.running).toBe(true);
  });

  it("counts only the user's own messages", () => {
    const withTools = [
      prompt("one"),
      ev({
        type: "update",
        update: { sessionUpdate: "tool_call", toolCallId: "t", title: "x", kind: "read" },
      }),
      chunk("between"),
      prompt("two"),
    ];
    const state = reduceAll("s", [...withTools, ev({ type: "rewound", userIndex: 1 })]);
    expect(state.items.map((i) => i.kind)).toEqual(["user", "tool", "assistant"]);
  });

  it("does nothing for a message that is not there", () => {
    const events = chat();
    const before = reduceAll("s", events);
    expect(reduceAll("s", [...events, ev({ type: "rewound", userIndex: 9 })]).items).toEqual(
      before.items,
    );
  });

  it("drops the helpers that only the removed steps used, and keeps the others", () => {
    const sub = (id: string, tool: string) => [
      ev({
        type: "update",
        update: {
          sessionUpdate: "subagent_update",
          sessionId: id,
          state: { state: "idle" },
        } as never,
      }),
      ev({
        type: "update",
        update: {
          sessionUpdate: "tool_call",
          toolCallId: tool,
          title: "Task",
          kind: "other",
          content: [{ type: "session", sessionId: id }],
        },
      }),
    ];
    const state = reduceAll("s", [
      prompt("one"),
      ...sub("keep", "t1"),
      prompt("two"),
      ...sub("gone", "t2"),
      ev({ type: "rewound", userIndex: 1 }),
    ]);
    expect(Object.keys(state.subagents)).toEqual(["keep"]);
  });
});

describe("the files the agent says it changed", () => {
  const report = (paths: unknown, status = "reported"): SessionEvent =>
    ev({
      type: "update",
      update: {
        sessionUpdate: "session_info_update",
        _meta: {
          jetbrains: {
            air: { agentFileChangeReport: { version: 1, requestId: "r", status, paths } },
          },
        },
      } as never,
    });

  it("keeps the paths of a report", () => {
    expect(reduceAll("s", [prompt("x"), report(["/a/b.ts", "/a/c.ts"])]).changedFiles).toEqual([
      "/a/b.ts",
      "/a/c.ts",
    ]);
  });

  it("is null until there is one, and for a report that says it is unavailable", () => {
    expect(reduceAll("s", [prompt("x")]).changedFiles).toBeNull();
    expect(reduceAll("s", [prompt("x"), report(undefined, "unavailable")]).changedFiles).toBeNull();
  });

  it("keeps only text paths", () => {
    expect(reduceAll("s", [report(["/a", 1, null, ""])]).changedFiles).toEqual(["/a"]);
  });

  it("is forgotten when the next message is sent, and when the chat is rewound", () => {
    const withReport = [prompt("x"), report(["/a"])];
    expect(reduceAll("s", [...withReport, prompt("y")]).changedFiles).toBeNull();
    expect(
      reduceAll("s", [...withReport, ev({ type: "rewound", userIndex: 0 })]).changedFiles,
    ).toBeNull();
  });

  it("does not disturb the title that comes with another update", () => {
    const state = reduceAll("s", [
      ev({ type: "update", update: { sessionUpdate: "session_info_update", title: "T" } }),
      report(["/a"]),
    ]);
    expect(state.title).toBe("T");
  });
});

describe("the agent's recap of a chat", () => {
  const recap = (
    id: string,
    text: string,
    when: string | null = "2026-12-04T19:40:08.148Z",
  ): SessionEvent => ev({ type: "recap", id, text, when });

  it("is a row of its own at the end of the chat", () => {
    const state = reduceAll("s", [prompt("one"), chunk("answer"), recap("r1", "Goal: ship.")]);
    expect(state.items.at(-1)).toEqual({
      kind: "recap",
      id: "recap-r1",
      text: "Goal: ship.",
      when: "2026-12-04T19:40:08.148Z",
    });
  });

  it("is shown once however often it is told", () => {
    const state = reduceAll("s", [recap("r1", "a"), recap("r1", "a"), recap("r1", "changed")]);
    expect(state.items.filter((i) => i.kind === "recap")).toHaveLength(1);
    expect(state.items[0]).toMatchObject({ text: "a" });
  });

  it("is told apart by its id, so a different recap is another row", () => {
    const state = reduceAll("s", [recap("r1", "a"), recap("r2", "b")]);
    expect(state.items.map((i) => i.id)).toEqual(["recap-r1", "recap-r2"]);
  });

  it("does not make the chat busy", () => {
    const state = reduceAll("s", [recap("r1", "a")]);
    expect(state.running).toBe(false);
    expect(state.permissions).toEqual([]);
  });

  it("goes with the messages that are taken back when it came after them", () => {
    const state = reduceAll("s", [
      prompt("one"),
      chunk("a"),
      prompt("two"),
      recap("r1", "x"),
      ev({ type: "rewound", userIndex: 1 }),
    ]);
    expect(state.items.some((i) => i.kind === "recap")).toBe(false);
  });

  it("stays when it came before the messages that are taken back", () => {
    const state = reduceAll("s", [
      prompt("one"),
      recap("r1", "x"),
      prompt("two"),
      ev({ type: "rewound", userIndex: 1 }),
    ]);
    expect(state.items.some((i) => i.kind === "recap")).toBe(true);
  });

  it("is not counted as a message of the user", () => {
    const state = reduceAll("s", [
      prompt("one"),
      recap("r1", "x"),
      prompt("two"),
      ev({ type: "rewound", userIndex: 1 }),
    ]);
    expect(state.items.filter((i) => i.kind === "user")).toHaveLength(1);
  });
});
