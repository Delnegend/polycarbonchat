/**
 * Talks to a real ACP agent through the same connection code the extension uses.
 * Usage: vpx scripts/smoke-acp.ts <cwd> <command> [args...] -- "<prompt>"
 */
import { writeFileSync } from "node:fs";

import * as acp from "@agentclientprotocol/sdk/unstable";

import { AgentConnection, type ClientHandlers } from "../src/extension/agent-connection";

const argv = process.argv.slice(2);
const split = argv.indexOf("--");
const [cwd, command, ...args] = argv.slice(0, split);
const prompt = argv.slice(split + 1).join(" ");

const captured: unknown[] = [];

const handlers: ClientHandlers = {
  onUpdate: (sessionId, update) => {
    captured.push({ sessionId, update });
    console.log("update:", update.sessionUpdate);
  },
  requestPermission: async (request) => {
    console.log(
      "permission:",
      JSON.stringify(request.toolCall.title),
      request.options.map((o) => o.kind),
    );
    captured.push({ permission: request });
    const allow = request.options.find((o) => o.kind === "allow_once");
    return allow
      ? { outcome: { outcome: "selected", optionId: allow.optionId } }
      : { outcome: { outcome: "cancelled" } };
  },
  // This smoke test has nobody to ask, so a question the agent puts to the user is cancelled.
  createElicitation: async () => ({ action: "cancel" }),
  completeElicitation: () => undefined,
  readTextFile: async () => ({ content: "" }),
  writeTextFile: async () => undefined,
  createTerminal: async () => ({ terminalId: "t" }),
  terminalOutput: async () => ({ output: "", truncated: false }),
  releaseTerminal: async () => undefined,
  waitForTerminalExit: async () => ({ exitCode: 0 }),
  killTerminal: async () => undefined,
  onExit: (reason) => console.log("exit:", reason),
  log: (line) => console.log("stderr:", line),
};

const conn = await AgentConnection.start(
  { id: "x", name: "x", command: command!, args },
  cwd!,
  handlers,
  "0.0.0",
);
console.log(
  "agent:",
  JSON.stringify(conn.init.agentInfo),
  "caps:",
  JSON.stringify(conn.capabilities),
);
console.log("authMethods:", JSON.stringify(conn.init.authMethods));

const session = await conn.agent.request(acp.methods.agent.session.new, {
  cwd: cwd!,
  mcpServers: [],
});
console.log(
  "session:",
  session.sessionId,
  "modes:",
  JSON.stringify(session.modes),
  "config:",
  JSON.stringify(session.configOptions)?.slice(0, 600),
);
captured.push({ newSession: session });

if (conn.capabilities.sessionCapabilities?.list) {
  const list = await conn.agent.request(acp.methods.agent.session.list, { cwd: cwd! });
  console.log("listed sessions:", list.sessions.length, JSON.stringify(list.sessions.slice(0, 2)));
}

if (prompt) {
  const result = await conn.agent.request(acp.methods.agent.session.prompt, {
    sessionId: session.sessionId,
    prompt: [{ type: "text", text: prompt }],
  });
  console.log("stopReason:", result.stopReason);
}

writeFileSync("/tmp/research/acp-capture.json", JSON.stringify(captured, null, 1));
conn.dispose();
process.exit(0);
