import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatCost, formatTokens } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { SessionState } from "@shared/session";

export function ContextMeter({ usage }: { usage: SessionState["usage"] }) {
  if (!usage || usage.size <= 0) return null;
  const ratio = Math.min(usage.used / usage.size, 1);
  const radius = 6.5;
  const circumference = 2 * Math.PI * radius;
  const tone = ratio > 0.95 ? "text-bad" : ratio > 0.8 ? "text-warn" : "text-muted-foreground";
  const cost = usage.cost ? formatCost(usage.cost) : "";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn("flex h-7 shrink-0 items-center justify-center gap-1 px-1.5", tone)}
          role="img"
          aria-label={`Context used${cost ? `, cost so far ${cost}` : ""}`}
        >
          <svg viewBox="0 0 16 16" className="size-4 -rotate-90">
            <circle
              cx="8"
              cy="8"
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.2"
              strokeWidth="2"
            />
            <circle
              cx="8"
              cy="8"
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - ratio)}
            />
          </svg>
          {/* What the chat has cost so far, when the agent says. Left out when the box is narrow. */}
          {cost && <span className="hidden text-xs tabular-nums @sm:inline">{cost}</span>}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">
        {formatTokens(usage.used)} of {formatTokens(usage.size)} tokens · {Math.round(ratio * 100)}%
        {cost && ` · ${cost} so far`}
      </TooltipContent>
    </Tooltip>
  );
}
