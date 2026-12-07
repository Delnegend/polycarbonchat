import { BrowserSession, type Transport } from "./session";

type Sent = { id: number; method: string; params?: Record<string, any>; sessionId?: string };

/**
 * A pretend browser page, for tests: it plays the browser's side of the protocol. The handshake is answered as VS Code
 * answers it, loading a page fires its load event, and a test says what scripts the page runs (`evaluate`) and answers
 * any other command (`on`).
 */
export class FakePage implements Transport {
  /** Every command the session sent, in order. */
  readonly sent: Sent[] = [];
  /** Answers for commands, by name. Return an `Error` to make the browser refuse the command. */
  private readonly answers = new Map<string, (params: any, sessionId?: string) => unknown>();
  /** What a script run in the page gives back. Throw to make the script fail. */
  evaluate: (expression: string) => unknown = () => undefined;
  /** How long the browser takes to answer, in milliseconds. */
  delay = 0;
  closed = false;
  private messageHandler: (text: string) => void = () => {};
  private closeHandler: () => void = () => {};

  on(method: string, answer: (params: any, sessionId?: string) => unknown): this {
    this.answers.set(method, answer);
    return this;
  }

  /** What was sent, minus the handshake and the setup, which every test has. */
  commands(...methods: string[]): Sent[] {
    return this.sent.filter((s) =>
      methods.length ? methods.includes(s.method) : !SETUP.has(s.method),
    );
  }

  emit(method: string, params: Record<string, unknown> = {}, sessionId: string | null = "page-1") {
    this.messageHandler(JSON.stringify({ method, params, ...(sessionId ? { sessionId } : {}) }));
  }

  send(text: string): void {
    const message = JSON.parse(text) as Sent;
    this.sent.push(message);
    const answer = () => {
      if (this.closed) return;
      const result = this.answerFor(message);
      if (result instanceof Error) {
        this.messageHandler(JSON.stringify({ id: message.id, error: { message: result.message } }));
      } else {
        this.messageHandler(JSON.stringify({ id: message.id, result }));
      }
      if (message.method === "Page.navigate" && !(result instanceof Error)) {
        const errored = (result as { errorText?: string } | undefined)?.errorText;
        if (!errored) setTimeout(() => this.emit("Page.loadEventFired", { timestamp: 1 }), 0);
      }
    };
    if (this.delay > 0) setTimeout(answer, this.delay);
    else queueMicrotask(answer);
  }

  private answerFor(message: Sent): unknown {
    const custom = this.answers.get(message.method);
    if (custom) return custom(message.params, message.sessionId);
    switch (message.method) {
      case "Target.attachToBrowserTarget":
        return { sessionId: "browser-1" };
      case "Target.getTargets":
        return { targetInfos: [{ targetId: "target-1", type: "page", url: "about:blank" }] };
      case "Target.attachToTarget":
        return { sessionId: "page-1" };
      case "Page.navigate":
        return { frameId: "frame-1" };
      case "Page.captureScreenshot":
        return { data: "UE5H" };
      case "Runtime.evaluate": {
        try {
          const value = this.evaluate(String(message.params?.expression));
          return { result: { value } };
        } catch (error) {
          return {
            result: { description: error instanceof Error ? error.message : String(error) },
            exceptionDetails: { text: "Uncaught" },
          };
        }
      }
      default:
        return {};
    }
  }

  close(): void {
    this.closed = true;
    this.closeHandler();
  }
  onMessage(handler: (text: string) => void): void {
    this.messageHandler = handler;
  }
  onClose(handler: () => void): void {
    this.closeHandler = handler;
  }
}

const SETUP = new Set([
  "JsDebug.subscribe",
  "Target.attachToBrowserTarget",
  "Target.getTargets",
  "Target.attachToTarget",
  "Runtime.enable",
  "Page.enable",
  "Network.enable",
  "DOM.enable",
  "Accessibility.enable",
]);

/** A session on a pretend page, connected the way VS Code's browser is. */
export async function openPage(
  page = new FakePage(),
): Promise<{ page: FakePage; session: BrowserSession }> {
  const session = new BrowserSession(page);
  await session.open();
  return { page, session };
}
