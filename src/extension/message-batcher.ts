import type { HostToWebview, SessionEvent } from "../shared/protocol";
import { appendEvent } from "../shared/session";

type Events = Extract<HostToWebview, { type: "session/events" }>;

/**
 * Sends session events to a webview in few, larger messages. An agent can stream hundreds of small chunks a
 * second, and each message to a webview crosses from the extension host to another process, so one per chunk is
 * mostly overhead. The first message after a quiet moment goes out at once, so the first word of an answer
 * is not delayed; anything arriving within the next `delayMs` is sent together.
 *
 * Inside a batch, neighbouring pieces of the same text (and the like) are joined, as in the chat's history,
 * so a hundred words travel as one piece of text instead of a hundred wrappers. The chat ends up the same.
 *
 * Messages keep their order: any other kind of message first sends whatever is waiting.
 */
export class MessageBatcher {
  private queue: Events[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly send: (message: HostToWebview) => void,
    private readonly delayMs = 30,
  ) {}

  push(message: HostToWebview): void {
    if (message.type !== "session/events") {
      this.flush();
      this.send(message);
      return;
    }
    if (!this.timer) {
      this.send(message);
      this.timer = setTimeout(() => this.tick(), this.delayMs);
      return;
    }
    const last = this.queue.at(-1);
    if (last && last.sessionId === message.sessionId) {
      for (const event of message.events) appendEvent(last.events, event);
    } else {
      const events: SessionEvent[] = [];
      for (const event of message.events) appendEvent(events, event);
      this.queue.push({ ...message, events });
    }
  }

  /** Sends what is waiting now. */
  flush(): void {
    const queued = this.queue;
    this.queue = [];
    for (const message of queued) this.send(message);
  }

  private tick(): void {
    this.timer = undefined;
    if (this.queue.length === 0) return;
    this.flush();
    // Keep batching while the stream goes on.
    this.timer = setTimeout(() => this.tick(), this.delayMs);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.queue = [];
  }
}
