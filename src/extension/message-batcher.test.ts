import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview, SessionEvent } from "../shared/protocol";
import { reduceAll } from "../shared/session";
import { MessageBatcher } from "./message-batcher";

const event = (n: number): SessionEvent => ({ type: "error", message: `e${n}`, at: n });
const events = (sessionId: string, ...numbers: number[]): HostToWebview => ({
  type: "session/events",
  sessionId,
  events: numbers.map(event),
});
const numbersIn = (sent: HostToWebview[]) =>
  sent.flatMap((m) => (m.type === "session/events" ? m.events.map((e) => e.at) : []));

describe("MessageBatcher", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends the first event at once, so the start of an answer is not delayed", () => {
    const sent: HostToWebview[] = [];
    const batcher = new MessageBatcher((m) => sent.push(m), 30);
    batcher.push(events("a", 1));
    expect(sent).toHaveLength(1);
  });

  it("sends a burst in two messages: the first event, then the rest together", () => {
    const sent: HostToWebview[] = [];
    const batcher = new MessageBatcher((m) => sent.push(m), 30);
    for (let i = 1; i <= 500; i++) batcher.push(events("a", i));
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(30);
    expect(sent).toHaveLength(2);
    expect(numbersIn(sent)).toEqual(Array.from({ length: 500 }, (_, i) => i + 1));
  });

  it("keeps batching while the stream goes on, then goes quiet", () => {
    const sent: HostToWebview[] = [];
    const batcher = new MessageBatcher((m) => sent.push(m), 30);
    // 10 seconds of 200 events a second: one every 5 ms.
    for (let t = 0; t < 10_000; t += 5) {
      batcher.push(events("a", t));
      vi.advanceTimersByTime(5);
    }
    vi.advanceTimersByTime(100);
    expect(numbersIn(sent)).toHaveLength(2000);
    // About one message per 30 ms window instead of one per event.
    expect(sent.length).toBeLessThan(2000 / 4);
    const before = sent.length;
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(before);
  });

  it("never reorders: another kind of message first sends what is waiting", () => {
    const sent: HostToWebview[] = [];
    const batcher = new MessageBatcher((m) => sent.push(m), 30);
    batcher.push(events("a", 1));
    batcher.push(events("a", 2));
    batcher.push(events("a", 3));
    batcher.push({ type: "toast", level: "info", message: "hi" });
    batcher.push(events("a", 4));
    vi.advanceTimersByTime(100);
    const order = sent.map((m) =>
      m.type === "session/events" ? m.events.map((e) => e.at).join() : m.type,
    );
    expect(order).toEqual(["1", "2,3", "toast", "4"]);
  });

  it("keeps events of different chats apart, in order", () => {
    const sent: HostToWebview[] = [];
    const batcher = new MessageBatcher((m) => sent.push(m), 30);
    batcher.push(events("a", 1));
    batcher.push(events("a", 2));
    batcher.push(events("b", 3));
    batcher.push(events("a", 4));
    vi.advanceTimersByTime(30);
    const groups = sent.map((m) =>
      m.type === "session/events" ? `${m.sessionId}:${m.events.map((e) => e.at).join()}` : m.type,
    );
    expect(groups).toEqual(["a:1", "a:2", "b:3", "a:4"]);
  });

  it("does not change the events it was given", () => {
    const sent: HostToWebview[] = [];
    const batcher = new MessageBatcher((m) => sent.push(m), 30);
    const original = events("a", 2);
    batcher.push(events("a", 1));
    batcher.push(original);
    batcher.push(events("a", 3));
    vi.advanceTimersByTime(30);
    expect(original.type === "session/events" && original.events).toHaveLength(1);
  });

  it("sends nothing after it is disposed", () => {
    const sent: HostToWebview[] = [];
    const batcher = new MessageBatcher((m) => sent.push(m), 30);
    batcher.push(events("a", 1));
    batcher.push(events("a", 2));
    batcher.dispose();
    vi.advanceTimersByTime(1000);
    expect(sent).toHaveLength(1);
  });
});

describe("MessageBatcher joining", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const word = (text: string, n: number): HostToWebview => ({
    type: "session/events",
    sessionId: "a",
    events: [
      {
        type: "update",
        at: n,
        update: {
          sessionUpdate: "agent_message_chunk",
          messageId: "m",
          content: { type: "text", text },
        },
      },
    ],
  });

  const chatFrom = (sent: HostToWebview[]) =>
    reduceAll(
      "a",
      sent.flatMap((m) => (m.type === "session/events" ? m.events : [])),
    );

  it("joins neighbouring words of one answer into one piece of text", () => {
    const sent: HostToWebview[] = [];
    const batcher = new MessageBatcher((m) => sent.push(m), 30);
    for (let i = 0; i < 100; i++) batcher.push(word(` w${i}`, i));
    vi.advanceTimersByTime(30);
    // The first word went at once; the other 99 are one event.
    const second = sent[1];
    expect(second?.type === "session/events" && second.events).toHaveLength(1);
  });

  it("gives the chat exactly what it would have had without joining", () => {
    const words = Array.from({ length: 200 }, (_, i) => word(` w${i}`, i + 1));
    const sent: HostToWebview[] = [];
    const batcher = new MessageBatcher((m) => sent.push(m), 30);
    for (const w of words) batcher.push(w);
    vi.advanceTimersByTime(100);
    const direct = reduceAll(
      "a",
      words.flatMap((m) => (m.type === "session/events" ? m.events : [])),
    );
    expect(chatFrom(sent).items).toEqual(direct.items);
  });
});
