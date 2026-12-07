import { describe, expect, it } from "vite-plus/test";

import { BROWSER_TOOLS, type BrowserResult } from "../../shared/browser";
import { BrowserService } from "./service";
import { BrowserSession } from "./session";
import { FakePage } from "./test-support";

/** A service whose browser is a pretend page. Each time the browser is started again it is a new page. */
function setup(resolveUrl?: (url: string) => Promise<string>) {
  const first = new FakePage();
  const pages = [first];
  let launches = 0;
  const service = new BrowserService({
    launch: async () => {
      launches++;
      const page = launches === 1 ? first : new FakePage();
      if (launches > 1) pages.push(page);
      const session = new BrowserSession(page);
      await session.open();
      return session;
    },
    resolveUrl,
  });
  const call = (tool: string, args: Record<string, unknown> = {}) => service.call({ tool, args });
  return {
    /** The page that is open now: the first, until the browser has been started again. */
    get page() {
      return pages.at(-1)!;
    },
    service,
    call,
    launches: () => launches,
  };
}

/** A service with a page already open. */
async function opened() {
  const s = setup();
  s.page.evaluate = (expression) =>
    expression.includes("document.title")
      ? { url: "http://localhost:3000/", title: "App" }
      : undefined;
  await s.call("browser_navigate", { url: "http://localhost:3000/" });
  s.page.sent.length = 0;
  return s;
}

const failure = (result: BrowserResult) => (result.ok ? null : result.error);
const data = (result: BrowserResult) => (result.ok ? result.data : null);

describe("every tool the agent is told about is one the companion can carry out", () => {
  it("answers each of them, with an error for what is missing and not 'unknown tool'", async () => {
    const { call } = setup();
    for (const tool of BROWSER_TOOLS) {
      const result = await call(tool.name);
      expect(failure(result) ?? "", tool.name).not.toMatch(/unknown browser tool/i);
    }
  });

  it("says so for a tool it does not have", async () => {
    expect(failure(await setup().call("browser_teleport"))).toBe(
      "Unknown browser tool: browser_teleport",
    );
  });
});

describe("browser_navigate", () => {
  it("starts the browser, opens the address, waits for it to load and says where it got to", async () => {
    const { page, call, launches } = setup();
    page.evaluate = () => ({ url: "http://localhost:3000/", title: "App" });
    const result = await call("browser_navigate", { url: "http://localhost:3000/" });
    expect(data(result)).toEqual({ url: "http://localhost:3000/", title: "App" });
    expect(launches()).toBe(1);
    expect(page.commands("Page.navigate")[0]?.params).toEqual({ url: "http://localhost:3000/" });
    // The answer came after the load event, not before.
    const order = page.sent.map((s) => s.method);
    expect(order.indexOf("Page.navigate")).toBeLessThan(order.lastIndexOf("Runtime.evaluate"));
  });

  it("uses the browser it already has for the next address, and starts a new one after it was closed", async () => {
    const { page, call, launches } = setup();
    await call("browser_navigate", { url: "https://example.com/" });
    await call("browser_navigate", { url: "https://example.com/two" });
    expect(launches()).toBe(1);
    page.close();
    await call("browser_navigate", { url: "https://example.com/three" });
    expect(launches()).toBe(2);
  });

  it("starts the browser once when two calls come at the same moment", async () => {
    const { call, launches } = setup();
    await Promise.all([
      call("browser_navigate", { url: "https://example.com/a" }),
      call("browser_navigate", { url: "https://example.com/b" }),
    ]);
    expect(launches()).toBe(1);
  });

  it("opens only web addresses, so an agent elsewhere cannot read this computer's files or run code in a page", async () => {
    const { call, launches } = setup();
    for (const url of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/html,<p>hi</p>",
      "chrome://settings",
      "ftp://example.com/",
    ]) {
      expect(failure(await call("browser_navigate", { url })), url).toMatch(
        /Only http and https addresses/,
      );
    }
    expect(launches()).toBe(0);
  });

  it("opens about:blank, and refuses what is not an address or is missing", async () => {
    const { call } = setup();
    expect(failure(await call("browser_navigate", { url: "about:blank" }))).toBeNull();
    expect(failure(await call("browser_navigate", { url: "not an address" }))).toMatch(
      /Not an address/,
    );
    expect(failure(await call("browser_navigate", {}))).toBe("Missing url.");
    expect(failure(await call("browser_navigate", { url: 5 }))).toBe("Missing url.");
  });

  it("opens the address the computer says it can reach, which for a local server in a remote window is a forwarded one", async () => {
    const { page, call } = setup(async (url) => url.replace("localhost:3000", "localhost:41000"));
    await call("browser_navigate", { url: "http://localhost:3000/app" });
    expect(page.commands("Page.navigate")[0]?.params?.url).toBe("http://localhost:41000/app");
  });

  it("reports a page that could not be opened, with the browser's reason", async () => {
    const { page, call } = setup();
    page.on("Page.navigate", () => ({ errorText: "net::ERR_CONNECTION_REFUSED" }));
    expect(failure(await call("browser_navigate", { url: "http://localhost:9/" }))).toBe(
      "The page could not be opened: net::ERR_CONNECTION_REFUSED",
    );
  });

  it("tells the agent what to do when the browser cannot be started", async () => {
    const service = new BrowserService({
      launch: async () => {
        throw new Error("The integrated browser did not start within 15 seconds.");
      },
    });
    expect(
      failure(
        await service.call({ tool: "browser_navigate", args: { url: "https://example.com/" } }),
      ),
    ).toBe("The integrated browser did not start within 15 seconds.");
  });
});

describe("the tools that need a page", () => {
  it("say to open one first when there is none", async () => {
    const { call, launches } = setup();
    for (const [tool, args] of [
      ["browser_snapshot", {}],
      ["browser_screenshot", {}],
      ["browser_click", { selector: "a" }],
      ["browser_type", { selector: "input", text: "x" }],
      ["browser_press_key", { key: "Enter" }],
      ["browser_scroll", {}],
      ["browser_eval", { expression: "1" }],
      ["browser_console", {}],
      ["browser_network", {}],
      ["browser_url", {}],
    ] as const) {
      expect(failure(await call(tool, args)), tool).toMatch(
        /No page is open\. Call browser_navigate/,
      );
    }
    // They do not start a browser by themselves: opening one is navigating somewhere.
    expect(launches()).toBe(0);
  });
});

describe("browser_click", () => {
  const point = (extra: object = {}) => ({ x: 120, y: 48, ...extra });

  it("moves the mouse to the middle of the element, presses and releases the left button there", async () => {
    const { page, call } = await opened();
    page.evaluate = (e) => (e.includes("getBoundingClientRect") ? point() : undefined);
    const result = await call("browser_click", { selector: "#save" });
    expect(data(result)).toEqual({ clicked: true, x: 120, y: 48, method: "input", covered: false });
    const mouse = page.commands("Input.dispatchMouseEvent").map((c) => c.params);
    expect(mouse).toEqual([
      { type: "mouseMoved", x: 120, y: 48, button: "none" },
      { type: "mousePressed", x: 120, y: 48, button: "left", buttons: 1, clickCount: 1 },
      { type: "mouseReleased", x: 120, y: 48, button: "left", clickCount: 1 },
    ]);
  });

  it("presses the right button for a right click, and says so in the buttons held", async () => {
    const { page, call } = await opened();
    page.evaluate = (e) => (e.includes("getBoundingClientRect") ? point() : undefined);
    await call("browser_click", { selector: "#row", button: "right" });
    const pressed = page
      .commands("Input.dispatchMouseEvent")
      .find((c) => c.params?.type === "mousePressed");
    expect(pressed?.params).toMatchObject({ button: "right", buttons: 2 });
  });

  it("says when something else was on top of the element, and still clicks", async () => {
    const { page, call } = await opened();
    page.evaluate = (e) =>
      e.includes("getBoundingClientRect") ? point({ covered: true }) : undefined;
    expect(data(await call("browser_click", { selector: "#under-a-modal" }))).toMatchObject({
      clicked: true,
      covered: true,
    });
  });

  it("asks the page where the element is and what covers it, with the selector kept safely quoted", async () => {
    const { page, call } = await opened();
    let asked = "";
    page.evaluate = (e) => {
      asked = e;
      return point();
    };
    await call("browser_click", { selector: `a[href="x"]'; alert(1); '` });
    expect(asked).toContain(JSON.stringify(`a[href="x"]'; alert(1); '`));
    expect(asked).toContain("elementFromPoint");
  });

  it("says when the element is not there, and sends no mouse events", async () => {
    const { page, call } = await opened();
    page.evaluate = () => ({ error: "Element not found: #gone" });
    expect(failure(await call("browser_click", { selector: "#gone" }))).toBe(
      "Element not found: #gone",
    );
    expect(page.commands("Input.dispatchMouseEvent")).toHaveLength(0);
  });

  it("explains an element with no size and points to the way round it", async () => {
    const { page, call } = await opened();
    page.evaluate = () => ({
      zeroSize: true,
      error: "Element has no layout box (width or height 0), so it is not rendered: #hidden",
    });
    expect(failure(await call("browser_click", { selector: "#hidden" }))).toMatch(
      /not rendered: #hidden Pass script: true/,
    );
  });

  it("clicks with JavaScript when asked, with no mouse events", async () => {
    const { page, call } = await opened();
    page.evaluate = (e) => (e.includes("el.click()") ? { clicked: true } : undefined);
    expect(data(await call("browser_click", { selector: "#x", script: true }))).toEqual({
      clicked: true,
      method: "script",
    });
    expect(page.commands("Input.dispatchMouseEvent")).toHaveLength(0);
  });

  it("refuses what cannot work: no selector, an unknown button, a scripted right click", async () => {
    const { call } = await opened();
    expect(failure(await call("browser_click", {}))).toBe("Missing selector.");
    expect(failure(await call("browser_click", { selector: "a", button: "middle" }))).toBe(
      'Unsupported button: "middle"',
    );
    expect(
      failure(await call("browser_click", { selector: "a", button: "right", script: true })),
    ).toMatch(/cannot right-click/);
  });
});

describe("browser_type", () => {
  it("focuses the field and types into it", async () => {
    const { page, call } = await opened();
    page.evaluate = (e) => (e.includes("el.focus()") ? { focused: true } : undefined);
    expect(data(await call("browser_type", { selector: "#name", text: "Ada" }))).toEqual({
      typed: 3,
      submitted: false,
    });
    expect(page.commands("Input.insertText")[0]?.params).toEqual({ text: "Ada" });
    expect(page.commands("Input.dispatchKeyEvent")).toHaveLength(0);
  });

  it("presses Enter afterwards when asked, as a key that types a line break", async () => {
    const { page, call } = await opened();
    page.evaluate = () => ({ focused: true });
    expect(
      data(await call("browser_type", { selector: "#q", text: "polycarbonate", submit: true })),
    ).toMatchObject({ submitted: true });
    const keys = page.commands("Input.dispatchKeyEvent").map((c) => c.params);
    expect(keys).toMatchObject([
      { type: "keyDown", key: "Enter", text: "\r" },
      { type: "keyUp", key: "Enter" },
    ]);
    expect(keys[1]).not.toHaveProperty("text");
  });

  it("types nothing when the field is not there", async () => {
    const { page, call } = await opened();
    page.evaluate = () => ({ error: "Element not found: #nope" });
    expect(failure(await call("browser_type", { selector: "#nope", text: "x" }))).toBe(
      "Element not found: #nope",
    );
    expect(page.commands("Input.insertText")).toHaveLength(0);
  });

  it("types an empty string, and refuses a missing selector or text", async () => {
    const { page, call } = await opened();
    page.evaluate = () => ({ focused: true });
    expect(data(await call("browser_type", { selector: "#q", text: "" }))).toEqual({
      typed: 0,
      submitted: false,
    });
    expect(failure(await call("browser_type", { selector: "#q" }))).toBe(
      "Missing selector or text.",
    );
    expect(failure(await call("browser_type", { text: "x" }))).toBe("Missing selector or text.");
  });
});

describe("browser_press_key", () => {
  it("presses and releases a named key", async () => {
    const { page, call } = await opened();
    expect(data(await call("browser_press_key", { key: "ArrowDown" }))).toEqual({
      pressed: "ArrowDown",
      modifiers: [],
    });
    expect(
      page
        .commands("Input.dispatchKeyEvent")
        .map((c) => [c.params?.type, c.params?.key, c.params?.windowsVirtualKeyCode]),
    ).toEqual([
      ["keyDown", "ArrowDown", 40],
      ["keyUp", "ArrowDown", 40],
    ]);
  });

  it("types the character of a printable key, but not when Control or Meta make it a shortcut", async () => {
    const { page, call } = await opened();
    await call("browser_press_key", { key: "a" });
    expect(page.commands("Input.dispatchKeyEvent")[0]?.params).toMatchObject({
      key: "a",
      text: "a",
    });
    page.sent.length = 0;
    await call("browser_press_key", { key: "a", modifiers: ["Control"] });
    const down = page.commands("Input.dispatchKeyEvent")[0]?.params;
    expect(down).toMatchObject({ key: "a", modifiers: 2 });
    expect(down).not.toHaveProperty("text");
  });

  it("combines modifiers into the bitmask the browser expects", async () => {
    const { page, call } = await opened();
    await call("browser_press_key", { key: "Tab", modifiers: ["Shift", "Alt"] });
    expect(page.commands("Input.dispatchKeyEvent")[0]?.params?.modifiers).toBe(9);
  });

  it("focuses an element first when asked", async () => {
    const { page, call } = await opened();
    page.evaluate = (e) => (e.includes("el.focus()") ? { focused: true } : undefined);
    await call("browser_press_key", { key: "Enter", selector: "#go" });
    const order = page.commands("Runtime.evaluate", "Input.dispatchKeyEvent").map((c) => c.method);
    expect(order).toEqual(["Runtime.evaluate", "Input.dispatchKeyEvent", "Input.dispatchKeyEvent"]);
  });

  it("refuses an unknown key before it moves the focus, and lists the keys it knows", async () => {
    const { page, call } = await opened();
    const error = failure(await call("browser_press_key", { key: "Hyper", selector: "#go" }));
    expect(error).toMatch(/Unknown key "Hyper"\. Supported names: Escape, Enter, Tab/);
    expect(page.sent).toHaveLength(0);
    expect(failure(await call("browser_press_key", {}))).toBe("Missing key.");
  });

  it("says that VS Code keeps some keys for itself, so a caller does not think the key was lost", async () => {
    const { call } = await opened();
    for (const args of [
      { key: "Escape" },
      { key: "F5" },
      { key: "k", modifiers: ["Control"] },
      { key: "k", modifiers: ["Alt"] },
    ]) {
      expect(data(await call("browser_press_key", args)), JSON.stringify(args)).toHaveProperty(
        "note",
      );
    }
    expect(data(await call("browser_press_key", { key: "Enter" }))).not.toHaveProperty("note");
  });
});

describe("browser_scroll", () => {
  it("scrolls the page by the amounts given, down and right being positive", async () => {
    const { page, call } = await opened();
    expect(data(await call("browser_scroll", { deltaY: 400, deltaX: -20 }))).toEqual({
      scrolled: true,
    });
    expect(page.commands("Runtime.evaluate")[0]?.params?.expression).toBe(
      "window.scrollBy(-20, 400)",
    );
  });

  it("scrolls one element instead when asked, and says when it is not there", async () => {
    const { page, call } = await opened();
    page.evaluate = () => true;
    await call("browser_scroll", { selector: "#list", deltaY: 100 });
    expect(String(page.commands("Runtime.evaluate")[0]?.params?.expression)).toContain(
      'document.querySelector("#list")',
    );
    page.evaluate = () => false;
    expect(failure(await call("browser_scroll", { selector: "#gone" }))).toBe(
      "Element not found: #gone",
    );
  });

  it("treats an amount that is not a number as no movement, and never puts text into the script", async () => {
    const { page, call } = await opened();
    await call("browser_scroll", { deltaY: "1); alert(1); (" });
    expect(page.commands("Runtime.evaluate")[0]?.params?.expression).toBe("window.scrollBy(0, 0)");
  });
});

describe("browser_eval", () => {
  it("gives back what the script returns", async () => {
    const { page, call } = await opened();
    page.evaluate = () => ({ count: 3, items: ["a", "b"] });
    expect(data(await call("browser_eval", { expression: "state" }))).toEqual({
      count: 3,
      items: ["a", "b"],
    });
    expect(page.commands("Runtime.evaluate")[0]?.params).toMatchObject({
      expression: "state",
      returnByValue: true,
      awaitPromise: true,
    });
  });

  it("gives null for a script that returns nothing, so the answer is never empty", async () => {
    const { call } = await opened();
    expect(data(await call("browser_eval", { expression: "void 0" }))).toBeNull();
  });

  it("reports an error the script throws", async () => {
    const { page, call } = await opened();
    page.evaluate = () => {
      throw new Error("ReferenceError: nope is not defined");
    };
    expect(failure(await call("browser_eval", { expression: "nope" }))).toBe(
      "ReferenceError: nope is not defined",
    );
    expect(failure(await call("browser_eval", {}))).toBe("Missing expression.");
  });
});

describe("browser_screenshot", () => {
  it("gives back the picture, to be shown as an image", async () => {
    const { page, call } = await opened();
    const result = await call("browser_screenshot");
    expect(result).toMatchObject({ ok: true, image: "UE5H", data: { fullPage: false } });
    expect(page.commands("Page.captureScreenshot")[0]?.params).toEqual({
      format: "png",
      captureBeyondViewport: false,
    });
  });

  it("captures the whole page when asked", async () => {
    const { page, call } = await opened();
    await call("browser_screenshot", { fullPage: true });
    expect(page.commands("Page.captureScreenshot")[0]?.params?.captureBeyondViewport).toBe(true);
  });

  it("waits first, for something still moving, but never more than ten seconds", async () => {
    const { page, call } = await opened();
    const start = Date.now();
    await call("browser_screenshot", { waitMs: 60 });
    expect(Date.now() - start).toBeGreaterThanOrEqual(50);
    expect(page.commands("Page.captureScreenshot")).toHaveLength(1);
  });
});

describe("browser_snapshot", () => {
  const node = (id: string, role: string, name: string, extra: object = {}) => ({
    nodeId: id,
    role: { value: role },
    name: { value: name },
    ...extra,
  });
  const tree = [
    {
      nodeId: "1",
      role: { value: "RootWebArea" },
      name: { value: "App" },
      childIds: ["2", "3", "4"],
    },
    node("2", "button", "Save", {
      properties: [
        { name: "disabled", value: { value: false } },
        { name: "focused", value: { value: true } },
      ],
    }),
    node("3", "StaticText", "Hello"),
    node("4", "InlineTextBox", "Hello"),
    node("5", "generic", ""),
  ];

  it("gives the named things on the page and drops the noise, with what each says about itself", async () => {
    const { page, call } = await opened();
    page.on("Accessibility.getFullAXTree", () => ({ nodes: tree }));
    const result = data(await call("browser_snapshot")) as {
      nodes: Record<string, unknown>[];
      totalRaw: number;
      truncated: boolean;
    };
    expect(result.nodes.map((n) => [n.role, n.name])).toEqual([
      ["RootWebArea", "App"],
      ["button", "Save"],
      ["StaticText", "Hello"],
    ]);
    // Only what is worth saying: the focus is, a `disabled: false` is not.
    expect(result.nodes[1]).toEqual({ nodeId: "2", role: "button", name: "Save", focused: true });
    expect(result.totalRaw).toBe(5);
    expect(result.truncated).toBe(false);
  });

  it("keeps only what can be acted on when asked", async () => {
    const { page, call } = await opened();
    page.on("Accessibility.getFullAXTree", () => ({ nodes: tree }));
    const result = data(await call("browser_snapshot", { interactiveOnly: true })) as {
      nodes: { role: string }[];
    };
    expect(result.nodes.map((n) => n.role)).toEqual(["button"]);
  });

  it("cuts a long tree to the limit, and says how much there was", async () => {
    const { page, call } = await opened();
    const many = Array.from({ length: 30 }, (_, i) => node(`n${i}`, "button", `Button ${i}`));
    page.on("Accessibility.getFullAXTree", () => ({ nodes: many }));
    const result = data(await call("browser_snapshot", { limit: 10 })) as {
      nodes: unknown[];
      totalMatched: number;
      truncated: boolean;
      note: string;
    };
    expect(result.nodes).toHaveLength(10);
    expect(result).toMatchObject({ totalMatched: 30, truncated: true });
    expect(result.note).toContain("Showing 10 of 30");
    // A limit that is not sensible falls back to the default and not to nothing.
    const sane = data(await call("browser_snapshot", { limit: -4 })) as { nodes: unknown[] };
    expect(sane.nodes).toHaveLength(30);
  });

  it("gives only one part of the page for a selector, and says when that part is missing or hidden", async () => {
    const { page, call } = await opened();
    page.on("DOM.getDocument", () => ({ root: { nodeId: 1 } }));
    page.on("DOM.querySelector", (p) => ({ nodeId: p.selector === "#form" ? 7 : 0 }));
    page.on("Accessibility.getPartialAXTree", () => ({ nodes: [{ nodeId: "2" }] }));
    page.on("Accessibility.getFullAXTree", () => ({ nodes: tree }));
    const part = data(await call("browser_snapshot", { selector: "#form" })) as {
      nodes: { name: string }[];
    };
    expect(part.nodes.map((n) => n.name)).toEqual(["Save"]);
    expect(failure(await call("browser_snapshot", { selector: "#nope" }))).toBe(
      "No element matches selector: #nope",
    );
    page.on("Accessibility.getPartialAXTree", () => ({ nodes: [] }));
    expect(failure(await call("browser_snapshot", { selector: "#form" }))).toMatch(
      /no accessibility node/,
    );
  });

  it("gives the raw tree when asked", async () => {
    const { page, call } = await opened();
    page.on("Accessibility.getFullAXTree", () => ({ nodes: tree }));
    expect(data(await call("browser_snapshot", { full: true }))).toHaveLength(5);
  });
});

describe("browser_console and browser_network", () => {
  it("give the last entries, oldest first, up to the limit", async () => {
    const s = await opened();
    const session = (s.service as unknown as { session: BrowserSession }).session;
    for (const text of ["one", "two", "three"])
      s.page.emit("Runtime.consoleAPICalled", {
        type: "log",
        args: [{ type: "string", value: text }],
      });
    expect(
      (data(await s.call("browser_console")) as { text: string }[]).map((e) => e.text),
    ).toEqual(["one", "two", "three"]);
    expect(
      (data(await s.call("browser_console", { limit: 2 })) as { text: string }[]).map(
        (e) => e.text,
      ),
    ).toEqual(["two", "three"]);
    expect(session.console).toHaveLength(3);
  });

  it("filter requests by what their address contains", async () => {
    const { page, call } = await opened();
    for (const [id, url] of [
      ["1", "http://localhost/app.js"],
      ["2", "http://localhost/api/users"],
      ["3", "http://localhost/api/orders"],
    ]) {
      page.emit("Network.requestWillBeSent", { requestId: id, request: { method: "GET", url } });
    }
    expect(
      (data(await call("browser_network", { filter: "/api/" })) as { url: string }[]).map(
        (e) => e.url,
      ),
    ).toEqual(["http://localhost/api/users", "http://localhost/api/orders"]);
    expect(data(await call("browser_network", { limit: 1 }))).toHaveLength(1);
  });
});

describe("browser_url and browser_close", () => {
  it("gives the page's address", async () => {
    const { page, call } = await opened();
    page.evaluate = (e) =>
      e === "window.location.href" ? "http://localhost:3000/settings" : undefined;
    expect(data(await call("browser_url"))).toBe("http://localhost:3000/settings");
  });

  it("closes the browser, and says whether there was one", async () => {
    const { page, call } = await opened();
    expect(data(await call("browser_close"))).toEqual({ closed: true });
    expect(page.closed).toBe(true);
    expect(data(await call("browser_close"))).toEqual({ closed: false });
    expect(failure(await call("browser_url"))).toMatch(/No page is open/);
  });

  it("lets go of the page when the user closes its tab, and says to open one again", async () => {
    const { page, call } = await opened();
    page.close();
    expect(failure(await call("browser_url"))).toMatch(/No page is open/);
  });
});

describe("calls from more than one agent", () => {
  it("run one after the other, so their mouse and key events never mix on the page", async () => {
    const { page, call } = await opened();
    page.delay = 5;
    page.evaluate = (e) =>
      e.includes("getBoundingClientRect") ? { x: 1, y: 1 } : { focused: true };
    await Promise.all([
      call("browser_click", { selector: "#a" }),
      call("browser_click", { selector: "#b" }),
    ]);
    const mouse = page.commands("Input.dispatchMouseEvent").map((c) => c.params?.type);
    // Two clicks, each whole, and not move, move, press, press ...
    expect(mouse).toEqual([
      "mouseMoved",
      "mousePressed",
      "mouseReleased",
      "mouseMoved",
      "mousePressed",
      "mouseReleased",
    ]);
  });

  it("keep going after one of them failed", async () => {
    const { call } = await opened();
    expect(failure(await call("browser_click", {}))).toBe("Missing selector.");
    expect(failure(await call("browser_press_key", { key: "Enter" }))).toBeNull();
  });
});
