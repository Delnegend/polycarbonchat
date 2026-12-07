import * as http from "node:http";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { BROWSER_TOOLS, type BrowserCall, type BrowserResult } from "../../shared/browser";
import { McpBrowserServer, toMcpResult, type BrowserRelay } from "./mcp-server";

type Reply = { status: number; headers: http.IncomingHttpHeaders; text: string; json: any };

/** A plain HTTP request, so a test can set headers (`Host`, `Origin`) that `fetch` will not let it. */
function request(
  url: string,
  options: { method?: string; body?: unknown; raw?: string; headers?: Record<string, string> } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: options.method ?? "POST",
        headers: { "content-type": "application/json", ...options.headers },
      },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => {
          let json: unknown;
          try {
            json = JSON.parse(text);
          } catch {
            json = undefined;
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
        });
      },
    );
    req.on("error", reject);
    req.end(options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)));
  });
}

const servers: McpBrowserServer[] = [];
async function start(relay: BrowserRelay = async () => ({ ok: true, data: "fine" })) {
  const server = new McpBrowserServer(relay, "1.2.3");
  await server.start();
  servers.push(server);
  const rpc = (body: unknown, headers?: Record<string, string>) =>
    request(server.url, { body, headers });
  return { server, rpc };
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.stop()));
});

const call = (name: string, args?: unknown, id = 1) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name, arguments: args },
});
const init = (version = "2025-06-18") => ({
  jsonrpc: "2.0",
  id: 0,
  method: "initialize",
  params: {
    protocolVersion: version,
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  },
});

describe("starting up", () => {
  it("listens on this computer only, on a port of its own, under a secret address", async () => {
    const { server } = await start();
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/[0-9a-f]{48}$/);
    const other = await start();
    expect(other.server.url).not.toBe(server.url);
    expect(new URL(other.server.url).pathname).not.toBe(new URL(server.url).pathname);
  });

  it("stops listening when stopped, and can be stopped twice", async () => {
    const { server } = await start();
    await server.stop();
    await server.stop();
    await expect(request(server.url, { body: init() })).rejects.toThrow();
    expect(server.running).toBe(false);
  });
});

describe("saying hello", () => {
  it("answers initialize with what it is, what it can do and how to use it, and starts a session", async () => {
    const { rpc } = await start();
    const reply = await rpc(init());
    expect(reply.status).toBe(200);
    expect(reply.headers["content-type"]).toBe("application/json");
    expect(reply.headers["mcp-session-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(reply.json.result).toMatchObject({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "polycarbonchat-browser", version: "1.2.3" },
    });
    expect(reply.json.result.instructions).toContain("browser_navigate");
    expect(reply.json.id).toBe(0);
  });

  it("speaks the version the client asks for when it knows it, and its newest otherwise", async () => {
    const { rpc } = await start();
    expect((await rpc(init("2024-11-05"))).json.result.protocolVersion).toBe("2024-11-05");
    expect((await rpc(init("2099-01-01"))).json.result.protocolVersion).toBe("2025-06-18");
  });

  it("does not answer a notification, and answers ping", async () => {
    const { rpc } = await start();
    const note = await rpc({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(note.status).toBe(202);
    expect(note.text).toBe("");
    expect((await rpc({ jsonrpc: "2.0", id: 5, method: "ping" })).json).toEqual({
      jsonrpc: "2.0",
      id: 5,
      result: {},
    });
  });
});

describe("the tool list", () => {
  it("is the shared list, each tool with a description and what it takes", async () => {
    const { rpc } = await start();
    const { tools } = (await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" })).json.result;
    expect(tools.map((t: { name: string }) => t.name)).toEqual(BROWSER_TOOLS.map((t) => t.name));
    for (const tool of tools) {
      expect(tool.description.length, tool.name).toBeGreaterThan(20);
      expect(tool.inputSchema.type, tool.name).toBe("object");
    }
  });
});

describe("a tool call", () => {
  it("is carried to the browser with its arguments, and the answer comes back as text", async () => {
    const seen: BrowserCall[] = [];
    const { rpc } = await start(async (c) => {
      seen.push(c);
      return { ok: true, data: { url: "http://localhost:3000/", title: "App" } };
    });
    const reply = await rpc(call("browser_navigate", { url: "http://localhost:3000/" }));
    expect(seen).toEqual([{ tool: "browser_navigate", args: { url: "http://localhost:3000/" } }]);
    expect(reply.json.result.isError).toBeUndefined();
    expect(JSON.parse(reply.json.result.content[0].text)).toEqual({
      url: "http://localhost:3000/",
      title: "App",
    });
  });

  it("gives a plain string as it is, not in quotes", async () => {
    const { rpc } = await start(async () => ({ ok: true, data: "http://localhost:3000/" }));
    expect((await rpc(call("browser_url"))).json.result.content[0].text).toBe(
      "http://localhost:3000/",
    );
  });

  it("shows a screenshot as a picture, after its caption", async () => {
    const { rpc } = await start(async () => ({
      ok: true,
      data: { fullPage: false },
      image: "UE5H",
    }));
    const content = (await rpc(call("browser_screenshot"))).json.result.content;
    expect(content).toEqual([
      { type: "text", text: '{"fullPage":false}' },
      { type: "image", data: "UE5H", mimeType: "image/png" },
    ]);
  });

  it("reports a failure as one the agent can read and act on, and not as a broken server", async () => {
    const { rpc } = await start(async () => ({
      ok: false,
      error: "No page is open. Call browser_navigate with an address first.",
    }));
    const reply = await rpc(call("browser_url"));
    expect(reply.status).toBe(200);
    expect(reply.json.result).toEqual({
      isError: true,
      content: [
        { type: "text", text: "No page is open. Call browser_navigate with an address first." },
      ],
    });
  });

  it("reports the same when carrying the call fails, such as the companion not being installed", async () => {
    const { rpc } = await start(async () => {
      throw new Error("Browser tools need the companion.");
    });
    expect((await rpc(call("browser_url"))).json.result).toMatchObject({
      isError: true,
      content: [{ text: "Browser tools need the companion." }],
    });
  });

  it("sends nothing to the browser for a tool it does not have", async () => {
    let calls = 0;
    const { rpc } = await start(async () => {
      calls++;
      return { ok: true, data: null };
    });
    const reply = await rpc(call("browser_teleport"));
    expect(reply.json.error).toMatchObject({
      code: -32602,
      message: "Unknown tool: browser_teleport",
    });
    expect(calls).toBe(0);
  });

  it("passes no arguments as an empty set, and ignores arguments that are not an object", async () => {
    const seen: unknown[] = [];
    const { rpc } = await start(async (c) => {
      seen.push(c.args);
      return { ok: true, data: null };
    });
    await rpc(call("browser_url"));
    await rpc(call("browser_url", "nonsense", 2));
    await rpc(call("browser_url", [1, 2], 3));
    expect(seen).toEqual([{}, {}, {}]);
  });

  it("cuts an answer that is too long, and says how much was left out", async () => {
    const { rpc } = await start(async () => ({ ok: true, data: "x".repeat(150_000) }));
    const text = (await rpc(call("browser_eval", { expression: "big" }))).json.result.content[0]
      .text as string;
    expect(text.length).toBeLessThan(100_300);
    expect(text).toContain("50000 more characters");
  });

  it("answers an unknown method with an error that says which", async () => {
    const { rpc } = await start();
    expect(
      (await rpc({ jsonrpc: "2.0", id: 9, method: "resources/list" })).json.error,
    ).toMatchObject({
      code: -32601,
      message: "Method not found: resources/list",
    });
  });
});

describe("several messages in one request", () => {
  it("are answered together, in order, with the notifications left out", async () => {
    const { rpc } = await start();
    const reply = await rpc([
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ]);
    expect(reply.json.map((a: { id: number }) => a.id)).toEqual([1, 2]);
  });

  it("get no answer at all when they are all notifications", async () => {
    const { rpc } = await start();
    expect((await rpc([{ jsonrpc: "2.0", method: "notifications/initialized" }])).status).toBe(202);
  });
});

describe("who may use it", () => {
  it("is not found at any address but the secret one, however it is asked", async () => {
    const { server, rpc } = await start();
    const port = new URL(server.url).port;
    for (const path of [
      "/",
      "/mcp",
      "/mcp/",
      "/mcp/wrong",
      "/mcp/" + "0".repeat(48),
      "/mcp/../mcp",
    ]) {
      const reply = await request(`http://127.0.0.1:${port}${path}`, { body: init() });
      expect(reply.status, path).toBe(404);
      expect(reply.text, path).toBe("");
    }
    expect((await rpc(init())).status).toBe(200);
  });

  it("refuses a request that came from a web page, even one that knows the address", async () => {
    const { server } = await start();
    const reply = await request(server.url, {
      body: init(),
      headers: { origin: "https://evil.example" },
    });
    expect(reply.status).toBe(403);
  });

  it("refuses a request that names another host, which is how a web page reaches a local server by a name it controls", async () => {
    const { server } = await start();
    for (const host of [
      "evil.example",
      `evil.example:${new URL(server.url).port}`,
      "127.0.0.1",
      "localhost:1",
    ]) {
      expect((await request(server.url, { body: init(), headers: { host } })).status, host).toBe(
        403,
      );
    }
    const port = new URL(server.url).port;
    expect(
      (await request(server.url, { body: init(), headers: { host: `localhost:${port}` } })).status,
    ).toBe(200);
  });

  it("does not start a session for a request it refuses", async () => {
    const { server } = await start();
    const bad = await request(server.url, {
      body: init(),
      headers: { origin: "https://evil.example" },
    });
    expect(bad.headers["mcp-session-id"]).toBeUndefined();
  });
});

describe("sessions and other kinds of request", () => {
  it("accepts a request from a session it started, and tells an unknown one to start again", async () => {
    const { rpc } = await start();
    const session = (await rpc(init())).headers["mcp-session-id"] as string;
    expect(
      (await rpc({ jsonrpc: "2.0", id: 1, method: "ping" }, { "mcp-session-id": session })).status,
    ).toBe(200);
    const unknown = await rpc(
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { "mcp-session-id": "not-a-session" },
    );
    expect(unknown.status).toBe(404);
  });

  it("forgets a session that was ended", async () => {
    const { server, rpc } = await start();
    const session = (await rpc(init())).headers["mcp-session-id"] as string;
    expect(
      (await request(server.url, { method: "DELETE", headers: { "mcp-session-id": session } }))
        .status,
    ).toBe(204);
    expect(
      (await rpc({ jsonrpc: "2.0", id: 1, method: "ping" }, { "mcp-session-id": session })).status,
    ).toBe(404);
  });

  it("does not make a stream for the server to push on: that is for GET, which it declines", async () => {
    const { server } = await start();
    const reply = await request(server.url, { method: "GET" });
    expect(reply.status).toBe(405);
    expect(reply.headers.allow).toBe("POST, DELETE");
  });

  it("answers something that is not JSON with a JSON-RPC error, and a request that is too large the same way", async () => {
    const { server } = await start();
    const broken = await request(server.url, { raw: "{ not json" });
    expect(broken.status).toBe(400);
    expect(broken.json.error.code).toBe(-32700);
    const huge = await request(server.url, { raw: JSON.stringify({ pad: "x".repeat(1_100_000) }) });
    expect(huge.status).toBe(400);
  });

  it("keeps working after a bad request", async () => {
    const { server, rpc } = await start();
    await request(server.url, { raw: "{ not json" });
    expect((await rpc({ jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(200);
  });
});

describe("toMcpResult", () => {
  it("writes null and objects as JSON, and keeps an error as the text it was", () => {
    expect(toMcpResult({ ok: true, data: null } as BrowserResult)).toEqual({
      content: [{ type: "text", text: "null" }],
    });
    expect(toMcpResult({ ok: true, data: { a: 1 } })).toEqual({
      content: [{ type: "text", text: '{"a":1}' }],
    });
    expect(toMcpResult({ ok: false, error: "no" })).toEqual({
      isError: true,
      content: [{ type: "text", text: "no" }],
    });
  });
});
