import type { AgentState } from "@shared/protocol";

import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/** A small coloured dot for an agent's state: green when ready, amber when it needs sign-in, red on error. */
export function StatusDot({
  status,
  className,
}: {
  status: AgentState["status"];
  className?: string;
}) {
  if (status === "starting") return <Spinner className={cn("size-3", className)} />;
  return (
    <span
      className={cn(
        "size-1.5 rounded-full",
        status === "ready" && "bg-ok",
        status === "idle" && "bg-faint",
        status === "auth_required" && "bg-warn",
        status === "error" && "bg-bad",
        className,
      )}
    />
  );
}
