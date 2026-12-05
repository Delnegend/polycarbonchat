import { useEffect, useState } from "react";

import { Kbd } from "@/components/ui/kbd";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

import { Reveal } from "./reveal";

/**
 * The "Working" row. While the agent works it slides open to the row's own height; when idle it slides shut to
 * nothing (see `Reveal`), so the row's real font, line height and the user's zoom set its size.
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
        <span className={cn("min-w-0 truncate font-medium", active && "shimmer")}>{label}</span>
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
