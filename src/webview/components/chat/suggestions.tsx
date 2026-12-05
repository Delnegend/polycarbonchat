import { useEffect, useRef, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export type Suggestion = {
  id: string;
  label: string;
  detail?: string;
  icon: ReactNode;
};

/** The list that pops up above the composer for `@files` and `/commands`. */
export function Suggestions({
  items,
  active,
  onPick,
  onHover,
  title,
}: {
  items: Suggestion[];
  active: number;
  onPick: (item: Suggestion) => void;
  onHover: (index: number) => void;
  title: string;
}) {
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>("[data-active=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <div
      role="listbox"
      aria-label={title}
      className="absolute inset-x-0 bottom-full z-20 mb-2 overflow-hidden rounded-xl bg-popover shadow-floating"
    >
      <div className="px-3 pt-2 pb-1 text-xs font-medium text-faint">{title}</div>
      <div ref={list} className="max-h-64 overflow-y-auto p-1 pt-0">
        {items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={index === active}
            data-active={index === active}
            // Keep focus in the textarea while picking.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(item)}
            onMouseMove={() => onHover(index)}
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-ui",
              index === active && "bg-accent",
            )}
          >
            <span className="flex size-4 shrink-0 items-center justify-center text-faint">
              {item.icon}
            </span>
            <span className="min-w-0 shrink-0 truncate font-medium">{item.label}</span>
            {item.detail && (
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{item.detail}</span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
