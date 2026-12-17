import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { highlight, highlightWait } from "@/lib/highlight";
import { actions } from "@/lib/store";
import { cn } from "@/lib/utils";

export function CopyButton({
  text,
  className,
  label = "Copy",
}: {
  text: string;
  className?: string;
  /** What the button is called for a screen reader and the tooltip: say what is copied when it is not obvious. */
  label?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      title={label}
      className={cn("text-muted-foreground", className)}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          },
          () => actions.notify("error", "Could not copy."),
        );
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
}

/**
 * Highlighted code, plus the plain text written since it was highlighted. The coloured HTML is put in place only
 * when it changes (a few times a second), and the plain tail is one text node that is updated in between, so a
 * long block being written is not rebuilt, and laid out again, for every new word.
 */
function Highlighted({ html, tail }: { html: string; tail: string }) {
  const box = useRef<HTMLDivElement>(null);
  const tailNode = useRef<Text | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.innerHTML = html;
    tailNode.current = document.createTextNode("");
    el.querySelector("code")?.append(tailNode.current);
  }, [html]);

  useLayoutEffect(() => {
    if (tailNode.current) tailNode.current.data = tail;
  }, [html, tail]);

  return <div ref={box} />;
}

export function CodeBlock({
  code,
  lang,
  actions,
  className,
}: {
  code: string;
  lang?: string | null;
  className?: string;
  /** Buttons for the header, shown beside the copy button. */
  actions?: ReactNode;
}) {
  const language = lang ?? null;
  const [done, setDone] = useState<{ code: string; lang: string | null; html: string } | null>(
    null,
  );
  const lastRun = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const upToDate = done?.code === code && done.lang === language;
  useEffect(() => {
    if (upToDate) return;
    // The first highlight is at once. After that, at most one per interval, however fast the text grows. A
    // highlight that is already running is let finish even if more text arrives: it is still right for the
    // text it was given, and cancelling it would mean a fast stream is never highlighted at all.
    const wait = highlightWait(done !== null, performance.now() - lastRun.current);
    const timer = setTimeout(() => {
      lastRun.current = performance.now();
      void highlight(code, language).then((html) => {
        if (html && mounted.current) setDone({ code, lang: language, html });
      });
    }, wait);
    return () => clearTimeout(timer);
  }, [code, language, done, upToDate]);

  // What has been highlighted, with anything written since shown as plain text until the colours catch up.
  const coloured = done !== null && done.lang === language && code.startsWith(done.code);
  const tail = coloured ? code.slice(done.code.length) : "";

  return (
    <div
      className={cn(
        "code-block group/code my-3 overflow-hidden rounded-lg border bg-layer-1",
        className,
      )}
    >
      <div className="flex h-7 items-center justify-between pr-1 pl-3 text-xs text-faint">
        <span className="font-mono">{lang || "text"}</span>
        <span className="flex items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/code:opacity-100">
          {actions}
          <CopyButton text={code} />
        </span>
      </div>
      {coloured ? (
        <Highlighted html={done.html} tail={tail} />
      ) : (
        <pre>
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}
