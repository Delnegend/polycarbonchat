import { CodeIcon, WorkflowIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { usePalette } from "@/hooks/use-palette";
import { renderMermaid, type MermaidResult } from "@/lib/mermaid";
import { cn } from "@/lib/utils";

import { CodeBlock, CopyButton } from "./code-block";

/** Below this, shrinking a drawing to the panel would make its text too small to read, so it scrolls instead. */
const SMALLEST_SCALE = 0.6;

/**
 * Mermaid scales every drawing to the width it is given, which makes a big chart's text tiny in a narrow
 * panel. Here a drawing is shown at its natural size, shrunk to fit only while that keeps it readable, and
 * scrolls sideways when it is wider than that.
 */
function Drawing({ svg }: { svg: string }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = inner.current?.querySelector("svg");
    const outer = box.current;
    const natural = el?.viewBox.baseVal.width;
    if (!el || !outer || !natural) return;
    const fit = () => {
      const style = getComputedStyle(outer);
      const room =
        outer.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const scale = Math.min(1, room / natural);
      el.style.maxWidth = "none";
      el.style.width = `${Math.ceil(scale >= SMALLEST_SCALE ? natural * scale : natural)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    return () => observer.disconnect();
  }, [svg]);
  return (
    <div ref={box} className="overflow-x-auto px-3 pb-3">
      <div ref={inner} className="mx-auto w-fit" dangerouslySetInnerHTML={{ __html: svg }} />
    </div>
  );
}

/**
 * A mermaid code block drawn as a diagram, in the page's own colours. While the text is not a complete diagram
 * yet (an answer still being written) or cannot be drawn, the source is shown instead, so nothing is hidden.
 */
export function MermaidDiagram({ code }: { code: string }) {
  const palette = usePalette();
  const [done, setDone] = useState<{ code: string; result: MermaidResult } | null>(null);
  const [showSource, setShowSource] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Wait a moment so a block that is still being written is drawn once, not on every word.
    const timer = setTimeout(() => {
      void renderMermaid(code, palette).then((result) => {
        if (!cancelled) setDone({ code, result });
      });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [code, palette]);

  const svg = done && "svg" in done.result ? done.result.svg : null;
  const error = done && "error" in done.result ? done.result.error : null;
  const pending = done?.code !== code;

  if (!svg || showSource) {
    return (
      <div>
        <CodeBlock code={code} lang="mermaid" />
        {error && !pending && (
          <p className="-mt-1 mb-3 text-xs text-warn">Could not draw this diagram: {error}</p>
        )}
        {svg && (
          <Button
            variant="ghost"
            size="xs"
            className="-mt-1 mb-3 text-muted-foreground"
            onClick={() => setShowSource(false)}
          >
            <WorkflowIcon /> Show diagram
          </Button>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "group/code my-3 overflow-hidden rounded-lg border bg-layer-1 transition-opacity",
        pending && "opacity-60",
      )}
    >
      <div className="flex h-7 items-center justify-between pr-1 pl-3 text-xs text-faint">
        <span className="font-mono">mermaid</span>
        <span className="flex items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/code:opacity-100">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Show source"
            className="text-muted-foreground"
            onClick={() => setShowSource(true)}
          >
            <CodeIcon />
          </Button>
          <CopyButton text={code} />
        </span>
      </div>
      <Drawing svg={svg} />
    </div>
  );
}
