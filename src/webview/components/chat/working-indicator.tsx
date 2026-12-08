import { useEffect, useRef, useState } from "react";

import { Kbd } from "@/components/ui/kbd";
import { formatDuration } from "@/lib/format";
import { statusWord } from "@/lib/status-words";
import { cn } from "@/lib/utils";

import { Reveal } from "./reveal";
import { SwapText } from "./swap-text";

/**
 * The status row. While the agent works it slides open to the row's own height; when idle it slides shut to
 * nothing (see `Reveal`), so the row's real font, line height and the user's zoom set its size. Unless `label`
 * says what the agent is doing, it shows a playful word that changes every few seconds ("Percolating…"), with a
 * short swap animation each time (see `SwapText`).
 */
export function WorkingIndicator({
  active,
  since,
  label,
}: {
  active: boolean;
  since: number | null;
  label?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  // The turn's start is forgotten the moment it ends, but the row takes a moment to close: keep its word steady.
  const began = useRef(0);
  if (since !== null) began.current = since;

  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [active]);

  return (
    <Reveal show={active} className="py-0">
      <div
        role={active ? "status" : undefined}
        className="flex items-center gap-2 px-3 py-1 text-ui text-muted-foreground"
      >
        <span className="flex size-4 items-center justify-center">
          <span
            className={cn("size-1.5 rounded-full bg-foreground/60", active && "animate-pulse")}
          />
        </span>
        <SwapText
          text={label ?? statusWord(began.current, since === null ? 0 : now - since)}
          className="font-medium"
          // On the words, not on the box that holds the moving old and new word (see `SwapText`).
          textClassName={cn(active && "shimmer")}
        />
        {since !== null && (
          <span className="shrink-0 tabular-nums">{formatDuration(now - since)}</span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-faint">
          <Kbd>Esc</Kbd> to stop
        </span>
      </div>
    </Reveal>
  );
}
