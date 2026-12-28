import { describe, expect, it } from "vite-plus/test";

import { taskUpdateOf } from "../shared/tasks";
import { keepRewind, keepTask, tapWire } from "./wire-tap";

const update = (capabilities: unknown, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId: "s",
      update: { sessionUpdate: "cursor_update", cursorId: "c", capabilities, ...extra },
    },
  });
const capsOf = (line: string) => JSON.parse(line).params.update.capabilities;

describe("keepRewind", () => {
  it("moves a rewind on a position's capabilities to a place the protocol library keeps", () => {
    expect(capsOf(keepRewind(update({ fork: {}, rewind: {} })))).toEqual({
      fork: {},
      _meta: { rewind: true },
    });
  });

  it("keeps what else the capabilities say, and any meta they already have", () => {
    expect(capsOf(keepRewind(update({ fork: {}, rewind: {}, _meta: { a: 1 } })))).toEqual({
      fork: {},
      _meta: { a: 1, rewind: true },
    });
  });

  it("leaves a position that cannot be rewound alone", () => {
    const line = update({ fork: {} });
    expect(keepRewind(line)).toBe(line);
    const none = update(null);
    expect(keepRewind(none)).toBe(none);
    const noCaps = update(undefined);
    expect(keepRewind(noCaps)).toBe(noCaps);
  });

  it("leaves a rewind that is null alone", () => {
    const line = update({ fork: {}, rewind: null });
    expect(keepRewind(line)).toBe(line);
  });

  it("leaves every other message exactly as it came", () => {
    const lines = [
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: 1 } }),
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "s",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "cursor_update" },
          },
        },
      }),
      "not json at all cursor_update",
      "",
    ];
    for (const line of lines) expect(keepRewind(line)).toBe(line);
  });

  it("does not touch a message that only mentions cursor_update in its text", () => {
    const line = JSON.stringify({
      method: "session/update",
      params: {
        update: {
          sessionUpdate: "agent_message_chunk",
          capabilities: { rewind: {} },
          text: "cursor_update",
        },
      },
    });
    expect(keepRewind(line)).toBe(line);
  });
});

async function through(chunks: Uint8Array[]): Promise<string> {
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  const reader = tapWire(input).getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    text += decoder.decode(value, { stream: true });
  }
}

describe("tapWire", () => {
  const encode = (s: string) => new TextEncoder().encode(s);

  it("rewrites the positions in a stream of messages and passes the rest", async () => {
    const other = JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} });
    const text = await through([encode(`${update({ rewind: {} })}\n${other}\n`)]);
    const [first, second] = text.trimEnd().split("\n");
    expect(capsOf(first!)).toEqual({ _meta: { rewind: true } });
    expect(second).toBe(other);
  });

  it("copes with a message split across chunks, anywhere", async () => {
    const bytes = encode(`${update({ fork: {}, rewind: {} })}\n`);
    for (const cut of [1, 7, 40, bytes.length - 2]) {
      const text = await through([bytes.slice(0, cut), bytes.slice(cut)]);
      expect(capsOf(text.trim())).toEqual({ fork: {}, _meta: { rewind: true } });
    }
  });

  it("copes with a character split between chunks", async () => {
    const line = update({ rewind: {} }, { note: "đăng nhập 🚀" });
    const bytes = encode(`${line}\n`);
    const at = bytes.indexOf(0xf0) + 2; // inside the emoji
    const text = await through([bytes.slice(0, at), bytes.slice(at)]);
    expect(JSON.parse(text.trim()).params.update.note).toBe("đăng nhập 🚀");
  });

  it("keeps the order of messages and passes a last line with no line break", async () => {
    const a = JSON.stringify({ id: 1 });
    const b = JSON.stringify({ id: 2 });
    expect(await through([encode(`${a}\n${b}`)])).toBe(`${a}\n${b}`);
  });

  it("passes nothing for nothing", async () => {
    expect(await through([])).toBe("");
  });
});

describe("keepTask", () => {
  const line = (update: Record<string, unknown>) =>
    JSON.stringify({ method: "session/update", params: { sessionId: "s", update } });

  it("carries a background task where the protocol library keeps it", () => {
    const kept = keepTask(
      line({
        sessionUpdate: "async_task_spawned",
        asyncTaskId: "t",
        name: "sleep 60",
        taskType: "shell",
        canStop: true,
      }),
    );
    expect(taskUpdateOf(JSON.parse(kept).params.update)).toEqual({
      kind: "spawned",
      task: { id: "t", name: "sleep 60", canStop: true },
      turn: false,
    });
  });

  it("leaves a reply that only mentions such an update as it came", () => {
    const said = line({ sessionUpdate: "agent_message_chunk", text: '"async_task_spawned"' });
    expect(keepTask(said)).toBe(said);
  });
});
