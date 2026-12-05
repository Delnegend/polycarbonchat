// KaTeX's styles are small; its fonts are only fetched when a formula uses them. The script itself is loaded the
// first time a formula appears, so chats without maths never pay for it.
import "katex/dist/katex.min.css";

type Katex = typeof import("katex").default;
let katex: Promise<Katex> | null = null;

export type MathResult = { html: string } | { error: string };

export async function renderMath(tex: string, display: boolean): Promise<MathResult> {
  try {
    const k = await (katex ??= import("katex").then((m) => m.default));
    return {
      html: k.renderToString(tex, {
        displayMode: display,
        throwOnError: true,
        // Never let a formula reach for links, images or HTML of its own.
        trust: false,
        strict: "ignore",
        output: "htmlAndMathml",
      }),
    };
  } catch (error) {
    return {
      error: (error instanceof Error ? error.message : String(error)).replace(
        /^KaTeX parse error: /,
        "",
      ),
    };
  }
}
