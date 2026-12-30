import type * as acp from "@agentclientprotocol/sdk/unstable";

import {
  answersToContent,
  fieldsFromSchema,
  isWebUrl,
  type ElicitationAnswer,
  type ElicitationRequest,
} from "../../shared/elicitation";
import type { Hub } from "./hub";

const cancelled: acp.CreateElicitationResponse = { action: "cancel" };

/**
 * The questions an agent asks in the shape of a form ("which branch?", "how many?") or by pointing the user to a web
 * page, waiting in their chats for the answer. Like permission questions, but with richer answers.
 *
 * The agent describes the form, the chat shows it, and what the user typed is checked here against the same fields
 * before it is handed back, so the agent only ever gets answers of the type it asked for.
 */
export class Elicitations {
  private counter = 0;

  constructor(
    private readonly hub: Hub,
    /** Opens a web page in the user's browser. */
    private readonly openExternal: (url: string) => PromiseLike<unknown>,
  ) {}

  /** The agent asks. Questions it has no way to put to the user are cancelled at once, and the user is told. */
  create(
    request: acp.CreateElicitationRequest,
    signal: AbortSignal,
  ): Promise<acp.CreateElicitationResponse> {
    const { hub } = this;
    // The SDK's type for a request has an open-ended "other kinds" variant, and the agent is not to be trusted to
    // follow it, so each field is read for what it really is.
    const asked = request as {
      sessionId?: unknown;
      mode?: unknown;
      requestedSchema?: unknown;
      url?: unknown;
    };
    const sessionId = typeof asked.sessionId === "string" ? asked.sessionId : undefined;
    const chatId = sessionId ? hub.chatOf(sessionId) : undefined;
    const record = chatId ? hub.sessions.get(chatId) : undefined;
    if (!sessionId || !record) {
      // A question outside any chat (before a chat exists) has nowhere to be shown.
      hub.log.warn(
        "An agent asked a question that does not belong to a chat, so it was cancelled.",
      );
      return Promise.resolve(cancelled);
    }

    // An agent answering another one is not in a conversation with the user, who may well not be looking at this chat,
    // and the asking agent would wait for as long as the question does.
    if (record.advising) {
      record.advising.refused = true;
      return Promise.resolve({ action: "decline" });
    }

    const requestId = `ask-${++this.counter}`;
    let shown: ElicitationRequest;
    let fields: ReturnType<typeof fieldsFromSchema>["fields"] | undefined;
    let url: string | undefined;
    if (asked.mode === "form") {
      const form = fieldsFromSchema(asked.requestedSchema);
      if (form.unsupportedRequired.length > 0) {
        return this.cannotShow(
          `it needs ${form.unsupportedRequired.map((n) => `"${n}"`).join(", ")}`,
        );
      }
      fields = form.fields;
      shown = {
        requestId,
        mode: "form",
        message: request.message,
        ...(form.title ? { title: form.title } : {}),
        ...(form.description ? { description: form.description } : {}),
        fields,
      };
    } else if (asked.mode === "url") {
      if (typeof asked.url !== "string" || !isWebUrl(asked.url)) {
        return this.cannotShow("its address is not a web page");
      }
      url = asked.url;
      shown = { requestId, mode: "url", message: request.message, url };
    } else {
      return this.cannotShow(
        `it is of a kind (${String(asked.mode)}) PolycarbonChat does not know`,
      );
    }

    return new Promise((resolve) => {
      const finish = (response: acp.CreateElicitationResponse) => {
        if (!record.elicitations.delete(requestId)) return;
        hub.push(sessionId, { type: "elicitation_resolved", requestId });
        resolve(response);
      };
      record.elicitations.set(requestId, { respond: finish, fields, url });
      signal.addEventListener("abort", () => finish(cancelled), { once: true });
      hub.push(sessionId, { type: "elicitation_request", request: shown });
      hub.onAttention?.();
    });
  }

  private cannotShow(why: string): Promise<acp.CreateElicitationResponse> {
    this.hub.log.warn(`An agent asked a question PolycarbonChat cannot show: ${why}.`);
    this.hub.fire({
      type: "toast",
      level: "info",
      message: "The agent asked a question that PolycarbonChat cannot show, so it was skipped.",
    });
    return Promise.resolve(cancelled);
  }

  /**
   * The user answered. What they typed is checked against the form again here, and only answers for the form's own
   * fields, in the types it asked for, are handed to the agent. If the check fails the question keeps waiting.
   */
  respond(sessionId: string, requestId: string, answer: ElicitationAnswer): void {
    const pending = this.hub.sessions.get(sessionId)?.elicitations.get(requestId);
    if (!pending) return;
    if (answer.action === "decline") return pending.respond({ action: "decline" });
    if (answer.action !== "accept") return pending.respond(cancelled);
    if (!pending.fields) return pending.respond({ action: "accept" });
    const { content, errors } = answersToContent(pending.fields, answer.answers ?? {});
    if (Object.keys(errors).length > 0) {
      this.hub.log.warn(
        `An answer to question ${requestId} did not fit its form, so it was not sent.`,
      );
      return;
    }
    pending.respond({ action: "accept", content });
  }

  /** The user chose to go to the page the agent pointed to: it is opened, and that counts as saying yes. */
  async open(sessionId: string, requestId: string): Promise<void> {
    const pending = this.hub.sessions.get(sessionId)?.elicitations.get(requestId);
    if (!pending?.url) return;
    // The address was checked when the question arrived, and it is the host's own copy, not the chat's.
    try {
      await this.openExternal(pending.url);
    } catch (error) {
      this.hub.log.warn(`Could not open the page an agent asked for: ${String(error)}`);
      return;
    }
    pending.respond({ action: "accept" });
  }

  /** Answers every waiting question in a chat with "cancelled". */
  resolveAll(sessionId: string): void {
    const record = this.hub.sessions.get(sessionId);
    if (!record) return;
    for (const pending of record.elicitations.values()) pending.respond(cancelled);
  }

  /** The agent says the page it sent the user to has been dealt with. Nothing is waiting on that: it is only logged. */
  noteComplete(elicitationId: string): void {
    this.hub.log.info(`The agent finished its page question ${elicitationId}.`);
  }
}
