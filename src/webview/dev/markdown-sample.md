# Heading 1
## Heading 2
### Heading 3
#### Heading 4
##### Heading 5
###### Heading 6

Setext heading 1
================

Setext heading 2
----------------

## Text

A plain paragraph with *italic*, _also italic_, **bold**, __also bold__, ***bold and italic***, ~~strikethrough~~ and `inline code`. A very long unbroken word to test wrapping: Pneumonoultramicroscopicsilicovolcanoconiosis_Pneumonoultramicroscopicsilicovolcanoconiosis_Pneumonoultramicroscopicsilicovolcanoconiosis.

A second paragraph.  
This line follows two trailing spaces, so it is a hard line break.\
This one follows a backslash.

Escaped characters: \*not italic\*, \`not code\`, \# not a heading, 1\. not a list, \[not a link\].

Special characters: © ® ™ – … → ← ↑ ↓ ✓ ✗ « » “curly quotes” ‘single’ ½ ± × ÷ ≤ ≥ ≠ ∞ and emoji 🚀 🎉 👩‍💻.

## Links and images

- Inline link: [Visual Studio Code](https://code.visualstudio.com "The editor")
- Reference link: [the ACP site][acp] and a shortcut reference [acp].
- Autolinks: <https://agentclientprotocol.com> and https://example.com/a/very/long/path/that/keeps/going/and/going/and/going/and/going/index.html and www.example.com and <hello@example.com>
- Link to a file in the workspace: [src/webview/index.css](src/webview/index.css:12)
- Inline code that looks like a path also opens the file: `src/shared/session.ts:120`
- A relative link with a line: [the reducer](src/shared/session.ts#L120)
- A link with formatting: [**bold** and `code` inside](https://example.com)
- A blocked scheme (shown without a link target): [click me](javascript:alert(1))
- GitHub links get the GitHub mark: [latest CI run](https://github.com/Delnegend/polycarbonchat/actions), a pull request [#12](https://github.com/Delnegend/polycarbonchat/pull/12), a bare address https://github.com/Delnegend/polycarbonchat and [a gist](https://gist.github.com/someone/abc123)
- Other addresses do not, even ones that look close: [github.com.evil.example](https://github.com.evil.example/org/repo), [evilgithub.com](https://evilgithub.com/), [GitHub Pages](https://org.github.io/repo) and [the API](https://api.github.com/repos/org/repo)

![The PolycarbonChat icon](media/icon.png "An image")

[acp]: https://agentclientprotocol.com "Agent Client Protocol"

## Lists

- Unordered item
- Another item
  - Nested item
    - A third level
      - And a fourth
  - Back to the second level
- Item with a second paragraph

  The paragraph belongs to the item above.

- Item with a code block:

  ```ts
  const nested = true;
  ```

1. Ordered item
2. Another item
   1. Nested ordered
   2. Another nested
3. Back at the top

5. A list that starts at five
6. Continues at six

* Star bullets
+ Plus bullets
- Dash bullets

Task list:

- [x] Done task
- [ ] Open task
- [x] Done task with **bold** and `code`
  - [ ] Nested open task
  - [x] Nested done task

Loose list (each item is its own paragraph):

- First

- Second

- Third

## Block quotes

> A block quote with **formatting** and `code`.
>
> A second paragraph.
>
> > A nested quote.
> >
> > > And one deeper.
>
> - A list inside a quote
> - Another item
>
> ```bash
> echo "code inside a quote"
> ```

## Horizontal rules

---

***

___

## Tables

| Left aligned | Centered | Right aligned |
| :----------- | :------: | ------------: |
| apple        |  green   |          1.20 |
| banana       |  yellow  |          0.50 |
| **bold**     | `code`   |        ~~gone~~ |
| a \| pipe    | [link](https://example.com) | 1,000,000 |

A wide table that has to scroll sideways:

| Column one | Column two | Column three | Column four | Column five | Column six | Column seven | Column eight |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A long cell with plenty of words in it | 2 | 3 | 4 | 5 | 6 | 7 | A long cell at the very end of the row |

## Code

Indented code block:

    function indented() {
      return "four spaces";
    }

```
A fenced block with no language.
  Keeps   its   spacing.
```

```ts
export function greet(name: string): string {
  // TypeScript
  return `Hello, ${name}!`;
}
```

```tsx
export const Button = ({ label }: { label: string }) => <button className="primary">{label}</button>;
```

```bash
# A shell session
bun install && bun run build
echo "done" | tee build.log
```

```json
{ "name": "polycarbonchat", "version": "0.1.0", "contributes": { "commands": [] }, "enabled": true, "count": 3, "empty": null }
```

```diff
- const before = 1;
+ const after = 2;
  const unchanged = 3;
```

```python
def greet(name: str) -> str:
    return f"Hello, {name}!"
```

```rust
fn main() {
    println!("Hello, {}!", "world");
}
```

```go
func main() { fmt.Println("hello") }
```

```yaml
name: ci
on: [push]
jobs:
  check:
    runs-on: ubuntu-latest
```

```toml
[install]
minimumReleaseAge = 604800
```

```sql
SELECT id, title FROM chats WHERE updated_at > now() - interval '1 day' ORDER BY updated_at DESC;
```

```css
.markdown code { color: inherit; }
```

```html
<div class="card"><p>Hello</p></div>
```

```dockerfile
FROM oven/bun:1
COPY . .
RUN bun install
```

```madeuplang
A language nobody has heard of falls back to plain text.
```

A code line that is much longer than the panel, to check that the block scrolls instead of wrapping:

```ts
const veryLongLine = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam.";
```

## Footnotes

Here is a sentence with a footnote.[^1] And another one.[^note]

[^1]: The first footnote, with **formatting**.
[^note]: A named footnote.

    With a second paragraph.

## HTML

<details>
<summary>Click to expand</summary>

This is hidden until opened.

</details>

<details open>
<summary>Open from the start</summary>
A <b>bold</b> and <i>italic</i> word, a <mark>highlight</mark>, <ins>inserted</ins> and <del>deleted</del> text.
</details>

Press <kbd>Ctrl</kbd> + <kbd>C</kbd>, write H<sub>2</sub>O and x<sup>2</sup>, and <a href="https://example.com">link in HTML</a>.

<table>
  <tr><th>HTML</th><th>table</th></tr>
  <tr><td>cell</td><td>cell</td></tr>
</table>

<dl>
  <dt>Term</dt>
  <dd>Its definition.</dd>
</dl>

<div align="center">A centred block</div>

Text that only looks like HTML stays as written: `Array<string>` in code, and Array<string> or Map<string, number> or <thinking> in plain text.

Things that are never run, shown as text instead: <script>alert("no")</script> and <iframe src="https://example.com"></iframe> and <style>body { display: none }</style>.

An image whose handlers are removed: <img src="media/icon.png" width="32" onerror="alert('no')">

A link that tries a script: <a href="javascript:alert('no')" onclick="alert('no')">stays plain</a>

<!-- An HTML comment is not shown. -->

## Math

Inline math $E = mc^2$, a fraction $\frac{a}{b}$, a sum $\sum_{i=1}^{n} i = \frac{n(n+1)}{2}$ and a Greek letter $\alpha$ in a sentence.

Prices are not math: it costs $5 and $10 in total, or $20.

Display math:

$$
\int_0^1 x^2 \, dx = \tfrac{1}{3}
$$

$$
\begin{aligned}
(a+b)^2 &= a^2 + 2ab + b^2 \\
e^{i\pi} + 1 &= 0
\end{aligned}
$$

A matrix and a long formula that has to scroll:

$$
A = \begin{pmatrix} 1 & 2 & 3 \\ 4 & 5 & 6 \\ 7 & 8 & 9 \end{pmatrix}, \qquad \sum_{k=0}^{\infty} \frac{x^k}{k!} = e^x = 1 + x + \frac{x^2}{2!} + \frac{x^3}{3!} + \frac{x^4}{4!} + \frac{x^5}{5!} + \cdots
$$

A formula that cannot be read: $\frac{1}{$ and one that tries a link: $\href{https://example.com}{click}$

Math inside a list:

- Euler: $e^{i\pi} = -1$
- Gauss: $\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}$

## Diagrams

```mermaid
flowchart LR
    A[Markdown] --> B{Has a mermaid block?}
    B -- yes --> C[Draw it]
    B -- no --> D[Show text]
```

A diagram that cannot be drawn keeps its source:

```mermaid
flowchart LR
    A --> 
```

## Mixed

1. A step with a table:

   | Key | Value |
   | --- | ----- |
   | a   | 1     |

2. A step with a quote:

   > Remember to run the tests.

3. A step with `code`, **bold** and a [link](https://example.com).

That is everything.
