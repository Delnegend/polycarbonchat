import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview } from "@shared/protocol";
import { reduceAll } from "@shared/session";
import { createMockHost } from "./mock-host";

function setup() {
  const messages: HostToWebview[] = [];
  const send = createMockHost((message) => {
    messages.push(message.type === "session/snapshot" ? structuredClone(message) : message);
  });
  send({ type: "ready" });
  const snapshot = messages.find((message) => message.type === "session/snapshot")!;
  const sessionId = snapshot.meta.sessionId;
  const state = () =>
    reduceAll(sessionId, [
      ...snapshot.events,
      ...messages.flatMap((message) =>
        message.type === "session/events" && message.sessionId === sessionId ? message.events : [],
      ),
    ]);
  const answer = (requestId: string, optionId: string) =>
    send({ type: "permission/respond", sessionId, requestId, optionId });
  return { state, answer };
}

describe("permissions through the browser mock host", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each(["reject_once", "reject_always"] as const)(
    "offers all four choices and does not run the command for %s",
    async (kind) => {
      const { state, answer } = setup();
      await vi.advanceTimersByTimeAsync(3500);
      const [request] = state().permissions;
      expect(request?.options.map((option) => option.kind)).toEqual([
        "allow_once",
        "allow_always",
        "reject_once",
        "reject_always",
      ]);
      const optionId = request!.options.find((option) => option.kind === kind)!.optionId;
      answer(request!.requestId, optionId);
      await vi.advanceTimersByTimeAsync(9000);
      expect(state().permissions).toEqual([]);
      expect(state().elicitations[0]?.mode).toBe("form");
      expect(
        state().items.some(
          (item) => item.kind === "assistant" && /tests were not run/i.test(item.text),
        ),
      ).toBe(true);
    },
  );

  it("does not end a turn for an unknown option or a stale reply", async () => {
    const { state, answer } = setup();
    await vi.advanceTimersByTimeAsync(3500);
    const [request] = state().permissions;
    const allow = request!.options.find((option) => option.kind === "allow_once")!.optionId;
    answer(request!.requestId, "not offered");
    expect(state().permissions[0]?.requestId).toBe(request!.requestId);
    expect(state().running).toBe(true);
    answer(request!.requestId, allow);
    await vi.advanceTimersByTimeAsync(9000);
    expect(state().elicitations[0]?.mode).toBe("form");
    answer(request!.requestId, allow);
    expect(state().running).toBe(true);
    expect(state().elicitations[0]?.mode).toBe("form");
  });
});
