import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/** How long the old text takes to leave and the new to arrive. */
const SWAP_MS = 240;

/** The shimmer's period (the `shimmer` utility runs 2s unless told otherwise). */
const SHIMMER_MS = 2000;

/** Where in its sweep the shimmer is now, as a negative delay, so a text that appears joins the sweep already under way. */
const shimmerPhase = () => -(Date.now() % SHIMMER_MS);

type Layer = { text: string; phase: number };

/**
 * Text that changes with a short animation: the old text rolls up out of the box and the new text rolls in from
 * below, a full line each so the two never overlap (see `animate-swap-out` in index.css), and the box glides to the
 * new text's width, so whatever sits after it moves smoothly instead of jumping. The first text is simply there,
 * with no animation. A text too long for the room is cut short with "...".
 *
 * `textClassName` styles the words themselves. Effects that clip a background to the text (`shimmer`) must go
 * there and not on the box: a background clipped to text is painted where the text rests, not where it has been
 * moved to, so on the box the old and new words would be painted on top of each other whatever they animate.
 */
export function SwapText({
  text,
  className,
  textClassName,
}: {
  text: string;
  className?: string;
  textClassName?: string;
}) {
  const [layers, setLayers] = useState<{ current: Layer; leaving: Layer | null }>(() => ({
    current: { text, phase: shimmerPhase() },
    leaving: null,
  }));
  if (text !== layers.current.text) {
    setLayers({ current: { text, phase: shimmerPhase() }, leaving: layers.current });
  }

  useEffect(() => {
    // The old text is dropped once it has finished leaving.
    if (layers.leaving === null) return;
    const timer = setTimeout(() => setLayers((l) => ({ ...l, leaving: null })), SWAP_MS);
    return () => clearTimeout(timer);
  }, [layers.current, layers.leaving]);

  // The box is as wide as the current text really is (not as much as fits), and moves to a new width with a
  // transition. Only the width is written here: its height comes from the invisible line below.
  // The width is that of the word itself, which no clipping by the layers around it can change.
  const box = useRef<HTMLSpanElement>(null);
  const currentWord = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (box.current && currentWord.current) {
      box.current.style.width = `${Math.ceil(currentWord.current.getBoundingClientRect().width)}px`;
    }
  }, [layers.current.text]);

  const swapping = layers.leaving !== null;
  // While the box is still moving to its new width it is narrower than a longer text, which would show "..." for
  // a moment: cut the text plainly instead, and let "..." come back once it has settled.
  const word = (layer: Layer, ref?: React.Ref<HTMLSpanElement>) => (
    // As wide as the text itself whatever the room, so its width can be measured, and a shimmer covers all of it.
    <span
      ref={ref}
      className={cn("block w-max", textClassName)}
      style={{ animationDelay: `${layer.phase}ms` }}
    >
      {layer.text}
    </span>
  );
  return (
    <span
      ref={box}
      className={cn(
        "relative block min-w-0 overflow-hidden transition-[width] duration-240 ease-out",
        className,
      )}
    >
      {/* Takes no width, but gives the box the height of a line of text. */}
      <span aria-hidden className="invisible block w-0">
        &nbsp;
      </span>
      {layers.leaving !== null && (
        <span
          key={`leaving:${layers.leaving.text}`}
          aria-hidden
          className="absolute top-0 left-0 block max-w-full animate-swap-out truncate text-clip"
        >
          {word(layers.leaving)}
        </span>
      )}
      <span
        key={layers.current.text}
        className={cn(
          "absolute top-0 left-0 block max-w-full truncate",
          swapping && "animate-swap-in text-clip",
        )}
      >
        {word(layers.current, currentWord)}
      </span>
    </span>
  );
}
