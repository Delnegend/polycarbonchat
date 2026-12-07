import {
  BellIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  RotateCcwIcon,
  SettingsIcon,
  Volume2Icon,
  XIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BIONIC_SCALE, WEIGHT_SCALE, scaleIndex, weightIndex } from "@shared/bionic";
import { VERBOSITY_SCALE } from "@shared/detail";
import { actions, sessionTitle, useStore } from "@/lib/store";

import { AgentIcon } from "./agent-icon";
import { NewChatButton } from "./new-chat-button";
import { SessionPicker } from "./session-picker";
import { BionicControl, BionicWeightControl } from "./bionic-control";
import { Reveal } from "./reveal";
import { VerbosityControl } from "./verbosity-control";

export function Header() {
  const active = useStore((s) => s.active);
  const meta = useStore((s) => (s.active ? s.metas[s.active.sessionId] : undefined));
  const state = useStore((s) => (s.active ? s.states[s.active.sessionId] : undefined));
  const surface = useStore((s) => s.surface);
  const detail = useStore((s) => s.detail);
  const bionic = useStore((s) => s.bionic);
  const weights = useStore((s) => s.bionicWeights);
  const alerts = useStore((s) => s.alerts);
  const selectedAgentId = useStore((s) => s.selectedAgentId);
  const agentId = active?.agentId ?? selectedAgentId;
  const agent = useStore((s) => s.agents.find((a) => a.id === agentId));
  const title = active ? sessionTitle(meta, state) : "PolycarbonChat";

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
        <DropdownMenuContent align="end" className="w-60">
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
          {/* The slider lives in a menu item so the keyboard can reach it: arrow keys move through the menu to
              it, and left and right change the level. The menu stays open while it is used. */}
          <DropdownMenuItem
            className="h-auto cursor-default flex-col items-stretch gap-0 py-2 focus:bg-transparent"
            onSelect={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!step) return;
              e.preventDefault();
              e.stopPropagation();
              const at = VERBOSITY_SCALE.indexOf(detail);
              const next =
                VERBOSITY_SCALE[Math.min(VERBOSITY_SCALE.length - 1, Math.max(0, at + step))];
              if (next) actions.setDetail(next);
            }}
          >
            <VerbosityControl />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="h-auto cursor-default flex-col items-stretch gap-0 py-2 focus:bg-transparent"
            onSelect={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!step) return;
              e.preventDefault();
              e.stopPropagation();
              const next =
                BIONIC_SCALE[
                  Math.min(BIONIC_SCALE.length - 1, Math.max(0, scaleIndex(bionic) + step))
                ];
              if (next !== undefined) actions.setBionic(next);
            }}
          >
            <BionicControl />
          </DropdownMenuItem>
          {/* The weights only matter while bionic reading is on, so they slide open with it and shut without it. One
              menu item for each, so the keyboard reaches each: arrows move between them, and left and right change
              the weight. While they are shut the items are disabled, so the keys skip them (the sliding shut hides them, so
              they are not dimmed too). */}
          <Reveal show={bionic > 0} className="py-0">
            {(["text", "bold"] as const).map((kind) => (
              <DropdownMenuItem
                key={kind}
                disabled={bionic <= 0}
                className="h-auto cursor-default flex-col items-stretch gap-0 py-1.5 focus:bg-transparent data-[disabled]:opacity-100"
                onSelect={(e) => e.preventDefault()}
                onKeyDown={(e) => {
                  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                  if (!step) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const next =
                    WEIGHT_SCALE[
                      Math.min(
                        WEIGHT_SCALE.length - 1,
                        Math.max(0, weightIndex(weights[kind]) + step),
                      )
                    ];
                  if (next !== undefined) actions.setBionicWeights({ ...weights, [kind]: next });
                }}
              >
                <BionicWeightControl kind={kind} />
              </DropdownMenuItem>
            ))}
          </Reveal>
          <DropdownMenuSeparator />
          {/* Kept open on a click, so both can be set in one visit. */}
          <DropdownMenuCheckboxItem
            checked={alerts.sound}
            onCheckedChange={(sound) => actions.setAlerts({ sound })}
            onSelect={(e) => e.preventDefault()}
          >
            <Volume2Icon /> Sound
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={alerts.notification}
            onCheckedChange={(notification) => actions.setAlerts({ notification })}
            onSelect={(e) => e.preventDefault()}
          >
            <BellIcon /> Desktop notification
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => actions.openSettings()}>
            <SettingsIcon /> Agent settings
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
