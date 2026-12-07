/**
 * Carries out the browser tools on the user's own machine, in VS Code's integrated browser. It takes a call (a tool and
 * its arguments) and gives back a result, and knows nothing about MCP, agents or how the call got here.
 *
 * What each tool does, and the care taken in it (real mouse input, checking what covers a click, reducing the
 * accessibility tree), follows "Integrated Browser MCP" by Thimo Jansen (MIT licence,
 * https://github.com/thimo/vscode-integrated-browser-mcp, commit 264e01ce2dd7, file `src/http-server.ts`). The licence
 * text is in `THIRD-PARTY-NOTICES.md`.
 */
import type { BrowserCall, BrowserResult } from "../../shared/browser";
import { descendantsOf, projectAXNodes, type RawAXNode } from "./ax";
import { SUPPORTED_KEY_NAMES, keyDefinition, modifiersBitmask } from "./input";
import type { BrowserSession } from "./session";

export type BrowserDeps = {
  /** Opens the browser, with a page in it. */
  launch: () => Promise<BrowserSession>;
  /**
   * Turns an address into one this computer's browser can open. A server on `localhost` in a remote window needs its
   * port forwarded first, which VS Code does for addresses that go through here.
   */
  resolveUrl?: (url: string) => Promise<string>;
};

/** How long `browser_navigate` waits for the page to finish loading before it answers anyway. */
const LOAD_WAIT_MS = 8000;

const ok = (data: unknown, image?: string): BrowserResult => ({
  ok: true,
  data,
  ...(image ? { image } : {}),
});

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

const count = (value: unknown, fallback: number, max: number): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : fallback;
};

type Evaluated = { result?: { value?: unknown; description?: string }; exceptionDetails?: unknown };

export class BrowserService {
  private session: BrowserSession | null = null;
  private starting: Promise<BrowserSession> | null = null;
  /** Calls run one at a time, so two agents cannot mix their mouse and key events on the one page. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: BrowserDeps) {}

  call(call: BrowserCall): Promise<BrowserResult> {
    const run = this.queue.then(() => this.run(call));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async run({ tool, args }: BrowserCall): Promise<BrowserResult> {
    try {
      switch (tool) {
        case "browser_navigate":
          return await this.navigate(args);
        case "browser_snapshot":
          return await this.snapshot(args);
        case "browser_screenshot":
          return await this.screenshot(args);
        case "browser_click":
          return await this.click(args);
        case "browser_type":
          return await this.type(args);
        case "browser_press_key":
          return await this.pressKey(args);
        case "browser_scroll":
          return await this.scroll(args);
        case "browser_eval":
          return await this.evaluate(args);
        case "browser_console":
          return ok(this.page().console.slice(-count(args.limit, 50, 200)));
        case "browser_network":
          return ok(this.network(args));
        case "browser_url":
          return ok(await this.value(this.page(), "window.location.href"));
        case "browser_close":
          return this.closeBrowser();
        default:
          return { ok: false, error: `Unknown browser tool: ${tool}` };
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  // ---- the page ---------------------------------------------------------

  private live(): BrowserSession | null {
    return this.session && !this.session.closed ? this.session : null;
  }

  /** The open page, or an error that says what to do. */
  private page(): BrowserSession {
    const session = this.live();
    if (!session) throw new Error("No page is open. Call browser_navigate with an address first.");
    return session;
  }

  private async start(): Promise<BrowserSession> {
    const existing = this.live();
    if (existing) return existing;
    this.starting ??= this.deps
      .launch()
      .then((session) => {
        this.session = session;
        session.whenClosed(() => {
          if (this.session === session) this.session = null;
        });
        return session;
      })
      .finally(() => {
        this.starting = null;
      });
    return this.starting;
  }

  /** Runs JavaScript in the page, and gives back the answer or an error. */
  private async script(session: BrowserSession, expression: string): Promise<Evaluated> {
    return (await session.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as Evaluated;
  }

  /** The value a short script gives back. */
  private async value(session: BrowserSession, expression: string): Promise<unknown> {
    return (await this.script(session, expression)).result?.value;
  }

  // ---- tools ------------------------------------------------------------

  private async navigate(args: Record<string, unknown>): Promise<BrowserResult> {
    const url = text(args.url);
    if (!url) return { ok: false, error: "Missing url." };
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false, error: `Not an address: ${url}` };
    }
    // Only the web. A `file:` address would let an agent on another machine read this computer's files by opening
    // them here and looking, and a `javascript:` one would run code in whatever page is open.
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && url !== "about:blank") {
      return {
        ok: false,
        error: `Only http and https addresses can be opened (and about:blank), not ${parsed.protocol}`,
      };
    }
    const target = this.deps.resolveUrl ? await this.deps.resolveUrl(url) : url;
    const session = await this.start();
    // Start listening before the page can finish loading.
    const loaded = session.waitFor("Page.loadEventFired", LOAD_WAIT_MS);
    const navigated = (await session.send("Page.navigate", { url: target })) as {
      errorText?: string;
    };
    if (navigated.errorText) {
      return { ok: false, error: `The page could not be opened: ${navigated.errorText}` };
    }
    await loaded;
    return ok(await this.value(session, "({ url: location.href, title: document.title })"));
  }

  private async snapshot(args: Record<string, unknown>): Promise<BrowserResult> {
    const session = this.page();
    // A real app has a six-figure-character full tree, which is more than a model can take, so by default it is
    // reduced to what carries a name or can be acted on.
    const limit = count(args.limit, 1500, 5000);
    const selector = text(args.selector);
    let rootId: string | undefined;
    if (selector) {
      const doc = (await session.send("DOM.getDocument", { depth: -1 })) as {
        root: { nodeId: number };
      };
      const found = (await session.send("DOM.querySelector", {
        nodeId: doc.root.nodeId,
        selector,
      })) as { nodeId: number };
      if (!found?.nodeId) return { ok: false, error: `No element matches selector: ${selector}` };
      const partial = (await session.send("Accessibility.getPartialAXTree", {
        nodeId: found.nodeId,
        fetchRelatives: false,
      })) as { nodes: RawAXNode[] };
      rootId = partial.nodes?.[0]?.nodeId;
      // The element is on the page but hidden from assistive technology: say so, rather than answer with the whole
      // page, which was not asked for.
      if (!rootId) {
        return {
          ok: false,
          error: `Selector matched an element with no accessibility node: ${selector}`,
        };
      }
    }
    const tree = (await session.send("Accessibility.getFullAXTree")) as { nodes: RawAXNode[] };
    let nodes = tree.nodes ?? [];
    if (rootId) nodes = descendantsOf(nodes, rootId);
    if (args.full === true) return ok(nodes);
    const projected = projectAXNodes(nodes, {
      includeIgnored: args.includeIgnored === true,
      interactiveOnly: args.interactiveOnly === true,
    });
    const truncated = projected.length > limit;
    return ok({
      nodes: projected.slice(0, limit),
      totalMatched: projected.length,
      totalRaw: nodes.length,
      truncated,
      ...(truncated
        ? {
            note: `Showing ${limit} of ${projected.length} nodes. Narrow with selector, or raise limit. For specific values prefer browser_eval.`,
          }
        : {}),
    });
  }

  private async screenshot(args: Record<string, unknown>): Promise<BrowserResult> {
    const session = this.page();
    const waitMs = Math.min(10_000, Math.max(0, Number(args.waitMs) || 0));
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
    const fullPage = args.fullPage === true;
    const shot = (await session.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: fullPage,
    })) as { data: string };
    return ok({ fullPage, url: session.url }, shot.data);
  }

  /**
   * Where the middle of an element is, in the page's own coordinates (what mouse events and `elementFromPoint` use),
   * scrolling it into view only if it is not already. With `checkCovered` it also says whether another element is on
   * top of that point, in the same round trip.
   */
  private async pointOf(
    session: BrowserSession,
    selector: string,
    checkCovered: boolean,
  ): Promise<{ x: number; y: number; covered?: boolean } | { error: string }> {
    const result = await this.script(
      session,
      `(() => {
        const sel = ${JSON.stringify(selector)};
        const el = document.querySelector(sel);
        if (!el) return { error: 'Element not found: ' + sel };
        const fits = r => r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
        if (!fits(el.getBoundingClientRect())) el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) return { zeroSize: true, error: 'Element has no layout box (width or height 0), so it is not rendered: ' + sel };
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const out = { x, y };
        if (${checkCovered}) {
          const top = document.elementFromPoint(x, y);
          out.covered = top !== null && top !== el && !el.contains(top);
        }
        return out;
      })()`,
    );
    const found = result.result?.value as
      | { x?: number; y?: number; covered?: boolean; error?: string; zeroSize?: boolean }
      | undefined;
    if (!found) return { error: `Could not find ${selector} on the page.` };
    if (found.error) {
      return {
        error:
          found.error +
          (found.zeroSize ? " Pass script: true to click it with JavaScript instead." : ""),
      };
    }
    return {
      x: found.x!,
      y: found.y!,
      ...(found.covered !== undefined ? { covered: found.covered } : {}),
    };
  }

  /** Gives an element the keyboard focus, or says why it cannot. */
  private async focus(session: BrowserSession, selector: string): Promise<string | undefined> {
    const result = await this.script(
      session,
      `(() => {
        const sel = ${JSON.stringify(selector)};
        const el = document.querySelector(sel);
        if (!el) return { error: 'Element not found: ' + sel };
        el.focus();
        return { focused: true };
      })()`,
    );
    return (result.result?.value as { error?: string } | undefined)?.error;
  }

  private async click(args: Record<string, unknown>): Promise<BrowserResult> {
    const selector = text(args.selector);
    if (!selector) return { ok: false, error: "Missing selector." };
    const button = args.button ?? "left";
    if (button !== "left" && button !== "right") {
      return { ok: false, error: `Unsupported button: ${JSON.stringify(button)}` };
    }
    if (args.script === true && button !== "left") {
      return { ok: false, error: "script: true calls el.click(), which cannot right-click." };
    }
    const session = this.page();
    if (args.script === true) {
      const clicked = (await this.value(
        session,
        `(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return { error: 'Element not found: ' + ${JSON.stringify(selector)} };
          el.click();
          return { clicked: true };
        })()`,
      )) as { error?: string; clicked?: boolean };
      if (clicked?.error) return { ok: false, error: clicked.error };
      return ok({ ...clicked, method: "script" });
    }
    // Checked before the click: afterwards the page may have changed or be navigating, and looking then would turn a
    // click that worked into a failure.
    const point = await this.pointOf(session, selector, true);
    if ("error" in point) return { ok: false, error: point.error };
    const { x, y } = point;
    await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
    // `buttons` on the press: code that captures the pointer checks it, and it is 0 unless given. 1 is the left
    // button, 2 the right.
    await session.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button,
      buttons: button === "right" ? 2 : 1,
      clickCount: 1,
    });
    await session.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button,
      clickCount: 1,
    });
    return ok({ clicked: true, x, y, method: "input", covered: point.covered === true });
  }

  private async type(args: Record<string, unknown>): Promise<BrowserResult> {
    const selector = text(args.selector);
    if (!selector || typeof args.text !== "string") {
      return { ok: false, error: "Missing selector or text." };
    }
    const session = this.page();
    const failure = await this.focus(session, selector);
    if (failure) return { ok: false, error: failure };
    await session.send("Input.insertText", { text: args.text });
    if (args.submit === true) await this.key(session, "Enter", 0);
    return ok({ typed: args.text.length, submitted: args.submit === true });
  }

  /** Presses and releases one key. Control or Meta held means a shortcut, so no character is typed with it. */
  private async key(session: BrowserSession, name: string, modifiers: number, typesText = true) {
    const def = keyDefinition(name)!;
    const { text: character, unmodifiedText, ...base } = def;
    const withText = typesText && character !== undefined;
    await session.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      ...base,
      modifiers,
      ...(withText ? { text: character, unmodifiedText } : {}),
    });
    await session.send("Input.dispatchKeyEvent", { type: "keyUp", ...base, modifiers });
  }

  private async pressKey(args: Record<string, unknown>): Promise<BrowserResult> {
    const key = text(args.key);
    if (!key) return { ok: false, error: "Missing key." };
    // Checked before focusing: a bad key name must not leave the page with moved focus and then fail.
    if (!keyDefinition(key)) {
      return {
        ok: false,
        error: `Unknown key "${key}". Supported names: ${SUPPORTED_KEY_NAMES.join(", ")}. Any single printable character also works.`,
      };
    }
    const session = this.page();
    const selector = text(args.selector);
    if (selector) {
      const failure = await this.focus(session, selector);
      if (failure) return { ok: false, error: failure };
    }
    const held = Array.isArray(args.modifiers) ? args.modifiers.map(String) : [];
    await this.key(
      session,
      key,
      modifiersBitmask(held),
      !held.includes("Control") && !held.includes("Meta"),
    );
    // VS Code takes some keys for its own shortcuts after the page has seen them, so a page's default for them (such as
    // Escape closing a dialog) does not happen. Say so, or a caller will think the key never arrived.
    const forwarded =
      key === "Escape" ||
      /^F\d+$/.test(key) ||
      held.some((m) => m === "Control" || m === "Meta" || m === "Alt");
    return ok({
      pressed: key,
      modifiers: held,
      ...(forwarded
        ? {
            note: "VS Code passes this key on to its own shortcuts after the page's listeners have run, so the browser's own default for it (closing a popover or dialog on Escape) does not happen. Close a popover with browser_eval and hidePopover(), or a dialog with requestClose().",
          }
        : {}),
    });
  }

  private async scroll(args: Record<string, unknown>): Promise<BrowserResult> {
    const dx = Number(args.deltaX) || 0;
    const dy = Number(args.deltaY) || 0;
    const session = this.page();
    const selector = text(args.selector);
    if (selector) {
      const found = await this.value(
        session,
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.scrollBy(${dx}, ${dy}); return true; })()`,
      );
      if (found !== true) return { ok: false, error: `Element not found: ${selector}` };
    } else {
      await this.value(session, `window.scrollBy(${dx}, ${dy})`);
    }
    return ok({ scrolled: true });
  }

  private async evaluate(args: Record<string, unknown>): Promise<BrowserResult> {
    const expression = text(args.expression);
    if (!expression) return { ok: false, error: "Missing expression." };
    const result = await this.script(this.page(), expression);
    if (result.exceptionDetails) {
      return { ok: false, error: result.result?.description ?? "The script threw an error." };
    }
    return ok(result.result?.value ?? null);
  }

  private network(args: Record<string, unknown>) {
    const filter = text(args.filter);
    const all = this.page().network;
    return (filter ? all.filter((entry) => entry.url.includes(filter)) : all).slice(
      -count(args.limit, 50, 200),
    );
  }

  private closeBrowser(): BrowserResult {
    const session = this.live();
    session?.close();
    return ok({ closed: session !== null });
  }
}
