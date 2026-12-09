import type { SessionEventBody } from "@shared/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createChats } from "../chats";
import { createQuestions } from "../questions";
import { createSessionMessages } from "../session-messages";
import { createSettings } from "../settings";
import { createLiveRuns } from "./index";

/** A fake chat to run against: everything pushed to it is recorded. */
function setup() {
  const pushed: SessionEventBody[] = [];
  const push = (_id: string, body: SessionEventBody) => pushed.push(body);
  const questions = createQuestions({ push });
  const runs = createLiveRuns({ push, exists: () => true, questions });
  const lastPermission = () =>
    pushed.findLast((b) => b.type === "permission_request")?.requestId ?? "none";
  const lastQuestion = () => {
    const request = pushed.findLast((b) => b.type === "elicitation_request");
    return request?.type === "elicitation_request" ? request.request : undefined;
  };
  const waitingQuestions = () =>
    pushed.filter((b) => b.type === "elicitation_request").length -
    pushed.filter((b) => b.type === "elicitation_resolved").length;
  const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const formAnswers = { errorClass: "ApiError", approach: "throw", verify: "true" };

  /** Plays the story up to the agent's own edit, answering the helper, the form and the page on the way. */
  const toTheEdit = async (
    how: { form?: "accept" | "decline"; page?: "open" | "decline" } = {},
  ) => {
    runs.reply("c", "go");
    await advance(9000);
    expect(runs.answer("c", lastPermission(), "once")).toBe(true); // the helper's command
    await advance(9000);
    const form = lastQuestion();
    expect(form?.mode).toBe("form");
    questions.respond(
      "c",
      form!.requestId,
      how.form === "decline" ? { action: "decline" } : { action: "accept", answers: formAnswers },
    );
    await advance(9000);
    const page = lastQuestion();
    expect(page?.mode).toBe("url");
    if (how.page === "decline") questions.respond("c", page!.requestId, { action: "decline" });
    else questions.open("c", page!.requestId);
    await advance(9000);
  };
  return {
    runs,
    questions,
    pushed,
    lastPermission,
    lastQuestion,
    waitingQuestions,
    advance,
    toTheEdit,
  };
}

const said = (pushed: SessionEventBody[]) =>
  pushed
    .flatMap((b) =>
      b.type === "update" &&
      !b.subagentId &&
      b.update.sessionUpdate === "agent_message_chunk" &&
      b.update.content.type === "text"
        ? [b.update.content.text]
        : [],
    )
    .join("");

describe("the mock agent's live run", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("offers all four options on the command but only once or reject on the edit", async () => {
    const { runs, lastPermission, toTheEdit, advance, pushed } = setup();
    await toTheEdit();
    const requests = pushed.filter((b) => b.type === "permission_request");
    expect(requests.map((b) => b.options.map((option) => option.kind))).toEqual([
      ["allow_once", "allow_always", "reject_once", "reject_always"],
      ["allow_once", "reject_once"],
    ]);
    expect(runs.answer("c", lastPermission(), "always")).toBe(false);
    expect(runs.answer("c", lastPermission(), "never")).toBe(false);
    await advance(9000);
    expect(pushed.some((b) => b.type === "turn_end")).toBe(false);
    expect(runs.answer("c", lastPermission(), null)).toBe(true);
    await advance(9000);
    expect(said(pushed)).toContain("I left the file alone.");
  });

  it.each(["reject", "never", null])("does not run the command after %s", async (optionId) => {
    const { runs, pushed, lastPermission, lastQuestion, advance } = setup();
    runs.reply("c", "go");
    await advance(9000);
    const requestId = lastPermission();
    expect(runs.answer("c", requestId, "invalid")).toBe(false);
    expect(runs.answer("c", requestId, optionId)).toBe(true);
    expect(runs.answer("c", requestId, "once")).toBe(false);
    await advance(9000);
    expect(lastQuestion()?.mode).toBe("form");
    expect(pushed.filter((b) => b.type === "elicitation_request")).toHaveLength(1);
    expect(said(pushed)).toContain("The tests were not run.");
    const command = pushed.flatMap((b) =>
      b.type === "update" &&
      b.update.sessionUpdate === "tool_call_update" &&
      b.update.toolCallId === "bash-1"
        ? [b.update.status]
        : [],
    );
    expect(command).toEqual(["failed"]);
  });

  it("accepts the command's always-allow option", async () => {
    const { runs, lastPermission, pushed, advance } = setup();
    runs.reply("c", "go");
    await advance(9000);
    expect(runs.answer("c", lastPermission(), "always")).toBe(true);
    await advance(9000);
    expect(said(pushed)).toContain("The tests pass.");
  });

  it("plays through: helpers, then a form, a page, the agent's own edit, and the end of the turn", async () => {
    const { runs, pushed, lastPermission, toTheEdit, advance } = setup();
    await toTheEdit();
    expect(runs.answer("c", lastPermission(), "once")).toBe(true); // the agent's own edit
    await advance(9000);
    // The turn ends, and then the agent says what it expects to be asked next.
    expect(pushed.at(-2)).toEqual({ type: "turn_end", stopReason: "end_turn" });
    expect(pushed.at(-1)).toMatchObject({
      type: "update",
      update: { sessionUpdate: "prompt_suggestions_update" },
    });
    // The form's answers were put to use in what the agent said.
    expect(said(pushed)).toContain('"errorClass": "ApiError"');
  });

  it("shows every kind of activity in one run: thinking, a web lookup, helpers, questions, an edit, and usage", async () => {
    const { runs, pushed, lastPermission, toTheEdit, advance } = setup();
    await toTheEdit();
    runs.answer("c", lastPermission(), "once");
    await advance(9000);
    const kinds = new Set(
      pushed.map((b) => (b.type === "update" ? b.update.sessionUpdate : b.type)),
    );
    for (const kind of [
      "agent_message_chunk",
      "agent_thought_chunk",
      "tool_call",
      "tool_call_update",
      "subagent_update",
      "plan",
      "permission_request",
      "elicitation_request",
      "elicitation_resolved",
      "usage_update",
      "prompt_suggestions_update",
      "turn_end",
    ]) {
      expect(kinds, kind).toContain(kind);
    }
    // The agent itself (not a helper) looks something up on the web, and finishes the lookup.
    const lookup = pushed.filter(
      (b) =>
        b.type === "update" &&
        !b.subagentId &&
        "toolCallId" in b.update &&
        String(b.update.toolCallId).startsWith("fetch-"),
    );
    expect(lookup).toHaveLength(2);
    // The usage is reported just before the turn ends.
    expect(pushed.at(-3)).toMatchObject({
      type: "update",
      update: { sessionUpdate: "usage_update" },
    });
  });

  it("asks nothing until both helpers are done, and one question at a time", async () => {
    const { runs, pushed, lastPermission, lastQuestion, waitingQuestions, advance } = setup();
    runs.reply("c", "go");
    await advance(9000);
    expect(lastQuestion()).toBeUndefined(); // the tests helper still waits for its permission
    runs.answer("c", lastPermission(), "once");
    await advance(9000);
    expect(lastQuestion()?.mode).toBe("form");
    expect(waitingQuestions()).toBe(1);
    expect(
      pushed.some((b) => b.type === "permission_request" && b.requestId === lastPermission()),
    ).toBe(true);
  });

  it("goes on to the page, and to the edit, whether the form was answered or declined", async () => {
    for (const form of ["accept", "decline"] as const) {
      const { runs, pushed, toTheEdit, lastPermission } = setup();
      await toTheEdit({ form });
      expect(runs.answer("c", lastPermission(), "once")).toBe(true);
      expect(said(pushed)).toContain(
        form === "accept" ? "I'll handle errors like this" : "I'll use my own defaults",
      );
    }
  });

  it("goes on to the edit whether the page was opened or declined", async () => {
    for (const page of ["open", "decline"] as const) {
      const { pushed, toTheEdit, lastPermission } = setup();
      await toTheEdit({ page });
      expect(lastPermission()).not.toBe("none");
      expect(said(pushed)).toContain(
        page === "open" ? "I can reach the staging service" : "skip the staging check",
      );
    }
  });

  it("does not answer a question it did not ask", () => {
    const { runs } = setup();
    runs.reply("c", "go");
    expect(runs.answer("c", "unknown", "once")).toBe(false);
    expect(runs.answer("other-chat", "unknown", "once")).toBe(false);
  });

  it("takes the question back, and goes quiet, when the turn is stopped while it waits", async () => {
    const { runs, pushed, lastPermission, lastQuestion, waitingQuestions, advance } = setup();
    runs.reply("c", "go");
    await advance(9000);
    runs.answer("c", lastPermission(), "once");
    await advance(9000);
    expect(lastQuestion()?.mode).toBe("form");
    runs.stop("c");
    expect(waitingQuestions()).toBe(0);
    const sent = pushed.length;
    await advance(20_000);
    expect(pushed).toHaveLength(sent);
  });

  it("goes quiet when the turn is stopped right after the agent's own edit was allowed", async () => {
    const { runs, pushed, lastPermission, toTheEdit, advance } = setup();
    await toTheEdit();
    runs.answer("c", lastPermission(), "once"); // its "done" is due a moment later
    await advance(200);
    runs.stop("c");
    const sent = pushed.length;
    await advance(15_000);
    // Without tracking that moment as part of the run, a "done" and a finished turn arrive after Stop.
    expect(pushed).toHaveLength(sent);
  });

  it("goes quiet when a helper is stopped right after its command was allowed", async () => {
    const { runs, pushed, lastPermission, advance } = setup();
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
    expect(runs.answer("c", lastPermission(), "once")).toBe(true);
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
    expect(said(pushed)).toContain("The tests were not run.");
  });

  it("waits for the test helper when the explorer is stopped before the test helper is announced", async () => {
    const { runs, pushed, lastPermission, lastQuestion, advance } = setup();
    runs.reply("c", "go");
    await advance(900);
    expect(runs.stop("c", "mock-explore-1")).toBe(true);
    await advance(9000);
    expect(lastQuestion()).toBeUndefined();
    expect(runs.answer("c", lastPermission(), "once")).toBe(true);
    await advance(9000);
    expect(pushed.filter((b) => b.type === "elicitation_request")).toHaveLength(1);
    expect(said(pushed)).toContain("The explorer was stopped before it finished. The tests pass.");
  });

  it("takes back a stopped helper's permission without ending the parent turn", async () => {
    const { runs, pushed, lastPermission, lastQuestion, advance } = setup();
    runs.reply("c", "go");
    await advance(9000);
    const requestId = lastPermission();
    expect(runs.stop("c", "mock-tests-1")).toBe(true);
    expect(runs.stop("c", "mock-tests-1")).toBe(false);
    expect(runs.answer("c", requestId, "once")).toBe(false);
    await advance(9000);
    expect(pushed.filter((b) => b.type === "permission_resolved")).toEqual([
      { type: "permission_resolved", requestId },
    ]);
    expect(pushed.some((b) => b.type === "turn_end")).toBe(false);
    expect(lastQuestion()?.mode).toBe("form");
  });

  it("stops the old run from talking, and takes back its question, when a new one starts in the same chat", async () => {
    const { runs, pushed, lastPermission, waitingQuestions, advance } = setup();
    runs.reply("c", "first");
    await advance(9000);
    runs.answer("c", lastPermission(), "once");
    await advance(9000);
    expect(waitingQuestions()).toBe(1);
    runs.reply("c", "second");
    expect(waitingQuestions()).toBe(0);
    pushed.length = 0;
    await advance(300); // before the new run has announced its helpers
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

  it.each(["second ordinary prompt", "burst"])(
    "resolves the old permission when replaced by a %s",
    async (text) => {
      const { runs, pushed, lastPermission, advance } = setup();
      runs.reply("c", "first");
      await advance(3500); // The test permission is pending and the explorer still has timers.
      const requestId = lastPermission();
      expect(requestId).not.toBe("none");
      pushed.length = 0;
      runs.reply("c", text);
      expect(pushed[0]).toEqual({ type: "permission_resolved", requestId });
      expect(runs.answer("c", requestId, "once")).toBe(false);
      await advance(9000);
      expect(pushed.some((b) => b.type === "update" && b.subagentId === "mock-explore-1")).toBe(
        false,
      );
      if (text === "burst") {
        expect(pushed).toHaveLength(4);
        expect(runs.stop("c")).toBe(false);
      } else {
        expect(lastPermission()).not.toBe(requestId);
        expect(runs.answer("c", lastPermission(), "once")).toBe(true);
      }
    },
  );

  it("drops a run silently, including its permission and timers", async () => {
    const { runs, pushed, lastPermission, advance } = setup();
    runs.reply("c", "go");
    await advance(3500);
    const requestId = lastPermission();
    expect(requestId).not.toBe("none");
    pushed.length = 0;
    runs.drop("c");
    expect(runs.answer("c", requestId, null)).toBe(false);
    expect(runs.stop("c")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await advance(20_000);
    expect(pushed).toEqual([]);
  });

  it("drops a pending elicitation silently and no longer accepts its answer", async () => {
    const { runs, pushed, questions, lastQuestion, lastPermission, advance } = setup();
    runs.reply("c", "go");
    await advance(9000);
    runs.answer("c", lastPermission(), "once");
    await advance(9000);
    const form = lastQuestion()!;
    expect(form.mode).toBe("form");
    pushed.length = 0;
    runs.drop("c");
    expect(questions.respond("c", form.requestId, { action: "decline" })).toBe(false);
    await advance(20_000);
    expect(pushed).toEqual([]);
  });

  it("does not end a turn for stray replies or cancels sent to the mock host", async () => {
    const emit = vi.fn();
    const chats = createChats(emit);
    const sessionId = chats.create("claude", []);
    const events = chats.get(sessionId)!.events;
    const questions = createQuestions({ push: chats.push });
    const runs = createLiveRuns({ push: chats.push, exists: chats.has, questions });
    const handle = createSessionMessages({
      emit,
      chats,
      runs,
      questions,
      settings: createSettings(emit),
    });
    const respond = (requestId: string, optionId: string) =>
      handle({ type: "permission/respond", sessionId, requestId, optionId });
    const cancel = (subagentId?: string) =>
      handle({ type: "session/cancel", sessionId, subagentId });

    cancel();
    cancel("unknown");
    handle({ type: "session/cancel", sessionId: "unknown" });
    respond("unknown", "never");
    runs.reply(sessionId, "first");
    await vi.advanceTimersByTimeAsync(9000);
    const first = events.findLast((b) => b.type === "permission_request")!;
    runs.reply(sessionId, "second");
    await vi.advanceTimersByTimeAsync(9000);
    const second = events.findLast((b) => b.type === "permission_request")!;
    expect(first.requestId).not.toBe(second.requestId);
    cancel("unknown");
    respond(first.requestId, "never");
    respond(second.requestId, "invalid");
    expect(events.filter((b) => b.type === "turn_end")).toEqual([]);
    cancel();
    cancel();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(events.filter((b) => b.type === "permission_resolved").map((b) => b.requestId)).toEqual([
      first.requestId,
      second.requestId,
    ]);
    expect(events.filter((b) => b.type === "turn_end").map((b) => b.stopReason)).toEqual([
      "cancelled",
    ]);
  });

  it("answers a prompt with 'burst' in one lump, with no run", async () => {
    const { runs, pushed, advance } = setup();
    runs.reply("c", "give me a BURST");
    await advance(10_000);
    expect(pushed).toHaveLength(3);
    expect(pushed[1]).toEqual({ type: "turn_end", stopReason: "end_turn" });
    expect(pushed[2]).toMatchObject({ update: { sessionUpdate: "prompt_suggestions_update" } });
  });
});
