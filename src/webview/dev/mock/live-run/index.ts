import { playSubagents } from "./play";
import { answerRun, stopRun } from "./respond";
import { removeRun, type Run, type RunHost } from "./run";

export type { RunHost } from "./run";

/** The mock agent's live runs, one at most per chat: starting one, answering its questions, stopping it. */
export function createLiveRuns(host: RunHost) {
  const runs = new Map<string, Run>();
  let counter = 0;

  return {
    /** The mock agent's answer to a prompt. */
    reply(sessionId: string, text: string): void {
      removeRun(host, runs, sessionId, true);
      if (!host.exists(sessionId)) return;
      const id = ++counter;
      // A prompt containing "burst" gets the whole answer in one lump, to see how a sudden big chunk shows up.
      if (/burst/i.test(text)) {
        const paragraph =
          "Streaming text should feel like it is being written, not like it lands in blocks. This paragraph is long enough to show the difference between everything appearing at once and a calm, steady reveal. ";
        host.push(sessionId, {
          type: "update",
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: `burst-${id}`,
            content: {
              type: "text",
              text: Array.from({ length: 6 }, () => paragraph).join("\n\n"),
            },
          },
        });
        host.push(sessionId, { type: "turn_end", stopReason: "end_turn" });
        host.push(sessionId, {
          type: "update",
          update: {
            sessionUpdate: "prompt_suggestions_update",
            suggestions: [{ prompt: [{ type: "text", text: "Shorten that to two sentences" }] }],
          },
        });
        return;
      }
      playSubagents(host, runs, id, sessionId);
    },
    /** Answers the current permission. False if the request or option doesn't match. */
    answer: (sessionId: string, requestId: string, optionId: string | null): boolean =>
      answerRun(host, runs, sessionId, requestId, optionId),
    /** Stops a working helper or the current turn. False if neither matches. */
    stop: (sessionId: string, subagentId?: string): boolean =>
      stopRun(host, runs, sessionId, subagentId),
    /** Removes a run and its pending prompts without sending any events. */
    drop(sessionId: string): void {
      removeRun(host, runs, sessionId, false);
    },
  };
}
