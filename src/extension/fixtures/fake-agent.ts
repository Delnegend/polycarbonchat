/**
 * A minimal ACP agent for tests. FAKE_MODE=auth refuses to open sessions until "signed in";
 * FAKE_MODE=persist behaves like Oh My Pi: every session is written to FAKE_STORE the moment it is created,
 * sessions can be listed, loaded (which replays what is in them), resumed and closed but never deleted, so an
 * unused one stays in the list for good, and the list never gives a session a title;
 * FAKE_MODE=persist-resume is the same but it can only resume sessions, and it titles the ones that were used;
 * FAKE_NAME is the name it gives itself when it starts (default "fake");
 * FAKE_CODEV_MODELS=on advertises OpenCode, CoDev, and custom-provider models in the same picker;
 * FAKE_SUGGEST=on sends a prompt suggestion ("Run the tests") after each turn, to a client that said it can offer one.
 * FAKE_PROMPT "elicit" asks the user a form question and reports the answer on stderr, "elicit-custom" asks a
 * choice question with a box to type an answer of one's own (as Claude Code does), "elicit-url" sends the user to
 * the page in FAKE_URL, "elicit-bad" asks for a field nobody can show, "elicit-other" asks in a way nobody knows;
 * FAKE_PROMPT is what happens when it is prompted: "error" fails, "refusal", "max_tokens" and "cancelled" end the turn
 * that way, "ask" asks for permission first, "die" exits the process; anything else just finishes the turn;
 * any other mode opens sessions and can delete them. FAKE_FORK=off takes away its ability to fork a session.
 * FAKE_ATTACH=on logs incoming prompt blocks and advertises image and embedded context support;
 * FAKE_ATTACH=off still logs the blocks but advertises neither capability.
 * FAKE_COMMANDS announces two slash commands the moment a session is created: "after" right behind the answer
 * that creates it, "before" ahead of that answer (agents differ in which they do). FAKE_MCP=off takes away its ability to use web MCP servers. Whenever a session is opened, loaded, resumed or
 * forked it reports the MCP servers it was given. It reports what it did on stderr.
 * FAKE_ASK_MODE=config offers a "plan" mode as a setting, FAKE_ASK_MODE=modes a "read-only" session mode (without
 * either there is no read-only mode). FAKE_PROMPT "review" says something before and after a tool call, "slow" answers
 * when the file FAKE_RELEASE exists or the turn is cancelled, "hold" is as "slow" but answers at once a message that
 * comes from another agent (so it can be an asking agent that stays at work), "plan" puts its answer in a plan and
 * asks to leave plan mode, "quiz" asks the user a question and then ends as if cancelled, "write" asks permission to edit a file and writes FAKE_FILE through the client.
 * FAKE_UUID=on gives its sessions ids shaped like Claude Code's chat ids (`00000000-0000-4000-8000-000000000001`).
 * FAKE_REWIND=on behaves like the Claude adapter towards a client that says it is JetBrains AIR: it announces where
 * each message lies (`cursor_update`), can rewind to one (`_session/rewind`, which FAKE_REWIND_REFUSE=<reason> refuses),
 * and reports the files it changed to a client that asks.
 *
 * Like opencode, it offers a reasoning level only for some models: "think" has low/high,
 * "fast" has none.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";

import * as acp from "@agentclientprotocol/sdk/unstable";

const signedOut = process.env.FAKE_MODE === "auth";

const persistent =
  process.env.FAKE_MODE === "persist" || process.env.FAKE_MODE === "persist-resume";
const loadable = process.env.FAKE_MODE === "persist";
const titles = process.env.FAKE_MODE === "persist-resume";
const codevModels = process.env.FAKE_CODEV_MODELS === "on";

/** The id of the nth session: `fake-1`, or with FAKE_UUID=on one shaped like the ids of Claude Code's chats. */
const idFor = (n: number): string =>
  process.env.FAKE_UUID === "on"
    ? `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
    : `fake-${n}`;

type State = { model: string; effort: string; mode?: string };
const askMode = process.env.FAKE_ASK_MODE;
/** Turns waiting to be cancelled, by chat. */
const cancels = new Map<string, () => void>();
const sessions = new Map<string, State>();
let counter = 0;
/** Persistent mode: the sessions this process holds. Like Claude Code's adapter, a closed one refuses changes until reopened. */
const held = new Set<string>();

/** What the persistent mode keeps on disk for each session. */
type Saved = { id: string; state: State; used: boolean };
function saved(): Saved[] {
  try {
    return JSON.parse(readFileSync(process.env.FAKE_STORE!, "utf8")) as Saved[];
  } catch {
    return [];
  }
}
function keep(all: Saved[]): void {
  writeFileSync(process.env.FAKE_STORE!, JSON.stringify(all));
}
/** The state of a session, wherever this mode keeps it. */
function stateOf(id: string): State | undefined {
  return persistent ? saved().find((s) => s.id === id)?.state : sessions.get(id);
}
function save(id: string, state: State): void {
  if (!persistent) return;
  keep(saved().map((s) => (s.id === id ? { ...s, state } : s)));
}

function options(state: State): acp.SessionConfigOption[] {
  const list: acp.SessionConfigOption[] = [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: state.model,
      options: codevModels
        ? [
            {
              group: "opencode",
              name: "OpenCode",
              options: [{ value: "opencode/big-pickle", name: "Big Pickle" }],
            },
            {
              group: "other",
              name: "Other providers",
              options: [
                { value: "opencode/flint-v1.1-free", name: "Flint" },
                { value: "codev/model", name: "CoDev Model" },
                { value: "custom/big-pickle", name: "Big Pickle" },
              ],
            },
          ]
        : [
            { value: "fast", name: "Fake / Fast" },
            { value: "think", name: "Fake / Think" },
            { value: "think2", name: "Fake / Think 2" },
          ],
    },
  ];
  if (askMode === "config") {
    list.push({
      id: "mode",
      name: "Mode",
      category: "mode",
      type: "select",
      currentValue: state.mode ?? "build",
      options: [
        { value: "build", name: "Build" },
        { value: "plan", name: "Plan" },
      ],
    });
  }
  if (state.model !== "fast") {
    list.push({
      id: "effort",
      name: "Reasoning",
      category: "thought_level",
      type: "select",
      currentValue: state.effort,
      options: [
        { value: "low", name: "Low" },
        { value: "high", name: "High" },
      ],
    });
  }
  return list;
}

let suggestionsOffered = false;
let subagentsOffered = false;
let connection: acp.AgentConnection | null = null;

/** FAKE_MODE=subagent: a prompt hands work to a subagent, which writes, asks permission and finishes. */
async function runWithSubagent(parent: string): Promise<void> {
  const client = connection!.client;
  const child = `${parent}-child`;
  const send = (sessionId: string, update: acp.SessionUpdate) =>
    client.notify(acp.methods.client.session.update, { sessionId, update });
  if (!subagentsOffered) {
    console.error("subagents-not-offered");
    return;
  }
  await send(parent, {
    sessionUpdate: "subagent_update",
    sessionId: child,
    title: "Explore",
    description: "Looks around",
    capabilities: { cancel: {} },
    state: { state: "running" },
  });
  await send(parent, {
    sessionUpdate: "tool_call",
    toolCallId: "task-1",
    title: "Task",
    kind: "other",
    status: "in_progress",
    content: [{ type: "session", sessionId: child }],
  });
  await send(child, {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "found it" },
  });
  const answer = await client.request(acp.methods.client.session.requestPermission, {
    sessionId: child,
    toolCall: { toolCallId: "child-tool", title: "Run ls", kind: "execute" },
    options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
  });
  console.error(`permission=${answer.outcome.outcome}`);
  await send(parent, {
    sessionUpdate: "subagent_update",
    sessionId: child,
    state: { state: "idle", stopReason: "end_turn" },
  });
  await send(parent, {
    sessionUpdate: "tool_call_update",
    toolCallId: "task-1",
    status: "completed",
  });
}

let cursorsOffered = false;
let airRewind = false;
let airReport = false;
let promptCount = 0;

connection = acp
  .agent({ name: "fake" })
  .onRequest(acp.methods.agent.initialize, ({ params }) => {
    subagentsOffered = Boolean(params.clientCapabilities?.subagents);
    console.error(
      `client-elicitation=${JSON.stringify(params.clientCapabilities?.elicitation ?? null)}`,
    );
    const offered = (
      params.clientCapabilities as { session?: { promptSuggestions?: unknown } } | undefined
    )?.session?.promptSuggestions;
    suggestionsOffered = Boolean(offered);
    console.error(`client-suggestions=${JSON.stringify(offered ?? null)}`);
    const caps = params.clientCapabilities as
      | {
          session?: { cursors?: unknown };
          _meta?: { jetbrains?: { air?: { version?: number; capabilities?: string[] } } };
        }
      | undefined;
    const air = caps?._meta?.jetbrains?.air;
    cursorsOffered = caps?.session?.cursors != null;
    airRewind = air?.version === 1 && air.capabilities?.includes("sessionRewind") === true;
    airReport = air?.version === 1 && air.capabilities?.includes("agentFileChangeReport") === true;
    console.error(
      `client-cursors=${cursorsOffered} air-rewind=${airRewind} air-report=${airReport}`,
    );
    return {
      protocolVersion: acp.PROTOCOL_VERSION,
      agentInfo: { name: process.env.FAKE_NAME ?? "fake", version: "0.0.0" },
      agentCapabilities: {
        loadSession: loadable,
        mcpCapabilities: { http: process.env.FAKE_MCP !== "off" },
        ...(process.env.FAKE_ATTACH === "on"
          ? { promptCapabilities: { image: true, embeddedContext: true } }
          : {}),
        sessionCapabilities: {
          ...(persistent ? { list: {}, resume: {}, close: {} } : { delete: {} }),
          ...(process.env.FAKE_DELETE === "on" ? { delete: {} } : {}),
          ...(process.env.FAKE_FORK === "off" ? {} : { fork: {} }),
        },
      },
      authMethods: [{ id: "login", name: "Sign in" }],
    };
  })
  .onRequest(acp.methods.agent.session.prompt, async ({ params }) => {
    if (process.env.FAKE_ATTACH) console.error(`prompt-blocks=${JSON.stringify(params.prompt)}`);
    if (persistent)
      keep(saved().map((s) => (s.id === params.sessionId ? { ...s, used: true } : s)));
    if (process.env.FAKE_MODE === "subagent") await runWithSubagent(params.sessionId);
    const say = (text: string) =>
      connection!.client.notify(acp.methods.client.session.update, {
        sessionId: params.sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
      });
    const asked = params.prompt[0]?.type === "text" ? params.prompt[0].text : "";
    if (askMode !== undefined) {
      console.error(
        `asked mode=${stateOf(params.sessionId)?.mode ?? "build"} text=${JSON.stringify(asked)}`,
      );
    }
    const fromAgent = asked.startsWith("Another coding agent");
    const waitForRelease = () =>
      new Promise<"end_turn" | "cancelled">((resolve) => {
        const done = (how: "end_turn" | "cancelled") => {
          clearInterval(timer);
          cancels.delete(params.sessionId);
          resolve(how);
        };
        const timer = setInterval(() => {
          if (existsSync(process.env.FAKE_RELEASE!)) done("end_turn");
        }, 10);
        cancels.set(params.sessionId, () => done("cancelled"));
      });
    const askPermission = async (toolCall: acp.ToolCallUpdate) => {
      const answer = await connection!.client.request(
        acp.methods.client.session.requestPermission,
        {
          sessionId: params.sessionId,
          toolCall,
          options: [
            { optionId: "yes", name: "Yes", kind: "allow_once" },
            { optionId: "no", name: "No", kind: "reject_once" },
          ],
        },
      );
      return JSON.stringify(answer.outcome);
    };
    switch (process.env.FAKE_PROMPT) {
      case "review":
        await say("Looking. ");
        await connection!.client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: { sessionUpdate: "tool_call", toolCallId: "r", title: "Read", kind: "read" },
        });
        await say("It looks fine.");
        break;
      case "hold":
        if (fromAgent) {
          await say("Quick answer.");
          break;
        }
        return { stopReason: await waitForRelease() };
      case "slow": {
        await say("Starting. ");
        const stopReason = await waitForRelease();
        if (stopReason === "end_turn") await say("Done.");
        return { stopReason };
      }
      case "plan": {
        const rawInput = { plan: "The plan holds the answer." };
        const plan = { toolCallId: "p", title: "Approve Plan", kind: "switch_mode" as const };
        console.error(`plan-answer=${await askPermission({ ...plan, rawInput })}`);
        return { stopReason: "cancelled" };
      }
      case "quiz": {
        await say("Found a bug.");
        const answer = await connection!.client.request(acp.methods.client.elicitation.create, {
          sessionId: params.sessionId,
          mode: "form",
          message: "Anything else?",
          requestedSchema: { type: "object", properties: { more: { type: "string" } } },
        } as never);
        console.error(`quiz=${JSON.stringify(answer)}`);
        return { stopReason: "cancelled" };
      }
      case "write": {
        const edit = { toolCallId: "w", title: "Edit file", kind: "edit" as const };
        console.error(`edit-answer=${await askPermission(edit)}`);
        try {
          await connection!.client.request(acp.methods.client.fs.writeTextFile, {
            sessionId: params.sessionId,
            path: process.env.FAKE_FILE!,
            content: "changed",
          });
          console.error("write=done");
        } catch {
          console.error("write=refused");
        }
        await say("Tried.");
        break;
      }
      case "error":
        throw acp.RequestError.invalidParams(undefined, "the model fell over");
      case "refusal":
      case "max_tokens":
      case "cancelled":
        return { stopReason: process.env.FAKE_PROMPT };
      case "die":
        process.exit(1);
        break;
      case "elicit":
      case "elicit-url":
      case "elicit-bad":
      case "elicit-custom":
      case "elicit-other": {
        const base = { sessionId: params.sessionId, message: "Set up the project" };
        const asked =
          process.env.FAKE_PROMPT === "elicit"
            ? {
                ...base,
                mode: "form",
                requestedSchema: {
                  type: "object",
                  required: ["name", "flavour"],
                  properties: {
                    name: { type: "string", title: "Name", minLength: 2 },
                    flavour: { type: "string", enum: ["apple", "banana"] },
                    count: { type: "integer", minimum: 1, maximum: 9 },
                    ok: { type: "boolean" },
                    tags: { type: "array", items: { type: "string", enum: ["x", "y"] } },
                  },
                },
              }
            : process.env.FAKE_PROMPT === "elicit-custom"
              ? {
                  // As Claude Code's adapter asks a question: a select field and a companion text field "Other".
                  ...base,
                  mode: "form",
                  requestedSchema: {
                    type: "object",
                    required: ["question_0"],
                    properties: {
                      question_0: {
                        type: "string",
                        title: "How should errors reach the caller?",
                        oneOf: [
                          { const: "Throw", title: "Throw" },
                          { const: "Return a result", title: "Return a result" },
                        ],
                      },
                      question_0_custom: { type: "string", title: "Other" },
                    },
                  },
                }
              : process.env.FAKE_PROMPT === "elicit-url"
                ? {
                    ...base,
                    mode: "url",
                    elicitationId: "e-1",
                    url: process.env.FAKE_URL ?? "https://example.com/login",
                  }
                : process.env.FAKE_PROMPT === "elicit-bad"
                  ? {
                      ...base,
                      mode: "form",
                      requestedSchema: {
                        required: ["odd"],
                        properties: { odd: { type: "_custom" } },
                      },
                    }
                  : { ...base, mode: "_weird" };
        const answer = await connection!.client.request(
          acp.methods.client.elicitation.create,
          asked as never,
        );
        console.error(`elicitation=${JSON.stringify(answer)}`);
        break;
      }
      case "background": {
        // As Claude's adapter does: a command is left running, then the agent starts a turn of its own.
        const say = (update: Record<string, unknown>) =>
          connection!.client.notify(acp.methods.client.session.update, {
            sessionId: params.sessionId,
            update,
          } as never);
        const spawned = (asyncTaskId: string, name: string, taskType: string) =>
          say({ sessionUpdate: "async_task_spawned", asyncTaskId, name, taskType, canStop: true });
        await spawned("shell-1", "sleep 60", "shell");
        setTimeout(() => void spawned("turn-1", "Claude is working", "turn"), 20);
        break;
      }
      case "ask":
        await connection!.client.request(acp.methods.client.session.requestPermission, {
          sessionId: params.sessionId,
          toolCall: { toolCallId: "ask-1", title: "Run ls", kind: "execute" },
          options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
        });
        break;
    }
    if (process.env.FAKE_REWIND === "on") {
      const meta = (params as { _meta?: { jetbrains?: { air?: Record<string, unknown> } } })._meta;
      const request = meta?.jetbrains?.air?.agentFileChangeReportRequest as
        | { requestId?: string }
        | undefined;
      console.error(`prompt-meta=${JSON.stringify(meta ?? null)}`);
      if (cursorsOffered) {
        // The position before this message, as the adapter announces it for a message that was just sent.
        await connection!.client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "cursor_update",
            cursorId: `before:u${++promptCount}`,
            capabilities: airRewind ? { fork: {}, rewind: {} } : { fork: {} },
            anchor: { type: "agent_message", messageId: "a", position: "after" },
          },
        } as never);
      }
      if (airReport && request?.requestId) {
        await connection!.client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "session_info_update",
            _meta: {
              jetbrains: {
                air: {
                  version: 1,
                  agentFileChangeReport: {
                    version: 1,
                    requestId: request.requestId,
                    status: "reported",
                    paths: ["/work/by-helper.ts"],
                    declaredComplete: false,
                    truncated: false,
                  },
                },
              },
            },
          },
        } as never);
      }
    }
    // Only to a client that said it can offer one, as the protocol asks.
    if (process.env.FAKE_SUGGEST === "on" && suggestionsOffered) {
      await connection!.client.notify(acp.methods.client.session.update, {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: "prompt_suggestions_update",
          suggestions: [{ prompt: [{ type: "text", text: "Run the tests" }] }],
        },
      } as never);
    }
    return { stopReason: "end_turn" };
  })
  .onRequest<{ sessionId: string; asyncTaskId: string }, { stopped: boolean }>(
    "_session/async_task/stop",
    { parse: (raw) => raw as { sessionId: string; asyncTaskId: string } },
    async ({ params }) => {
      console.error(`stop-task=${params.asyncTaskId}`);
      await connection!.client.notify(acp.methods.client.session.update, {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: "async_task_state_update",
          asyncTaskId: params.asyncTaskId,
          state: "stopped",
        },
      } as never);
      return { stopped: true };
    },
  )
  .onNotification(acp.methods.agent.session.cancel, ({ params }) => {
    console.error(`cancel=${params.sessionId}`);
    cancels.get(params.sessionId)?.();
  })
  .onRequest(acp.methods.agent.session.setMode, ({ params }) => {
    console.error(`set-mode=${params.modeId}`);
    const state = stateOf(params.sessionId);
    if (state) state.mode = params.modeId;
    return {};
  })
  .onRequest(acp.methods.agent.session.new, async ({ params }) => {
    console.error(`mcp-servers=${JSON.stringify(params.mcpServers ?? [])}`);
    if (signedOut) throw acp.RequestError.authRequired();
    const state = { model: codevModels ? "opencode/big-pickle" : "fast", effort: "low" };
    let sessionId: string;
    if (persistent) {
      // Written at once, as Oh My Pi does, so an unused session is already in the agent's history.
      const all = saved();
      sessionId = idFor(all.length + 1);
      keep([...all, { id: sessionId, state, used: false }]);
      held.add(sessionId);
    } else {
      sessionId = idFor(++counter);
      sessions.set(sessionId, state);
    }
    console.error("session-created");
    const announce = () =>
      connection!.client.notify(acp.methods.client.session.update, {
        sessionId,
        update: {
          sessionUpdate: "available_commands_update",
          availableCommands: [
            { name: "init", description: "guided AGENTS.md setup" },
            { name: "review", description: "review changes" },
          ],
        },
      });
    if (process.env.FAKE_COMMANDS === "before") await announce();
    // Right behind the answer to this request, which is when some agents say it.
    if (process.env.FAKE_COMMANDS === "after") setTimeout(() => void announce(), 0);
    const modes =
      askMode === "modes"
        ? {
            currentModeId: "build",
            availableModes: [
              { id: "build", name: "Build" },
              { id: "read-only", name: "Read-only" },
            ],
          }
        : undefined;
    return { sessionId, configOptions: options(state), ...(modes ? { modes } : {}) };
  })
  // Forking is experimental, so it is not among the SDK's standard methods: it is handled as a custom one.
  .onRequest<
    { sessionId: string; mcpServers?: unknown[] },
    { sessionId: string; configOptions: acp.SessionConfigOption[] }
  >(
    "session/fork",
    { parse: (raw) => raw as { sessionId: string; mcpServers?: unknown[] } },
    ({ params }) => {
      console.error(`mcp-servers=${JSON.stringify(params.mcpServers ?? [])}`);
      const source = stateOf(params.sessionId);
      if (!source) throw acp.RequestError.invalidParams(undefined, "unknown session");
      const state = { ...source };
      let sessionId: string;
      if (persistent) {
        const all = saved();
        sessionId = idFor(all.length + 1);
        keep([...all, { id: sessionId, state, used: true }]);
      } else {
        sessionId = idFor(++counter);
        sessions.set(sessionId, state);
      }
      console.error(`session-forked ${params.sessionId} -> ${sessionId}`);
      return { sessionId, configOptions: options(state) };
    },
  )
  // Rewinding is an extra of the Claude adapter, not part of the protocol: a custom method, as it is there.
  .onRequest<{ sessionId: string; cursorId: string }, { rewound: boolean; reason?: string }>(
    "_session/rewind",
    { parse: (raw) => raw as { sessionId: string; cursorId: string } },
    ({ params }) => {
      console.error(`rewind ${params.sessionId} ${params.cursorId}`);
      if (!airRewind) throw acp.RequestError.methodNotFound("_session/rewind");
      return process.env.FAKE_REWIND_REFUSE
        ? { rewound: false, reason: process.env.FAKE_REWIND_REFUSE }
        : { rewound: true };
    },
  )
  .onRequest(acp.methods.agent.session.list, () => ({
    sessions: saved().map((s) => ({
      sessionId: s.id,
      cwd: process.cwd(),
      title: titles && s.used ? `Chat ${s.id}` : null,
      updatedAt: new Date().toISOString(),
    })),
  }))
  .onRequest(acp.methods.agent.session.resume, ({ params }) => {
    console.error(`mcp-servers=${JSON.stringify(params.mcpServers ?? [])}`);
    const state = stateOf(params.sessionId);
    if (!state) throw acp.RequestError.invalidParams(undefined, "unknown session");
    held.add(params.sessionId);
    console.error(`session-resumed ${params.sessionId}`);
    return { configOptions: options(state) };
  })
  .onRequest(acp.methods.agent.session.close, ({ params }) => {
    held.delete(params.sessionId);
    console.error(`session-closed ${params.sessionId}`);
    return {};
  })
  .onRequest(acp.methods.agent.session.setConfigOption, ({ params }) => {
    if (persistent && !held.has(params.sessionId)) {
      throw acp.RequestError.sessionNotFound(params.sessionId);
    }
    const state = stateOf(params.sessionId);
    if (!state) throw acp.RequestError.invalidParams(undefined, "unknown session");
    if (params.configId === "model") state.model = String(params.value);
    if (params.configId === "effort") state.effort = String(params.value);
    if (params.configId === "mode") state.mode = String(params.value);
    save(params.sessionId, state);
    console.error(`set ${params.configId}=${String(params.value)}`);
    return { configOptions: options(state) };
  })
  .onRequest(acp.methods.agent.session.delete, ({ params }) => {
    if (persistent) keep(saved().filter((s) => s.id !== params.sessionId));
    console.error("session-deleted");
    return {};
  })
  .onRequest(acp.methods.agent.session.load, async ({ params }) => {
    console.error(`mcp-servers=${JSON.stringify(params.mcpServers ?? [])}`);
    const found = saved().find((s) => s.id === params.sessionId);
    if (!found) throw acp.RequestError.invalidParams(undefined, "unknown session");
    // Loading replays what is in the session; an unused one has nothing to replay.
    if (found.used) {
      await connection!.client.notify(acp.methods.client.session.update, {
        sessionId: params.sessionId,
        update: { sessionUpdate: "user_message_chunk", content: { type: "text", text: "hello" } },
      });
    }
    held.add(params.sessionId);
    console.error(`session-loaded ${params.sessionId}`);
    return { configOptions: options(found.state) };
  })
  .connect(
    acp.ndJsonStream(
      Writable.toWeb(process.stdout) as WritableStream<Uint8Array>,
      Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
    ),
  );
