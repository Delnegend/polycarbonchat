import type { SessionUpdate } from "@agentclientprotocol/sdk/unstable";

import { MAIN, cancelTimers, type Run, type RunHost } from "./run";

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
  const child = run.asking.child;
  run.asking = null;
  push(sessionId, { type: "permission_resolved", requestId });
  const upd = (update: SessionUpdate, subagentId?: string) =>
    push(sessionId, { type: "update", update, subagentId });
  const allowed = !!optionId && optionId !== "reject";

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
        suggestions: [
          { prompt: [{ type: "text", text: "Run the tests again and show me the output" }] },
        ],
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
      run.say(
        "Done. `src/greet.ts` now takes and returns a string, and the tests still pass.",
        finishTurn,
      );
    });
    return true;
  }

  // A helper asked to run a command.
  const finish = (stopReason: string, failed: boolean) => {
    run.working.delete(child);
    run.stopped = run.stopped || failed;
    upd({
      sessionUpdate: "subagent_update",
      sessionId: child,
      state: { state: "idle", stopReason } as never,
    });
    upd({
      sessionUpdate: "tool_call_update",
      toolCallId: run.ids.task2,
      status: failed ? "failed" : "completed",
    });
    if (run.working.size === 0) run.at(MAIN, 400, () => run.afterHelpers());
  };
  if (!allowed) {
    upd({ sessionUpdate: "tool_call_update", toolCallId: run.ids.bash, status: "failed" }, child);
    finish("end_turn", true);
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
    finish("end_turn", false);
  });
  return true;
}

export function stopRun(
  host: RunHost,
  runs: Map<string, Run>,
  sessionId: string,
  subagentId?: string,
): boolean {
  const { push } = host;
  const run = runs.get(sessionId);
  if (!run) return false;
  if (!subagentId) {
    cancelTimers(run);
    // A question the agent had put to the user is no longer waiting.
    host.questions.cancelAll(sessionId);
    runs.delete(sessionId);
    return false;
  }
  if (!run.working.has(subagentId)) return true;
  cancelTimers(run, subagentId);
  if (run.asking?.child === subagentId) {
    push(sessionId, { type: "permission_resolved", requestId: run.asking.requestId });
    run.asking = null;
  }
  run.working.delete(subagentId);
  run.stopped = true;
  const taskId = subagentId === run.ids.explore ? run.ids.task1 : run.ids.task2;
  push(sessionId, {
    type: "update",
    update: {
      sessionUpdate: "subagent_update",
      sessionId: subagentId,
      state: { state: "idle", stopReason: "cancelled" } as never,
    },
  });
  push(sessionId, {
    type: "update",
    update: { sessionUpdate: "tool_call_update", toolCallId: taskId, status: "failed" },
  });
  if (run.working.size === 0) run.at(MAIN, 300, () => run.afterHelpers());
  return true;
}
