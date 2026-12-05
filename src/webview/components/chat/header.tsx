import { EllipsisIcon, ExternalLinkIcon, RotateCcwIcon, SettingsIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { detailPresetIds, detailPresets, isDetailPreset } from "@shared/detail";
import { actions, sessionTitle, useStore } from "@/lib/store";

import { AgentIcon } from "./agent-icon";
import { NewChatButton } from "./new-chat-button";
import { SessionPicker } from "./session-picker";

export function Header() {
  const active = useStore((s) => s.active);
  const meta = useStore((s) => (s.active ? s.metas[s.active.sessionId] : undefined));
  const state = useStore((s) => (s.active ? s.states[s.active.sessionId] : undefined));
  const surface = useStore((s) => s.surface);
  const detail = useStore((s) => s.detail);
  const selectedAgentId = useStore((s) => s.selectedAgentId);
  const agentId = active?.agentId ?? selectedAgentId;
  const agent = useStore((s) => s.agents.find((a) => a.id === agentId));
  const title = active ? sessionTitle(meta, state) : "Cairn";

  return (
    <header className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
      {/* Which agent this chat is with: its logo, or its name when it has no logo. */}
      {agent && <AgentIcon agent={agent} className="ml-1.5" />}
      <h1
        className={`min-w-0 flex-1 truncate px-1.5 text-ui font-medium ${active ? "" : "text-muted-foreground"}`}
      >
        {title}
      </h1>
      <SessionPicker />
      <NewChatButton />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="More"
            className="text-muted-foreground"
          >
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {surface === "sidebar" && (
            <DropdownMenuItem onSelect={() => actions.openInEditor()}>
              <ExternalLinkIcon /> Open in editor
            </DropdownMenuItem>
          )}
          {agentId && (
            <DropdownMenuItem onSelect={() => actions.restartAgent(agentId)}>
              <RotateCcwIcon /> Restart agent
            </DropdownMenuItem>
          )}
          {active && (
            <DropdownMenuItem onSelect={() => actions.closeSession(active.sessionId)}>
              <XIcon /> Close this chat
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs font-medium text-faint">
            Timeline detail
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={detail}
            onValueChange={(value) => isDetailPreset(value) && actions.setDetail(value)}
          >
            {detailPresetIds.map((id) => (
              <DropdownMenuRadioItem key={id} value={id} title={detailPresets[id].description}>
                {detailPresets[id].label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => actions.openSettings()}>
            <SettingsIcon /> Agent settings
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
