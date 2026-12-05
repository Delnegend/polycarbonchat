import type { HighlighterCore } from "@shikijs/core";

type Loader = () => Promise<unknown>;

/** Languages are loaded on first use so the chat stays light. */
const LANGUAGES: Record<string, Loader> = {
  typescript: () => import("@shikijs/langs/typescript"),
  tsx: () => import("@shikijs/langs/tsx"),
  javascript: () => import("@shikijs/langs/javascript"),
  jsx: () => import("@shikijs/langs/jsx"),
  json: () => import("@shikijs/langs/json"),
  jsonc: () => import("@shikijs/langs/jsonc"),
  bash: () => import("@shikijs/langs/bash"),
  python: () => import("@shikijs/langs/python"),
  rust: () => import("@shikijs/langs/rust"),
  go: () => import("@shikijs/langs/go"),
  java: () => import("@shikijs/langs/java"),
  c: () => import("@shikijs/langs/c"),
  cpp: () => import("@shikijs/langs/cpp"),
  csharp: () => import("@shikijs/langs/csharp"),
  css: () => import("@shikijs/langs/css"),
  html: () => import("@shikijs/langs/html"),
  markdown: () => import("@shikijs/langs/markdown"),
  yaml: () => import("@shikijs/langs/yaml"),
  toml: () => import("@shikijs/langs/toml"),
  sql: () => import("@shikijs/langs/sql"),
  diff: () => import("@shikijs/langs/diff"),
  dockerfile: () => import("@shikijs/langs/dockerfile"),
  ruby: () => import("@shikijs/langs/ruby"),
  php: () => import("@shikijs/langs/php"),
  kotlin: () => import("@shikijs/langs/kotlin"),
  swift: () => import("@shikijs/langs/swift"),
  lua: () => import("@shikijs/langs/lua"),
  xml: () => import("@shikijs/langs/xml"),
  ini: () => import("@shikijs/langs/ini"),
};

const ALIASES: Record<string, string> = {
  ts: "typescript",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  console: "bash",
  py: "python",
  rs: "rust",
  "c++": "cpp",
  "c#": "csharp",
  cs: "csharp",
  md: "markdown",
  yml: "yaml",
  docker: "dockerfile",
  rb: "ruby",
  kt: "kotlin",
  htm: "html",
  vue: "html",
  svg: "xml",
  jsonl: "json",
};

export function resolveLanguage(lang: string | undefined): string | null {
  if (!lang) return null;
  const key = lang.toLowerCase();
  const name = ALIASES[key] ?? key;
  return name in LANGUAGES ? name : null;
}

export function languageFromPath(path: string): string | null {
  const ext = path.split(".").pop() ?? "";
  if (/(^|[\\/])Dockerfile$/.test(path)) return "dockerfile";
  return resolveLanguage(ext);
}

let highlighter: Promise<HighlighterCore> | null = null;

function getHighlighter(): Promise<HighlighterCore> {
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }, light, dark] =
      await Promise.all([
        import("@shikijs/core"),
        import("@shikijs/engine-javascript"),
        import("@shikijs/themes/light-plus"),
        import("@shikijs/themes/dark-plus"),
      ]);
    return createHighlighterCore({
      themes: [light.default, dark.default],
      langs: [],
      engine: createJavaScriptRegexEngine(),
    });
  })();
  return highlighter;
}

/**
 * The most often a block is highlighted while it is still being written. Highlighting reads the whole block, so
 * doing it for every new word made a long block slower with every line, and froze the page.
 */
export const HIGHLIGHT_EVERY_MS = 200;

/**
 * How long to wait before highlighting a block, given how long ago the last highlight started. The first one is
 * at once. After that the next is due a fixed time after the last, however often the text changes in between, so
 * a fast stream is highlighted regularly and never put off.
 */
export function highlightWait(hasHighlighted: boolean, sinceLastRunMs: number): number {
  return hasHighlighted ? Math.max(0, HIGHLIGHT_EVERY_MS - sinceLastRunMs) : 0;
}

const cache = new Map<string, string>();

/** Returns highlighted HTML, or null when the language is unknown (callers fall back to plain text). */
export async function highlight(code: string, lang: string | null): Promise<string | null> {
  const name = resolveLanguage(lang ?? undefined);
  if (!name) return null;
  const key = `${name}\0${code}`;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const core = await getHighlighter();
    if (!core.getLoadedLanguages().includes(name)) {
      const module = (await LANGUAGES[name]!()) as {
        default: Parameters<HighlighterCore["loadLanguage"]>[0];
      };
      await core.loadLanguage(module.default);
    }
    const html = core.codeToHtml(code, {
      lang: name,
      themes: { light: "light-plus", dark: "dark-plus" },
      defaultColor: false,
    });
    if (cache.size > 300) cache.clear();
    cache.set(key, html);
    return html;
  } catch {
    return null;
  }
}
