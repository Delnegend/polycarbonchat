import { COLOR_AGENT_ICON_IDS, resolveAgentIcon } from "@shared/agent-icons";
import type { AgentState } from "@shared/protocol";
import { useState } from "react";

import { AGENT_ICON_IMAGE, AGENT_ICON_SVG } from "@/lib/agent-icons";
import { cn } from "@/lib/utils";

type Props = {
  agent: Pick<AgentState, "name" | "icon">;
  /** What to show when the agent has no (working) icon: its name, or nothing. */
  fallback?: "name" | "none";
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
 * The agent's logo: a built-in one, or an image from a link. With neither (or if the image fails to load) it
 * shows the agent's name instead, so a chat never has a blank where the agent should be.
 */
export function AgentIcon({ agent, fallback = "name", className }: Props) {
  const resolved = resolveAgentIcon(agent.icon);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (resolved.kind === "builtin") {
    const colour = COLOR_AGENT_ICON_IDS.includes(resolved.id)
      ? AGENT_ICON_IMAGE[resolved.id]
      : undefined;
    if (colour) {
      return (
        <img
          src={colour}
          alt={agent.name}
          title={agent.name}
          className={cn("size-4 shrink-0 object-contain", className)}
        />
      );
    }
    const svg = AGENT_ICON_SVG[resolved.id];
    if (svg) {
      return (
        <span
          role="img"
          aria-label={agent.name}
          title={agent.name}
          className={cn("inline-flex size-4 shrink-0 text-foreground [&>svg]:size-full", className)}
          // Bundled, vetted artwork (see agent-icons.test.ts), never user input.
          dangerouslySetInnerHTML={{ __html: svg }}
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
  return fallback === "name" ? <Name agent={agent} className={className} /> : null;
}
