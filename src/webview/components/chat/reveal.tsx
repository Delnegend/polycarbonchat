import { useEffect, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Keeps showing the last value for a moment after it goes away, so something can animate out instead of
 * vanishing with its content.
 */
export function useHeld<T>(value: T | null | undefined, ms = 220): T | null {
  const [held, setHeld] = useState<T | null>(value ?? null);
  useEffect(() => {
    if (value != null) {
      setHeld(value);
      return;
    }
    const timer = setTimeout(() => setHeld(null), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return value ?? held;
}

/**
 * Slides its content open to its own height and shut to nothing. A grid row animates between `0fr` and `1fr`, so
 * the browser measures the real content and no size is written down. It stays in the page while shut (at zero
 * height, unreachable by keyboard and screen readers), so there is always something to animate from.
 *
 * The padding is inside the clipped area on purpose: it leaves room for the cards' soft shadows, and it is the
 * spacing between stacked items, so a shut item leaves no gap behind.
 */
export function Reveal({
  show,
  className,
  children,
}: {
  show: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      aria-hidden={!show}
      inert={!show}
      className={cn(
        "-mx-1.5 grid transition-[grid-template-rows,opacity] duration-200 ease-out",
        show ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0 select-none",
      )}
    >
      <div className="min-h-0 overflow-hidden px-1.5">
        <div className={cn("pt-1 pb-1.5", className)}>{children}</div>
      </div>
    </div>
  );
}
