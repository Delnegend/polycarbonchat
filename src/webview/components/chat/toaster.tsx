import { CircleAlertIcon, InfoIcon, XIcon } from "lucide-react";

import { dismissToast, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

import { Reveal } from "./reveal";

export function Toaster() {
  const toasts = useStore((s) => s.toasts);
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-14 z-50 flex flex-col items-center px-3">
      {toasts.map((t) => (
        <div key={t.id} className="w-full max-w-sm">
          {/* A dismissed toast fades and lifts away while the room it took closes up, so the ones below glide
              up into its place instead of jumping. `Reveal` also makes it unreachable while it leaves. */}
          <Reveal show={!t.closing} className="py-1">
            <div
              role={t.level === "error" ? "alert" : "status"}
              className={cn(
                "pointer-events-auto flex w-full animate-in items-start gap-2 rounded-xl bg-popover px-3 py-2 text-ui shadow-floating transition-transform duration-200 ease-out fade-in slide-in-from-top-2",
                t.closing && "-translate-y-2",
              )}
            >
              {t.level === "error" ? (
                <CircleAlertIcon className="mt-px size-4 shrink-0 text-bad" />
              ) : (
                <InfoIcon className="mt-px size-4 shrink-0 text-faint" />
              )}
              <span
                className={cn(
                  "min-w-0 flex-1 break-words",
                  t.level === "error" && "text-foreground",
                )}
              >
                {t.message}
              </span>
              <button
                type="button"
                aria-label="Dismiss"
                className="flex size-5 shrink-0 items-center justify-center rounded text-faint hover:bg-accent hover:text-foreground"
                onClick={() => dismissToast(t.id)}
              >
                <XIcon className="size-3.5" />
              </button>
            </div>
          </Reveal>
        </div>
      ))}
    </div>
  );
}
