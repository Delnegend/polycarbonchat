import { MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { DialogClose, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Size = { width: number; height: number };
type Point = { x: number; y: number };
type View = Point & { scale: number | null };

const CENTER: Point = { x: 0, y: 0 };
const FIT: View = { ...CENTER, scale: null };
const STEP = 1.25;
const MAX_SCALE = 8;

/** Keep small images centered and let large images pan only as far as their edges. */
function panTo(point: Point, scale: number, image: Size, viewport: Size): Point {
  const maxX = Math.max(0, (image.width * scale - viewport.width) / 2);
  const maxY = Math.max(0, (image.height * scale - viewport.height) / 2);
  return {
    x: Math.max(-maxX, Math.min(maxX, point.x)),
    y: Math.max(-maxY, Math.min(maxY, point.y)),
  };
}

/** Mounted inside the dialog so reopening an image always starts at Fit. */
export function ImageViewer({
  src,
  name,
  description,
}: {
  src: string;
  name: string;
  description: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<(Point & { id: number }) | null>(null);
  const [dragging, setDragging] = useState(false);
  const [viewport, setViewport] = useState<Size | null>(null);
  const [image, setImage] = useState<Size | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<View>(FIT);

  const fit =
    image && viewport
      ? Math.min(
          1,
          Math.max(1, viewport.width - 24) / image.width,
          Math.max(1, viewport.height - 24) / image.height,
        )
      : 1;
  const scale = Math.max(view.scale ?? fit, fit);
  const position = image && viewport ? panTo(view, scale, image, viewport) : CENTER;
  const canPan =
    !!image &&
    !!viewport &&
    (image.width * scale > viewport.width || image.height * scale > viewport.height);

  function zoom(factor: number, anchor = CENTER) {
    if (!image || !viewport) return;
    setView((current) => {
      const before = Math.max(current.scale ?? fit, fit);
      const next = Math.max(fit, Math.min(MAX_SCALE, before * factor));
      if (next <= fit + 0.001) return FIT;
      if (next === before) return current;
      const start = panTo(current, before, image, viewport);
      // Leave the image point under the pointer where it was, unless an edge stops the pan.
      const ratio = next / before;
      return {
        scale: next,
        ...panTo(
          {
            x: anchor.x + (start.x - anchor.x) * ratio,
            y: anchor.y + (start.y - anchor.y) * ratio,
          },
          next,
          image,
          viewport,
        ),
      };
    });
  }

  function pan(dx: number, dy: number) {
    if (!image || !viewport) return;
    setView((current) => {
      const scale = Math.max(current.scale ?? fit, fit);
      const start = panTo(current, scale, image, viewport);
      const next = panTo({ x: start.x + dx, y: start.y + dy }, scale, image, viewport);
      return next.x === current.x && next.y === current.y ? current : { ...current, ...next };
    });
  }

  const onWheel = useEffectEvent((event: WheelEvent, element: HTMLDivElement) => {
    event.preventDefault();
    if (!event.deltaY) return;
    const rect = element.getBoundingClientRect();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
    zoom(Math.exp(-event.deltaY * unit * 0.0025), {
      x: event.clientX - rect.left - rect.width / 2,
      y: event.clientY - rect.top - rect.height / 2,
    });
  });

  useEffect(() => {
    const element = stage.current!;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        const { width, height } = entry.contentRect;
        setViewport({ width, height });
      }
    });
    observer.observe(element);
    // React's wheel handler is passive. Cancel the default so the chat or webview does not scroll or zoom.
    const wheel = (event: WheelEvent) => onWheel(event, element);
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      element.removeEventListener("wheel", wheel);
    };
  }, []);

  function onKeyDown(event: KeyboardEvent) {
    if (!image || event.altKey || event.metaKey || event.ctrlKey) return;
    switch (event.key) {
      case "+":
      case "=":
        zoom(STEP);
        break;
      case "-":
      case "_":
        zoom(1 / STEP);
        break;
      case "0":
        setView(FIT);
        break;
      case "1":
        setView({ ...CENTER, scale: 1 });
        break;
      case "ArrowLeft":
        pan(40, 0);
        break;
      case "ArrowRight":
        pan(-40, 0);
        break;
      case "ArrowUp":
        pan(0, 40);
        break;
      case "ArrowDown":
        pan(0, -40);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-col" onKeyDown={onKeyDown}>
      <header className="flex min-w-0 items-center gap-2 border-b px-3 py-2">
        <div className="min-w-0 flex-1">
          <DialogTitle className="truncate text-sm" title={name}>
            {name}
          </DialogTitle>
          <DialogDescription className="truncate text-xs">
            {description}
            {image && ` · ${image.width} × ${image.height}`}
          </DialogDescription>
        </div>
        <DialogClose asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close image viewer"
            title="Close (Esc)"
          >
            <XIcon />
          </Button>
        </DialogClose>
      </header>
      <div
        ref={stage}
        role="region"
        aria-label="Image canvas"
        tabIndex={0}
        className={cn(
          "relative min-h-0 flex-1 touch-none overflow-hidden overscroll-none bg-muted/40 select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          dragging ? "cursor-grabbing" : canPan && "cursor-grab",
        )}
        onDoubleClick={() => setView(scale === fit ? { ...CENTER, scale: fit < 1 ? 1 : 2 } : FIT)}
        onPointerDown={(event) => {
          if (!canPan || event.button !== 0 || drag.current) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
          setDragging(true);
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (start?.id !== event.pointerId) return;
          pan(event.clientX - start.x, event.clientY - start.y);
          start.x = event.clientX;
          start.y = event.clientY;
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.id !== event.pointerId) return;
          drag.current = null;
          setDragging(false);
        }}
      >
        {failed ? (
          <div
            role="status"
            className="grid h-full place-items-center text-ui text-muted-foreground"
          >
            Couldn’t open this image.
          </div>
        ) : (
          <img
            src={src}
            alt={name}
            draggable={false}
            onLoad={(event) =>
              setImage({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              })
            }
            onError={() => setFailed(true)}
            className="pointer-events-none absolute top-1/2 left-1/2 max-h-none max-w-none"
            style={
              image && viewport
                ? {
                    width: image.width * scale,
                    height: image.height * scale,
                    transform: `translate(calc(-50% + ${position.x}px), calc(-50% + ${position.y}px))`,
                  }
                : { visibility: "hidden" }
            }
          />
        )}
      </div>
      <footer className="flex items-center justify-center gap-1 border-t px-2 py-1.5">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Zoom out"
          title="Zoom out (-)"
          disabled={!image || scale <= fit}
          onClick={() => zoom(1 / STEP)}
        >
          <MinusIcon />
        </Button>
        <span
          aria-label="Zoom level"
          className="w-12 text-center text-xs text-muted-foreground tabular-nums"
        >
          {image ? `${Math.round(scale * 100)}%` : ""}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Zoom in"
          title="Zoom in (+)"
          disabled={!image || scale >= MAX_SCALE}
          onClick={() => zoom(STEP)}
        >
          <PlusIcon />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          title="Fit to view (0)"
          disabled={!image}
          onClick={() => setView(FIT)}
        >
          Fit
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Actual size"
          title="Actual size (1)"
          disabled={!image}
          onClick={() => setView({ ...CENTER, scale: 1 })}
        >
          1:1
        </Button>
        <span className="ml-2 hidden text-xs text-muted-foreground min-[480px]:inline">
          Scroll to zoom · Drag to pan
        </span>
      </footer>
    </div>
  );
}
