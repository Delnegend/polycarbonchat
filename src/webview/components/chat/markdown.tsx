import type { ComponentProps, ReactNode } from "react";
import { isValidElement } from "react";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

import { rehypeBionic } from "@/lib/bionic";
import { isGithubLink } from "@/lib/github-link";
import { rehypeLiteralUnknownHtml, schema, urlTransform } from "@/lib/markdown-html";
import { actions, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

import { CodeBlock } from "./code-block";
import { withGithubMark } from "./github-mark";
import { Math } from "./math";
import { MermaidDiagram } from "./mermaid-diagram";

const FILE_EXTENSIONS =
  /\.(ts|tsx|js|jsx|mjs|cjs|json|jsonc|md|css|scss|html|py|rs|go|java|kt|swift|c|cc|cpp|h|hpp|cs|rb|php|toml|ya?ml|lock|sh|txt|sql|vue|svelte)$/i;

type PathRef = { path: string; line?: number };

/** Recognises things like `src/app.ts`, `package.json:12` or `file:///a/b.ts#L3`. */
function parsePathRef(text: string): PathRef | null {
  const raw = text.trim();
  if (!raw || /\s/.test(raw) || raw.length > 300) return null;
  if (raw.startsWith("file://")) {
    const [uri, hash] = raw.split("#");
    const line = hash?.match(/^L(\d+)/)?.[1];
    try {
      return {
        path: decodeURIComponent(new URL(uri!).pathname),
        line: line ? Number(line) : undefined,
      };
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return null;
  const match = raw.match(/^(.*?)(?::(\d+))?(?::\d+)?$/);
  const path = match?.[1];
  if (!path) return null;
  if (!path.includes("/") && !FILE_EXTENSIONS.test(path)) return null;
  if (!FILE_EXTENSIONS.test(path) && !path.endsWith("/")) return null;
  return { path, line: match?.[2] ? Number(match[2]) : undefined };
}

function useResolve() {
  const cwd = useStore((s) => s.context?.cwd);
  return (ref: PathRef) => ({
    ...ref,
    path:
      ref.path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(ref.path) || !cwd
        ? ref.path
        : `${cwd}/${ref.path.replace(/^\.\//, "")}`,
  });
}

function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

function Code({ className, children, ...props }: ComponentProps<"code">) {
  const resolve = useResolve();
  const lang = /language-([\w+#-]+)/.exec(className ?? "")?.[1];
  const text = textOf(children);
  if (lang === "math") {
    const display = /\bmath-display\b/.test(className ?? "");
    const tex = text.replace(/\n$/, "");
    // A dollar sign next to a space is money, not maths ("costs $5 and $10"), so it stays as it was written.
    if (!display && (!tex || /^\s|\s$/.test(tex))) return <>{`$${text}$`}</>;
    return <Math tex={tex} display={display} />;
  }
  if (lang === "mermaid") return <MermaidDiagram code={text.replace(/\n$/, "")} />;
  if (lang || text.includes("\n")) {
    return <CodeBlock code={text.replace(/\n$/, "")} lang={lang} />;
  }
  const ref = parsePathRef(text);
  if (ref) {
    const target = resolve(ref);
    return (
      <code
        {...props}
        role="link"
        tabIndex={0}
        className="cursor-pointer text-link hover:underline"
        onClick={() => actions.openFile(target.path, target.line)}
        onKeyDown={(e) => e.key === "Enter" && actions.openFile(target.path, target.line)}
      >
        {children}
      </code>
    );
  }
  return (
    <code {...props} className={className}>
      {children}
    </code>
  );
}

function Link({ href, children, ...props }: ComponentProps<"a">) {
  const resolve = useResolve();
  // An address that was refused (a `javascript:` link, say) leaves nothing to click, so it reads as plain text.
  if (!href) return <span>{children}</span>;
  const ref = parsePathRef(href);
  if (ref) {
    const target = resolve(ref);
    return (
      <a
        {...props}
        href={href}
        onClick={(e) => {
          e.preventDefault();
          actions.openFile(target.path, target.line);
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <a {...props} href={href}>
      {isGithubLink(href) ? withGithubMark(children) : children}
    </a>
  );
}

const components = {
  code: Code,
  // Code blocks bring their own frame, so the surrounding <pre> is dropped.
  pre: ({ children }: ComponentProps<"pre">) => <>{children}</>,
  a: Link,
};

// Formulas (`$x$`, `$$x$$`), and HTML only as far as the allowed list in `markdown-html.ts`.
const remarkPlugins = [remarkGfm, remarkMath];
const rehypePlugins: unknown[] = [rehypeLiteralUnknownHtml, rehypeRaw, [rehypeSanitize, schema]];

/**
 * `bionic` bolds the start of each word when the reader has bionic reading on. It is for text written to be read
 * (the agent's answers), not for plans, thoughts or permission details.
 */
export function Markdown({
  text,
  className,
  bionic = false,
}: {
  text: string;
  className?: string;
  bionic?: boolean;
}) {
  const stem = useStore((s) => s.bionic);
  const on = bionic && stem > 0;
  const plugins = on ? [...rehypePlugins, [rehypeBionic, { stem }]] : rehypePlugins;
  return (
    <div className={cn("markdown", on && "bionic-text", className)}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={plugins as never}
        components={components}
        urlTransform={urlTransform}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
