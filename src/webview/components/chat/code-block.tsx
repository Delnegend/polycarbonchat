import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { highlight } from "@/lib/highlight";
import { cn } from "@/lib/utils";

export function CopyButton({ text, className }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label="Copy"
      className={cn("text-muted-foreground", className)}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
}

export function CodeBlock({ code, lang }: { code: string; lang?: string | null }) {
  const [html, setHtml] = useState<{ key: string; value: string } | null>(null);
  const key = `${lang ?? ""}\0${code}`;

  useEffect(() => {
    let cancelled = false;
    void highlight(code, lang ?? null).then((value) => {
      if (!cancelled && value) setHtml({ key, value });
    });
    return () => {
      cancelled = true;
    };
  }, [code, lang, key]);

  const shown = html?.key === key ? html.value : null;

  return (
    <div className="code-block group/code my-3 overflow-hidden rounded-lg border bg-layer-1">
      <div className="flex h-7 items-center justify-between pr-1 pl-3 text-xs text-faint">
        <span className="font-mono">{lang || "text"}</span>
        <CopyButton
          text={code}
          className="opacity-0 transition-opacity group-hover/code:opacity-100 focus-visible:opacity-100"
        />
      </div>
      {shown ? (
        <div dangerouslySetInnerHTML={{ __html: shown }} />
      ) : (
        <pre>
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}
