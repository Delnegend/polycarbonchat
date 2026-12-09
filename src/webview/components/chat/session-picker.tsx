import { HistoryIcon, PinIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { chatActivity } from "@/lib/activity";
import { relativeTime } from "@/lib/format";
import { actions, allSessions, isPinned, sessionTitle, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { SessionMeta } from "@shared/protocol";
import { IconTip, useTipGuard } from "./icon-tip";

import { AgentIcon } from "./agent-icon";

/** Chat history: open chats first, then whatever the agents remember from earlier. */
export function SessionPicker() {
  const [open, setOpen] = useState(false);
  const { guard, onCloseAutoFocus } = useTipGuard();
  const store = useStore();
  const sessions = allSessions(store);
  const canDelete = (meta: SessionMeta) =>
    !!store.agents.find((a) => a.id === meta.agentId)?.capabilities?.sessionCapabilities?.delete;
  const listing = Object.values(store.listing).some(Boolean);
  const agentIds = store.agents.filter((a) => a.status === "ready").map((a) => a.id);

  useEffect(() => {
    if (!open) return;
    for (const id of agentIds) actions.listSessions(id);
    // Refresh only when the list is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pinned = sessions.filter((s) => isPinned(store.marks, s));
  const open_ = sessions.filter((s) => s.live && !isPinned(store.marks, s));
  const earlier = sessions.filter((s) => !s.live && !isPinned(store.marks, s));
  // Another chat that is waiting for the user is worth a mark on the button, since it is out of sight.
  const waiting = sessions.some(
    (s) =>
      s.sessionId !== store.active?.sessionId &&
      chatActivity(store.states[s.sessionId]) === "needs-you",
  );

  const row = (meta: SessionMeta) => {
    const agent = store.agents.find((a) => a.id === meta.agentId);
    const agentName = agent?.name ?? meta.agentId;
    const title = sessionTitle(meta, store.states[meta.sessionId], store.marks);
    const activity = chatActivity(store.states[meta.sessionId]);
    const pin = isPinned(store.marks, meta);
    return (
      <CommandItem
        key={meta.sessionId}
        value={`${title} ${agentName} ${meta.sessionId}`}
        onSelect={() => {
          actions.openSession(meta);
          setOpen(false);
        }}
        className="group/row h-8 gap-2 py-0"
      >
        <AgentIcon agent={agent ?? { name: agentName, icon: null }} fallback="generic" />
        <span className="min-w-0 flex-1 truncate text-ui">{title}</span>
        {activity === "needs-you" && (
          <span
            role="img"
            aria-label="Needs your answer"
            title="Needs your answer"
            className="size-2 shrink-0 rounded-full bg-warn"
          />
        )}
        {activity === "working" && <Spinner className="size-3 shrink-0 text-faint" />}
        <span className="w-11 shrink-0 text-right text-xs whitespace-nowrap text-faint tabular-nums">
          {relativeTime(meta.updatedAt)}
        </span>
        <button
          type="button"
          aria-label={pin ? "Unpin chat" : "Pin chat"}
          aria-pressed={pin}
          title={pin ? "Unpin" : "Pin to the top"}
          tabIndex={-1}
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded text-faint hover:bg-accent hover:text-foreground",
            pin
              ? "text-foreground"
              : "pointer-events-none opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-data-[selected=true]/row:pointer-events-auto group-data-[selected=true]/row:opacity-100",
          )}
          onClick={(e) => {
            e.stopPropagation();
            actions.pinChat(meta, !pin);
          }}
        >
          <PinIcon className={cn("size-3.5", pin && "fill-current")} />
        </button>
        {/* Always takes up its space, so showing the button on hover never moves anything. */}
        {canDelete(meta) ? (
          <button
            type="button"
            aria-label="Delete chat"
            tabIndex={-1}
            className="pointer-events-none flex size-5 shrink-0 items-center justify-center rounded text-faint opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-data-[selected=true]/row:pointer-events-auto group-data-[selected=true]/row:opacity-100 hover:bg-accent hover:text-bad"
            onClick={(e) => {
              e.stopPropagation();
              actions.deleteSession(meta.agentId, meta.sessionId);
            }}
          >
            <Trash2Icon className="size-3.5" />
          </button>
        ) : (
          <span className="size-5 shrink-0" />
        )}
      </CommandItem>
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <IconTip label="Chat history" guard={guard}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={waiting ? "Chat history, a chat is waiting for you" : "Chat history"}
            className="relative text-muted-foreground"
          >
            <HistoryIcon />
            {waiting && (
              <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-warn ring-2 ring-background" />
            )}
          </Button>
        </PopoverTrigger>
      </IconTip>
      <PopoverContent
        align="end"
        className="w-[min(22rem,calc(100vw-1.5rem))] rounded-xl p-0 shadow-floating"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <Command>
          <CommandInput placeholder="Search chats…" />
          <CommandList className="max-h-80">
            <CommandEmpty>
              {listing ? (
                <span className="inline-flex items-center gap-2">
                  <Spinner className="size-3.5" /> Loading
                </span>
              ) : (
                "No chats yet"
              )}
            </CommandEmpty>
            {pinned.length > 0 && <CommandGroup heading="Pinned">{pinned.map(row)}</CommandGroup>}
            {open_.length > 0 && <CommandGroup heading="Open">{open_.map(row)}</CommandGroup>}
            {earlier.length > 0 && (
              <CommandGroup heading="Earlier">{earlier.map(row)}</CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
