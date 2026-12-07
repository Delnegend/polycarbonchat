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
- **A readable transcript.** Streaming Markdown with highlighted code, diffs with an Open diff button, safe HTML, LaTeX maths, Mermaid diagrams, and links to GitHub marked with the GitHub logo.
- **A verbosity slider** with five levels, from every step down to just your prompt and the answer.
- **Bionic reading.** A slider in the `...` menu bolds the first part of every word in the agent's answers.
- **A browser for your agent.** Turn on `polycarbonchat.browser` and an agent can open, read, click and screenshot in VS Code's integrated browser, to check the app it just changed. Works over Remote SSH too; see [docs/browser.md](docs/browser.md).
- **A sound when you are needed.** A chime when the agent finishes, a ping when it needs your answer, a low tone on an error. Works over Remote SSH too (see Sounds).
- **Desktop notifications too.** The same moments pop up a notification that names the chat and says what happened: the start of the answer, the command it wants to run, or what went wrong. Shown while VS Code is in the background by default (see Desktop notifications).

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

## Desktop notifications

At the same moments as the sounds (the agent finished, needs your answer, hit an error) PolycarbonChat can show a desktop notification, for example **Needs your answer: Fix the login** with the command it wants to run underneath. Set `polycarbonchat.notifications` to `unfocused` (the default: only while another window is in front), `always` or `off`. Turns you stop yourself are silent.

VS Code has no way for an extension to show one either, so the notification comes from a program your system already has: `notify-send` (libnotify) or `kdialog` on Linux, `osascript` on macOS, PowerShell on Windows.

- Over Remote SSH, in a dev container or in WSL it needs the **PolycarbonChat Companion** extension on your own computer (there is no chat view fallback, unlike sounds). Run **PolycarbonChat Companion: Test the desktop notification** to check it.
- Clicking a notification does not bring VS Code to the front: the programs above cannot tell PolycarbonChat that it was clicked.
- Your system's Do Not Disturb or Focus mode silences them, as it does any notification.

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

More on all of the above: the dev harness's fake chat, every option its address takes, the benches that measure the chat's performance instead of guessing it, and running the session manager against a real agent, are in [docs/development.md](docs/development.md). To press F5 in VS Code, run `just build` first.

## Releasing

Open **Actions > Release / Build Artifacts > Run workflow**: the next version comes from the Conventional Commits since the last tag, the workflow bumps `package.json`, tags, builds both vsix files, attaches them to a GitHub release and publishes them to the VS Code Marketplace. One-time GitHub setup and the details are in [docs/development.md](docs/development.md).

## License

[MIT](LICENSE-MIT)
