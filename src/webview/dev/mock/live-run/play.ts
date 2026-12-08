import type { SessionUpdate } from "@agentclientprotocol/sdk/unstable";

import { CWD, NEW_CODE, OLD_CODE } from "../fixtures";
import { MAIN, cancelTimers, type Run, type RunHost } from "./run";

/**
 * Starts the live run for a chat: the chat's agent speaks, starts two helpers, and (see `run.ts`) one waits for the
 * user's permission. When both are done the agent asks a form and sends the user to a page, then asks to edit.
 * Everything it does later is a timer of the run (`run.at`), so it can be stopped.
 */
export function playSubagents(
  host: RunHost,
  runs: Map<string, Run>,
  n: number,
  sessionId: string,
): void {
  const { push } = host;
  // A new run replaces the chat's old one, so the old one must not go on talking.
  const previous = runs.get(sessionId);
  if (previous) cancelTimers(previous);
  host.questions.cancelAll(sessionId);
  const ids = {
    explore: `mock-explore-${n}`,
    tests: `mock-tests-${n}`,
    task1: `task-${n}-1`,
    task2: `task-${n}-2`,
    bash: `bash-${n}`,
    fetch: `fetch-${n}`,
    edit: `edit-${n}`,
  };
  const run: Run = {
    timers: new Map(),
    working: new Set(),
    asking: null,
    stopped: false,
    ids,
    at: () => {},
    say: () => {},
    afterHelpers: () => {},
    setPlan: () => {},
  };
  runs.set(sessionId, run);
  const EXPLORE = ids.explore;
  const TESTS = ids.tests;

  const at = (owner: string, ms: number, fn: () => void) => {
    const set = run.timers.get(owner) ?? new Set();
    run.timers.set(owner, set);
    const timer = setTimeout(() => {
      set.delete(timer);
      if (host.exists(sessionId)) fn();
    }, ms);
    set.add(timer);
  };
  run.at = at;
  const upd = (update: SessionUpdate, subagentId?: string) =>
    push(sessionId, { type: "update", update, subagentId });
  /** Streams text word by word from `start`; returns when it ends. */
  const words = (owner: string, start: number, text: string, subagentId?: string) => {
    const messageId = `${owner}-${Date.now()}-${start}`;
    const parts = text.split(/(?=\s)/);
    parts.forEach((word, i) =>
      at(owner, start + i * 35, () =>
        upd(
          {
            sessionUpdate: "agent_message_chunk",
            messageId,
            content: { type: "text", text: word },
          },
          subagentId,
        ),
      ),
    );
    return start + parts.length * 35;
  };
  const thought = (owner: string, ms: number, text: string, subagentId: string) =>
    at(owner, ms, () =>
      upd({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text } }, subagentId),
    );
  const call = (
    owner: string,
    ms: number,
    update: Extract<SessionUpdate, { sessionUpdate: "tool_call" }>,
    subagentId: string,
  ) => at(owner, ms, () => upd(update, subagentId));
  const done = (owner: string, ms: number, toolCallId: string, subagentId: string) =>
    at(owner, ms, () =>
      upd({ sessionUpdate: "tool_call_update", toolCallId, status: "completed" }, subagentId),
    );

  const planSteps = ["Read the API layer", "Run the tests", "Fix `greet`", "Verify the change"];
  run.setPlan = (done) =>
    upd({
      sessionUpdate: "plan",
      entries: planSteps.map((content, i) => ({
        content,
        priority: "medium" as const,
        status:
          i < done
            ? ("completed" as const)
            : i === done
              ? ("in_progress" as const)
              : ("pending" as const),
      })),
    });
  run.say = (text, then) => {
    const end = words(MAIN, 100, text);
    at(MAIN, end + 150, then);
  };
  // The story after the helpers, from the last step back: the agent asks to edit (a permission question), after a
  // page it sends the user to, after a form it asks.
  const askEdit = () => {
    upd({
      sessionUpdate: "tool_call",
      toolCallId: ids.edit,
      title: "edit",
      kind: "edit",
      status: "pending",
      locations: [{ path: `${CWD}/src/greet.ts` }],
      content: [
        { type: "diff", path: `${CWD}/src/greet.ts`, oldText: OLD_CODE, newText: NEW_CODE },
      ],
    });
    const requestId = `perm-${Date.now()}`;
    run.asking = { requestId, child: null };
    push(sessionId, {
      type: "permission_request",
      requestId,
      toolCall: {
        toolCallId: ids.edit,
        title: "edit",
        kind: "edit",
        locations: [{ path: `${CWD}/src/greet.ts` }],
      },
      options: [
        { optionId: "once", name: "Allow once", kind: "allow_once" },
        { optionId: "reject", name: "Reject", kind: "reject_once" },
      ],
    });
  };
  const askPage = () => {
    host.questions.page(sessionId, ({ opened }) =>
      at(MAIN, 200, () =>
        run.say(
          opened
            ? "Thanks, I can reach the staging service now. Time to make the change."
            : "Okay, I'll skip the staging check. Time to make the change.",
          askEdit,
        ),
      ),
    );
  };
  const askForm = () => {
    host.questions.form(sessionId, (outcome) =>
      at(MAIN, 200, () =>
        run.say(
          outcome.accepted
            ? `Thanks. I'll handle errors like this:\n\n\`\`\`json\n${JSON.stringify(outcome.content, null, 2)}\n\`\`\`\n\nOne more thing before I edit.`
            : "Okay, I'll use my own defaults. One more thing before I edit.",
          askPage,
        ),
      ),
    );
  };
  run.afterHelpers = () => {
    run.setPlan(2);
    // Before it speaks the agent thinks, and looks something up on the web.
    at(MAIN, 100, () =>
      upd({
        sessionUpdate: "agent_thought_chunk",
        content: {
          type: "text",
          text: "Both findings agree. I should check how the docs describe the error type before I change anything.",
        },
      }),
    );
    at(MAIN, 700, () =>
      upd({
        sessionUpdate: "tool_call",
        toolCallId: ids.fetch,
        title: "fetch",
        kind: "fetch",
        status: "in_progress",
        rawInput: { url: "https://example.com/docs/errors" },
      }),
    );
    at(MAIN, 1500, () =>
      upd({
        sessionUpdate: "tool_call_update",
        toolCallId: ids.fetch,
        status: "completed",
        content: [
          {
            type: "content",
            content: {
              type: "text",
              text: "ApiError: thrown when a request fails. Fields: status, body.",
            },
          },
        ],
      }),
    );
    const end = words(
      MAIN,
      1800,
      run.stopped
        ? "The explorer is done: errors are caught in `request()` and rethrown as `ApiError`. The tests were not run, because that helper was stopped. Next I'll fix `greet`, and I have a few questions first."
        : "Both helpers are done. Errors are caught in `request()` and rethrown as `ApiError`, and the tests pass. Next I'll fix `greet`, and I have a few questions first.",
    );
    at(MAIN, end + 300, askForm);
  };
  const finishChild = (child: string, taskId: string, stopReason: string, failed = false) => {
    run.working.delete(child);
    upd({
      sessionUpdate: "subagent_update",
      sessionId: child,
      state: { state: "idle", stopReason } as never,
    });
    upd({
      sessionUpdate: "tool_call_update",
      toolCallId: taskId,
      status: failed ? "failed" : "completed",
    });
    if (run.working.size === 0) run.afterHelpers();
  };
  const announce = (
    child: string,
    taskId: string,
    title: string,
    description: string,
    task: string,
    cancellable: boolean,
  ) => {
    run.working.add(child);
    upd({
      sessionUpdate: "subagent_update",
      sessionId: child,
      title,
      description,
      capabilities: cancellable ? { cancel: {} } : undefined,
      state: { state: "running" },
    });
    upd({
      sessionUpdate: "tool_call",
      toolCallId: taskId,
      title: "Task",
      kind: "other",
      status: "in_progress",
      content: [{ type: "session", sessionId: child }],
    });
    upd(
      {
        sessionUpdate: "session_message",
        messageId: `task-${child}`,
        senderSessionId: sessionId,
        recipientSessionId: child,
        content: [{ type: "text", text: task }],
      },
      child,
    );
  };

  // The chat's agent speaks first, then starts both helpers.
  const spoken = words(
    MAIN,
    0,
    "I'll have one helper read the API layer while another runs the tests.",
  );
  at(MAIN, spoken + 300, () =>
    announce(
      EXPLORE,
      ids.task1,
      "Explore",
      "Reads the API layer and reports how errors are handled.",
      "Find where the API layer handles errors and summarise the pattern.",
      false,
    ),
  );
  at(MAIN, spoken + 900, () =>
    announce(
      TESTS,
      ids.task2,
      "Run tests",
      "Runs the test suite and reports failures.",
      "Run the tests and report anything that fails.",
      true,
    ),
  );

  // Helper 1: reads, then answers.
  const e0 = spoken + 700;
  thought(EXPLORE, e0, "Looking for where errors are caught.", EXPLORE);
  call(
    EXPLORE,
    e0 + 900,
    {
      sessionUpdate: "tool_call",
      toolCallId: `e1-${n}`,
      title: "grep",
      kind: "search",
      status: "in_progress",
      rawInput: { pattern: "catch" },
    },
    EXPLORE,
  );
  done(EXPLORE, e0 + 1700, `e1-${n}`, EXPLORE);
  call(
    EXPLORE,
    e0 + 2000,
    {
      sessionUpdate: "tool_call",
      toolCallId: `e2-${n}`,
      title: "read",
      kind: "read",
      status: "in_progress",
      locations: [{ path: `${CWD}/src/api/users.ts` }],
    },
    EXPLORE,
  );
  done(EXPLORE, e0 + 2800, `e2-${n}`, EXPLORE);
  const eEnd = words(
    EXPLORE,
    e0 + 3100,
    "Errors are caught in `request()` and rethrown as `ApiError`. Callers never see raw fetch failures.",
    EXPLORE,
  );
  at(EXPLORE, eEnd + 200, () => finishChild(EXPLORE, ids.task1, "end_turn"));

  // Helper 2: wants to run a command, so it waits for the user.
  const t0 = spoken + 1300;
  thought(TESTS, t0, "Running the suite with the project's script.", TESTS);
  call(
    TESTS,
    t0 + 900,
    {
      sessionUpdate: "tool_call",
      toolCallId: ids.bash,
      title: "bun test",
      kind: "execute",
      status: "pending",
      rawInput: { command: "bun test" },
    },
    TESTS,
  );
  at(TESTS, t0 + 1300, () => {
    const requestId = `perm-${Date.now()}`;
    run.asking = { requestId, child: TESTS };
    push(sessionId, {
      type: "permission_request",
      requestId,
      toolCall: {
        toolCallId: ids.bash,
        title: "bun test",
        kind: "execute",
        rawInput: { command: "bun test" },
      },
      options: [
        { optionId: "once", name: "Allow once", kind: "allow_once" },
        { optionId: "reject", name: "Reject", kind: "reject_once" },
      ],
    });
  });
}
