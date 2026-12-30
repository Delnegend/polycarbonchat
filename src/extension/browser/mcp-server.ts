/** The browser tools, served to agents as an MCP server (see `../tool-server.ts`, and `bridge.ts` for who is told). */
import {
  BROWSER_SERVER_NAME,
  BROWSER_TOOLS,
  type BrowserCall,
  type BrowserResult,
} from "../../shared/browser";
import { ToolServer } from "../tool-server";

export { toMcpResult } from "../tool-server";

/** Carries a call to the browser and brings back the answer. */
export type BrowserRelay = (call: BrowserCall) => Promise<BrowserResult>;

const INSTRUCTIONS =
  "These tools drive the browser built into the user's VS Code, on their own computer. Open a page with browser_navigate (a local dev server works), read it with browser_snapshot, which is much smaller than the HTML, then act with browser_click, browser_type and browser_press_key. Use browser_screenshot to see it, and browser_console and browser_network to see what went wrong. There is one browser tab, shared by every chat. Close it with browser_close when you are done.";

export class McpBrowserServer extends ToolServer {
  constructor(relay: BrowserRelay, version?: string, log?: (line: string) => void) {
    super(
      {
        name: BROWSER_SERVER_NAME,
        instructions: INSTRUCTIONS,
        tools: () => BROWSER_TOOLS,
        call: (tool, args) => relay({ tool, args }),
      },
      version,
      log,
    );
  }
}
