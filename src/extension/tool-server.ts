/**
 * A small MCP server (the way agents are given extra tools), shared by the browser tools and by asking another agent.
 * MCP is JSON-RPC, and the "streamable HTTP" way of serving it needs only a POST that gets a JSON answer, so this is a
 * page of code and not a library.
 *
 * It listens on this computer's loopback address only, under a secret path, and refuses requests that came from a web
 * page (an `Origin`) or name another host (a "DNS rebinding" attack), since anything on the web could otherwise reach it.
 * Agents are told where it is (`mcpServers`) when a chat opens.
 */
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

/** The versions of MCP this speaks, newest first. A client asking for another is answered with the newest. */
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

/** The most text one answer carries. Past it the answer is cut, with a note, so one answer cannot flood a chat. */
const MAX_TEXT = 100_000;
const MAX_BODY = 1_000_000;
const MAX_SESSIONS = 200;

/** A tool's answer: something to read (with a picture, when there is one), or why it could not be done. */
export type ToolResult = { ok: true; data: unknown; image?: string } | { ok: false; error: string };

/** What one server offers. */
export type ToolSet = {
  name: string;
  instructions: string;
  /** Asked each time an agent lists them. `who` is the last part of the address it used, or "". */
  tools(who: string): ReadonlyArray<{ name: string; description: string; inputSchema: object }>;
  call(tool: string, args: Record<string, unknown>, who: string): Promise<ToolResult>;
};

type JsonRpcRequest = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: any;
};

const rpcError = (id: JsonRpcRequest["id"], code: number, message: string) => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message },
});

/** A tool's answer, as MCP wants it: text, and a picture when there is one. */
export function toMcpResult(result: ToolResult) {
  if (!result.ok) return { isError: true, content: [{ type: "text", text: result.error }] };
  let text =
    typeof result.data === "string" ? result.data : (JSON.stringify(result.data) ?? "null");
  if (text.length > MAX_TEXT) {
    text = `${text.slice(0, MAX_TEXT)}\n... cut: ${text.length - MAX_TEXT} more characters. Narrow what you ask for.`;
  }
  const content: Array<Record<string, string>> = [{ type: "text", text }];
  if (result.image) content.push({ type: "image", data: result.image, mimeType: "image/png" });
  return { content };
}

export class ToolServer {
  private readonly token = randomBytes(24).toString("hex");
  private readonly sessions = new Set<string>();
  private server: http.Server | null = null;
  private port = 0;

  constructor(
    private readonly set: ToolSet,
    private readonly version = "0.0.0",
    private readonly log: (line: string) => void = () => {},
  ) {}

  /** Starts listening, on a port the system picks. */
  async start(): Promise<void> {
    if (this.server) return;
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((error) => {
        this.log(`${this.set.name}: ${String(error)}`);
        if (!res.headersSent) res.writeHead(500).end();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    this.port = (server.address() as AddressInfo).port;
    this.server = server;
  }

  /** Where agents connect. The secret is part of the address, so it is as private as the address. */
  get url(): string {
    return `http://127.0.0.1:${this.port}/mcp/${this.token}`;
  }

  get running(): boolean {
    return this.server !== null;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.sessions.clear();
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** The part of the address after the secret, or null when the secret is wrong. */
  private who(path: string): string | null {
    const parts = /^\/mcp\/([^/]*)(?:\/([^/]+))?$/.exec(path);
    if (!parts) return null;
    const given = Buffer.from(parts[1]!);
    const wanted = Buffer.from(this.token);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
    try {
      return decodeURIComponent(parts[2] ?? "");
    } catch {
      return null;
    }
  }

  /** The host a request names must be this computer's own, or a web page could reach it by a name it controls. */
  private ownHost(host: string | undefined): boolean {
    return (
      host === `127.0.0.1:${this.port}` ||
      host === `localhost:${this.port}` ||
      host === `[::1]:${this.port}`
    );
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const path = (req.url ?? "").split("?")[0] ?? "";
    // Not told apart from a path that does not exist: a wrong secret is not worth a hint.
    const who = this.who(path);
    if (who === null) return void res.writeHead(404).end();
    if (req.headers.origin !== undefined || !this.ownHost(req.headers.host)) {
      return void res.writeHead(403).end();
    }
    const sessionId = req.headers["mcp-session-id"];
    if (req.method === "DELETE") {
      if (typeof sessionId === "string") this.sessions.delete(sessionId);
      return void res.writeHead(204).end();
    }
    if (req.method !== "POST") {
      return void res.writeHead(405, { allow: "POST, DELETE" }).end();
    }
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return this.send(res, 400, rpcError(null, -32700, "That was not valid JSON."));
    }
    const messages = (Array.isArray(body) ? body : [body]) as JsonRpcRequest[];
    // A session that was ended (or from before this started) is told so, and the client starts again.
    if (typeof sessionId === "string" && !this.sessions.has(sessionId)) {
      return this.send(res, 404, rpcError(null, -32001, "Unknown session."));
    }
    const answers: unknown[] = [];
    let newSession: string | undefined;
    for (const message of messages) {
      if (message.method === "initialize") newSession = this.open();
      const answer = await this.answer(message, who);
      if (answer) answers.push(answer);
    }
    // Only notifications came in: nothing to say back.
    if (answers.length === 0) return void res.writeHead(202).end();
    this.send(res, 200, Array.isArray(body) ? answers : answers[0], newSession);
  }

  private open(): string {
    const id = randomUUID();
    if (this.sessions.size >= MAX_SESSIONS)
      this.sessions.delete(this.sessions.values().next().value!);
    this.sessions.add(id);
    return id;
  }

  private send(res: http.ServerResponse, status: number, body: unknown, sessionId?: string): void {
    res.writeHead(status, {
      "content-type": "application/json",
      ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    });
    res.end(JSON.stringify(body));
  }

  /** The answer to one message, or nothing for a notification, which is not answered. */
  private async answer(message: JsonRpcRequest, who: string): Promise<unknown> {
    const { id, method, params } = message;
    // No id: a notification (such as that the client is ready, or that it gave up on a call).
    if (id === undefined) return undefined;
    const result = (value: unknown) => ({ jsonrpc: "2.0", id, result: value });
    switch (method) {
      case "initialize": {
        const asked = params?.protocolVersion;
        return result({
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: this.set.name, version: this.version },
          instructions: this.set.instructions,
        });
      }
      case "ping":
        return result({});
      case "tools/list":
        return result({ tools: this.set.tools(who) });
      case "tools/call": {
        const name = params?.name;
        if (!this.set.tools(who).some((tool) => tool.name === name)) {
          return rpcError(id, -32602, `Unknown tool: ${String(name)}`);
        }
        const args = params?.arguments;
        const given = typeof args === "object" && args !== null && !Array.isArray(args) ? args : {};
        try {
          return result(toMcpResult(await this.set.call(String(name), given, who)));
        } catch (error) {
          return result(
            toMcpResult({
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }
      }
      default:
        return rpcError(id, -32601, `Method not found: ${String(method)}`);
    }
  }
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error("The request was too large.");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}
