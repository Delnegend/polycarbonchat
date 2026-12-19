import { BotIcon, ChevronRightIcon, CircleAlertIcon, SquareIcon } from "lucide-react";
import { useState } from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import { actions } from "@/lib/store";
import { projectTimeline, type ToolItem } from "@/lib/timeline";
import { toolView } from "@/lib/tools";
import { cn } from "@/lib/utils";
import type { Detail } from "@shared/detail";
import {
  subagentIdsOf,
  type SessionState,
  type SubagentState,
  type TimelineItem,
} from "@shared/session";

import {
  AssistantMessage,
  CompactionRow,
  ErrorCard,
  InterruptedRow,
  NoticeRow,
  RecapRow,
  ReminderRow,
  ThoughtBlock,
  UserMessage,
} from "./messages";
import { ActivityGroup } from "./tool-group";
import { ToolRow } from "./tool-row";

type Shared = {
  session: SessionState;
  cwd: string | undefined;
  detail: Detail;
  pendingToolIds: Set<string>;
};

export function ItemView({
  item,
  open,
  nested = false,
  finalReplies,
  onRestartAgent,
  ...shared
}: Shared & {
  item: TimelineItem;
  open: boolean;
  /** The replies that end a turn (see `finalReplyIds`). Only they get the line with the copy button under them. */
  finalReplies?: ReadonlySet<string>;
  /** Shown inside a subagent, whose first message is the task it was given rather than something the user wrote. */
  nested?: boolean;
  onRestartAgent?: (() => void) | undefined;
}) {
  const { session, cwd, pendingToolIds } = shared;
  switch (item.kind) {
    case "user":
      return nested ? (
        <TaskPrompt text={item.text} />
      ) : (
        <UserMessage item={item} session={session} />
      );
    case "assistant":
      return <AssistantMessage item={item} status={!nested && !!finalReplies?.has(item.id)} />;
    case "thought":
      return <ThoughtBlock item={item} defaultOpen={open} />;
    case "tool": {
      const subs = subagentIdsOf(item).flatMap((id) => session.subagents[id] ?? []);
      if (subs.length === 0) {
        return (
          <ToolRow
            item={item}
            session={session}
            cwd={cwd}
            awaitingPermission={pendingToolIds.has(item.id)}
            defaultOpen={open}
          />
        );
      }
      return subs.map((sub) => (
        <SubagentBlock key={sub.id} sub={sub} tool={item} defaultOpen={open} {...shared} />
      ));
    }
    case "subagent": {
      const sub = session.subagents[item.sessionId];
      return sub ? <SubagentBlock sub={sub} tool={null} defaultOpen={open} {...shared} /> : null;
    }
    case "error":
      return <ErrorCard item={item} onRestart={onRestartAgent} />;
    case "notice":
      return <NoticeRow item={item} />;
    case "interrupted":
      return <InterruptedRow />;
    case "recap":
      return <RecapRow item={item} />;
    case "reminder":
      return <ReminderRow item={item} />;
    case "injected_context":
      return null;
    case "compaction":
      return <CompactionRow item={item} />;
  }
}

function TaskPrompt({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <p className="line-clamp-4 text-ui whitespace-pre-wrap text-muted-foreground select-text">
      <span className="font-medium text-foreground">Task </span>
      {text}
    </p>
  );
}

/** A subagent: one line saying what it is and whether it is working, with its own steps folded underneath. */
function SubagentBlock({
  sub,
  tool,
  defaultOpen,
  ...shared
}: Shared & {
  sub: SubagentState;
  /** The tool call that handed it the task, when the agent says which one. */
  tool: ToolItem | null;
  defaultOpen: boolean;
}) {
  const toolRunning = tool?.status === "pending" || tool?.status === "in_progress";
  // Agents that never report a state are taken as working for as long as the tool call that started them is.
  const active = sub.work === "running" || (sub.work === null && toolRunning);
  const needsYou = sub.work === "requires_action";
  const failed = tool?.status === "failed" || sub.stopReason === "error" || sub.error !== null;
  const asking = sub.view.items.some((i) => i.kind === "tool" && shared.pendingToolIds.has(i.id));

  const name = sub.title ?? (tool ? toolView(tool, shared.cwd).subject : undefined);
  const hasBody = sub.view.items.length > 0 || !!sub.description;

  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = hasBody && (userOpen ?? (defaultOpen || asking));

  return (
    <Collapsible open={open} onOpenChange={setUserOpen} className="min-w-0">
      <div className="flex items-center gap-1">
        <CollapsibleTrigger
          disabled={!hasBody}
          className={cn(
            "group/tool flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left text-ui",
            hasBody && "cursor-pointer",
          )}
        >
          <span className="flex size-4 shrink-0 items-center justify-center">
            {active ? (
              <Spinner className="size-3.5 text-faint" />
            ) : failed ? (
              <CircleAlertIcon className="size-4 text-bad" />
            ) : (
              <BotIcon className="size-4 text-faint" />
            )}
          </span>
          <span className={cn("shrink-0 font-medium", active && "shimmer", failed && "text-bad")}>
            Subagent
          </span>
          {name && (
            <span className="min-w-0 truncate text-muted-foreground" title={name}>
              {name}
            </span>
          )}
          {needsYou && <span className="shrink-0 text-warn">Needs your input</span>}
          {hasBody && (
            <ChevronRightIcon
              className={cn(
                "ml-auto size-3.5 shrink-0 text-faint opacity-0 transition-all group-hover/tool:opacity-100",
                open && "rotate-90 opacity-100",
              )}
            />
          )}
        </CollapsibleTrigger>
        {sub.cancellable && active && (
          <button
            type="button"
            aria-label="Stop this subagent"
            title="Stop this subagent"
            className="flex size-5 shrink-0 items-center justify-center rounded text-faint hover:bg-accent hover:text-foreground"
            onClick={() => actions.cancel(shared.session.id, sub.id)}
          >
            <SquareIcon className="size-3 fill-current" />
          </button>
        )}
      </div>
      <CollapsibleContent>
        <div className="rail ml-1.75 flex flex-col gap-2 pb-1">
          {sub.description && sub.description !== name && (
            <p className="text-ui text-muted-foreground">{sub.description}</p>
          )}
          <ChildTimeline sub={sub} active={active} {...shared} />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function ChildTimeline({
  sub,
  active,
  ...shared
}: Shared & { sub: SubagentState; active: boolean }) {
  const blocks = projectTimeline(sub.view.items, shared.detail, active);
  return blocks.map((block) =>
    block.type === "group" ? (
      <ActivityGroup
        key={block.id}
        items={block.items}
        session={shared.session}
        cwd={shared.cwd}
        pendingToolIds={shared.pendingToolIds}
      />
    ) : (
      <ItemView key={block.item.id} item={block.item} open={block.open} nested {...shared} />
    ),
  );
}
