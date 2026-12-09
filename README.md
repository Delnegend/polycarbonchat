<div align="center">

# PolycarbonChat

**A clean chat client for any Agent Client Protocol (ACP) coding agent, inside VS Code.**

[![CI](https://badgers.space/github/checks/Delnegend/polycarbonchat/main?corner_radius=0&label=build)](https://github.com/Delnegend/polycarbonchat/actions)
[![License](https://badgers.space/badge/license/MIT/007ec6?corner_radius=0)](LICENSE-MIT)

</div>

---

## Quick Start

Install it from the VS Code Marketplace (search for **PolycarbonChat**), or from a downloaded `polycarbonchat.vsix` with `code --install-extension polycarbonchat.vsix`.

Open the PolycarbonChat icon in the activity bar, pick an agent, and chat. The look is quiet: neutral colours, hairline borders, and tool calls that stay out of your way. It adopts your VS Code theme.

## What you get

**One chat for every agent.** Claude Code, OpenCode, Codex and the rest look and work the same: the same transcript, the same shortcuts, the same pickers. Switch agents without relearning anything, and each chat is filed under its agent.

**See the work, and stop part of it.** When an agent reports its helpers, each helper's own steps show up, and you can stop one helper while the rest carry on. The plan stays above the chat box, with a live word for what the agent is doing and how long it has been at it.

**Answer once, in the right place.** Permission requests queue up with a count. When an agent asks a structured question (choices, yes or no, a text, a number), you get a card that asks one thing at a time and checks your answer before it is sent. A chime and a desktop notification tell you when you are needed, over Remote SSH too.

**Pick up where you left off.** Earlier chats are listed per agent, and you can rename a chat or pin it to the top. Unsent text is kept for each chat, even across a reload. Fork a chat from its latest message (agents that support it), or take a message back to say it differently (Claude Code and OpenCode; see Editing a message). Open an earlier Claude Code chat and its own recap of where it stood is shown at the end. Every reply shows how long the task took and has a copy button.

**Set the amount of detail.** Five verbosity levels, from every step to just your prompt and the answer. Model and reasoning pickers with starred favourites, and a context meter. Optional bionic reading for long answers.

**Keep typing while the agent works.** Press Enter and your message waits, then goes by itself when the agent has finished. Up and Down bring back what you sent before. A chat that is waiting for you is marked in the history list, and a task that edited files ends with a list of them, each opening its diff.

**Find your way around a long chat.** Ctrl+F (Cmd+F) searches the whole chat, including steps that are folded away, and opens the step it finds. Alt+Up and Alt+Down jump between your own messages. Commands, their output and code each have a copy button, and **Copy chat as Markdown** in the `...` menu keeps the whole chat.

**Point at things.** `@` attaches files (open tabs first), `/` runs the agent's commands, and "Add selection" sends the code you have selected. Turn on the browser tool and the agent can check its own work in VS Code's integrated browser.

## Highlights

- **Any ACP agent.** Nothing to configure: it finds the agents installed on your computer and adds the ones you tick. Add any other in the `polycarbonchat.agents` setting.
- **A readable transcript.** Streaming Markdown with highlighted code, diffs with an Open diff button, safe HTML, LaTeX maths, Mermaid diagrams, and links to GitHub marked with the GitHub logo.
- **A verbosity slider** with five levels, from every step down to just your prompt and the answer.
- **Bionic reading.** A slider in the `...` menu bolds the first part of every word in the agent's answers.
- **A browser for your agent.** Turn on `polycarbonchat.browser` and an agent can open, read, click and screenshot in VS Code's integrated browser, to check the app it just changed. Works over Remote SSH too; see [docs/browser.md](docs/browser.md).
- **A sound and a notification when you are needed.** A chime when the agent finishes, a ping when it needs your answer, a low tone on an error, and a desktop notification saying what happened. Both work over Remote SSH too (see Sounds and notifications).

## Agents

PolycarbonChat starts with no agents. Tick the ones you want and press **Add all** (or **Add selected**). Pick an agent from the **+** menu and sign in if it asks. To add an ACP agent it does not know, set `polycarbonchat.agents` in your settings:

It looks in the folders of the `PATH` VS Code sees, then in the usual install folders (`~/.local/bin`, `~/.bun/bin`, `~/.cargo/bin`, Homebrew and a few more), and offers any of about 35 known agents that is installed and not set up yet. An agent found only in an install folder is saved with its full path, shown when you hover it. **Add all** saves them to `polycarbonchat.agents`, and **No thanks** stops offering them. **PolycarbonChat: Find Agents on This Computer** in the Command Palette shows the list again, including the ones you said no thanks to. Over Remote SSH or in a dev container it looks on that machine, because that is where the agent would run. Claude Code and Codex talk ACP through a small adapter package, so they are offered when `claude` or `codex` is installed, and run with `bunx` if you have it, otherwise `npx`.

```json
[
  { "id": "my-agent", "name": "My agent", "command": "my-agent", "args": ["--acp"] }
]
```

`id` files your models and chats under the agent (keep it stable), `name` is what the chat shows, and `icon` is a logo: leave it out and one is picked from a known agent, or set it to an image address. The command must be on the `PATH` VS Code sees.

## Questions from agents

When an agent needs an answer it asks in a card above the chat box. Two kinds:

- **Permission** ("may I run this?"): buttons for the choices the agent offers.
- **A form**: the agent describes what it needs (pick one, pick several, yes or no, a text, a number, with limits such as a length or a range) and the card asks it one question at a time, with Previous, Next, Skip for optional ones and Send at the end. Answers are checked before they are sent, and the agent only receives answers of the type it asked for. **Decline** refuses the question. An agent can also ask you to open a web page (to sign in, say): the card shows where it leads, and the page opens only when you press the button.

A question the card cannot show (a required field of a kind it does not know) is skipped, and a toast says so. A chime and a notification announce a waiting question, like a permission request.

## Sounds and notifications

When the agent finishes, needs your answer or hits an error, PolycarbonChat plays a sound and can show a desktop notification that names the chat and says what happened (for example **Needs your answer: Fix the login**, with the command underneath). Set `polycarbonchat.sounds` (default `always`) and `polycarbonchat.notifications` (default `unfocused`) to `always`, `unfocused` (only while another window is in front) or `off`. Turns you stop yourself are silent.

The **Sound** and **Desktop notification** checkboxes in the `...` menu of the chat header switch each on and off without opening settings (on again picks `always` for sounds and `unfocused` for notifications).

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

For Claude Code the chat also asks for its list of changed files after each task, so the "files changed" card includes edits made by the agent's helpers, which have no diff to open. Both extras work because the chat tells the Claude Code adapter (`@agentclientprotocol/claude-agent-acp`) that it understands them; other agents are not told.

## Claude Code recaps

Claude Code writes a short recap of where a chat stands (goal, state, next step) into the chat's own file when you come back to it. The protocol has no way to carry it, so PolycarbonChat reads it from that file (`~/.claude/projects/...`, or the folder in `CLAUDE_CONFIG_DIR`) and shows the latest one as a **Recap** card at the end of the chat, when you open the chat and when a task ends. It is shown at every level of detail.

Limits: only Claude Code writes them, and in practice only in the terminal, so a chat started here does not get one; the file must be on the same machine as the agent (as it is over Remote SSH, where both are on the remote one); and it reads Claude Code's file layout, which is not a public format. If Claude Code changes it, recaps stop showing and the PolycarbonChat log says why.

## Verbosity

How much of the agent's work you see. Drag the Verbosity slider in the `...` menu of the chat header, from less to more, or set `polycarbonchat.verbosity`:

| Level        | What shows                                                                           |
| ------------ | ------------------------------------------------------------------------------------ |
| `messages`   | Your prompt and the final answer, plus one live status line ("Running git log")      |
| `quiet`      | Only edits, folded into a group. Everything else is hidden                           |
| `compact`    | All activity folds into one collapsed group between messages                         |
| `detailed`   | Commands and edits on their own lines. Reads, searches and thinking fold into groups |
| `everything` | Every step on its own line, with command output, edits and thinking open             |

Errors, warnings, interruptions and permission prompts always show, whatever the level.

## Bionic reading

Bold the first part of every word in the agent's answers, so the eye has something to hold on to. The **Bionic reading** sliders are in the `...` menu of the chat header. The first one is how much of each word is bold: the left end is off, and each step to the right makes more of every word bold (`10%` to `90%`). The other two set the font weight of the text (light, so the bold part stands out) and of the bold part. A sample line under the first slider shows the effect, and the chat changes as you drag.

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
