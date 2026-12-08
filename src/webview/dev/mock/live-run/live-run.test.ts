import type { SessionEventBody } from "@shared/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createLiveRuns } from "./index";

/** A fake chat to run against: everything pushed to it is recorded. */
function setup() {
  const pushed: SessionEventBody[] = [];
  const runs = createLiveRuns({ push: (_id, body) => pushed.push(body), exists: () => true });
  const lastQuestion = () => {
    const request = pushed.findLast((b) => b.type === "permission_request");
    return request?.type === "permission_request" ? request.requestId : "none";
  };
  const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  return { runs, pushed, lastQuestion, advance };
}

describe("the mock agent's live run", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("plays through: helpers work, two questions are answered, and the turn ends", async () => {
    const { runs, pushed, lastQuestion, advance } = setup();
    runs.reply("c", "go");
    await advance(9000);
    expect(runs.answer("c", lastQuestion(), "once")).toBe(true);
    await advance(9000);
    expect(runs.answer("c", lastQuestion(), "once")).toBe(true);
    await advance(9000);
    expect(pushed.at(-1)).toEqual({ type: "turn_end", stopReason: "end_turn" });
  });

  it("does not answer a question it did not ask", () => {
    const { runs } = setup();
    runs.reply("c", "go");
    expect(runs.answer("c", "unknown", "once")).toBe(false);
    expect(runs.answer("other-chat", "unknown", "once")).toBe(false);
  });

  it("goes quiet when the turn is stopped right after the agent's own edit was allowed", async () => {
    const { runs, pushed, lastQuestion, advance } = setup();
    runs.reply("c", "go");
    await advance(9000);
    runs.answer("c", lastQuestion(), "once"); // the helper's question
    await advance(9000);
    runs.answer("c", lastQuestion(), "once"); // the agent's own edit: its "done" is due a moment later
    await advance(200);
    runs.stop("c");
    const sent = pushed.length;
    await advance(15_000);
    // Without tracking that moment as part of the run, a "done" and a finished turn arrive after Stop.
    expect(pushed).toHaveLength(sent);
  });

  it("goes quiet when a helper is stopped right after its command was allowed", async () => {
    const { runs, pushed, lastQuestion, advance } = setup();
    runs.reply("c", "go");
    await advance(3500); // the tests helper is now waiting for the user
    const helper = pushed
      .flatMap((b) =>
        b.type === "update" &&
        b.update.sessionUpdate === "subagent_update" &&
        b.update.title === "Run tests"
          ? [b.update.sessionId]
          : [],
      )
      .at(0)!;
    expect(runs.answer("c", lastQuestion(), "once")).toBe(true);
    await advance(300);
    runs.stop("c", helper);
    const heardFromHelper = () =>
      pushed.filter(
        (b) =>
          b.type === "update" &&
          b.subagentId === helper &&
          b.update.sessionUpdate === "agent_message_chunk",
      ).length;
    await advance(10_000);
    // The helper was stopped before its tests finished, so it never says they passed.
    expect(heardFromHelper()).toBe(0);
  });

  it("stops the old run from talking when a new one starts in the same chat", async () => {
    const { runs, pushed, advance } = setup();
    runs.reply("c", "first");
    await advance(300); // before the first run has announced its helpers
    runs.reply("c", "second");
    await advance(20_000);
    const announced = (title: string) =>
      pushed.filter(
        (b) =>
          b.type === "update" &&
          b.update.sessionUpdate === "subagent_update" &&
          b.update.title === title,
      );
    // One run's worth of helpers was announced, not two.
    expect(announced("Explore")).toHaveLength(1);
    expect(announced("Run tests")).toHaveLength(1);
  });

  it("answers a prompt with 'burst' in one lump, with no run", async () => {
    const { runs, pushed, advance } = setup();
    runs.reply("c", "give me a BURST");
    await advance(10_000);
    expect(pushed).toHaveLength(2);
    expect(pushed[1]).toEqual({ type: "turn_end", stopReason: "end_turn" });
  });
});
