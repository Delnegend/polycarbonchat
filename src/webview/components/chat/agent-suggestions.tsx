import { resolveAgentIcon } from "@shared/agent-icons";
import { CheckIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { actions, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

import { AgentIcon } from "./agent-icon";

const displayPath = (path?: string) =>
  path && /[\\/]/.test(path) ? `Found at ${path}` : undefined;

/**
 * Agents found on this computer, as a grid of cards: tap one to tick or untick it. The new ones are ticked to begin
 * with, so adding everything is one click. Ones that are already set up are shown too, ticked and locked, so the grid
 * is everything that was found. Hidden when there is nothing left to add.
 */
export function AgentSuggestions() {
  const suggestions = useStore((s) => s.suggestions);
  // The ones the user took the tick off. Remembering what is off, not what is on, keeps a newly found agent ticked.
  const [off, setOff] = useState<string[]>([]);

  // Looked for each time the start page opens, so an agent installed a moment ago shows up.
  useEffect(() => actions.scanAgents(), []);

  const fresh = (suggestions ?? []).filter((a) => !a.added);
  if (!suggestions || fresh.length === 0) return null;
  const chosen = fresh.filter((a) => !off.includes(a.id)).map((a) => a.id);

  return (
    <section
      aria-label="Agents found on this computer"
      className="flex w-full flex-col gap-3 rounded-lg border bg-layer-1 px-3 py-3 text-ui"
    >
      <div>
        <div className="font-medium">Found on this computer</div>
        <div className="text-xs text-muted-foreground">
          {suggestions.length > fresh.length
            ? "Add the ones you want to use here."
            : "Add the agents you want to use here."}
        </div>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2">
        {suggestions.map((agent) => (
          <li key={agent.id} className="flex">
            <label
              // Only said on hover, and only when the PATH did not find it: that is when it matters which copy it is.
              title={displayPath(agent.foundPath ?? agent.command)}
              className={cn(
                "relative flex w-full flex-col items-center gap-2 rounded-lg border px-2 pt-4 pb-3 text-center transition-colors has-checked:border-foreground/40 has-checked:bg-accent/50 has-focus-visible:ring-2 has-focus-visible:ring-ring/50",
                agent.added ? "cursor-default opacity-60" : "cursor-pointer hover:bg-accent",
              )}
            >
              <input
                type="checkbox"
                className="peer sr-only"
                disabled={agent.added}
                checked={agent.added || !off.includes(agent.id)}
                onChange={(e) =>
                  setOff((now) =>
                    e.target.checked ? now.filter((id) => id !== agent.id) : [...now, agent.id],
                  )
                }
              />
              <span
                aria-hidden
                className="absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full border text-transparent transition-colors peer-checked:border-transparent peer-checked:bg-foreground peer-checked:text-background"
              >
                <CheckIcon className="size-3" strokeWidth={3} />
              </span>
              <Logo agent={agent} />
              <span className="w-full truncate font-medium">{agent.name}</span>
              {/* In the corner, not under the name: a line there makes this card taller than the others in its row. */}
              {agent.added && (
                <span className="absolute top-1.5 left-2 text-[11px] text-faint">Added</span>
              )}
            </label>
          </li>
        ))}
      </ul>
      <div className="flex justify-end gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => actions.dismissAgents(fresh.map((a) => a.id))}
        >
          No thanks
        </Button>
        <Button size="sm" disabled={chosen.length === 0} onClick={() => actions.addAgents(chosen)}>
          Add {chosen.length === fresh.length ? "all" : "selected"}
          {chosen.length > 0 && ` (${chosen.length})`}
        </Button>
      </div>
    </section>
  );
}

/** The agent's logo at card size. An agent with no logo gets its first letter, so every card has a picture. */
function Logo({ agent }: { agent: { name: string; icon: string | null } }) {
  if (resolveAgentIcon(agent.icon).kind === "none") {
    return (
      <span
        aria-hidden
        className="flex size-8 items-center justify-center rounded-lg bg-muted text-base font-semibold text-muted-foreground"
      >
        {agent.name.trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  return <AgentIcon agent={agent} fallback="none" className="size-8" />;
}
