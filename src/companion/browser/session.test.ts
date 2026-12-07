import { describe, expect, it } from "vite-plus/test";

import { BrowserSession, exceptionToConsoleEntry } from "./session";
import { FakePage, openPage } from "./test-support";

describe("opening a page", () => {
  it("attaches to the browser, then the page, and turns on what it needs, in that order", async () => {
    const { page } = await openPage();
    expect(page.sent.map((s) => s.method)).toEqual([
      "JsDebug.subscribe",
      "Target.attachToBrowserTarget",
      "Target.getTargets",
      "Target.attachToTarget",
      "Runtime.enable",
      "Page.enable",
      "Network.enable",
      "DOM.enable",
      "Accessibility.enable",
    ]);
  });

  it("sends the browser-level steps plain or to the browser, and everything after to the page", async () => {
    const { page } = await openPage();
    const sessionOf = (method: string) => page.sent.find((s) => s.method === method)?.sessionId;
    expect(sessionOf("JsDebug.subscribe")).toBeUndefined();
    expect(sessionOf("Target.attachToBrowserTarget")).toBeUndefined();
    expect(sessionOf("Target.getTargets")).toBe("browser-1");
    expect(sessionOf("Target.attachToTarget")).toBe("browser-1");
    for (const method of [
      "Runtime.enable",
      "Page.enable",
      "Network.enable",
      "DOM.enable",
      "Accessibility.enable",
    ]) {
      expect(sessionOf(method), method).toBe("page-1");
    }
  });

  it("goes on with commands sent plain when an older VS Code refuses the attach", async () => {
    const page = new FakePage().on(
      "Target.attachToBrowserTarget",
      () => new Error("not supported"),
    );
    const { session } = await openPage(page);
    await session.send("Runtime.evaluate", { expression: "1" });
    expect(page.sent.at(-1)?.sessionId).toBeUndefined();
  });

  it("says so when the browser has no page open", async () => {
    const page = new FakePage().on("Target.getTargets", () => ({ targetInfos: [] }));
    await expect(openPage(page)).rejects.toThrow("no page open");
  });

  it("learns the page's address from the browser", async () => {
    const { session } = await openPage();
    expect(session.url).toBe("about:blank");
  });
});

describe("commands", () => {
  it("gives back what the browser answers, and its error when it refuses", async () => {
    const page = new FakePage().on("Page.reload", () => new Error("Cannot reload"));
    const { session } = await openPage(page);
    await expect(session.send("Page.captureScreenshot")).resolves.toEqual({ data: "UE5H" });
    await expect(session.send("Page.reload")).rejects.toThrow("Cannot reload");
  });

  it("gives up on a command the browser never answers, and says which", async () => {
    const page = new FakePage();
    page.delay = 200;
    const { session } = await openPage(page);
    page.delay = 10_000;
    await expect(session.send("Page.reload", undefined, { timeoutMs: 30 })).rejects.toThrow(
      "did not answer Page.reload",
    );
  });

  it("fails what is waiting, and every later command, once the connection is gone", async () => {
    const page = new FakePage();
    const { session } = await openPage(page);
    page.delay = 10_000;
    const waiting = session.send("Page.reload");
    page.close();
    await expect(waiting).rejects.toThrow("closed");
    await expect(session.send("Page.reload")).rejects.toThrow("closed");
    expect(session.closed).toBe(true);
  });

  it("tells whoever asked once it is over, also when they ask after", async () => {
    const { session } = await openPage();
    let told = 0;
    session.whenClosed(() => told++);
    session.close();
    session.close();
    session.whenClosed(() => told++);
    expect(told).toBe(2);
  });
});

describe("what the page logs", () => {
  it("keeps console messages, with their values written out", async () => {
    const { page, session } = await openPage();
    page.emit("Runtime.consoleAPICalled", {
      type: "log",
      args: [
        { type: "string", value: "count" },
        { type: "number", value: 3 },
        { type: "object", description: "Object" },
      ],
    });
    expect(session.console).toMatchObject([{ type: "log", text: "count 3 Object" }]);
  });

  it("writes an object value out as JSON, and not as [object Object]", async () => {
    const { page, session } = await openPage();
    page.emit("Runtime.consoleAPICalled", {
      type: "log",
      args: [{ type: "object", value: { a: 1 } }],
    });
    expect(session.console[0]?.text).toBe('{"a":1}');
  });

  it("keeps an uncaught error with where it came from", () => {
    expect(
      exceptionToConsoleEntry(
        {
          exceptionDetails: {
            text: "Uncaught",
            url: "http://localhost/app.js",
            lineNumber: 4,
            columnNumber: 9,
            exception: { className: "Error", description: "Error: boom\n    at run (app.js:4:9)" },
          },
        },
        5,
      ),
    ).toEqual({
      type: "exception",
      text: "Error: boom\n    at run (app.js:4:9)",
      timestamp: 5,
      url: "http://localhost/app.js",
      lineNumber: 4,
      columnNumber: 9,
    });
    // A thrown plain object only describes itself as its class, so the "Uncaught" is kept; a thrown string has a value.
    expect(
      exceptionToConsoleEntry(
        {
          exceptionDetails: {
            text: "Uncaught",
            exception: { className: "Object", description: "Object" },
          },
        },
        1,
      ).text,
    ).toBe("Uncaught Object");
    expect(
      exceptionToConsoleEntry(
        { exceptionDetails: { text: "Uncaught", exception: { value: "a string" } } },
        1,
      ).text,
    ).toBe("Uncaught a string");
  });

  it("keeps only the last 200 entries", async () => {
    const { page, session } = await openPage();
    for (let i = 0; i < 230; i++) {
      page.emit("Runtime.consoleAPICalled", { type: "log", args: [{ type: "number", value: i }] });
    }
    expect(session.console).toHaveLength(200);
    expect(session.console[0]?.text).toBe("30");
    expect(session.console.at(-1)?.text).toBe("229");
  });

  it("ignores what other pages, workers and frames say", async () => {
    const { page, session } = await openPage();
    page.emit(
      "Runtime.consoleAPICalled",
      { type: "log", args: [{ type: "string", value: "from a worker" }] },
      "worker-9",
    );
    page.emit("Runtime.consoleAPICalled", {
      type: "log",
      args: [{ type: "string", value: "from the page" }],
    });
    expect(session.console.map((c) => c.text)).toEqual(["from the page"]);
  });
});

describe("the requests the page makes", () => {
  it("records each request, and the answer when it comes", async () => {
    const { page, session } = await openPage();
    page.emit("Network.requestWillBeSent", {
      requestId: "1",
      request: { method: "GET", url: "http://localhost/api" },
      type: "Fetch",
    });
    expect(session.network[0]).toMatchObject({
      method: "GET",
      url: "http://localhost/api",
      type: "Fetch",
    });
    expect(session.network[0]?.status).toBeUndefined();
    page.emit("Network.responseReceived", {
      requestId: "1",
      response: { status: 404, statusText: "Not Found" },
    });
    expect(session.network[0]).toMatchObject({ status: 404, statusText: "Not Found" });
  });

  it("gives a redirect's first hop its own answer before the next hop starts", async () => {
    const { page, session } = await openPage();
    page.emit("Network.requestWillBeSent", {
      requestId: "1",
      request: { method: "GET", url: "http://localhost/a" },
    });
    page.emit("Network.requestWillBeSent", {
      requestId: "1",
      request: { method: "GET", url: "http://localhost/b" },
      redirectResponse: { status: 302, statusText: "Found" },
    });
    page.emit("Network.responseReceived", {
      requestId: "1",
      response: { status: 200, statusText: "OK" },
    });
    expect(session.network.map((n) => [n.url, n.status])).toEqual([
      ["http://localhost/a", 302],
      ["http://localhost/b", 200],
    ]);
  });

  it("ignores an answer to a request it never saw, and keeps the last 200 requests", async () => {
    const { page, session } = await openPage();
    page.emit("Network.responseReceived", {
      requestId: "ghost",
      response: { status: 200, statusText: "OK" },
    });
    expect(session.network).toHaveLength(0);
    for (let i = 0; i < 210; i++) {
      page.emit("Network.requestWillBeSent", {
        requestId: String(i),
        request: { method: "GET", url: `http://localhost/${i}` },
      });
    }
    expect(session.network).toHaveLength(200);
    expect(session.network[0]?.url).toBe("http://localhost/10");
  });
});

describe("the page's address and waiting for events", () => {
  it("follows the main frame, and not a frame inside the page", async () => {
    const { page, session } = await openPage();
    page.emit("Page.frameNavigated", { frame: { url: "http://localhost/next" } });
    page.emit("Page.frameNavigated", { frame: { url: "http://ads.example/", parentId: "main" } });
    expect(session.url).toBe("http://localhost/next");
  });

  it("waits for an event, and says whether it came", async () => {
    const { page, session } = await openPage();
    const heard = session.waitFor("Page.loadEventFired", 500);
    page.emit("Page.loadEventFired");
    await expect(heard).resolves.toBe(true);
    await expect(session.waitFor("Page.loadEventFired", 20)).resolves.toBe(false);
  });

  it("ignores messages it cannot read", async () => {
    const { page, session } = await openPage();
    (page as unknown as { messageHandler: (t: string) => void }).messageHandler("not json {");
    expect(session.closed).toBe(false);
  });
});

describe("BrowserSession", () => {
  it("is not started until it is opened", () => {
    const page = new FakePage();
    new BrowserSession(page);
    expect(page.sent).toHaveLength(0);
  });
});
