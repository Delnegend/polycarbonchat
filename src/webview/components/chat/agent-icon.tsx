import { COLOR_AGENT_ICON_IDS, resolveAgentIcon } from "@shared/agent-icons";
import type { AgentState } from "@shared/protocol";
import { BotIcon } from "lucide-react";
import { useState } from "react";

import { AGENT_ICON_IMAGE } from "@/lib/agent-icons";
import { cn } from "@/lib/utils";

type Props = {
  agent: Pick<AgentState, "name" | "icon">;
  /** What to show when the agent has no working logo. */
  fallback?: "name" | "generic" | "none";
  className?: string;
};

function Name({ agent, className }: { agent: Props["agent"]; className?: string }) {
  return (
    <span
      className={cn(
        "max-w-28 min-w-0 shrink-0 truncate text-xs font-medium text-muted-foreground",
        className,
      )}
      title={agent.name}
    >
      {agent.name}
    </span>
  );
}

/**
 * The agent's logo: a built-in one, or an image from a link. Without a working logo, shows the requested fallback.
 */
export function AgentIcon({ agent, fallback = "name", className }: Props) {
  const resolved = resolveAgentIcon(agent.icon);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (resolved.kind === "builtin") {
    const image = AGENT_ICON_IMAGE[resolved.id];
    if (image && COLOR_AGENT_ICON_IDS.includes(resolved.id)) {
      return (
        <img
          src={image}
          alt={agent.name}
          title={agent.name}
          className={cn("size-4 shrink-0 object-contain", className)}
        />
      );
    }
    if (image) {
      return (
        <span
          role="img"
          aria-label={agent.name}
          title={agent.name}
          className={cn("inline-flex size-4 shrink-0 bg-current text-foreground", className)}
          style={{ mask: `url("${image}") center / contain no-repeat` }}
        />
      );
    }
  }
  if (resolved.kind === "image" && failedSrc !== resolved.src) {
    return (
      <img
        src={resolved.src}
        alt={agent.name}
        title={agent.name}
        className={cn("size-4 shrink-0 rounded-[3px] object-contain", className)}
        onError={() => setFailedSrc(resolved.src)}
      />
    );
  }
  if (fallback === "generic") {
    return (
      <span role="img" aria-label={agent.name} title={agent.name} className="inline-flex shrink-0">
        <BotIcon aria-hidden className={cn("size-4 text-faint", className)} />
      </span>
    );
  }
  return fallback === "name" ? <Name agent={agent} className={className} /> : null;
}
