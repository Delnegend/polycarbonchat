import type { SessionEventBody } from "@shared/protocol";
import { describe, expect, it, vi } from "vite-plus/test";

import { createQuestions, type FormOutcome, type PageOutcome } from "./questions";

function setup() {
  const pushed: SessionEventBody[] = [];
  const questions = createQuestions({ push: (_id, body) => pushed.push(body) });
  const asked = () => pushed.flatMap((b) => (b.type === "elicitation_request" ? [b.request] : []));
  const lastId = () => asked().at(-1)?.requestId ?? "none";
  const types = () => pushed.map((b) => b.type);
  return { questions, pushed, asked, lastId, types };
}

const GOOD = { errorClass: "ApiError", approach: "throw", verify: "true" };

describe("the mock agent's questions", () => {
  it("asks a form with one of each kind of field, and a page with an address", () => {
    const { questions, asked } = setup();
    questions.form("c", () => {});
    questions.page("c", () => {});
    const [form, page] = asked();
    expect(form).toMatchObject({ mode: "form", title: "Before I fix `greet`" });
    expect(form?.mode === "form" && [...new Set(form.fields.map((f) => f.kind))].sort()).toEqual([
      "boolean",
      "choice",
      "integer",
      "multi",
      "text",
    ]);
    expect(page).toMatchObject({ mode: "url", url: expect.stringContaining("https://") });
    expect(new Set(asked().map((q) => q.requestId)).size).toBe(2);
  });

  it("tells the run what the form's answers were, typed, when they are accepted", () => {
    const { questions, lastId, types } = setup();
    const then = vi.fn<(outcome: FormOutcome) => void>();
    questions.form("c", then);
    expect(questions.respond("c", lastId(), { action: "accept", answers: GOOD })).toBe(true);
    expect(then).toHaveBeenCalledWith({
      accepted: true,
      content: { errorClass: "ApiError", approach: "throw", verify: true },
    });
    expect(types()).toEqual(["elicitation_request", "elicitation_resolved"]);
  });

  it("gives the form's choice questions a box to type an answer of one's own", () => {
    const { questions, asked } = setup();
    questions.form("c", () => {});
    const form = asked()[0];
    if (form?.mode !== "form") throw new Error("expected a form");
    const approach = form.fields.find((f) => f.name === "approach");
    const also = form.fields.find((f) => f.name === "also");
    expect(approach).toMatchObject({ custom: "approach_custom" });
    expect(also).toMatchObject({ custom: "also_custom" });
  });

  it("tells the run the typed text, alone, when a question was answered in the user's own words", () => {
    const { questions, lastId } = setup();
    const then = vi.fn<(outcome: FormOutcome) => void>();
    questions.form("c", then);
    questions.respond("c", lastId(), {
      action: "accept",
      answers: { errorClass: "ApiError", verify: "true", approach_custom: "Log and retry" },
    });
    expect(then).toHaveBeenCalledWith({
      accepted: true,
      content: { errorClass: "ApiError", approach_custom: "Log and retry", verify: true },
    });
  });

  it("keeps the form waiting when its answers do not fit, and says nothing yet", () => {
    const { questions, lastId, types } = setup();
    const then = vi.fn();
    questions.form("c", then);
    questions.respond("c", lastId(), { action: "accept", answers: { ...GOOD, errorClass: "A" } });
    expect(then).not.toHaveBeenCalled();
    expect(types()).toEqual(["elicitation_request"]);
    questions.respond("c", lastId(), { action: "accept", answers: GOOD });
    expect(then).toHaveBeenCalledOnce();
  });

  it("tells the run the form was refused when it is declined or dismissed", () => {
    for (const action of ["decline", "cancel"] as const) {
      const { questions, lastId } = setup();
      const then = vi.fn<(outcome: FormOutcome) => void>();
      questions.form("c", then);
      questions.respond("c", lastId(), { action });
      expect(then).toHaveBeenCalledWith({ accepted: false });
    }
  });

  it("tells the run whether the user went to the page", () => {
    const opened = setup();
    const a = vi.fn<(outcome: PageOutcome) => void>();
    opened.questions.page("c", a);
    expect(opened.questions.open("c", opened.lastId())).toBe(true);
    expect(a).toHaveBeenCalledWith({ opened: true });

    const declined = setup();
    const b = vi.fn<(outcome: PageOutcome) => void>();
    declined.questions.page("c", b);
    declined.questions.respond("c", declined.lastId(), { action: "decline" });
    expect(b).toHaveBeenCalledWith({ opened: false });
  });

  it("ignores an answer for another chat, an unknown question, or one already answered", () => {
    const { questions, lastId, pushed } = setup();
    questions.page("c", () => {});
    const id = lastId();
    expect(questions.respond("other", id, { action: "decline" })).toBe(false);
    expect(questions.respond("c", "nope", { action: "decline" })).toBe(false);
    expect(questions.open("other", id)).toBe(false);
    expect(pushed).toHaveLength(1);
    expect(questions.respond("c", id, { action: "decline" })).toBe(true);
    expect(questions.respond("c", id, { action: "decline" })).toBe(false);
  });

  it("drops what a chat was asked when its turn is stopped, without telling the run", () => {
    const { questions, lastId, types } = setup();
    const then = vi.fn();
    questions.form("c", then);
    questions.page("other", () => {});
    questions.cancelAll("c");
    expect(then).not.toHaveBeenCalled();
    expect(types()).toEqual(["elicitation_request", "elicitation_request", "elicitation_resolved"]);
    // The other chat's question is still waiting.
    expect(questions.open("other", lastId())).toBe(true);
  });
  it("does not let the page action resolve a form", () => {
    const { questions, lastId, types } = setup();
    const then = vi.fn();
    questions.form("c", then);
    expect(questions.open("c", lastId())).toBe(false);
    expect(types()).toEqual(["elicitation_request"]);
    expect(then).not.toHaveBeenCalled();
    expect(questions.respond("c", lastId(), { action: "accept", answers: GOOD })).toBe(true);
    expect(then).toHaveBeenCalledOnce();
  });

  it("can silently clear questions when their chat closes", () => {
    const { questions, lastId, types } = setup();
    const then = vi.fn();
    questions.page("c", then);
    questions.cancelAll("c", false);
    expect(questions.open("c", lastId())).toBe(false);
    expect(types()).toEqual(["elicitation_request"]);
    expect(then).not.toHaveBeenCalled();
  });
});
