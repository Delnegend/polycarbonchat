import type { ChildProcess } from "node:child_process";
import { Readable, Writable } from "node:stream";

import * as acp from "@agentclientprotocol/sdk/unstable";
import { spawn } from "cross-spawn";

import type { AgentConfig } from "../shared/protocol";
import { tapCursors } from "./cursor-tap";

export type ClientHandlers = {
  onUpdate(sessionId: string, update: acp.SessionUpdate): void;
  requestPermission(
    request: acp.RequestPermissionRequest,
    signal: AbortSignal,
  ): Promise<acp.RequestPermissionResponse>;
  /** The agent asks the user a question in the shape of a form, or to visit a page. */
  createElicitation(
    request: acp.CreateElicitationRequest,
    signal: AbortSignal,
  ): Promise<acp.CreateElicitationResponse>;
  /** The agent says a page it sent the user to has been dealt with. */
  completeElicitation(elicitationId: string): void;
  readTextFile(request: acp.ReadTextFileRequest): Promise<acp.ReadTextFileResponse>;
  writeTextFile(request: acp.WriteTextFileRequest): Promise<void>;
  createTerminal(request: acp.CreateTerminalRequest): Promise<acp.CreateTerminalResponse>;
  terminalOutput(request: acp.TerminalOutputRequest): Promise<acp.TerminalOutputResponse>;
  releaseTerminal(request: acp.ReleaseTerminalRequest): Promise<void>;
  waitForTerminalExit(
    request: acp.WaitForTerminalExitRequest,
  ): Promise<acp.WaitForTerminalExitResponse>;
  killTerminal(request: acp.KillTerminalRequest): Promise<void>;
  /** Called once if the agent process ends on its own. Not called when it is stopped with `dispose`. */
  onExit(reason: string): void;
  log(line: string): void;
};

export class AgentStartError extends Error {}

/** What the agent answers to `session/fork`: the new chat and its starting settings. */
export type ForkResponse = {
  sessionId: string;
  modes?: acp.SessionModeState | null;
  configOptions?: acp.SessionConfigOption[] | null;
};

/**
 * Asks the agent to fork a chat into a new one. Being experimental, `session/fork` is not among the SDK's standard
 * methods, so it is sent by its name as a custom method, with its parameters and answer typed here.
 */
export function forkChat(
  conn: AgentConnection,
  params: { sessionId: string; cwd: string; mcpServers: acp.McpServer[] },
): Promise<ForkResponse> {
  return conn.agent.request<ForkResponse, typeof params>("session/fork", params);
}

export async function* sessionPages(conn: AgentConnection, cwd: string) {
  let cursor: string | null | undefined;
  for (let page = 0; page < 5; page++) {
    const response = await conn.agent.request(acp.methods.agent.session.list, { cwd, cursor });
    yield response.sessions;
    cursor = response.nextCursor;
    if (!cursor) break;
  }
}

export class AgentConnection {
  private constructor(
    readonly config: AgentConfig & { command: string },
    private readonly child: ChildProcess,
    private readonly connection: acp.ClientConnection,
    readonly init: acp.InitializeResponse,
    /** Set by `dispose`, so the process ending afterwards is known to be on purpose, not a crash. */
    private readonly closing: { disposed: boolean },
  ) {}

  get agent(): acp.ClientContext {
    return this.connection.agent;
  }

  get capabilities(): acp.AgentCapabilities {
    return this.init.agentCapabilities ?? {};
  }

  static async start(
    config: AgentConfig & { command: string },
    cwd: string,
    handlers: ClientHandlers,
    version: string,
    options: {
      /** Ask the agent to guess what the user will say next (it costs the agent a request per turn). */
      promptSuggestions?: boolean;
      /** What the agent asks to be told about the client, to switch on its extras (see `Harness.clientMeta`). */
      clientMeta?: Record<string, unknown>;
      /** Stop the process and abandon initialization if the agent is removed or restarted. */
      signal?: AbortSignal;
    } = {},
  ): Promise<AgentConnection> {
    options.signal?.throwIfAborted();
    const child = spawn(config.command, config.args ?? [], {
      cwd,
      env: { ...process.env, ...config.env },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      signal: options.signal,
    });

    let stderrTail = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-4000);
      handlers.log(chunk.trimEnd());
    });

    const spawned = new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", (error: NodeJS.ErrnoException) => {
        reject(
          new AgentStartError(
            error.code === "ENOENT"
              ? `Could not find "${config.command}". Install it, or fix the command in the polycarbonchat.agents setting.`
              : `Could not start "${config.command}": ${error.message}`,
          ),
        );
      });
    });

    let started = false;
    let exited = false;
    const closing = { disposed: false };
    child.once("exit", (code, signal) => {
      exited = true;
      // A process that was stopped on purpose (a restart, a removed agent, closing VS Code) ends a moment later,
      // by which time a new one may be running: reporting it would blame the new one for the old one's end.
      if (!started || closing.disposed || options.signal?.aborted) return;
      const detail = stderrTail.trim().split("\n").slice(-3).join("\n");
      handlers.onExit(
        `The agent process ended (${signal ?? `exit code ${code ?? "unknown"}`}).${detail ? `\n${detail}` : ""}`,
      );
    });

    let client: acp.ClientConnection | undefined;
    const abort = () => client?.close();
    try {
      await spawned;
      options.signal?.throwIfAborted();

      const stream = acp.ndJsonStream(
        Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
        // The library drops the `rewind` of a position (see `cursor-tap.ts`), so it is kept on the way in.
        tapCursors(Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>),
      );

      const app = acp
        .client({ name: "polycarbonchat" })
        .onNotification(acp.methods.client.session.update, ({ params }) => {
          handlers.onUpdate(params.sessionId, params.update);
        })
        .onRequest(acp.methods.client.session.requestPermission, ({ params, signal }) =>
          handlers.requestPermission(params, signal),
        )
        .onRequest(acp.methods.client.elicitation.create, ({ params, signal }) =>
          handlers.createElicitation(params, signal),
        )
        .onNotification(acp.methods.client.elicitation.complete, ({ params }) =>
          handlers.completeElicitation(params.elicitationId),
        )
        .onRequest(acp.methods.client.fs.readTextFile, ({ params }) =>
          handlers.readTextFile(params),
        )
        .onRequest(acp.methods.client.fs.writeTextFile, ({ params }) =>
          handlers.writeTextFile(params),
        )
        .onRequest(acp.methods.client.terminal.create, ({ params }) =>
          handlers.createTerminal(params),
        )
        .onRequest(acp.methods.client.terminal.output, ({ params }) =>
          handlers.terminalOutput(params),
        )
        .onRequest(acp.methods.client.terminal.release, ({ params }) =>
          handlers.releaseTerminal(params),
        )
        .onRequest(acp.methods.client.terminal.waitForExit, ({ params }) =>
          handlers.waitForTerminalExit(params),
        )
        .onRequest(acp.methods.client.terminal.kill, ({ params }) => handlers.killTerminal(params));

      const connection = (client = app.connect(stream));
      options.signal?.addEventListener("abort", abort, { once: true });

      const init = await Promise.race([
        connection.agent.request(acp.methods.agent.initialize, {
          protocolVersion: acp.PROTOCOL_VERSION,
          clientCapabilities: {
            fs: { readTextFile: true, writeTextFile: true },
            terminal: true,
            // Lets the agent show the work of subagents it starts, instead of hiding it.
            subagents: {},
            // Lets the agent ask the user questions in the shape of a form, or to visit a page.
            elicitation: { form: {}, url: {} },
            // Lets the agent say where each message of the user lies in the conversation (the positions an edit goes
            // back to, for agents that announce them), and what it expects the user to send next.
            session: {
              cursors: {},
              ...(options.promptSuggestions ? { promptSuggestions: {} } : {}),
            },
            ...(options.clientMeta ? { _meta: options.clientMeta } : {}),
          },
          clientInfo: { name: "polycarbonchat", title: "PolycarbonChat", version },
        }),
        new Promise<never>((_, reject) => {
          child.once("exit", (code) => {
            if (started) return;
            const detail = stderrTail.trim().split("\n").slice(-3).join("\n");
            reject(
              new AgentStartError(
                `"${config.command}" exited before it was ready (code ${code ?? "unknown"}).${detail ? `\n${detail}` : ""}`,
              ),
            );
          });
        }),
      ]);

      options.signal?.throwIfAborted();
      started = true;
      if (exited) throw new AgentStartError("The agent process ended during startup.");
      return new AgentConnection(config, child, connection, init, closing);
    } catch (error) {
      client?.close();
      child.kill();
      throw error;
    } finally {
      options.signal?.removeEventListener("abort", abort);
    }
  }

  dispose(): void {
    this.closing.disposed = true;
    this.connection.close();
    this.child.kill();
  }
}
