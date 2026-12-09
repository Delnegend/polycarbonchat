import { ChevronRightIcon, LayersIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import { currentActivity, summarizeActivity } from "@/lib/tools";
import { cn } from "@/lib/utils";
import type { SessionState, TimelineItem } from "@shared/session";

import { useSearchFocus } from "./chat-search";
import { CompactionRow, NoticeRow, ThoughtBlock } from "./messages";
import { ToolRow } from "./tool-row";

/** Several steps folded into one quiet line: "Explored 3 files, 2 searches · Ran 2 commands". */
export function ActivityGroup({
  items,
  session,
  cwd,
  pendingToolIds,
}: {
  items: TimelineItem[];
  session: SessionState;
  cwd: string | undefined;
  pendingToolIds: Set<string>;
}) {
  const live = currentActivity(items, cwd, session.subagents);
  const [open, setOpen] = useState(false);
  // A match of the chat search inside this group opens it.
  const searched = useSearchFocus();
  useEffect(() => {
    if (searched && items.some((i) => i.id === searched)) setOpen(true);
  }, [searched, items]);

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="group/tool flex w-full cursor-pointer items-center gap-2 rounded-md py-1 text-left text-ui">
        <span className="flex size-4 shrink-0 items-center justify-center">
          {live ? (
            <Spinner className="size-3.5 text-faint" />
          ) : (
            <LayersIcon className="size-4 text-faint" />
          )}
        </span>
        {live ? (
          <span className="min-w-0 truncate font-medium shimmer">{live}</span>
        ) : (
          <span className="min-w-0 truncate font-medium">{summarizeActivity(items)}</span>
        )}
        <ChevronRightIcon
          className={cn(
            "ml-auto size-3.5 shrink-0 text-faint opacity-0 transition-all group-hover/tool:opacity-100",
            open && "rotate-90 opacity-100",
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="rail ml-[7px] flex flex-col pb-1">
          {items.map((item) => {
            switch (item.kind) {
              case "tool":
                return (
                  <ToolRow
                    key={item.id}
                    item={item}
                    session={session}
                    cwd={cwd}
                    awaitingPermission={pendingToolIds.has(item.id)}
                    nested
                  />
                );
              case "subagent":
                return (
                  <p key={item.id} className="py-1 text-ui text-muted-foreground">
                    Subagent
                    {session.subagents[item.sessionId]?.title
                      ? ` ${session.subagents[item.sessionId]?.title}`
                      : ""}
                  </p>
                );
              case "thought":
                return <ThoughtBlock key={item.id} item={item} />;
              case "notice":
                return <NoticeRow key={item.id} item={item} />;
              case "compaction":
                return <CompactionRow key={item.id} item={item} />;
              default:
                return null;
            }
          })}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
