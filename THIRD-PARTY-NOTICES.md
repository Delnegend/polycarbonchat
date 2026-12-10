# Third-party notices

PolycarbonChat is MIT licensed (see `LICENSE-MIT`). These notices cover adapted browser tools and bundled libraries.

The main extension also packages the Apache-2.0 `@agentclientprotocol/claude-agent-acp` and
`@agentclientprotocol/codex-acp` adapters and their JavaScript dependencies. Their license files travel with the
packages in `dist/adapters/node_modules`, including Anthropic's terms for the Claude Agent SDK. The native agent
executables are not distributed with PolycarbonChat.

## Integrated Browser MCP

The browser tools (`src/companion/browser`, and the tool list in `src/shared/browser.ts`) are adapted from
[Integrated Browser MCP](https://github.com/thimo/vscode-integrated-browser-mcp) by Thimo Jansen, at commit
`264e01ce2dd7` (version 0.10.1). What was taken: how a connection to VS Code's integrated browser is made and set up,
how its console and network events are kept, how each tool works (real mouse input for a click, the check for what
covers an element, the keyboard handling, the reduced accessibility tree), and the wording of the tool descriptions.
What was left out or rewritten: the HTTP and socket server, the registry of windows, the editing of other tools'
configuration, the Copilot tools and the status bar, and everything for several tabs. Each adapted file says which
file it came from.

```
MIT License

Copyright (c) 2026 Thimo Jansen

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Bundled MIT libraries

- `cross-spawn`: Copyright (c) 2018 Made With MOXY Lda <hello@moxy.studio>
- `path-key` and `shebang-regex`: Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)
- `shebang-command`: Copyright (c) Kevin Mårtensson <kevinmartensson@gmail.com> (github.com/kevva)
- `re2js`: Copyright (c) 2023 Oleksii Vasyliev

The MIT license text above also applies to these libraries.

## Bundled ISC libraries

`which` and `isexe`:

```
The ISC License

Copyright (c) Isaac Z. Schlueter and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```
