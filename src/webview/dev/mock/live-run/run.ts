import type { SessionEventBody } from "@shared/protocol";

import type { Questions } from "../questions";

/**
 * What a run needs of the fake host: to add to a chat, to know whether the chat still exists, and the questions it
 * can put to the user.
 */
export type RunHost = {
  push: (sessionId: string, body: SessionEventBody) => void;
  exists: (sessionId: string) => boolean;
  questions: Questions;
};

/** Who a timer belongs to when it is the chat's own agent and not one of its helpers. */
export const MAIN = "main";

type PermissionRequest = Extract<SessionEventBody, { type: "permission_request" }>;

type PermissionOption = PermissionRequest["options"][number];
const allowOnce: PermissionOption = { optionId: "once", name: "Allow once", kind: "allow_once" };
const rejectOnce: PermissionOption = { optionId: "reject", name: "Reject", kind: "reject_once" };
const editOptions = [allowOnce, rejectOnce];
const commandOptions: PermissionOption[] = [
  allowOnce,
  { optionId: "always", name: "Always allow", kind: "allow_always" },
  rejectOnce,
  { optionId: "never", name: "Always reject", kind: "reject_always" },
];

/**
 * The mock agent's answer to any prompt, so there is no trigger word to remember. It plays the lot: a plan,
 * thinking, a read, two helpers (one reads code and finishes; the other asks before running a command and can be
 * stopped on its own), then a question in the shape of a form and a page to visit, then the agent's own edit, which
 * asks for permission too, and a streamed final answer.
 */
export type Run = {
  timers: Map<string, Set<ReturnType<typeof setTimeout>>>;
  working: Set<string>;
  /** Includes helpers scheduled to start but not announced yet. */
  helpersRemaining: number;
  /** The question waiting for the user, and who asked: a helper, or (null) the chat's own agent. */
  asking: (Pick<PermissionRequest, "requestId" | "options"> & { child: string | null }) | null;
  /** Streams words from the chat's own agent, then carries on. */
  say: (text: string, then: () => void) => void;
  /** What the chat's own agent does once every helper has finished or been stopped. */
  afterHelpers: () => void;
  /** Moves the plan along: this many steps done, the next one in progress. */
  setPlan: (done: number) => void;
  explored: boolean;
  testsPassed: boolean;
  testCommandPending: boolean;
  /**
   * Runs `fn` after `ms` on behalf of `owner` (the chat's own agent, or a helper), unless the chat is gone by
   * then. Everything the run does later goes through this, so stopping the owner cancels it all.
   */
  at: (owner: string, ms: number, fn: () => void) => void;
  /** Ids are new for every run, as a real agent's are, so one run never overwrites another's rows. */
  ids: {
    explore: string;
    tests: string;
    task1: string;
    task2: string;
    bash: string;
    fetch: string;
    edit: string;
  };
};

/** Cancels everything a run still has waiting, or, with an owner, only that owner's. */
export function cancelTimers(run: Run, owner?: string): void {
  for (const [who, timers] of run.timers) {
    if (owner !== undefined && who !== owner) continue;
    for (const timer of timers) clearTimeout(timer);
    run.timers.delete(who);
  }
}

export function askPermission(
  host: RunHost,
  sessionId: string,
  run: Run,
  child: string | null,
  toolCall: PermissionRequest["toolCall"],
): void {
  const requestId = `perm-${toolCall.toolCallId}`;
  const options = child === null ? editOptions : commandOptions;
  run.asking = { requestId, child, options };
  host.push(sessionId, { type: "permission_request", requestId, toolCall, options });
}

export function clearPermission(host: RunHost, sessionId: string, run: Run, notify = true): void {
  const asking = run.asking;
  run.asking = null;
  if (asking && notify) {
    host.push(sessionId, { type: "permission_resolved", requestId: asking.requestId });
  }
}

/** Retires a run without ending the turn; replacement and removal aren't turn outcomes. */
export function removeRun(
  host: RunHost,
  runs: Map<string, Run>,
  sessionId: string,
  notify: boolean,
): void {
  const run = runs.get(sessionId);
  if (run) {
    runs.delete(sessionId);
    cancelTimers(run);
    clearPermission(host, sessionId, run, notify);
  }
  host.questions.cancelAll(sessionId, notify);
}

/** Each helper can finish once. Only the last one to leave starts the next phase. */
export function finishChild(
  host: RunHost,
  sessionId: string,
  run: Run,
  child: string,
  outcome: "completed" | "denied" | "cancelled",
): boolean {
  if (!run.working.delete(child)) return false;
  cancelTimers(run, child);
  if (run.asking?.child === child) clearPermission(host, sessionId, run);

  const isTests = child === run.ids.tests;
  const completed = outcome === "completed";
  if (isTests) {
    run.testsPassed = completed;
    if (!completed && run.testCommandPending) {
      host.push(sessionId, {
        type: "update",
        subagentId: child,
        update: { sessionUpdate: "tool_call_update", toolCallId: run.ids.bash, status: "failed" },
      });
    }
    run.testCommandPending = false;
  } else {
    run.explored = completed;
  }
  host.push(sessionId, {
    type: "update",
    update: {
      sessionUpdate: "subagent_update",
      sessionId: child,
      state: {
        state: "idle",
        stopReason: outcome === "cancelled" ? "cancelled" : "end_turn",
      } as never,
    },
  });
  host.push(sessionId, {
    type: "update",
    update: {
      sessionUpdate: "tool_call_update",
      toolCallId: isTests ? run.ids.task2 : run.ids.task1,
      status: completed ? "completed" : "failed",
    },
  });
  if (--run.helpersRemaining === 0) run.at(MAIN, 400, run.afterHelpers);
  return true;
}
