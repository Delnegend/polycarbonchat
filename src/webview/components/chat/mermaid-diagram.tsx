import { CodeIcon, Maximize2Icon, WorkflowIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { usePalette } from "@/hooks/use-palette";
import { renderMermaid, svgImageUrl, type MermaidResult } from "@/lib/mermaid";
import { cn } from "@/lib/utils";

import { CodeBlock, CopyButton } from "./code-block";
import { ImageViewer } from "./image-viewer";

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

/** How long the card takes to ease to its new height. The same as the other slides in the chat. */
const RESIZE_MS = 200;

/**
 * Eases its box from the old height to the new one when `view` changes (the diagram swapped for its source, or the
 * finished drawing replacing the source that was streaming), so the card grows or shrinks instead of jumping.
 *
 * The box keeps its natural height at all other times, so nothing is written down that could go stale. It is only
 * clipped while it animates. The first draw and a change of size within one view (a window resize, text still
 * arriving) are not animated.
 *
 * Put the spacing around the block on this wrapper and none on the cards inside it.
 */
function AnimatedHeight({
  view,
  className,
  children,
}: {
  view: string;
  className?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<{ view: string; height: number } | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const before = last.current;
    // What is on screen now: the height mid-slide if one is running, otherwise the height at the last look.
    const running = el.getAnimations();
    const from = running.length ? el.offsetHeight : before?.height;
    for (const animation of running) animation.cancel();
    const to = el.offsetHeight;
    last.current = { view, height: to };
    if (
      from === undefined ||
      before?.view === view ||
      from === to ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    el.animate(
      [
        { height: `${from}px`, overflow: "hidden" },
        { height: `${to}px`, overflow: "hidden" },
      ],
      { duration: RESIZE_MS, easing: "ease-out" },
    );
  }, [view]);

  // Keep the remembered height right when the content changes size on its own, so the next slide starts from it.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (last.current && !el.getAnimations().length) last.current.height = el.offsetHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={box} className={className}>
      {children}
    </div>
  );
}

/** Opens the drawing in the same zoomable viewer the pictures in a message open in. */
function PreviewButton({ svg }: { svg: string }) {
  const src = svgImageUrl(svg);
  if (!src) return null;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Open diagram in viewer"
          title="Open in viewer"
          className="text-muted-foreground"
        >
          <Maximize2Icon />
        </Button>
      </DialogTrigger>
      <DialogContent viewer>
        <ImageViewer src={src} name="Diagram" description="Mermaid" />
      </DialogContent>
    </Dialog>
  );
}

/** The one button that flips between the diagram and its source, in the same place in both views. */
function ViewToggle({ source, onClick }: { source: boolean; onClick: () => void }) {
  const label = source ? "Show diagram" : "Show source";
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      title={label}
      className="text-muted-foreground"
      onClick={onClick}
    >
      {source ? <WorkflowIcon /> : <CodeIcon />}
    </Button>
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

  const showingSource = !svg || showSource;
  return (
    <AnimatedHeight view={showingSource ? "source" : "diagram"} className="my-3">
      {showingSource ? (
        <>
          <CodeBlock
            code={code}
            lang="mermaid"
            className="my-0"
            actions={
              svg && (
                <>
                  <PreviewButton svg={svg} />
                  <ViewToggle source onClick={() => setShowSource(false)} />
                </>
              )
            }
          />
          {error && !pending && (
            <p className="mt-1.5 text-xs text-warn">Could not draw this diagram: {error}</p>
          )}
        </>
      ) : (
        <div
          className={cn(
            "group/code overflow-hidden rounded-lg border bg-layer-1 transition-opacity",
            pending && "opacity-60",
          )}
        >
          <div className="flex h-7 items-center justify-between pr-1 pl-3 text-xs text-faint">
            <span className="font-mono">mermaid</span>
            <span className="flex items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/code:opacity-100">
              <PreviewButton svg={svg} />
              <ViewToggle source={false} onClick={() => setShowSource(true)} />
              <CopyButton text={code} />
            </span>
          </div>
          <Drawing svg={svg} />
        </div>
      )}
    </AnimatedHeight>
  );
}
