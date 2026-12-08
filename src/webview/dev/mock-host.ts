/**
 * A fake extension host for developing the chat UI in a plain browser (`vp dev`).
 * It answers the same messages the real host does and plays back scripted conversations.
 * It opens one chat with everything in it (see `everythingScript`): a long answer, every kind of markdown, every
 * Mermaid diagram, and a live run at the end with helpers working and a permission question waiting. Start a new
 * chat with + to see the start screen.
 * In any chat, any prompt plays one live run that shows everything: plan, helpers, permission questions. Only
 * a prompt containing "burst" does something else (one big chunk of text, to try how a sudden lump shows up).
 * Options in the address: `theme` (light or dark), `verbosity`, `bionic` (a share, such as 0.5), `surface=editor`,
 * `agents=1` (one agent only), `agents=0` (none, as on first use) and `more=1` (an extra option in the `...` menu).
 */
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { DEFAULT_WEIGHTS, bionicFromSettings } from "@shared/bionic";
import { eventsToFork, forkTitle } from "@shared/fork";
import { DEFAULT_DETAIL, isDetailPreset, type DetailPreset } from "@shared/detail";
import { resolveAgent } from "@shared/agents";
import type { AgentSuggestion } from "@shared/agent-catalog";
import type {
  AgentConfig,
  Alerts,
  AgentState,
  EffortInfo,
  HostToWebview,
  Prefs,
  SessionEvent,
  SessionEventBody,
  SessionMeta,
  WebviewToHost,
} from "@shared/protocol";

import MARKDOWN_SAMPLE from "./markdown-sample.md?raw";
import { MERMAID_SAMPLES } from "./mermaid-samples";

const CWD = "/home/dev/projects/acme-app";

// What a user would write in `polycarbonchat.agents`. The names and icons are worked out by the same function the
// real extension uses, so this harness shows exactly what the real chat would.
const AGENT_SETTINGS: AgentConfig[] = [
  { id: "opencode", command: "opencode", args: ["acp"] },
  { id: "claude", command: "npx", args: ["-y", "@agentclientprotocol/claude-agent-acp"] },
  { id: "codex", command: "npx", args: ["-y", "@agentclientprotocol/codex-acp"] },
  {
    id: "custom",
    name: "My agent",
    // An image link, as a user could set it.
    icon: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><circle cx='8' cy='8' r='7' fill='%23e5534b'/></svg>",
    command: "my-agent",
  },
  { id: "omp", command: "omp", args: ["acp"] },
  // Not a known agent: the name is made from the id and, with no icon, the name is shown instead.
  { id: "aider", command: "aider" },
];

const AGENTS: AgentState[] = AGENT_SETTINGS.map(resolveAgent).map(({ id, name, icon }) => ({
  id,
  name,
  icon,
  status: "idle",
  ...(id === "opencode"
    ? {
        info: { name: "OpenCode", version: "2.4.5" },
        capabilities: {
          loadSession: true,
          promptCapabilities: { image: true, embeddedContext: true },
          // `fork` is experimental, so the SDK's standard type does not list it.
          sessionCapabilities: { list: {}, delete: {}, close: {}, fork: {} } as never,
        },
      }
    : {}),
}));

/** The name and icon the chat shows for an agent, worked out the way the host does. */
function pickNameAndIcon(config: AgentConfig): { name: string; icon: string | null } {
  const { name, icon } = resolveAgent(config);
  return { name, icon };
}

const MODEL_OPTIONS = [
  { value: "opencode/big-pickle", name: "OpenCode / Big Pickle" },
  { value: "opencode/flint-40b-free", name: "OpenCode / Flint 40B Free" },
  { value: "anthropic/claude-haiku-5-5", name: "Anthropic / Claude Haiku 5.5" },
  { value: "anthropic/claude-sonnet-5-5", name: "Anthropic / Claude Sonnet 5.5" },
  { value: "anthropic/claude-opus-5-5", name: "Anthropic / Claude Opus 5.5" },
  { value: "openai/gpt-6.2", name: "OpenAI / GPT-6.2" },
  { value: "openai/gpt-6.2-mini", name: "OpenAI / GPT-6.2 mini" },
  { value: "mistral/mistral-large", name: "Mistral / Mistral Large" },
  { value: "mistral/mistral-small", name: "Mistral / Mistral Small" },
];

const READY: SessionEventBody = {
  type: "ready",
  modes: {
    currentModeId: "build",
    availableModes: [
      { id: "build", name: "Build", description: "Make changes to files" },
      { id: "plan", name: "Plan", description: "Read only, propose a plan" },
    ],
  },
  configOptions: [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: "anthropic/claude-sonnet-5-5",
      options: MODEL_OPTIONS,
    },
    {
      id: "effort",
      name: "Reasoning",
      category: "thought_level",
      type: "select",
      currentValue: "medium",
      options: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
      ],
    },
    // `?more=1` adds an option that is not on the toolbar, so it goes in the `...` menu (as Claude Code's does).
    ...(new URLSearchParams(location.search).get("more") === "1"
      ? [
          {
            id: "ultracode",
            name: "Ultracode",
            description: "Dynamic workflows on every task, at any effort level",
            category: "workflow",
            type: "select" as const,
            currentValue: "off",
            options: [
              { value: "off", name: "Off" },
              { value: "on", name: "On" },
            ],
          },
        ]
      : []),
  ],
};

const COMMANDS: SessionEventBody = {
  type: "update",
  update: {
    sessionUpdate: "available_commands_update",
    availableCommands: [
      { name: "init", description: "guided AGENTS.md setup" },
      { name: "review", description: "review changes [commit|branch|pr]" },
      { name: "compact", description: "Compact the session" },
    ],
  },
};

const OLD_CODE = `export function greet(name) {
  console.log("Hello " + name);
}

export function farewell(name) {
  console.log("Bye " + name);
}
`;

const NEW_CODE = `export function greet(name: string): string {
  return \`Hello, \${name}!\`;
}

export function farewell(name: string): string {
  return \`Goodbye, \${name}.\`;
}
`;

function richScript(): SessionEventBody[] {
  const update = (
    u: Extract<SessionEventBody, { type: "update" }>["update"],
  ): SessionEventBody => ({
    type: "update",
    update: u,
  });
  return [
    READY,
    COMMANDS,
    {
      type: "user_prompt",
      messageId: "m1",
      text: "Convert src/greet.js to TypeScript and make the functions return strings instead of logging. Then run the tests.",
      attachments: [
        { type: "file", path: `${CWD}/src/greet.js`, name: "greet.js" },
        {
          type: "selection",
          path: `${CWD}/src/index.ts`,
          name: "index.ts",
          startLine: 12,
          endLine: 20,
          text: "",
        },
      ],
    },
    update({ sessionUpdate: "session_info_update", title: "Convert greet.js to TypeScript" }),
    update({
      sessionUpdate: "agent_thought_chunk",
      content: {
        type: "text",
        text: "The user wants **greet.js** converted. I should read the file first, look at how it is imported, then rewrite it with explicit types.",
      },
    }),
    update({
      sessionUpdate: "tool_call",
      toolCallId: "t1",
      title: "read",
      kind: "read",
      status: "completed",
      locations: [{ path: `${CWD}/src/greet.js` }],
      rawInput: { path: `${CWD}/src/greet.js` },
      content: [
        {
          type: "content",
          content: { type: "text", text: `1: ${OLD_CODE.split("\n").join("\n2: ")}` },
        },
      ],
    }),
    update({
      sessionUpdate: "tool_call",
      toolCallId: "t2",
      title: "grep",
      kind: "search",
      status: "completed",
      rawInput: { pattern: 'from "./greet"' },
    }),
    update({
      sessionUpdate: "tool_call",
      toolCallId: "t3",
      title: "read",
      kind: "read",
      status: "completed",
      locations: [{ path: `${CWD}/src/index.ts`, line: 1 }],
    }),
    update({
      sessionUpdate: "agent_message_chunk",
      messageId: "a1",
      content: {
        type: "text",
        text: "Two files use it. I'll rewrite `src/greet.js` as TypeScript, keeping the same exports so `src/index.ts` keeps working.",
      },
    }),
    update({
      sessionUpdate: "tool_call",
      toolCallId: "t4",
      title: "edit",
      kind: "edit",
      status: "completed",
      locations: [{ path: `${CWD}/src/greet.ts` }],
      content: [
        { type: "diff", path: `${CWD}/src/greet.ts`, oldText: OLD_CODE, newText: NEW_CODE },
      ],
    }),
    update({
      sessionUpdate: "tool_call",
      toolCallId: "t5",
      title: "bash",
      kind: "execute",
      status: "completed",
      rawInput: { command: "bun test", description: "Run the test suite" },
      content: [{ type: "terminal", terminalId: "term-1" }],
    }),
    {
      type: "terminal",
      terminal: {
        terminalId: "term-1",
        command: "bun test",
        output:
          "\u001b[1mbun test\u001b[0m v1.4.4\n\nsrc/greet.test.ts:\n\u001b[32m✓\u001b[0m greet returns a greeting [0.4ms]\n\u001b[32m✓\u001b[0m farewell returns a goodbye [0.1ms]\n\n 2 pass\n 0 fail\nRan 2 tests across 1 file. [18.00ms]\n",
        truncated: false,
        exitStatus: { exitCode: 0 },
      },
    },
    update({
      sessionUpdate: "plan",
      entries: [
        { content: "Read greet.js and its callers", priority: "high", status: "completed" },
        { content: "Rewrite as TypeScript", priority: "high", status: "completed" },
        { content: "Run the tests", priority: "medium", status: "completed" },
        { content: "Update the README example", priority: "low", status: "pending" },
      ],
    }),
    update({
      sessionUpdate: "agent_message_chunk",
      messageId: "a2",
      content: {
        type: "text",
        text: [
          "Done. `src/greet.js` is now `src/greet.ts` and both functions **return** a string:",
          "",
          "```ts",
          "export function greet(name: string): string {",
          "  return `Hello, ${name}!`;",
          "}",
          "```",
          "",
          "| Check | Result |",
          "| --- | --- |",
          "| Tests | 2 passed |",
          "| Type check | clean |",
          "",
          "- Callers in `src/index.ts:12` already used the return value, so nothing else changed.",
          "- The README example still logs the result; say the word and I'll update it.",
        ].join("\n"),
      },
    }),
    update({
      sessionUpdate: "usage_update",
      used: 18420,
      size: 200000,
      cost: { amount: 0.0421, currency: "USD" },
    }),
    { type: "turn_end", stopReason: "end_turn" },
  ];
}

/** A chat whose answers are all showcase material, so every kind of formatting can be looked at in one place. */
function showcaseScript(
  title: string,
  prompt: string,
  answers: { id: string; text: string }[],
): SessionEventBody[] {
  return [
    READY,
    { type: "user_prompt", messageId: "m1", text: prompt, attachments: [] },
    { type: "update", update: { sessionUpdate: "session_info_update", title } },
    ...answers.map(({ id, text }): SessionEventBody => ({
      type: "update",
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: id,
        content: { type: "text", text },
      },
    })),
    { type: "turn_end", stopReason: "end_turn" },
  ];
}

/** Every kind of markdown in one answer. */
function markdownScript(): SessionEventBody[] {
  return showcaseScript("Every kind of markdown", "Show me every kind of markdown you can write.", [
    { id: "md", text: MARKDOWN_SAMPLE },
  ]);
}

/** One answer per Mermaid diagram type, each a fenced `mermaid` block under a heading. */
function mermaidScript(): SessionEventBody[] {
  return showcaseScript(
    "Every kind of Mermaid chart",
    "Draw one of every kind of Mermaid diagram.",
    MERMAID_SAMPLES.map(({ name, code }, index) => ({
      id: `mermaid-${index}`,
      text: `### ${name}\n\n\`\`\`mermaid\n${code}\n\`\`\``,
    })),
  );
}

/**
 * The one chat the harness opens with, so there is a single place to look at everything: a long answer with
 * attachments, thinking, tools, a diff, a table and the plan; every kind of markdown; and one of every Mermaid
 * diagram. All of it is finished. The live run (see `playSubagents`) is started after it, so the chat ends
 * mid-turn with helpers working and a permission question waiting.
 */
function everythingScript(): SessionEventBody[] {
  // Each script starts with the same settings; one is enough.
  const withoutReady = (script: SessionEventBody[]) => script.filter((e) => e.type !== "ready");
  return [
    READY,
    ...withoutReady(richScript()),
    ...withoutReady(markdownScript()),
    ...withoutReady(mermaidScript()),
    { type: "update", update: { sessionUpdate: "session_info_update", title: "Everything" } },
  ];
}

/** What the live run at the end of the combined chat is asked. */
const LIVE_PROMPT =
  "Check how errors are handled in the API layer and make sure the tests still pass.";

/** Like opencode: only some models offer a reasoning level, and the agent only reveals it once selected. */
const THINKING_MODELS = new Set([
  "anthropic/claude-sonnet-5-5",
  "anthropic/claude-opus-5-5",
  "openai/gpt-6.2",
  "mistral/mistral-large",
]);

const EFFORT_CHOICES = [
  { value: "low", name: "Low", description: "Quick answers, little reasoning" },
  { value: "medium", name: "Medium", description: "Balanced" },
  { value: "high", name: "High", description: "Thinks longer on hard problems" },
];

function optionsFor(
  model: string,
  effort: string,
): NonNullable<Extract<SessionEventBody, { type: "ready" }>["configOptions"]> {
  const base = READY.type === "ready" ? (READY.configOptions ?? []) : [];
  const withoutEffort = base.filter((o) => o.category !== "thought_level");
  const updated = withoutEffort.map((o) =>
    o.category === "model" && o.type === "select" ? { ...o, currentValue: model } : o,
  );
  if (!THINKING_MODELS.has(model)) return updated;
  return [
    ...updated,
    {
      id: "effort",
      name: "Reasoning",
      category: "thought_level",
      type: "select" as const,
      currentValue: effort,
      options: EFFORT_CHOICES,
    },
  ];
}

/**
 * `?bionic=0.5` turns bionic reading on at that share of each word; leave it out for off. Anything that is not a
 * number (`?bionic=on`, or an empty `?bionic=`) turns it on at the usual share.
 */
function bionicParam(): number {
  const value = new URLSearchParams(location.search).get("bionic");
  const share = value?.trim() ? Number(value) : undefined;
  return bionicFromSettings(value !== null, share);
}

function detailParam(): DetailPreset {
  const value = new URLSearchParams(location.search).get("verbosity");
  return isDetailPreset(value) ? value : DEFAULT_DETAIL;
}

export function createMockHost(
  emit: (message: HostToWebview) => void,
): (message: WebviewToHost) => void {
  const sessions = new Map<string, { meta: SessionMeta; events: SessionEvent[] }>();
  let counter = 0;
  let clock = Date.now() - 120_000;
  const stamp = (body: SessionEventBody): SessionEvent => ({ ...body, at: (clock += 900) });

  let alerts: Alerts = { sound: true, notification: true };
  let prefs: Prefs = {
    favorites: { "opencode:model": ["anthropic/claude-sonnet-5-5"] },
    defaults: {},
  };
  // `?agents=1` shows a single agent, to check the + button without a menu. `?agents=0` shows none, as on first use.
  const agentsParam = new URLSearchParams(location.search).get("agents");
  const agents = (agentsParam === "0" ? [] : agentsParam === "1" ? AGENTS.slice(0, 1) : AGENTS).map(
    (a) => ({ ...a }),
  );
  // Agents "found on this computer". `?found=0` leaves none, to see the start page without the card. OpenCode is
  // listed as already set up whenever the harness has agents, to show how those look.
  const noneFound = new URLSearchParams(location.search).get("found") === "0";
  let found: AgentSuggestion[] = noneFound
    ? []
    : [
        { id: "opencode", command: "opencode", args: ["acp"], added: agents.length > 0 },
        { id: "agy", command: "agy", args: ["acp"], added: false },
        { id: "goose", command: "goose", args: ["acp"], added: false },
        // Found only in an install folder, so it is started by its full path (shown when the card is hovered).
        { id: "cline", command: "/home/me/.local/bin/cline", args: ["--acp"], added: false },
      ].map((config) => ({ ...config, ...pickNameAndIcon(config) }));
  const setAgent = (id: string, patch: Partial<AgentState>) => {
    const agent = agents.find((a) => a.id === id);
    if (!agent) return;
    Object.assign(agent, patch);
    emit({ type: "agent", agent: { ...agent } });
  };

  /** The chats a fork is being made from. */
  const forking = new Set<string>();
  /** A chat's title as its history last says it. */
  const titleFromEvents = (events: SessionEvent[]): string | undefined => {
    for (const event of events.toReversed()) {
      if (event.type === "update" && event.update.sessionUpdate === "session_info_update") {
        return typeof event.update.title === "string" ? event.update.title : undefined;
      }
    }
    return undefined;
  };

  const push = (sessionId: string, body: SessionEventBody) => {
    const session = sessions.get(sessionId);
    if (!session) return;
    const event: SessionEvent = { ...body, at: Date.now() };
    session.events.push(event);
    emit({ type: "session/events", sessionId, events: [event] });
  };

  const create = (agentId: string, script: SessionEventBody[]): string => {
    const sessionId = `mock-${++counter}`;
    const meta: SessionMeta = { sessionId, agentId, cwd: CWD, live: true };
    const events = script.map(stamp);
    sessions.set(sessionId, { meta, events });
    emit({ type: "session/snapshot", meta, events });
    return sessionId;
  };

  const startAgent = (agentId: string, restarted = false) => {
    const agent = agents.find((a) => a.id === agentId);
    if (!agent || agent.status === "ready" || agent.status === "starting") return;
    setAgent(agentId, { status: "starting", error: undefined });
    setTimeout(() => {
      if (agentId === "codex") {
        setAgent(agentId, {
          status: "error",
          error:
            'Could not find "npx". Install it, or fix the command in the polycarbonchat.agents setting.',
        });
      } else if (agentId === "aider") {
        setAgent(agentId, {
          status: "auth_required",
          authMethods: [{ id: "login", name: "Sign in" }],
        });
      } else {
        setAgent(agentId, { status: "ready" });
        if (restarted) emit({ type: "toast", level: "info", message: `${agent.name} restarted.` });
      }
    }, 700);
  };

  /**
   * The mock agent's answer to any prompt, so there is no trigger word to remember. It plays the lot: a plan,
   * thinking, a read, two helpers (one reads code and finishes; the other asks before running a command and can be
   * stopped on its own), then the agent's own edit, which asks for permission too, and a streamed final answer.
   */
  type Run = {
    timers: Map<string, Set<ReturnType<typeof setTimeout>>>;
    working: Set<string>;
    /** The question waiting for the user, and who asked: a helper, or (null) the chat's own agent. */
    asking: { requestId: string; child: string | null } | null;
    /** Streams words from the chat's own agent, then carries on. */
    say: (text: string, then: () => void) => void;
    /** What the chat's own agent does once every helper has finished or been stopped. */
    afterHelpers: () => void;
    /** Moves the plan along: this many steps done, the next one in progress. */
    setPlan: (done: number) => void;
    /** A helper was stopped before it finished, so the wrap-up cannot claim its work was done. */
    stopped: boolean;
    /** Ids are new for every run, as a real agent's are, so one run never overwrites another's rows. */
    ids: {
      explore: string;
      tests: string;
      task1: string;
      task2: string;
      bash: string;
      edit: string;
    };
  };
  let runCounter = 0;
  const runs = new Map<string, Run>();

  const playSubagents = (sessionId: string) => {
    const n = ++runCounter;
    const ids = {
      explore: `mock-explore-${n}`,
      tests: `mock-tests-${n}`,
      task1: `task-${n}-1`,
      task2: `task-${n}-2`,
      bash: `bash-${n}`,
      edit: `edit-${n}`,
    };
    const run: Run = {
      timers: new Map(),
      working: new Set(),
      asking: null,
      stopped: false,
      ids,
      say: () => {},
      afterHelpers: () => {},
      setPlan: () => {},
    };
    runs.set(sessionId, run);
    const MAIN = "main";
    const EXPLORE = ids.explore;
    const TESTS = ids.tests;

    const at = (owner: string, ms: number, fn: () => void) => {
      const set = run.timers.get(owner) ?? new Set();
      run.timers.set(owner, set);
      const timer = setTimeout(() => {
        set.delete(timer);
        if (sessions.has(sessionId)) fn();
      }, ms);
      set.add(timer);
    };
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
    run.afterHelpers = () => {
      run.setPlan(2);
      const end = words(
        MAIN,
        300,
        run.stopped
          ? "The explorer is done: errors are caught in `request()` and rethrown as `ApiError`. The tests were not run, because that helper was stopped. Next I'll fix `greet`."
          : "Both helpers are done. Errors are caught in `request()` and rethrown as `ApiError`, and the tests pass. Next I'll fix `greet`.",
      );
      at(MAIN, end + 300, () => {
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
      });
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
  };

  /** The user answered the question the tests helper was waiting on. */
  const answerSubagent = (sessionId: string, requestId: string, optionId: string | null) => {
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
        push(sessionId, { type: "turn_end", stopReason: "end_turn" });
      };
      if (!allowed) {
        upd({ sessionUpdate: "tool_call_update", toolCallId: run.ids.edit, status: "failed" });
        run.say("Okay, I left the file alone.", finishTurn);
        return true;
      }
      upd({ sessionUpdate: "tool_call_update", toolCallId: run.ids.edit, status: "in_progress" });
      setTimeout(() => {
        if (!sessions.has(sessionId)) return;
        upd({ sessionUpdate: "tool_call_update", toolCallId: run.ids.edit, status: "completed" });
        run.setPlan(3);
        run.say(
          "Done. `src/greet.ts` now takes and returns a string, and the tests still pass.",
          finishTurn,
        );
      }, 900);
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
      if (run.working.size === 0)
        setTimeout(() => sessions.has(sessionId) && run.afterHelpers(), 400);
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
    setTimeout(() => {
      if (!sessions.has(sessionId)) return;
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
    }, 1500);
    return true;
  };

  /** Stops one subagent, or with no id the whole turn. */
  const stopRun = (sessionId: string, subagentId?: string) => {
    const run = runs.get(sessionId);
    if (!run) return false;
    if (!subagentId) {
      for (const timers of run.timers.values()) for (const timer of timers) clearTimeout(timer);
      runs.delete(sessionId);
      return false;
    }
    if (!run.working.has(subagentId)) return true;
    for (const timer of run.timers.get(subagentId) ?? []) clearTimeout(timer);
    run.timers.delete(subagentId);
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
    if (run.working.size === 0)
      setTimeout(() => sessions.has(sessionId) && run.afterHelpers(), 300);
    return true;
  };

  const reply = (sessionId: string, text: string) => {
    // A prompt containing "burst" gets the whole answer in one lump, to see how a sudden big chunk shows up.
    if (/burst/i.test(text)) {
      const paragraph =
        "Streaming text should feel like it is being written, not like it lands in blocks. This paragraph is long enough to show the difference between everything appearing at once and a calm, steady reveal. ";
      push(sessionId, {
        type: "update",
        update: {
          sessionUpdate: "agent_message_chunk",
          messageId: `burst-${Date.now()}`,
          content: { type: "text", text: Array.from({ length: 6 }, () => paragraph).join("\n\n") },
        },
      });
      push(sessionId, { type: "turn_end", stopReason: "end_turn" });
      return;
    }
    playSubagents(sessionId);
  };

  const init = () => {
    emit({
      type: "init",
      agents: agents.map((a) => ({ ...a })),
      sessions: [...sessions.values()].map((s) => s.meta),
      context: { workspaceName: "acme-app", folders: [CWD], cwd: CWD },
      surface:
        new URLSearchParams(location.search).get("surface") === "editor" ? "editor" : "sidebar",
      defaultAgentId: agents[0] ? "opencode" : null,
      prefs,
      efforts: {},
      detail: detailParam(),
      bionic: bionicParam(),
      bionicWeights: DEFAULT_WEIGHTS,
      alerts,
    });
    // With no agents (`?agents=0`) there is no chat to open: the start page is all there is.
    if (agents.length === 0) return;
    setAgent("opencode", { status: "ready" });
    const id = create("opencode", everythingScript());
    emit({ type: "session/focus", sessionId: id });
    // Then the live part: ask something, and let the mock agent work on it.
    push(id, { type: "user_prompt", messageId: "live", text: LIVE_PROMPT, attachments: [] });
    reply(id, LIVE_PROMPT);
  };

  return (message) => {
    switch (message.type) {
      case "ready":
        init();
        return;
      case "agent/start":
        startAgent(message.agentId);
        return;
      case "agent/restart":
        // Stopped and started again, so it goes through "starting" even when it was ready.
        setAgent(message.agentId, { status: "idle", error: undefined });
        startAgent(message.agentId, true);
        return;
      case "sessions/list":
        emit({
          type: "sessions",
          agentId: message.agentId,
          sessions: [
            {
              sessionId: "old-1",
              agentId: message.agentId,
              cwd: CWD,
              title: "Fix flaky login test",
              updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
              live: false,
            },
            {
              sessionId: "old-2",
              agentId: message.agentId,
              cwd: CWD,
              title: "Add pagination to the users table",
              updatedAt: new Date(Date.now() - 86_400_000 * 2).toISOString(),
              live: false,
            },
            {
              sessionId: "old-3",
              agentId: message.agentId,
              cwd: CWD,
              title: "Explain the billing module",
              updatedAt: new Date(Date.now() - 86_400_000 * 9).toISOString(),
              live: false,
            },
          ],
        });
        return;
      case "session/new": {
        const sessionId = create(message.agentId, [READY, COMMANDS]);
        emit({ type: "session/focus", sessionId });
        return;
      }
      case "session/fork": {
        const source = sessions.get(message.sessionId);
        // A fork of this chat is already on its way: asking again is the same fork.
        if (!source || forking.has(message.sessionId)) return;
        forking.add(message.sessionId);
        // Forking takes a real agent a moment, so the button's waiting can be seen here.
        setTimeout(() => {
          forking.delete(message.sessionId);
          const titles = [...sessions.values()].flatMap(
            (s) => titleFromEvents(s.events) ?? s.meta.title ?? [],
          );
          const title = forkTitle(titleFromEvents(source.events) ?? source.meta.title, titles);
          const sessionId = `mock-${++counter}`;
          const meta: SessionMeta = { ...source.meta, sessionId, title };
          const events = [
            ...eventsToFork(source.events),
            stamp({ type: "update", update: { sessionUpdate: "session_info_update", title } }),
          ];
          sessions.set(sessionId, { meta, events });
          emit({ type: "session/snapshot", meta, events });
          emit({ type: "session/focus", sessionId });
        }, 700);
        return;
      }
      case "session/open": {
        const existing = sessions.get(message.sessionId);
        if (existing) {
          emit({ type: "session/snapshot", meta: existing.meta, events: existing.events });
        } else {
          const id = create(message.agentId, [
            READY,
            { type: "user_prompt", messageId: "o", text: "Earlier request", attachments: [] },
            {
              type: "update",
              update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: "Here is what I did earlier." },
              },
            },
            { type: "turn_end", stopReason: "end_turn" },
          ]);
          emit({ type: "session/focus", sessionId: id });
          return;
        }
        emit({ type: "session/focus", sessionId: message.sessionId });
        return;
      }
      case "session/prompt":
        push(message.sessionId, {
          type: "user_prompt",
          messageId: message.messageId,
          text: message.text,
          attachments: message.attachments,
        });
        reply(message.sessionId, message.text);
        return;
      case "session/cancel":
        // Stopping one subagent leaves the rest of the turn running.
        if (stopRun(message.sessionId, message.subagentId) && message.subagentId) return;
        push(message.sessionId, { type: "turn_end", stopReason: "cancelled" });
        return;
      case "permission/respond":
        if (answerSubagent(message.sessionId, message.requestId, message.optionId)) return;
        push(message.sessionId, { type: "permission_resolved", requestId: message.requestId });
        if (message.optionId && message.optionId !== "reject") {
          push(message.sessionId, {
            type: "update",
            update: { sessionUpdate: "tool_call_update", toolCallId: "p1", status: "completed" },
          });
        }
        push(message.sessionId, { type: "turn_end", stopReason: "end_turn" });
        return;
      case "session/config":
      case "session/model": {
        const session = sessions.get(message.sessionId);
        if (!session) return;
        const current = (id: string) => {
          const ready = session.events.findLast(
            (e) =>
              e.type === "ready" ||
              (e.type === "update" && e.update.sessionUpdate === "config_option_update"),
          );
          const options =
            ready?.type === "ready"
              ? ready.configOptions
              : ready?.type === "update" && ready.update.sessionUpdate === "config_option_update"
                ? ready.update.configOptions
                : [];
          return options?.find((o) => o.id === id)?.currentValue;
        };
        let model = String(current("model") ?? "anthropic/claude-sonnet-5-5");
        let effort = String(current("effort") ?? "medium");
        if (message.type === "session/model") {
          model = message.value;
          if (message.effort && THINKING_MODELS.has(model)) effort = message.effort.value;
        } else if (message.configId === "model") model = String(message.value);
        else if (message.configId === "effort") effort = String(message.value);
        push(message.sessionId, {
          type: "update",
          update: {
            sessionUpdate: "config_option_update",
            configOptions: optionsFor(model, effort),
          },
        });
        return;
      }
      case "detail/set":
        emit({ type: "detail", detail: message.detail });
        return;
      case "agents/scan":
        emit({ type: "agents/found", suggestions: found });
        return;
      case "agents/add": {
        const added = found.filter((a) => message.ids.includes(a.id) && !a.added);
        found = found.map((a) => (message.ids.includes(a.id) ? { ...a, added: true } : a));
        for (const { id, name, icon } of added) agents.push({ id, name, icon, status: "idle" });
        emit({
          type: "agents",
          agents: agents.map((a) => ({ ...a })),
          defaultAgentId: agents[0]?.id ?? null,
        });
        emit({ type: "agents/found", suggestions: found });
        return;
      }
      case "agents/dismiss":
        found = found.filter((a) => a.added || !message.ids.includes(a.id));
        emit({ type: "agents/found", suggestions: found });
        return;
      case "alerts/set":
        alerts = { ...alerts, ...message.alerts };
        emit({ type: "alerts", alerts });
        return;
      case "bionic/set":
        emit({ type: "bionic", bionic: message.bionic });
        return;
      case "bionic/weights/set":
        emit({ type: "bionic/weights", weights: message.weights });
        return;
      case "efforts/discover": {
        const values = MODEL_OPTIONS.map((m) => m.value);
        const efforts: Record<string, EffortInfo | null> = {};
        let index = 0;
        const timer = setInterval(() => {
          const value = values[index++];
          if (value === undefined) {
            clearInterval(timer);
            emit({ type: "efforts", agentId: message.agentId, efforts, done: true });
            return;
          }
          efforts[value] = THINKING_MODELS.has(value)
            ? { configId: "effort", name: "Reasoning", options: EFFORT_CHOICES }
            : null;
          if (index % 3 === 0)
            emit({
              type: "efforts",
              agentId: message.agentId,
              efforts: { ...efforts },
              done: false,
            });
        }, 250);
        return;
      }
      case "prefs/favorite": {
        const key = `${message.agentId}:${message.configId}`;
        const rest = (prefs.favorites[key] ?? []).filter((v) => v !== message.value);
        prefs = {
          ...prefs,
          favorites: {
            ...prefs.favorites,
            [key]: message.favorite ? [...rest, message.value] : rest,
          },
        };
        emit({ type: "prefs", prefs });
        return;
      }
      case "session/mode":
        push(message.sessionId, {
          type: "update",
          update: { sessionUpdate: "current_mode_update", currentModeId: message.modeId },
        });
        return;
      case "session/discard":
        if (sessions.delete(message.sessionId))
          emit({ type: "session/removed", sessionId: message.sessionId });
        return;
      case "session/close":
        sessions.delete(message.sessionId);
        emit({ type: "session/removed", sessionId: message.sessionId });
        return;
      case "files/search":
        emit({
          type: "files/results",
          reqId: message.reqId,
          files: ["src/greet.ts", "src/index.ts", "src/api/users.ts", "README.md", "package.json"]
            .filter((f) => f.toLowerCase().includes(message.query.toLowerCase()))
            .map((f) => ({
              path: `${CWD}/${f}`,
              name: f.split("/").pop() ?? f,
              dir: f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "",
            })),
        });
        return;
      default:
        return;
    }
  };
}
