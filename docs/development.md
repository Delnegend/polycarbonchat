# Developing PolycarbonChat

## The chat in a browser

`just dev` starts Vite+'s dev server and prints an address, usually `http://localhost:5173/` (it takes the next free port if that one is busy). Open it in any browser. There is no VS Code and no real agent: a fake host answers the chat, so the whole interface can be tried and changed with instant reloads.

The page opens one chat, titled **Everything**, so there is one place to look at all of it:

1. A long answer with attachments, thinking, tool calls, a diff, a table and a plan.
2. Every kind of markdown (`src/webview/dev/markdown-sample.md`).
3. One of every Mermaid diagram (`src/webview/dev/mermaid-samples.ts`).
4. A live run, started when the page loads: two helpers working, an edit with a diff, a permission question waiting, the plan moving along, and a status line counting seconds.

Things to try:

- **Click "Allow once" (or "Reject")** to let the live run carry on to its end.
- **Send any prompt** to play the live run again. There is no trigger word to remember.
- **Send a prompt containing `burst`** to get the whole answer in one big lump instead, to see how a sudden chunk of text shows up.
- **Click `+`** for the start screen (an empty chat), and the clock icon for a list of fake earlier chats.
- **Use the stop button** while it works, or the stop button on a helper, to see an interrupted run.

## Options in the address

Add them after a `?`, joined with `&`. Anything not listed here is ignored, and so is a value that is not understood (it falls back to the default in the last column).

| Option      | Values                                                   | Default                             | What it does                                                                                                                                                                                                             |
| ----------- | -------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `theme`     | `light`, `dark`                                          | your system's light or dark setting | The colour theme. Inside VS Code the editor's own theme is used instead, and this option does nothing.                                                                                                                   |
| `verbosity` | `messages`, `quiet`, `compact`, `detailed`, `everything` | `detailed`                          | How much of the agent's work the chat shows. The same levels as the Verbosity slider in the `...` menu.                                                                                                                  |
| `bionic`    | a number from `0.1` to `0.9`                             | off                                 | Turns bionic reading on, with that share of each word in bold. A number outside the range is moved to the nearest end (`2` gives `0.9`), and anything that is not a number (`on`, or nothing after the `=`) gives `0.5`. |
| `surface`   | `editor`                                                 | `sidebar`                           | `editor` shows the chat as it looks in an editor tab, which leaves out the "Open in editor" item from the `...` menu.                                                                                                    |
| `agents`    | `1`                                                      | all of them                         | `1` shows only one agent, so the `+` button has no menu to pick an agent from.                                                                                                                                           |

Examples:

```text
http://localhost:5173/?theme=dark
http://localhost:5173/?theme=light&verbosity=messages
http://localhost:5173/?bionic=0.4&theme=dark
http://localhost:5173/?surface=editor&agents=1
```

Everything else is set from inside the page, as it would be in VS Code. That includes the two weights of bionic reading (the Text weight and Bold weight sliders, which start at Extra Light and Medium). A reload goes back to the defaults, because the fake host remembers nothing.

## Changing what the page shows

The fake host is `src/webview/dev/mock-host.ts`. The chat it opens is built by `everythingScript`, and the live run is `playSubagents`. To add something to the page, add it there (or to the two sample files above), and it appears on the next reload.

The fake host only exists under `just dev`. The built extension (`just build`) talks to the real host instead.
