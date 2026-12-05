import { HistoryIcon, Trash2Icon } from "lucide-react";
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
import { IconTip, useTipGuard } from "./icon-tip";
import { relativeTime } from "@/lib/format";
import { actions, allSessions, sessionTitle, useStore } from "@/lib/store";
import type { SessionMeta } from "@shared/protocol";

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

  const open_ = sessions.filter((s) => s.live);
  const earlier = sessions.filter((s) => !s.live);

  const row = (meta: SessionMeta) => {
    const agent = store.agents.find((a) => a.id === meta.agentId);
    const title = sessionTitle(meta, store.states[meta.sessionId]);
    return (
      <CommandItem
        key={meta.sessionId}
        value={`${title} ${agent?.name ?? ""} ${meta.sessionId}`}
        onSelect={() => {
          actions.openSession(meta);
          setOpen(false);
        }}
        className="group/row h-8 gap-2 py-0"
      >
        <span className="min-w-0 flex-1 truncate text-ui">{title}</span>
        <span className="w-20 shrink-0 truncate text-xs text-faint" title={agent?.name}>
          {agent?.name}
        </span>
        <span className="w-11 shrink-0 text-right text-xs whitespace-nowrap text-faint tabular-nums">
          {relativeTime(meta.updatedAt)}
        </span>
        {/* Always takes up its space, so showing the button on hover never moves anything. */}
        {canDelete(meta) ? (
          <button
            type="button"
            aria-label="Delete chat"
            tabIndex={-1}
            className="pointer-events-none flex size-5 shrink-0 items-center justify-center rounded text-faint opacity-0 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-data-[selected=true]/row:pointer-events-auto group-data-[selected=true]/row:opacity-100 hover:bg-accent hover:text-bad"
            onClick={(e) => {
              e.stopPropagation();
              actions.deleteSession(meta.sessionId);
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
            aria-label="Chat history"
            className="text-muted-foreground"
          >
            <HistoryIcon />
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
