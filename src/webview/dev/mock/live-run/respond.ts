import type { SessionUpdate } from "@agentclientprotocol/sdk/unstable";

import { MAIN, clearPermission, finishChild, removeRun, type Run, type RunHost } from "./run";

export function answerRun(
  host: RunHost,
  runs: Map<string, Run>,
  sessionId: string,
  requestId: string,
  optionId: string | null,
): boolean {
  const { push } = host;
  const run = runs.get(sessionId);
  if (!run || run.asking?.requestId !== requestId) return false;
  const { child, options } = run.asking;
  const option = options.find((option) => option.optionId === optionId);
  if (optionId !== null && !option) return false;
  clearPermission(host, sessionId, run);
  const upd = (update: SessionUpdate, subagentId?: string) =>
    push(sessionId, { type: "update", update, subagentId });
  const allowed = option?.kind === "allow_once" || option?.kind === "allow_always";

  // The chat's own agent asked to edit a file.
  if (child === null) {
    const finishTurn = () => {
      run.setPlan(4);
      runs.delete(sessionId);
      // What the turn used, for the context meter.
      upd({
        sessionUpdate: "usage_update",
        used: 18420,
        size: 200000,
        cost: { amount: 0.0421, currency: "USD" },
      });
      push(sessionId, { type: "turn_end", stopReason: "end_turn" });
      // Then, as Claude Code does, what the agent expects to be asked next.
      upd({
        sessionUpdate: "prompt_suggestions_update",
        suggestions: [{ prompt: [{ type: "text", text: "Run the tests and show me the output" }] }],
      });
    };
    if (!allowed) {
      upd({ sessionUpdate: "tool_call_update", toolCallId: run.ids.edit, status: "failed" });
      run.say("Okay, I left the file alone.", finishTurn);
      return true;
    }
    upd({ sessionUpdate: "tool_call_update", toolCallId: run.ids.edit, status: "in_progress" });
    run.at(MAIN, 900, () => {
      upd({ sessionUpdate: "tool_call_update", toolCallId: run.ids.edit, status: "completed" });
      run.setPlan(3);
      run.say("Done. `src/greet.ts` now takes and returns a string.", finishTurn);
    });
    return true;
  }

  // A helper asked to run a command.
  if (!allowed) {
    finishChild(host, sessionId, run, child, "denied");
    return true;
  }
  upd(
    { sessionUpdate: "tool_call_update", toolCallId: run.ids.bash, status: "in_progress" },
    child,
  );
  run.at(child, 1500, () => {
    upd(
      {
        sessionUpdate: "tool_call_update",
        toolCallId: run.ids.bash,
        status: "completed",
        content: [
          { type: "content", content: { type: "text", text: "42 pass\n0 fail\nRan 42 tests." } },
        ],
      },
      child,
    );
    upd(
      {
        sessionUpdate: "agent_message_chunk",
        messageId: `t-${Date.now()}`,
        content: { type: "text", text: "All 42 tests pass." },
      },
      child,
    );
    finishChild(host, sessionId, run, child, "completed");
  });
  return true;
}

export function stopRun(
  host: RunHost,
  runs: Map<string, Run>,
  sessionId: string,
  subagentId?: string,
): boolean {
  const run = runs.get(sessionId);
  if (!run) return false;
  if (subagentId !== undefined) return finishChild(host, sessionId, run, subagentId, "cancelled");
  removeRun(host, runs, sessionId, true);
  host.push(sessionId, { type: "turn_end", stopReason: "cancelled" });
  return true;
}
