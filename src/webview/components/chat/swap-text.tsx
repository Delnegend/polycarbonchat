import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/** How long the old text takes to leave and the new to arrive. */
const SWAP_MS = 200;

/**
 * Text that changes with a short animation: the old text lifts away and fades while the new text rises in, and
 * the box glides to the new text's width, so whatever sits after it moves smoothly instead of jumping. The first
 * text is simply there, with no animation. A text too long for the room is cut short with "...".
 */
export function SwapText({ text, className }: { text: string; className?: string }) {
  const [layers, setLayers] = useState<{ current: string; leaving: string | null }>({
    current: text,
    leaving: null,
  });
  if (text !== layers.current) setLayers({ current: text, leaving: layers.current });

  // The old text is dropped once it has finished leaving.
  useEffect(() => {
    if (layers.leaving === null) return;
    const timer = setTimeout(() => setLayers((l) => ({ ...l, leaving: null })), SWAP_MS);
    return () => clearTimeout(timer);
  }, [layers.current, layers.leaving]);

  // The box is as wide as the current text really is (not as much as fits), and moves to a new width with a
  // transition. Only the width is written here: its height comes from the invisible line below.
  const box = useRef<HTMLSpanElement>(null);
  const current = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (box.current && current.current) {
      box.current.style.width = `${current.current.scrollWidth}px`;
    }
  }, [layers.current]);

  const swapping = layers.leaving !== null;
  return (
    <span
      ref={box}
      className={cn(
        "relative block min-w-0 overflow-hidden transition-[width] duration-200 ease-out",
        className,
      )}
    >
      {/* Takes no width, but gives the box the height of a line of text. */}
      <span aria-hidden className="invisible block w-0">
        &nbsp;
      </span>
      {layers.leaving !== null && (
        <span
          key={`leaving:${layers.leaving}`}
          aria-hidden
          className="absolute top-0 left-0 block max-w-full animate-out truncate duration-200 ease-out fade-out fill-mode-forwards slide-out-to-top-1"
        >
          {layers.leaving}
        </span>
      )}
      <span
        key={layers.current}
        ref={current}
        className={cn(
          "absolute top-0 left-0 block max-w-full truncate",
          swapping && "animate-in duration-200 ease-out fade-in slide-in-from-bottom-1",
        )}
      >
        {layers.current}
      </span>
    </span>
  );
}
