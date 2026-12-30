# Browser tools

PolycarbonChat can give an agent tools to use VS Code's integrated browser: open a page (a local dev server works), read it, click, type, take screenshots and read its console and network. An agent that has just changed a web app can then open it, look, and see whether it worked.

## Turning them on

1. Install the **PolycarbonChat Companion** extension in VS Code **on your own computer**. It is the part that drives the browser, and it always runs on your own computer, even when the window is connected to Remote SSH, a dev container or WSL.
2. Open **Settings → Chat** from the chat header's gear and turn on **Browser MCP**. This changes the `polycarbonchat.browser` setting.
3. Open a new chat. Turning on the tools does not add them to chats that are already open. Turning them off blocks new tool calls, even from open chats.

They only work with an agent that accepts a web MCP server. Claude Code, OpenCode and Oh My Pi do (checked), and so does the Codex adapter; for another agent, look for `mcpCapabilities` with `http: true` in what it says when it starts.

## What the agent gets

| Tool                 | What it does                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `browser_navigate`   | Opens an `http` or `https` address, starting the browser if it is not open, and waits for the page to load            |
| `browser_snapshot`   | Reads the page as its accessibility tree (roles, names, values): small, and it says what can be clicked               |
| `browser_screenshot` | A picture of the page, or of the whole scrollable page                                                                |
| `browser_click`      | A real mouse click (move, press, release), after scrolling the element into view, saying if something else covered it |
| `browser_type`       | Types into a field, and presses Enter afterwards if asked                                                             |
| `browser_press_key`  | Presses a key, with modifiers                                                                                         |
| `browser_scroll`     | Scrolls the page or one element                                                                                       |
| `browser_eval`       | Runs JavaScript in the page and gives back the result                                                                 |
| `browser_console`    | What the page has logged, including uncaught errors                                                                   |
| `browser_network`    | The requests the page has made, and their status                                                                      |
| `browser_url`        | The address the page is on                                                                                            |
| `browser_close`      | Closes the tab                                                                                                        |

## How a call gets to the browser

```text
agent (where the project is: this computer, a server, a container)
  -> an MCP server on that machine's own loopback address, started by PolycarbonChat
  -> PolycarbonChat (same machine)
  -> a VS Code command, which VS Code sends to whichever computer has it
  -> the PolycarbonChat Companion (your own computer)
  -> VS Code's integrated browser
```

PolycarbonChat tells the agent the server's address when a chat opens (that is what the `mcpServers` of ACP, the protocol PolycarbonChat speaks to agents, is for). The companion is needed because the integrated browser is part of your own VS Code, out of reach of a window that is running on another machine.

## Things to know

- **They are off by default.** An agent with a browser can read any page you are logged in to in it, so you decide.
- **The server is private.** It listens on the loopback address only, under a secret address that changes every time VS Code starts, and it refuses requests that come from a web page or name another host. Turning the setting off makes it refuse every call, also for chats that already have the address.
- **Web addresses only.** An agent can open `http` and `https` addresses and nothing else. `file:` is refused, because an agent in a dev container could otherwise read your own computer's files by opening them in your browser and looking.
- **One tab, shared by every chat.** If two agents work at once, their calls are done one after the other, so their clicks and keys never mix, but they share the page.
- **Pages you opened yourself are never touched.** The tools only drive the tab they opened. Closing that tab ends the session.
- **A local server in a remote window.** A page at `localhost` is opened through VS Code's own port forwarding, so it can reach a server in the remote window. This has not been tried over a real Remote SSH connection or in a dev container yet.
- **What it cannot do.** No dragging, no downloads, no device emulation, and no events from workers and frames inside a page, which would need a newer VS Code connection that extensions can only use when started with a special flag.
- **It needs a recent VS Code** (1.112 or newer), since it uses the browser debugging built into it.

## If a tool says it cannot work

| What the agent is told                                         | What to do                                                                                     |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| "Browser tools need the PolycarbonChat Companion extension..." | Install the companion in VS Code on your own computer, then open a new chat                    |
| "The browser tools are turned off."                            | Turn on `polycarbonchat.browser`                                                               |
| "The integrated browser did not start within 15 seconds."      | VS Code's browser may be disabled or too old; try opening it yourself from the Command Palette |
| "No page is open."                                             | The agent has to call `browser_navigate` first                                                 |

The companion writes what it is doing to the **PolycarbonChat Companion** output channel.

## Credits

The browser tools are adapted from [Integrated Browser MCP](https://github.com/thimo/vscode-integrated-browser-mcp) by Thimo Jansen (MIT licence). See `THIRD-PARTY-NOTICES.md` for what was taken and the licence.
