<div align="center">

# PolycarbonChat

**A clean chat client for any Agent Client Protocol (ACP) coding agent, inside VS Code.**

[![CI](https://badgers.space/github/checks/Delnegend/polycarbonchat/main?corner_radius=0&label=build)](https://github.com/Delnegend/polycarbonchat/actions)
[![License](https://badgers.space/badge/license/MIT/007ec6?corner_radius=0)](LICENSE-MIT)

</div>

---

## Quick Start

Build the extension (you need Bun and [just](https://just.systems)), then install it:

```bash
bun install
just build
code --install-extension polycarbonchat.vsix
```

Open the PolycarbonChat icon in the activity bar. The look is quiet: neutral colours, hairline borders, and tool calls that stay out of your way. It adopts your VS Code theme.

## Highlights

- **Any ACP agent.** OpenCode, Claude Code, Codex, Antigravity and Oh My Pi are set up out of the box. Add your own in the `polycarbonchat.agents` setting.
- **A readable transcript.** Streaming Markdown with highlighted code, collapsible thinking, diffs with an Open diff button, command output with colours, and links to GitHub marked with the GitHub logo.
- **Diagrams, formulas and HTML.** Mermaid diagrams are drawn in your theme's colours, LaTeX maths is typeset, and the HTML an agent writes (tables, collapsible sections, keys) is shown with anything that could run removed.
- **A verbosity slider** with five levels, from every step down to just your prompt and the answer.
- **A status line on every message.** Hover one of your messages or the agent's replies to see which mode and model it used, and to copy it. The reply that finishes a task also says how long the task took. On your latest message, with an agent that can fork a chat (OpenCode and Oh My Pi can), there is also a button that starts a new chat as a copy of the conversation so far.
- **Bionic reading.** A slider in the `...` menu bolds the first part of every word in the agent's answers, as a handhold for the eyes. Code is left alone.
- **A browser for your agent.** Turn on `polycarbonchat.browser` and an agent can open a page in VS Code's integrated browser, read it, click, type, take screenshots and read its console and network, to check the app it just changed. It works over Remote SSH and in dev containers too, through the companion. Adapted from [Integrated Browser MCP](https://github.com/thimo/vscode-integrated-browser-mcp) by Thimo Jansen, and described in [docs/browser.md](docs/browser.md).
- **Subagents, visible.** When the agent hands a task to a helper, its steps show under the task and you can stop it on its own.
- **Permissions in one place.** When the agent asks, a prompt appears above the input.
- **A sound when you are needed.** A chime when the agent finishes, a ping when it needs your answer, a low tone on an error. Turns you stop yourself are silent. Set `polycarbonchat.sounds` to `unfocused` to hear them only while VS Code is in the background, or `off`. Over Remote SSH, in a dev container or in WSL they play on your own computer.
- **Context from your editor.** Type `@` to attach files, `/` for the agent's commands, paste images, or use Add Selection to Chat (`Ctrl+Alt+/`, `Cmd+Alt+/` on macOS) and the Explorer menu.
- **Model, mode and reasoning pickers** for whatever the agent exposes, with search, favourites, and each model's reasoning levels, plus a context meter.
- **Chat history** from the agent's own saved sessions, in the sidebar or an editor tab. For Oh My Pi, which saves a chat the moment it is opened, chats nobody wrote in are left out.

## Agents

Set `polycarbonchat.agents` in your settings. Only `id` and `command` are required:

```json
[
  { "id": "claude", "command": "npx", "args": ["-y", "@agentclientprotocol/claude-agent-acp"] },
  { "id": "my-agent", "name": "My agent", "icon": "https://example.com/logo.svg", "command": "my-agent", "args": ["--acp"], "env": { "KEY": "value" } }
]
```

- `id` is the agent's key. Your favourite models, last-used model and chats are filed under it, so keep it stable.
- `name` is what the chat shows. Leave it out and it is worked out from the id: `claude` becomes "Claude Code", `my-agent` becomes "My Agent".
- `icon` is the logo shown beside the chat title and in the new chat menu. Leave it out and it is picked from the id (or from the command) when that is a known agent. Otherwise use a built-in one (`claude`, `codex`, `opencode`, `omp`, `agy`, `copilot`, `goose`, `cursor`, `qwen`, `kimi`, `mistral`, `amp`, `droid`, `cline`, `kilo`, `junie`, `auggie`, `kiro`, `grok`, `devin`, `codebuddy`, `qoder`) or a link to an image (`https://` or `data:image/`). Set it to `null` for no icon, and the agent's name is shown instead.

The **+** button in the chat header starts a new chat, and with more than one agent it asks which one.

The built-in logos are drawn in each brand's own colours where it has any, and in one colour that follows your theme where it does not. They come from the [ACP agent registry](https://github.com/agentclientprotocol/registry) and [Lobe Icons](https://github.com/lobehub/lobe-icons) (MIT), and Oh My Pi's is the one from [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi) (MIT). All logos belong to their owners.

The command must be on the `PATH` VS Code sees. If an agent needs a login, PolycarbonChat shows the sign-in options the agent offers.

## Sounds

VS Code has no way for an extension to play a sound, so PolycarbonChat plays them itself. On your own machine it uses the player your system already has (`afplay` on macOS, PowerShell on Windows, and `paplay`, `pw-play`, `aplay`, `play`, `ffplay` or `canberra-gtk-play` on Linux).

Over Remote SSH, in a dev container or in WSL, PolycarbonChat runs on the other machine, out of reach of your speakers. It then tries two things in turn:

1. The **PolycarbonChat Companion** extension, which VS Code always runs on your own computer. Install it there (`just build` makes `polycarbonchat-companion.vsix`, and each release attaches it and publishes it to the Marketplace next to PolycarbonChat); run **PolycarbonChat Companion: Test the sounds** to check it.
2. Failing that, the PolycarbonChat chat view, which also runs on your computer. It can only play while it is open, so in a remote window PolycarbonChat keeps it alive in the background, which uses more memory. Changing `polycarbonchat.sounds` takes a window reload to apply there.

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

Built with Bun and Vite+ (`vp`), React with the React Compiler, Tailwind v4 and shadcn/ui.

```bash
bun install
just dev      # the chat UI in a browser, with a scripted fake agent
just check    # format, lint (type-aware), type check and tests, without changing any file
just test     # unit tests, watching for changes
just build    # builds everything and packages polycarbonchat.vsix and polycarbonchat-companion.vsix
```

Open `http://localhost:5173/` for one chat with everything in it: a long answer, every kind of markdown, every Mermaid diagram, and a live run at the end with helpers working and a permission question waiting (click + for the start screen). Any prompt plays the live run again. The options you can add to the address (theme, verbosity, bionic reading and more) are in [docs/development.md](docs/development.md). To press F5 in VS Code, run `just build` first.

The sounds in `media/sounds` are made by `bun scripts/make-sounds.ts`, so they can be changed in one place. `just build` also builds the PolycarbonChat Companion in `companion/` as `polycarbonchat-companion.vsix`. Performance is measured, not guessed: `bun scripts/bench-terminal.ts [MB]` (what is sent to the chat while a command prints a lot), `bun scripts/bench-batching.ts` (messages sent while an agent streams) and `bun scripts/bench-fuzzy.ts` (the `@` file search). The tests in `src/extension/terminals.test.ts`, `message-batcher.test.ts` and `workspace.test.ts` hold the same properties.

`POLYCARBONCHAT_E2E=1 vp test run src/extension` runs the session manager against a real agent (`POLYCARBONCHAT_E2E_COMMAND`, `POLYCARBONCHAT_E2E_ARGS`; defaults to `opencode acp`). It uses a live model.

## Releasing

CI runs `just check` and the shared repository scans on every pull request and push to `main`. Dependencies are upgraded daily behind a 7-day cooldown, and GitHub Actions weekly.

To release, open **Actions > Release / Build Artifacts > Run workflow**. Leave `ref` empty to ship: the next version comes from the Conventional Commits since the last tag, the workflow bumps `package.json`, tags, builds `polycarbonchat-<version>.vsix`, attaches it to a GitHub release and publishes it to the VS Code Marketplace. Tick `dry-run` to preview, give a commit SHA to test-build without publishing, or give a tag to rebuild it.

One-time setup on GitHub:

- Add a repository secret `VSCE_PAT`: a Marketplace token for the `delnegend` publisher.
- Create the first tag on the root commit: `git tag -a v0.0.0 "$(git rev-list --max-parents=0 HEAD)"`, then push it.
- Branch protection on `main`: no force-push, no deletion, linear history, and no required status checks, so the release can push its version commit.

## Layout

| Path              | What lives there                                                     |
| ----------------- | -------------------------------------------------------------------- |
| `src/extension`   | Runs in VS Code: starts agents, speaks ACP, files, terminals, views  |
| `src/extension/browser` | The MCP server that gives agents the browser tools, and sends their calls to the companion |
| `src/companion` | The PolycarbonChat Companion, which runs on your own computer: plays the sounds and drives VS Code's integrated browser |
| `src/extension/agent-manager` | Agents and chats behind one class (`index.ts`), split by job: connections, sessions, prompting, blank chats, permissions |
| `src/extension/harnesses` | Special treatment for one agent where ACP has no way to say it (Oh My Pi's history) |
| `src/shared`      | The message contract and the pure session logic used by both sides   |
| `src/webview`     | The React chat UI                                                    |
| `src/webview/dev` | The fake host used by `just dev`                                       |

## License

[MIT](LICENSE-MIT)
