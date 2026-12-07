/**
 * A small MCP server (the way agents are given extra tools) for the browser tools. MCP is JSON-RPC, and the "streamable
 * HTTP" way of serving it needs only a POST that gets a JSON answer, so this is a page of code and not a library.
 *
 * It listens on this computer's loopback address only, under a secret path, and refuses requests that came from a web
 * page (an `Origin`) or name another host (a "DNS rebinding" attack), since anything on the web could otherwise reach it
 * and drive the user's browser. Agents are told where it is (`mcpServers`, see `bridge.ts`) when a chat opens.
 */
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

import {
  BROWSER_SERVER_NAME,
  BROWSER_TOOLS,
  isBrowserTool,
  type BrowserCall,
  type BrowserResult,
} from "../../shared/browser";

/** Carries a call to the browser and brings back the answer. */
export type BrowserRelay = (call: BrowserCall) => Promise<BrowserResult>;

/** The versions of MCP this speaks, newest first. A client asking for another is answered with the newest. */
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

/** The most text one answer carries. Past it the answer is cut, with a note, so one page cannot flood a chat. */
const MAX_TEXT = 100_000;
const MAX_BODY = 1_000_000;
const MAX_SESSIONS = 200;

const INSTRUCTIONS =
  "These tools drive the browser built into the user's VS Code, on their own computer. Open a page with browser_navigate (a local dev server works), read it with browser_snapshot, which is much smaller than the HTML, then act with browser_click, browser_type and browser_press_key. Use browser_screenshot to see it, and browser_console and browser_network to see what went wrong. There is one browser tab, shared by every chat. Close it with browser_close when you are done.";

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
export function toMcpResult(result: BrowserResult) {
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

export class McpBrowserServer {
  private readonly token = randomBytes(24).toString("hex");
  private readonly sessions = new Set<string>();
  private server: http.Server | null = null;
  private port = 0;

  constructor(
    private readonly relay: BrowserRelay,
    private readonly version = "0.0.0",
    private readonly log: (line: string) => void = () => {},
  ) {}

  /** Starts listening, on a port the system picks. */
  async start(): Promise<void> {
    if (this.server) return;
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((error) => {
        this.log(`Browser MCP: ${String(error)}`);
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

  private authorised(path: string): boolean {
    const given = Buffer.from(path);
    const wanted = Buffer.from(`/mcp/${this.token}`);
    return given.length === wanted.length && timingSafeEqual(given, wanted);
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
    if (!this.authorised(path)) return void res.writeHead(404).end();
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
      const answer = await this.answer(message);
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
  private async answer(message: JsonRpcRequest): Promise<unknown> {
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
          serverInfo: { name: BROWSER_SERVER_NAME, version: this.version },
          instructions: INSTRUCTIONS,
        });
      }
      case "ping":
        return result({});
      case "tools/list":
        return result({ tools: BROWSER_TOOLS });
      case "tools/call": {
        const name = params?.name;
        if (!isBrowserTool(name)) return rpcError(id, -32602, `Unknown tool: ${String(name)}`);
        const args = params?.arguments;
        const call = {
          tool: name,
          args: typeof args === "object" && args !== null && !Array.isArray(args) ? args : {},
        };
        try {
          return result(toMcpResult(await this.relay(call)));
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
