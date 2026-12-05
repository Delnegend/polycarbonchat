/**
 * A minimal ACP agent for tests. FAKE_MODE=auth refuses to open sessions until "signed in";
 * any other mode opens them and can delete them. It reports what it did on stderr.
 *
 * Like opencode, it offers a reasoning level only for some models: "think" has low/high,
 * "fast" has none.
 */
import { Readable, Writable } from "node:stream";

import * as acp from "@agentclientprotocol/sdk";

const signedOut = process.env.FAKE_MODE === "auth";

type State = { model: string; effort: string };
const sessions = new Map<string, State>();
let counter = 0;

function options(state: State): acp.SessionConfigOption[] {
  const list: acp.SessionConfigOption[] = [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: state.model,
      options: [
        { value: "fast", name: "Fake / Fast" },
        { value: "think", name: "Fake / Think" },
        { value: "think2", name: "Fake / Think 2" },
      ],
    },
  ];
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

connection = acp
  .agent({ name: "fake" })
  .onRequest(acp.methods.agent.initialize, ({ params }) => {
    subagentsOffered = Boolean(params.clientCapabilities?.subagents);
    return {
      protocolVersion: acp.PROTOCOL_VERSION,
      agentCapabilities: { sessionCapabilities: { delete: {} } },
      authMethods: [{ id: "login", name: "Sign in" }],
    };
  })
  .onRequest(acp.methods.agent.session.prompt, async ({ params }) => {
    if (process.env.FAKE_MODE === "subagent") await runWithSubagent(params.sessionId);
    return { stopReason: "end_turn" };
  })
  .onNotification(acp.methods.agent.session.cancel, ({ params }) => {
    console.error(`cancel=${params.sessionId}`);
  })
  .onRequest(acp.methods.agent.session.new, () => {
    if (signedOut) throw acp.RequestError.authRequired();
    const sessionId = `fake-${++counter}`;
    const state = { model: "fast", effort: "low" };
    sessions.set(sessionId, state);
    console.error("session-created");
    return { sessionId, configOptions: options(state) };
  })
  .onRequest(acp.methods.agent.session.setConfigOption, ({ params }) => {
    const state = sessions.get(params.sessionId);
    if (!state) throw acp.RequestError.invalidParams(undefined, "unknown session");
    if (params.configId === "model") state.model = String(params.value);
    if (params.configId === "effort") state.effort = String(params.value);
    console.error(`set ${params.configId}=${String(params.value)}`);
    return { configOptions: options(state) };
  })
  .onRequest(acp.methods.agent.session.delete, () => {
    console.error("session-deleted");
    return {};
  })
  .connect(
    acp.ndJsonStream(
      Writable.toWeb(process.stdout) as WritableStream<Uint8Array>,
      Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
    ),
  );
