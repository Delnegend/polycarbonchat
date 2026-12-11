import {
  ClipboardCopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  PencilIcon,
  PinIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { actions, isPinned, sessionTitle, useStore } from "@/lib/store";
import { chatToMarkdown } from "@/lib/transcript";
import { useRef, useState } from "react";

import { AgentIcon } from "./agent-icon";
import { NewChatButton } from "./new-chat-button";
import { SessionPicker } from "./session-picker";
import { SettingsSheet } from "./settings-sheet";

export function Header() {
  const active = useStore((s) => s.active);
  const meta = useStore((s) => (s.active ? s.metas[s.active.sessionId] : undefined));
  const state = useStore((s) => (s.active ? s.states[s.active.sessionId] : undefined));
  const surface = useStore((s) => s.surface);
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
      {(surface === "sidebar" || agentId || active) && (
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
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <SettingsSheet />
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
