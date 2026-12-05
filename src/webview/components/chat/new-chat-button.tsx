import { CheckIcon, PlusIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { actions, useStore } from "@/lib/store";

import { AgentIcon } from "./agent-icon";
import { IconTip, useTipGuard } from "./icon-tip";
import { StatusDot } from "./status-dot";

/**
 * The + button. With one agent it starts a new chat at once. With several, it opens a menu to pick which
 * agent the new chat is with (the current one is marked, and picking it starts a new chat too).
 */
export function NewChatButton() {
  const agents = useStore((s) => s.agents);
  const selectedId = useStore((s) => s.selectedAgentId ?? s.defaultAgentId);
  const { guard, onCloseAutoFocus } = useTipGuard();

  const button = (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="New chat"
      className="text-muted-foreground"
      onClick={agents.length > 1 ? undefined : () => actions.newChat()}
    >
      <PlusIcon />
    </Button>
  );

  if (agents.length <= 1) return <IconTip label="New chat">{button}</IconTip>;

  return (
    <DropdownMenu>
      <IconTip label="New chat with…" guard={guard}>
        <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      </IconTip>
      <DropdownMenuContent align="end" className="w-56" onCloseAutoFocus={onCloseAutoFocus}>
        <DropdownMenuLabel className="text-xs font-medium text-faint">
          New chat with
        </DropdownMenuLabel>
        {agents.map((agent) => (
          <DropdownMenuItem
            key={agent.id}
            className="gap-2"
            onSelect={() => actions.selectAgent(agent.id)}
          >
            {/* A fixed slot, so names line up whether or not an agent has a logo. */}
            <span className="flex size-4 shrink-0 items-center justify-center">
              <AgentIcon agent={agent} fallback="none" />
            </span>
            <span className="min-w-0 flex-1 truncate">{agent.name}</span>
            <StatusDot status={agent.status} />
            <CheckIcon
              className={
                agent.id === selectedId ? "size-3.5 shrink-0" : "size-3.5 shrink-0 opacity-0"
              }
            />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
