# Third-party notices

PolycarbonChat is MIT licensed (see `LICENSE-MIT`). Parts of its browser tools are adapted from the work of others,
whose licence requires this notice to travel with them.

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
