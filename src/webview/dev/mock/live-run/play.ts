import type { SessionUpdate } from "@agentclientprotocol/sdk/unstable";

import { TASK_META_KEY } from "../../../../shared/tasks";
import { CWD, greetEdit } from "../fixtures";
import { MAIN, askPermission, finishChild, type Run, type RunHost } from "./run";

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
    helpersRemaining: 2,
    asking: null,
    explored: false,
    testsPassed: false,
    testCommandPending: false,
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
    if (runs.get(sessionId) !== run) return;
    const set = run.timers.get(owner) ?? new Set();
    run.timers.set(owner, set);
    const timer = setTimeout(() => {
      set.delete(timer);
      if (runs.get(sessionId) === run && host.exists(sessionId)) fn();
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

  const planSteps = ["Review the API layer", "Check tests", "Fix `greet`", "Summarize the change"];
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
    upd(greetEdit(ids.edit, "pending"));
    askPermission(host, sessionId, run, null, {
      toolCallId: ids.edit,
      title: "edit",
      kind: "edit",
      locations: [{ path: `${CWD}/src/greet.ts` }],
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
          text: "I should check how the docs describe the error type before I change anything.",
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
    const exploration = run.explored
      ? "The explorer found that errors are caught in `request()` and rethrown as `ApiError`."
      : "The explorer was stopped before it finished.";
    const tests = run.testsPassed ? "The tests pass." : "The tests were not run.";
    const end = words(
      MAIN,
      1800,
      `${exploration} ${tests} Next I'll fix \`greet\`, and I have a few questions first.`,
    );
    at(MAIN, end + 300, askForm);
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

  // A command left running in the background, as Claude Code reports one. It stays until it is stopped.
  upd({
    sessionUpdate: "session_info_update",
    _meta: {
      [TASK_META_KEY]: {
        sessionUpdate: "async_task_spawned",
        asyncTaskId: `dev-server-${n}`,
        name: "bun run dev",
        taskType: "shell",
        canStop: true,
      },
    },
  });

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
  at(EXPLORE, eEnd + 200, () => finishChild(host, sessionId, run, EXPLORE, "completed"));

  // Helper 2: wants to run a command, so it waits for the user.
  const testTool = {
    toolCallId: ids.bash,
    title: "Run the API test suite",
    kind: "execute" as const,
    // Long enough to exercise the permission preview and its scrolling details in the stock mock.
    rawInput: {
      command: String.raw`set -eu

printf 'Checking API request handling\n'
bun test \
  src/api/request.test.ts \
  src/api/response.test.ts \
  src/api/headers.test.ts \
  src/api/serialization.test.ts \
  src/api/validation.test.ts \
  src/api/errors.test.ts \
  src/api/retries.test.ts \
  src/api/timeouts.test.ts \
  src/api/cancellation.test.ts \
  src/api/pagination.test.ts

printf 'Checking routes\n'
bun test \
  src/api/routes/users.test.ts \
  src/api/routes/projects.test.ts \
  src/api/routes/teams.test.ts \
  src/api/routes/billing.test.ts \
  src/api/routes/notifications.test.ts \
  src/api/routes/preferences.test.ts \
  src/api/routes/search.test.ts \
  src/api/routes/status.test.ts

printf 'Checking integration behavior\n'
bun test \
  src/api/integration/request-lifecycle.test.ts \
  src/api/integration/error-responses.test.ts \
  src/api/integration/invalid-requests.test.ts \
  src/api/integration/paginated-results.test.ts \
  src/api/integration/empty-results.test.ts

printf 'API test suite complete\n'`,
    },
  };
  const t0 = spoken + 1300;
  thought(TESTS, t0, "I'll ask before running the project's test script.", TESTS);
  at(TESTS, t0 + 900, () => {
    run.testCommandPending = true;
    upd(
      {
        sessionUpdate: "tool_call",
        ...testTool,
        status: "pending",
      },
      TESTS,
    );
  });
  at(TESTS, t0 + 1300, () => {
    askPermission(host, sessionId, run, TESTS, testTool);
  });
}
