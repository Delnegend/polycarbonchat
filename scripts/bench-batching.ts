/**
 * Measures how many messages go to the chat while an agent streams text, with and without batching. Each message
 * to a webview crosses from the extension host to another process, so fewer, larger messages cost less.
 * Run it with `bun scripts/bench-batching.ts`.
 */
import { MessageBatcher } from "../src/extension/message-batcher";
import type { HostToWebview, SessionEvent } from "../src/shared/protocol";

function chunk(n: number): HostToWebview {
  const event: SessionEvent = {
    type: "update",
    at: Date.now(),
    update: {
      sessionUpdate: "agent_message_chunk",
      messageId: "m1",
      content: { type: "text", text: ` word${n}` },
    },
  };
  return { type: "session/events", sessionId: "chat-1", events: [event] };
}

async function stream(label: string, perSecond: number, seconds: number) {
  const tickMs = 5;
  const perTick = Math.max(1, Math.round((perSecond * tickMs) / 1000));
  let unbatched = { messages: 0, bytes: 0 };
  let batched = { messages: 0, bytes: 0 };
  const batcher = new MessageBatcher((message) => {
    batched.messages++;
    batched.bytes += JSON.stringify(message).length;
  });
  let n = 0;
  const end = performance.now() + seconds * 1000;
  while (performance.now() < end) {
    for (let i = 0; i < perTick; i++) {
      const message = chunk(n++);
      unbatched.messages++;
      unbatched.bytes += JSON.stringify(message).length;
      batcher.push(message);
    }
    await new Promise((resolve) => setTimeout(resolve, tickMs));
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
  batcher.dispose();
  const kb = (bytes: number) => `${(bytes / 1024).toFixed(0)} KB`;
  console.log(`${label} (${n} events)`);
  console.log(
    `  one message per event  ${String(unbatched.messages).padStart(6)} messages, ${kb(unbatched.bytes)}`,
  );
  console.log(
    `  batched                ${String(batched.messages).padStart(6)} messages, ${kb(batched.bytes)}`,
  );
}

await stream("a normal stream, about 200 events a second for 5 s", 200, 5);
await stream("a fast burst, about 2000 events a second for 2 s", 2000, 2);
