import {
  BellIcon,
  ClipboardCopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  GlobeIcon,
  PencilIcon,
  PinIcon,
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
import { actions, isPinned, sessionTitle, useStore } from "@/lib/store";
import { chatToMarkdown } from "@/lib/transcript";
import { BIONIC_SCALE, WEIGHT_SCALE, scaleIndex, weightIndex } from "@shared/bionic";
import { VERBOSITY_SCALE } from "@shared/detail";
import { useRef, useState } from "react";

import { AgentIcon } from "./agent-icon";
import { BionicControl, BionicWeightControl } from "./bionic-control";
import { NewChatButton } from "./new-chat-button";
import { Reveal } from "./reveal";
import { SessionPicker } from "./session-picker";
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
  const browserMcp = useStore((s) => s.browserMcp);
  const selectedAgentId = useStore((s) => s.selectedAgentId);
  const agentId = active?.agentId ?? selectedAgentId;
  const agent = useStore((s) => s.agents.find((a) => a.id === agentId));
  const marks = useStore((s) => s.marks);
  const cwd = useStore((s) => s.context?.cwd);
  const title = active ? sessionTitle(meta, state, marks) : "PolycarbonChat";
  const [renaming, setRenaming] = useState(false);
  const pinned = !!meta && isPinned(marks, meta);

  const copyChat = () => {
    if (!state) return;
    void navigator.clipboard.writeText(chatToMarkdown(title, state.items, cwd)).then(
      () => actions.notify("info", "Chat copied as Markdown."),
      () => actions.notify("error", "Could not copy the chat."),
    );
  };

  return (
    <header className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
      {/* Which agent this chat is with: its logo, or its name when it has no logo. */}
      {agent && <AgentIcon agent={agent} className="ml-1.5" />}
      {renaming && meta ? (
        <RenameField
          initial={title}
          onDone={(name) => {
            setRenaming(false);
            if (name !== null && name.trim() !== title) actions.renameChat(meta, name);
          }}
        />
      ) : (
        <h1
          className={`min-w-0 flex-1 truncate px-1.5 text-ui font-medium ${active ? "" : "text-muted-foreground"}`}
          title={meta ? "Double-click to rename" : undefined}
          onDoubleClick={() => meta && setRenaming(true)}
        >
          {title}
        </h1>
      )}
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
          {active && meta && (
            <>
              <DropdownMenuItem onSelect={() => setRenaming(true)}>
                <PencilIcon /> Rename chat
              </DropdownMenuItem>
              <DropdownMenuCheckboxItem
                checked={pinned}
                onCheckedChange={(pin) => actions.pinChat(meta, pin)}
              >
                <PinIcon /> Pin chat
              </DropdownMenuCheckboxItem>
              <DropdownMenuItem disabled={!state?.items.length} onSelect={copyChat}>
                <ClipboardCopyIcon /> Copy chat as Markdown
              </DropdownMenuItem>
            </>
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
          <DropdownMenuCheckboxItem
            checked={browserMcp}
            onCheckedChange={(enabled) => actions.setBrowserMcp(enabled)}
            onSelect={(e) => e.preventDefault()}
            textValue="Browser MCP"
          >
            <GlobeIcon />
            <span className="min-w-0">
              <span className="block">Browser MCP</span>
              <span className="block text-xs text-muted-foreground">
                {browserMcp ? "Open a new chat to use it" : "Off for all chats"}
              </span>
            </span>
          </DropdownMenuCheckboxItem>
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

/** The chat's title as a box to change it in. Enter keeps the change, Escape drops it, and leaving the box keeps it. */
function RenameField({
  initial,
  onDone,
}: {
  initial: string;
  /** The name typed, or null when the change was dropped. */
  onDone: (name: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  // Enter and Escape end the editing, and the box going away must not end it a second time.
  const finished = useRef(false);
  const finish = (name: string | null) => {
    if (finished.current) return;
    finished.current = true;
    onDone(name);
  };
  return (
    <input
      autoFocus
      value={value}
      aria-label="Chat name"
      maxLength={120}
      className="min-w-0 flex-1 rounded bg-accent px-1.5 py-0.5 text-ui font-medium outline-none ring-1 ring-ring"
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(value);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        }
      }}
    />
  );
}
