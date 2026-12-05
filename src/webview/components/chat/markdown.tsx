import type { ComponentProps, ReactNode } from "react";
import { isValidElement } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { actions, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

import { CodeBlock } from "./code-block";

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
  const ref = href ? parsePathRef(href) : null;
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
      {children}
    </a>
  );
}

const components = {
  code: Code,
  // Code blocks bring their own frame, so the surrounding <pre> is dropped.
  pre: ({ children }: ComponentProps<"pre">) => <>{children}</>,
  a: Link,
};

export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("markdown", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={components}
        urlTransform={(url) =>
          /^(https?:|mailto:|file:)/i.test(url) || !/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : ""
        }
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
