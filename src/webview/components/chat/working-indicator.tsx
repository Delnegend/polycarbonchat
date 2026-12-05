import { useEffect, useState } from "react";

import { Kbd } from "@/components/ui/kbd";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * The "Working" row. It is always in the page, and only fades in while the agent works: when idle it is the
 * same row, invisible. That way the space it needs comes from the row itself (its real font, line height and
 * the user's zoom), so it can appear and disappear without moving anything and no size has to be guessed.
 */
export function WorkingIndicator({
  active,
  since,
  label = "Working",
}: {
  active: boolean;
  since: number | null;
  label?: string;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [active]);

  return (
    <div
      role={active ? "status" : undefined}
      aria-hidden={!active}
      className={cn(
        "flex items-center gap-2 px-3 py-1 text-ui text-muted-foreground transition-opacity duration-200",
        !active && "pointer-events-none opacity-0 select-none",
      )}
    >
      <span className="flex size-4 items-center justify-center">
        <span className={cn("size-1.5 rounded-full bg-foreground/60", active && "animate-pulse")} />
      </span>
      <span className={cn("min-w-0 truncate font-medium", active && "shimmer")}>{label}</span>
      {since !== null && (
        <span className="shrink-0 tabular-nums">{formatDuration(now - since)}</span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-faint">
        <Kbd>Esc</Kbd> to stop
      </span>
    </div>
  );
}
