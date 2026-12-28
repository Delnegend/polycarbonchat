# Developing PolycarbonChat

## The chat in a browser

`just dev` starts Vite+'s dev server and prints an address, usually `http://localhost:5173/` (it takes the next free port if that one is busy). Open it in any browser. There is no VS Code and no real agent: a fake host answers the chat, so the whole interface can be tried and changed with instant reloads.

The page opens one chat, titled **Everything**, so there is one place to look at all of it:

1. A long answer with attachments, thinking, tool calls, a diff, a table and a plan.
2. Every kind of markdown (`src/webview/dev/markdown-sample.md`).
3. One of every Mermaid diagram (`src/webview/dev/mermaid-samples.ts`).
4. A live run, started when the page loads: two helpers working, a command running in the background, a permission question waiting, the plan moving along, and a status line counting seconds. Answering carries it on through everything an agent can do: it thinks and looks something up on the web, asks a question in the shape of a form (one of each kind of field), sends you to a web page, asks to make an edit with a diff, and finishes with a usage report.

Things to try:

- **Click the helper's command preview** to see the full multiline command in a scrollable dialog. Close it to try the four permission choices. Both reject choices leave the command unrun; the later edit uses a two-choice prompt. Then answer or decline the form and page questions. The form uses the same validation as the live host, including the two "Other" fields (`approach_custom` and `also_custom`). The page question simulates opening a page.
- **Send any prompt** to play the live run again. There is no trigger word to remember.
- **Send a prompt containing `burst`** to get the whole answer in one big lump instead, to see how a sudden chunk of text shows up.
- **Click `+`** for the start screen (an empty chat), and the clock icon for a list of fake earlier chats.
- **Use the stop button** while it works, or the stop button on a helper, to see an interrupted run.
- **Open the gear** to try **Chat** preferences or add, edit and remove fixture agents in **Agents**.

## Options in the address

Add them after a `?`, joined with `&`. Anything not listed here is ignored, and so is a value that is not understood (it falls back to the default in the last column).

| Option      | Values                                                   | Default                             | What it does                                                                                                                                                                                                                                                                                                |
| ----------- | -------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `theme`     | `light`, `dark`                                          | your system's light or dark setting | The colour theme. Inside VS Code the editor's own theme is used instead, and this option does nothing.                                                                                                                                                                                                      |
| `verbosity` | `messages`, `quiet`, `compact`, `detailed`, `everything` | `detailed`                          | How much of the agent's work the chat shows. The same levels as the Verbosity slider in **Settings → Chat**.                                                                                                                                                                                                |
| `bionic`    | a number from `0.1` to `0.9`                             | off                                 | Turns bionic reading on, with that share of each word in bold. A number outside the range is moved to the nearest end (`2` gives `0.9`), and anything that is not a number (`on`, or nothing after the `=`) gives `0.5`.                                                                                    |
| `surface`   | `editor`                                                 | `sidebar`                           | `editor` shows the chat as it looks in an editor tab, which leaves out the "Open in editor" item from the `...` menu.                                                                                                                                                                                       |
| `found`     | `0`                                                      | fixture agents offered              | `0` makes the preview find no installed agents.                                                                                                                                                                                                                                                             |
| `agents`    | `0`, `1`                                                 | all of them                         | `1` shows only one agent, so the `+` button has no menu to pick an agent from. `0` shows none, as on first use.                                                                                                                                                                                             |
| `more`      | `1`                                                      | off                                 | `1` adds an option that is not on the toolbar (Ultracode), so the `...` menu next to the toolbar has something in it.                                                                                                                                                                                       |
| `attach`    | `1`                                                      | none                                | `1` starts with a file, a selection and a picture waiting in the chat box, to see how attachments look.                                                                                                                                                                                                     |
| `edit`      | `rewind`, `fork`, `none`                                 | Claude rewinds, OpenCode forks      | How the fake agents let a message be edited: `rewind` takes the message and all after it out of the chat, `fork` opens a new chat as it was before the message, `none` hides the edit button. Rewinding only works on messages sent in the page (a fake agent announces where each one lies as it is sent). |

Examples:

```text
http://localhost:5173/?theme=dark
http://localhost:5173/?theme=light&verbosity=messages
http://localhost:5173/?bionic=0.4&theme=dark
http://localhost:5173/?surface=editor&agents=1
```

The fake host keeps chat history and settings in memory until reload. The chat box's drafts and prompt history are kept in browser storage. This preview does not exercise VS Code, agent processes, or desktop integration.

## Changing what the page shows

The fake host is `src/webview/dev/mock-host.ts`, which ties together the parts in `src/webview/dev/mock/`:

| File                  | What it holds                                                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `fixtures.ts`         | The data: agents, models, the old chats and files it lists                                                                                    |
| `scripts.ts`          | What the chats contain. The one it opens is `everythingScript`; to add something to that page, add it here (or to the two sample files above) |
| `session-config.ts`   | The mode, model and option settings every chat starts with                                                                                    |
| `chats.ts`            | The open chats: making, adding to, copying and closing them                                                                                   |
| `agents.ts`           | The agent list, starting them, and the ones "found on this computer"                                                                          |
| `settings.ts`         | Preferences, favourites, alerts and the `@` file search                                                                                       |
| `session-messages.ts` | What each message about a chat does                                                                                                           |
| `live-run/`           | The scripted live run (`play.ts`), and answering or stopping it (`respond.ts`)                                                                |

Changes show on the next reload.

The fake host only exists under `just dev`. The built extension (`just build`) talks to the real host instead.

## Commands

```bash
just dev      # the chat UI in a browser, with a scripted fake agent
just check    # format, lint, type check, unused exports and tests, without changing any file
just test     # unit tests, watching for changes
just build    # builds everything and packages polycarbonchat.vsix and polycarbonchat-companion.vsix
```

The unused-export check covers TypeScript values and types, including usage from tests and scripts. It leaves the shared shadcn components' exports alone so those components can be regenerated without pruning their public API.

`just build` also builds the PolycarbonChat Companion in `companion/` as `polycarbonchat-companion.vsix`. To press F5 in VS Code, run `just build` first.

## Performance is measured, not guessed

- `bun scripts/bench-terminal.ts [MB]` measures what is sent to the chat while a command prints a lot.
- `bun scripts/bench-batching.ts` measures the messages sent while an agent streams.
- `bun scripts/bench-fuzzy.ts` measures the `@` file search.

The tests in `src/extension/terminals.test.ts`, `message-batcher.test.ts` and `workspace.test.ts` hold the same properties.

The sounds in `media/sounds` are made by `bun scripts/make-sounds.ts`, so they can be changed in one place.

## Testing against a real agent

`POLYCARBONCHAT_E2E=1 vp test run src/extension` runs the session manager against a real agent (`POLYCARBONCHAT_E2E_COMMAND`, `POLYCARBONCHAT_E2E_ARGS`; defaults to `opencode acp`). It uses a live model.

## Releasing

CI runs `just check` and the shared repository scans on every pull request and push to `main`. Dependencies are upgraded daily behind a 7-day cooldown, and GitHub Actions weekly.

To release, open **Actions > Release / Build Artifacts > Run workflow** and leave `ref` empty. The first release uses the version already in both manifests. Later versions come from the Conventional Commits since the last tag. The workflow builds both VSIX packages, attaches them to a GitHub release, and publishes them to the VS Code Marketplace. Give a commit SHA to test-build without publishing, or a release tag to rebuild and publish it. Tick `dry-run` to preview without publishing.

One-time setup:

- In [Marketplace publisher management](https://marketplace.visualstudio.com/manage), create a Trusted Publishing policy under `delnegend` for owner `Delnegend`, repository `polycarbonchat`, workflow `release.yml`, with Environment left blank. The workflow obtains short-lived credentials from GitHub Actions.
- Create the first tag on the root commit: `git tag -a v0.0.0 "$(git rev-list --max-parents=0 HEAD)"`, then push it.
- Branch protection on `main`: no force-push, no deletion, linear history, and no required status checks, so the release can push its version commit.
