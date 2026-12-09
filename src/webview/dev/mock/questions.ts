import {
  answersToContent,
  fieldsFromSchema,
  type ElicitationAnswer,
  type ElicitationContent,
  type ElicitationField,
  type ElicitationRequest,
} from "@shared/elicitation";
import type { SessionEventBody } from "@shared/protocol";

/** A live-style schema, including Claude Code's companion “Other” fields. */
const FORM = fieldsFromSchema({
  type: "object",
  title: "Before I fix `greet`",
  description: "Nothing is changed until you have answered.",
  required: ["errorClass", "approach", "verify"],
  properties: {
    errorClass: {
      type: "string",
      title: "Name of the error class",
      description: "Thrown when the API answers with a failure.",
      minLength: 2,
      maxLength: 30,
      default: "ApiError",
    },
    approach: {
      type: "string",
      title: "How should errors reach the caller?",
      oneOf: [
        { const: "throw", title: "Throw", description: "Callers catch it, as they do now" },
        { const: "result", title: "Return a result", description: "No exceptions: { ok, error }" },
        { const: "wrap", title: "Wrap and rethrow" },
      ],
      default: "throw",
    },
    approach_custom: { type: "string", title: "Other" },
    also: {
      type: "array",
      title: "Update these too",
      items: {
        anyOf: [
          { const: "readme", title: "The README example" },
          { const: "tests", title: "The tests" },
          { const: "changelog", title: "The changelog" },
        ],
      },
    },
    also_custom: { type: "string", title: "Other" },
    retries: { type: "integer", title: "How many retries?", minimum: 0, maximum: 5, default: 2 },
    verify: { type: "boolean", title: "Run the tests afterwards?", default: true },
    notify: { type: "string", title: "Email me when it is done", format: "email" },
  },
});

const PAGE = "https://example.com/authorize?app=polycarbonchat";

/** What the user did with the form. */
export type FormOutcome = { accepted: true; content: ElicitationContent } | { accepted: false };
/** What the user did with the page question. */
export type PageOutcome = { opened: boolean };

/** What happened to a question, before it is put in the terms of the form or the page. */
type Result =
  | { kind: "answered"; content: ElicitationContent }
  | { kind: "refused" }
  | { kind: "opened" };

type Waiting = {
  sessionId: string;
  fields?: ElicitationField[];
  finish: (result: Result) => void;
};

/** A question before it has been given an id. (`Omit` on its own would lose the difference between the two kinds.) */
type Asked = ElicitationRequest extends infer T
  ? T extends unknown
    ? Omit<T, "requestId">
    : never
  : never;

/**
 * The questions the mock agent asks in the shape of a form, and the page it sends the user to. The run asks them
 * at its own point in the story and carries on when `then` is called. Answering is checked the way the real host
 * checks it: a form whose answers do not fit keeps waiting.
 */
export function createQuestions(host: {
  push: (sessionId: string, body: SessionEventBody) => void;
}): Questions {
  const waiting = new Map<string, Waiting>();
  let counter = 0;

  const ask = (sessionId: string, request: Asked, pending: Omit<Waiting, "sessionId">) => {
    const requestId = `mock-ask-${++counter}`;
    waiting.set(requestId, { sessionId, ...pending });
    host.push(sessionId, {
      type: "elicitation_request",
      request: { ...request, requestId } as ElicitationRequest,
    });
  };

  const close = (requestId: string) => {
    const pending = waiting.get(requestId);
    if (!pending) return undefined;
    waiting.delete(requestId);
    host.push(pending.sessionId, { type: "elicitation_resolved", requestId });
    return pending;
  };

  return {
    /** Asks the form. `then` is told what the user did. */
    form(sessionId: string, then: (outcome: FormOutcome) => void): void {
      ask(
        sessionId,
        {
          mode: "form",
          title: FORM.title,
          message: "A few questions about how the errors should be handled.",
          description: FORM.description,
          fields: FORM.fields,
        },
        {
          fields: FORM.fields,
          finish: (r) =>
            then(
              r.kind === "answered" ? { accepted: true, content: r.content } : { accepted: false },
            ),
        },
      );
    },
    /** Sends the user to a page. `then` is told whether they went. */
    page(sessionId: string, then: (outcome: PageOutcome) => void): void {
      ask(
        sessionId,
        {
          mode: "url",
          message:
            "To check the change against the staging service I need you to sign in. Open the page, then I will carry on.",
          url: PAGE,
        },
        { finish: (r) => then({ opened: r.kind === "opened" }) },
      );
    },
    /** The user answered. False if no question of this chat was waiting for it. */
    respond(sessionId: string, requestId: string, answer: ElicitationAnswer): boolean {
      const pending = waiting.get(requestId);
      if (!pending || pending.sessionId !== sessionId) return false;
      if (answer.action === "accept" && pending.fields) {
        const { content, errors } = answersToContent(pending.fields, answer.answers);
        if (Object.keys(errors).length > 0) return true; // it keeps waiting, as the real host does
        close(requestId);
        pending.finish({ kind: "answered", content });
        return true;
      }
      close(requestId);
      pending.finish({ kind: "refused" });
      return true;
    },
    /** The user chose to open the page. */
    open(sessionId: string, requestId: string): boolean {
      const pending = waiting.get(requestId);
      if (!pending || pending.sessionId !== sessionId || pending.fields) return false;
      close(requestId);
      pending.finish({ kind: "opened" });
      return true;
    },
    /** Stops waiting for this chat's questions; closing a chat needs no resolution events. */
    cancelAll(sessionId: string, notify = true): void {
      for (const [requestId, pending] of waiting) {
        if (pending.sessionId !== sessionId) continue;
        if (notify) close(requestId);
        else waiting.delete(requestId);
      }
    },
  };
}

export interface Questions {
  form(sessionId: string, then: (outcome: FormOutcome) => void): void;
  page(sessionId: string, then: (outcome: PageOutcome) => void): void;
  respond(sessionId: string, requestId: string, answer: ElicitationAnswer): boolean;
  open(sessionId: string, requestId: string): boolean;
  cancelAll(sessionId: string, notify?: boolean): void;
}
