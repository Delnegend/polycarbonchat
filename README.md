<div align="center">

# PolycarbonChat

**A clean chat client for any Agent Client Protocol (ACP) coding agent, inside VS Code.**

[![CI](https://badgers.space/github/checks/Delnegend/polycarbonchat/main?corner_radius=0&label=build)](https://github.com/Delnegend/polycarbonchat/actions)
[![License](https://badgers.space/badge/license/MIT/007ec6?corner_radius=0)](LICENSE-MIT)

</div>

---

## Quick Start

Install it from the VS Code Marketplace (search for **PolycarbonChat**), or from a downloaded `polycarbonchat.vsix` with `code --install-extension polycarbonchat.vsix`.

Open PolycarbonChat in the activity bar, pick an agent, and chat.

## Highlights

- **Any ACP agent.** Auto-detect installed agents and use the same VS Code chat UI for all of them.
- **Readable chats.** Streaming Markdown, highlighted code, diffs, LaTeX, Mermaid, search, Markdown export, and optional bionic reading.
- **Live progress.** Plans, timers, five detail levels, changed-file diffs, and individual helper stops where supported.
- **Prompts and alerts.** Queued permissions, validated forms, and sounds and desktop notifications, including over Remote SSH.
- **Chat history.** Pin or rename chats, keep drafts, and fork or edit messages where supported.
- **Agent controls.** Favourite models and reasoning options, a context meter, and optional [browser tools](docs/browser.md).
- **Second opinions.** Optionally let one agent [ask another](docs/ask-agents.md) for a review.

## Agents

Open the gear in the chat header and choose **Agents**. Add an installed agent or use **Add custom** to enter an ACP command and its arguments. Drag the handles to reorder agents. The first agent with a valid configuration is the default. You can still pick another agent for a chat from the **+** menu.

**Scan again** searches `PATH` and common install folders on the machine running the extension, including in dev containers and over Remote SSH. It includes agents dismissed from start-page suggestions. For [CoDev Code](https://netmind.viettel.vn/codev/en/docs/code/acp), install `codev` on that machine; PolycarbonChat starts it with `codev acp`.

For Claude Code and Codex, install the native `claude` or `codex` executable on that machine. Use `{"id":"claude"}` or `{"id":"codex"}` without `command`. Their bundled adapters use VS Code's Node.js 22+ runtime, so no separate Node.js or Bun installation is needed. For a custom executable path, set `CLAUDE_CODE_EXECUTABLE` or `CODEX_PATH` in the entry's `env`.

Edits and list order are saved to `polycarbonchat.agents`, in your VS Code user settings or an existing workspace override. Keep an agent's ID stable so your chats and model choices stay linked to it. To apply a launch change to a running agent, choose **… → Restart agent** in a chat with that agent.

## Questions from agents

When an agent needs an answer it asks in a card above the chat box. Two kinds:

- **Permission** ("may I run this?"): buttons for the choices the agent offers.
- **A form**: the agent describes what it needs (pick one, pick several, yes or no, a text, a number, with limits such as a length or a range) and the card asks it one question at a time, with Previous, Next, Skip for optional ones and Send at the end. Answers are checked before they are sent, and the agent only receives answers of the type it asked for. **Decline** refuses the question. An agent can also ask you to open a web page (to sign in, say): the card shows where it leads, and the page opens only when you press the button.

A question the card cannot show (a required field of a kind it does not know) is skipped, and a toast says so. A chime and a notification announce a waiting question, like a permission request.

## Sounds and notifications

When the agent finishes, needs your answer or hits an error, PolycarbonChat plays a sound and can show a desktop notification that names the chat and says what happened (for example **Needs your answer: Fix the login**, with the command underneath). Set `polycarbonchat.sounds` (default `always`) and `polycarbonchat.notifications` (default `unfocused`) to `always`, `unfocused` (only while another window is in front) or `off`. Turns you stop yourself are silent.

Open **Settings → Chat** from the header gear to switch **Sound** or **Desktop notifications** on and off. Switching back on picks `always` for sounds or `unfocused` for notifications.

Both come from programs your system already has (`afplay`/`osascript` on macOS, PowerShell on Windows, `paplay` and friends, `notify-send` or `kdialog` on Linux), so nothing to install on your own machine. Your system's Do Not Disturb silences notifications, and clicking one does not switch to VS Code.

Over Remote SSH, in a dev container or in WSL, PolycarbonChat runs on the other machine, out of reach of your speakers and desktop. There it asks the **PolycarbonChat Companion** extension, which VS Code always runs on your own computer: install it there and sounds and notifications work as usual (`just build` makes `polycarbonchat-companion.vsix`; **PolycarbonChat Companion: Test the sounds** / **Test the desktop notification** check them). Without the companion, sounds fall back to the chat view (kept alive in the background, using more memory), but there is no fallback for notifications.

## Keyboard

| Keys                  | What they do                                                                      |
| --------------------- | --------------------------------------------------------------------------------- |
| Enter                 | Send. While the agent works, the message waits and is sent when it has finished  |
| Shift+Enter           | A new line                                                                        |
| Up, Down              | Bring back the prompts you sent before (in an empty box; Down returns to your text) |
| Tab                   | Take the agent's guess at your next prompt, when it offers one                    |
| Esc                   | Stop the agent while it works                                                     |
| Ctrl+F (Cmd+F)        | Search the chat. Enter and Shift+Enter go to the next and previous match          |
| Alt+Up, Alt+Down      | Jump to your previous or next message                                             |
| Y, A, N               | Answer a permission question: allow once, allow always, reject (not while typing) |

A message that waits is kept only until the window is reloaded. If the agent is stopped or fails, waiting messages are not sent by themselves: each has a **Send now** button. Putting a message back in the box does not undo anything the agent already did: it is sent as a new message.

## Editing a message

The pencil under a message of yours takes it back, puts it in the chat box to change, and sends nothing until you do. How it is taken back depends on the agent:

| Agent       | What happens                                                                                                                              | Limits                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Claude Code | The message and everything after it are taken out of the same chat, and Claude Code forgets them too. It asks you first                   | Not while the agent works, not for the first message of a chat, and not for messages from before the chat's context was compacted. Files already changed stay as they are |
| OpenCode    | A new chat opens as it was before the message, with the message in its box. The chat you edited stays as it was                           | Needs the `opencode` command to be the one that runs the agent                                 |
| Others      | No pencil: these agents have no way to go back                                                                                            |                                                                                                |

It never replaces text you are in the middle of writing, or files you attached: it asks you to send or clear them first.

For Claude Code the chat also asks for its list of changed files after each task, so the "files changed" card includes edits made by the agent's helpers, which have no diff to open. It also asks what Claude Code has left running in the background: each such command is listed above the chat box with a button to stop it, and when Claude Code wakes up on its own, say because one finished, the chat shows it working again. Codex's background commands are listed the same way. OpenCode's are listed too, and the chat shows when it wakes up on its own, but OpenCode offers no way to stop either from here. These extras work because the chat tells the Claude Code and Codex adapters that it understands them; other agents are not told.

## Claude Code recaps

Claude Code writes a short recap of where a chat stands (goal, state, next step) into the chat's own file when you come back to it. The protocol has no way to carry it, so PolycarbonChat reads it from that file (`~/.claude/projects/...`, or the folder in `CLAUDE_CONFIG_DIR`) and shows the latest one as a **Recap** card at the end of the chat, when you open the chat and when a task ends. It is shown at every level of detail.

Limits: only Claude Code writes them, and in practice only in the terminal, so a chat started here does not get one; the file must be on the same machine as the agent (as it is over Remote SSH, where both are on the remote one); and it reads Claude Code's file layout, which is not a public format. If Claude Code changes it, recaps stop showing and the PolycarbonChat log says why.

## Verbosity

Set how much of the agent's work you see with the **Verbosity** slider in **Settings → Chat**, or set `polycarbonchat.verbosity`:

| Level        | What shows                                                                           |
| ------------ | ------------------------------------------------------------------------------------ |
| `messages`   | Your prompt and the final answer, plus one live status line ("Running git log")      |
| `quiet`      | Only edits, folded into a group. Everything else is hidden                           |
| `compact`    | All activity folds into one collapsed group between messages                         |
| `detailed`   | Commands and edits on their own lines. Reads, searches and thinking fold into groups |
| `everything` | Every step on its own line, with command output, edits and thinking open             |

Errors, warnings, interruptions and permission prompts always show, whatever the level.

## MCP servers

Give agents extra tools. Open **Settings → MCP** to add a server, edit it, or switch it off without deleting it. A server is a program on this computer (such as `npx`) or a web address (HTTP or SSE). The list is saved in `polycarbonchat.mcpServers`, which you can also edit by hand:

```json
"polycarbonchat.mcpServers": [
  { "name": "github", "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"], "env": { "GITHUB_TOKEN": "..." } },
  { "name": "docs", "url": "https://docs.example.com/mcp", "headers": { "Authorization": "Bearer ..." } }
]
```

Servers apply to chats you open after changing them. A web server is only given to agents that say they accept that kind. ACP has no way to read or change the servers an agent already has, so servers set in an agent's own config files are not shown here. In a workspace you have not trusted, servers saved in the workspace are ignored.

## Bionic reading

Bold the first part of every word in the agent's answers. In **Settings → Chat**, the first **Bionic reading** slider sets how much of each word is bold: the far left is off, then `10%` to `90%`. The other two set the font weights of the regular and bold text. The sample and the chat update as you drag.

It is saved in settings, which you can also edit by hand:

| Setting                                 | What it does                                                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `polycarbonchat.bionicReading`          | `true` turns it on. Default `false`                                                                                          |
| `polycarbonchat.bionicReadingStem`      | The share of each word that is bold, `0.1` to `0.9`. Default `0.5`, the first half. Words of 3 letters or fewer are all bold |
| `polycarbonchat.bionicReadingTextWeight` | The font weight of the text, `100` (thinnest) to `900`. Default `200`                                                        |
| `polycarbonchat.bionicReadingBoldWeight` | The font weight of the bold part, `100` to `900`. Default `500`                                                              |

Letters of every language count as words (accents included), and a contraction like "don't" is one word. Code, formulas and diagrams are never touched, and copying text gives the words as written.

## Development

Building PolycarbonChat from source (you need [Bun](https://bun.sh) and [just](https://just.systems)):

```bash
bun install
just dev      # the chat UI in a browser, with a scripted fake agent
just check    # format, lint (type-aware), type check and tests, without changing any file
just test     # unit tests, watching for changes
just build    # builds everything and packages polycarbonchat.vsix and polycarbonchat-companion.vsix
```

More on all of the above, on releasing, and on the one-time GitHub setup the release needs: [docs/development.md](docs/development.md).

## License

[MIT](LICENSE-MIT)
