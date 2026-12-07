/**
 * The browser tools PolycarbonChat can give an agent: what they are called, what they do and what they take. The
 * extension serves them to the agent as an MCP server (`extension/browser`), and the companion, which runs on the
 * user's own machine next to VS Code's integrated browser, carries them out (`companion/browser`). Both sides read this
 * list, so they cannot disagree about a tool.
 *
 * The tools and how they work are adapted from the MIT-licensed "Integrated Browser MCP" by Thimo Jansen (see
 * `THIRD-PARTY-NOTICES.md`).
 */

/** The command PolycarbonChat runs to reach the companion. VS Code sends a command to whichever machine has it. */
export const BROWSER_COMMAND = "polycarbonchatCompanion.browser";

/** What the agent sees the browser server called. */
export const BROWSER_SERVER_NAME = "polycarbonchat-browser";

/** One call to the browser: a tool and its arguments, as the agent sent them. */
export type BrowserCall = { tool: string; args: Record<string, unknown> };

/**
 * What the companion answers. `data` is a result the agent reads as JSON; an `image` is a PNG (as base64) the agent
 * is shown as a picture, with `data` as its caption.
 */
export type BrowserResult =
  | { ok: true; data: unknown; image?: string }
  | { ok: false; error: string };

type Schema = {
  type: "object";
  properties: Record<string, object>;
  required?: string[];
  additionalProperties: false;
};

export type BrowserTool = { name: string; description: string; inputSchema: Schema };

const selector = {
  type: "string",
  description: "A CSS selector, such as `#save` or `button[type=submit]`.",
};

export const BROWSER_TOOLS: readonly BrowserTool[] = [
  {
    name: "browser_navigate",
    description:
      "Open a web address in the VS Code integrated browser, starting the browser first if it is not open. Waits for the page to load (up to 8 seconds) and gives back its address and title. Works with a local dev server (`http://localhost:3000`) as well as the web.",
    inputSchema: {
      type: "object",
      properties: { url: { type: "string", description: "The address to open." } },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_snapshot",
    description:
      "Read the page as its accessibility tree: the roles, names and values of what is on it, which is much smaller than the HTML and tells you what can be clicked or typed into. The best first look at a page. Narrow it with `selector`, or `interactiveOnly` for just the things you can act on.",
    inputSchema: {
      type: "object",
      properties: {
        selector: { ...selector, description: "Only this part of the page." },
        interactiveOnly: {
          type: "boolean",
          description: "Only buttons, links, inputs and other things you can act on.",
        },
        includeIgnored: {
          type: "boolean",
          description: "Include nodes hidden from assistive technology.",
        },
        limit: {
          type: "integer",
          description: "The most nodes to give back (default 1500, at most 5000).",
        },
        full: {
          type: "boolean",
          description: "The raw, unreduced tree. Very large on a real page.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_screenshot",
    description:
      "Take a picture of the page as it is shown. `fullPage` captures the whole scrollable page and not just what fits on screen; `waitMs` waits first, for a CSS transition that is still running.",
    inputSchema: {
      type: "object",
      properties: {
        fullPage: {
          type: "boolean",
          description: "The whole scrollable page, not only the visible part.",
        },
        waitMs: {
          type: "integer",
          description: "Wait this many milliseconds first (at most 10000).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_click",
    description:
      "Click an element, with real mouse input (move, press, release), so hover, focus and pointer-capture behave as for a person. Scrolls it into view first. Says when another element was covering it. `script: true` clicks by calling `el.click()` instead, for an element with no size on screen.",
    inputSchema: {
      type: "object",
      properties: {
        selector,
        button: {
          type: "string",
          enum: ["left", "right"],
          description: "Default left. Right opens a context menu.",
        },
        script: {
          type: "boolean",
          description: "Click by calling `el.click()`. Cannot right-click.",
        },
      },
      required: ["selector"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_type",
    description:
      "Focus an input and type text into it. `submit: true` presses Enter afterwards, to fill and send a form in one call.",
    inputSchema: {
      type: "object",
      properties: {
        selector,
        text: { type: "string", description: "What to type." },
        submit: { type: "boolean", description: "Press Enter afterwards." },
      },
      required: ["selector", "text"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_press_key",
    description:
      "Press a key with real keyboard input: Enter, Escape, Tab, the arrow keys, Home, End, Page Up and Down, F1 to F12, or any one character. `modifiers` holds Alt, Control, Meta or Shift. `selector` focuses an element first. VS Code takes some keys for itself (Escape, the F keys and most Control, Alt or Meta chords) after the page has seen them.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "A key name such as `Enter`, or one character." },
        selector: { ...selector, description: "Focus this element first." },
        modifiers: {
          type: "array",
          items: { type: "string", enum: ["Alt", "Control", "Meta", "Shift"] },
          description: "Keys held while this one is pressed.",
        },
      },
      required: ["key"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_scroll",
    description:
      "Scroll the page, or one element on it, by a number of pixels. Down and right are positive.",
    inputSchema: {
      type: "object",
      properties: {
        deltaX: { type: "number", description: "Pixels to the right." },
        deltaY: { type: "number", description: "Pixels down." },
        selector: { ...selector, description: "Scroll this element instead of the page." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_eval",
    description:
      "Run JavaScript in the page and give back what it returns (a value that can be turned into JSON; a promise is waited for). It runs with the page's own permissions, so do not pass it anything you did not write.",
    inputSchema: {
      type: "object",
      properties: { expression: { type: "string", description: "The JavaScript to run." } },
      required: ["expression"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_console",
    description:
      "Read what the page has written to its console since it opened (the last 200 entries), including uncaught errors, which come with `type: exception`.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "The most entries to give back (default 50)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_network",
    description:
      "Read the requests the page has made and their status codes (the last 200). `filter` keeps only those whose address contains the text.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "The most requests to give back (default 50)." },
        filter: { type: "string", description: "Only addresses containing this text." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_url",
    description: "Give the address the page is on right now.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "browser_close",
    description:
      "Close the browser tab this opened. The next `browser_navigate` opens a fresh one. Use it when you are done, so a tab is not left behind.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

/** Whether something that arrived over the command is a call to the browser. */
export function isBrowserCall(value: unknown): value is BrowserCall {
  if (typeof value !== "object" || value === null) return false;
  const call = value as { tool?: unknown; args?: unknown };
  return (
    typeof call.tool === "string" &&
    typeof call.args === "object" &&
    call.args !== null &&
    !Array.isArray(call.args)
  );
}

export function isBrowserTool(name: unknown): name is string {
  return typeof name === "string" && BROWSER_TOOLS.some((t) => t.name === name);
}
