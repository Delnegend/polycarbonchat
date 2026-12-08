import { playSubagents } from "./play";
import { answerRun, stopRun } from "./respond";
import type { Run, RunHost } from "./run";

export type { RunHost } from "./run";

/** The mock agent's live runs, one at most per chat: starting one, answering its questions, stopping it. */
export function createLiveRuns(host: RunHost) {
  const runs = new Map<string, Run>();
  let counter = 0;

  return {
    /** The mock agent's answer to a prompt. */
    reply(sessionId: string, text: string): void {
      // A prompt containing "burst" gets the whole answer in one lump, to see how a sudden big chunk shows up.
      if (/burst/i.test(text)) {
        const paragraph =
          "Streaming text should feel like it is being written, not like it lands in blocks. This paragraph is long enough to show the difference between everything appearing at once and a calm, steady reveal. ";
        host.push(sessionId, {
          type: "update",
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: `burst-${Date.now()}`,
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
      playSubagents(host, runs, ++counter, sessionId);
    },
    /** The user answered a question a run was waiting on. False if none of the runs was waiting on it. */
    answer: (sessionId: string, requestId: string, optionId: string | null): boolean =>
      answerRun(host, runs, sessionId, requestId, optionId),
    /** Stops one helper, or with no id the whole turn. True if that was all there was to do. */
    stop: (sessionId: string, subagentId?: string): boolean =>
      stopRun(host, runs, sessionId, subagentId),
  };
}
