import {
  BrainIcon,
  ChevronRightIcon,
  InfoIcon,
  NotebookPenIcon,
  NotebookTextIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";

import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker";
import { Message, MessageContent } from "@/components/ui/message";
import { Spinner } from "@/components/ui/spinner";
import { formatDuration, relativeTime } from "@/lib/format";
import { actions, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { streamedWarning } from "@/lib/warning";
import type { SessionState, TimelineItem } from "@shared/session";

import { AttachmentCard } from "./attachment-card";
import { useSearchFocus, useSearchOpen } from "./chat-search";
import { Markdown } from "./markdown";
import { AssistantStatus, UserStatus } from "./message-status";

type Item<K extends TimelineItem["kind"]> = Extract<TimelineItem, { kind: K }>;

export function UserMessage({ item, session }: { item: Item<"user">; session: SessionState }) {
  const cwd = useStore((s) => s.context?.cwd);
  return (
    <Message align="end">
      <MessageContent className="group/status items-end">
        {item.attachments.length > 0 && (
          <div className="flex max-w-[85%] flex-wrap items-start justify-end gap-1.5">
            {item.attachments.map((a, index) => (
              <AttachmentCard
                key={index}
                attachment={a}
                cwd={cwd}
                onOpen={
                  a.type === "image"
                    ? undefined
                    : () =>
                        actions.openFile(a.path, a.type === "selection" ? a.startLine : undefined)
                }
              />
            ))}
          </div>
        )}
        {item.text.trim() && (
          <Bubble variant="muted" align="end" className="max-w-[88%]">
            <BubbleContent className="rounded-[10px]">
              <Markdown text={item.text} />
            </BubbleContent>
          </Bubble>
        )}
        {item.text.trim() && <UserStatus item={item} session={session} />}
      </MessageContent>
    </Message>
  );
}

export function AssistantMessage({
  item,
  status = true,
}: {
  item: Item<"assistant">;
  /** Show the status line under it. Left out inside a subagent, to keep that compact. */
  status?: boolean;
}) {
  const text = item.text;
  const warning = streamedWarning(text);
  if (warning !== null) {
    return (
      <Message>
        <MessageContent>
          <WarningCard message={warning} />
        </MessageContent>
      </Message>
    );
  }
  return (
    <Message>
      <MessageContent className="group/status">
        {text && <Markdown text={text} bionic />}
        {item.images.map((image, index) => (
          <img
            key={index}
            alt=""
            src={`data:${image.mimeType};base64,${image.data}`}
            className="max-h-80 max-w-full self-start rounded-lg border"
          />
        ))}
        {status && text.trim() && <AssistantStatus item={item} />}
      </MessageContent>
    </Message>
  );
}

export function ThoughtBlock({
  item,
  defaultOpen = false,
}: {
  item: Item<"thought">;
  defaultOpen?: boolean;
}) {
  const finished = item.endedAt !== undefined;
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const hasText = item.text.trim().length > 0;
  const searched = useSearchFocus();
  const { open: searchedOpen, onOpenChange } = useSearchOpen(searched === item.id && hasText);
  const open = userOpen ?? (searchedOpen || defaultOpen || !finished);

  return (
    <Collapsible
      open={open && hasText}
      onOpenChange={(o) => {
        onOpenChange(o);
        setUserOpen(o);
      }}
    >
      <CollapsibleTrigger
        disabled={!hasText}
        className="group/tool flex w-full cursor-pointer items-center gap-2 rounded-md py-1 text-left text-ui"
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          {finished ? (
            <BrainIcon className="size-4 text-faint" />
          ) : (
            <Spinner className="size-3.5 text-faint" />
          )}
        </span>
        <span className={cn("font-medium", !finished && "shimmer")}>
          {finished ? "Thought" : "Thinking"}
        </span>
        {finished && (
          <span className="text-muted-foreground tabular-nums">
            for {formatDuration((item.endedAt ?? item.startedAt) - item.startedAt)}
          </span>
        )}
        {hasText && (
          <ChevronRightIcon
            className={cn(
              "ml-auto size-3.5 shrink-0 text-faint opacity-0 transition-all group-hover/tool:opacity-100",
              open && "rotate-90 opacity-100",
            )}
          />
        )}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="rail ml-[7px] pb-1 text-muted-foreground">
          <Markdown text={item.text} className="text-[13px]" />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Like the error card, in the warning colour: for a problem the agent reported as a plain reply, such as a quota. */
function WarningCard({ message }: { message: string }) {
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-lg border border-warn/30 bg-warn/8 px-3 py-2.5 text-ui"
    >
      <TriangleAlertIcon className="mt-px size-4 shrink-0 text-warn" />
      <div className="min-w-0 flex-1">
        <div className="font-medium text-warn">Warning</div>
        <div className="mt-0.5 break-words whitespace-pre-wrap text-muted-foreground select-text">
          {message}
        </div>
      </div>
    </div>
  );
}

export function ErrorCard({ item, onRestart }: { item: Item<"error">; onRestart?: () => void }) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-bad/30 bg-bad/8 px-3 py-2.5 text-ui">
      <TriangleAlertIcon className="mt-px size-4 shrink-0 text-bad" />
      <div className="min-w-0 flex-1">
        <div className="font-medium text-bad">Something went wrong</div>
        <div className="mt-0.5 break-words whitespace-pre-wrap text-muted-foreground select-text">
          {item.message}
        </div>
      </div>
      {onRestart && (
        <Button variant="outline" size="xs" onClick={onRestart} className="shrink-0">
          <RotateCcwIcon /> Restart agent
        </Button>
      )}
    </div>
  );
}

export function NoticeRow({ item }: { item: Item<"notice"> }) {
  const warn = item.severity === "warning" || item.severity === "error";
  return (
    <Marker className="text-ui items-start">
      <MarkerIcon className={cn("mt-px", warn && "text-warn")}>
        {warn ? <TriangleAlertIcon /> : <InfoIcon />}
      </MarkerIcon>
      <MarkerContent>
        <span className="font-medium text-foreground">{item.title}</span>
        {item.description && <span className="ml-1.5">{item.description}</span>}
      </MarkerContent>
    </Marker>
  );
}

export function InterruptedRow() {
  return (
    <Marker variant="separator" className="text-xs text-faint">
      <MarkerContent>Interrupted</MarkerContent>
    </Marker>
  );
}

export function CompactionRow({ item }: { item: Item<"compaction"> }) {
  const running = item.status === "in_progress";
  return (
    <Marker variant="separator" className="text-xs text-faint">
      {running && (
        <MarkerIcon>
          <Spinner className="size-3.5" />
        </MarkerIcon>
      )}
      <MarkerContent>
        {running
          ? "Compacting context…"
          : item.status === "completed"
            ? "Context compacted"
            : `Compaction ${item.status}${item.error ? `: ${item.error}` : ""}`}
      </MarkerContent>
    </Marker>
  );
}

export function ReminderRow({ item }: { item: Item<"reminder"> }) {
  const searched = useSearchFocus();
  const { open, onOpenChange } = useSearchOpen(searched === item.id);

  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      className="rounded-lg border bg-layer-1 text-ui"
    >
      <CollapsibleTrigger className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2.5 text-left">
        {item.title ? (
          <InfoIcon className="size-4 shrink-0 text-faint" aria-hidden />
        ) : (
          <NotebookPenIcon className="size-4 shrink-0 text-faint" aria-hidden />
        )}
        <span className="shrink-0 font-medium">{item.title ?? "System reminder"}</span>
        {(item.title === "System notice" || item.title === "Background job") && !open && (
          <span className="min-w-0 truncate text-muted-foreground">
            {item.text.split(/[\r\n]/, 1)[0]}
          </span>
        )}
        <ChevronRightIcon
          className={cn(
            "ml-auto size-3.5 shrink-0 text-faint transition-transform",
            open && "rotate-90",
          )}
          aria-hidden
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="px-3 pb-2.5 pl-[2.375rem] break-words whitespace-pre-wrap text-muted-foreground select-text">
          {item.text}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The agent's recap of where the chat stands: a quiet card, so that someone coming back to a chat can see where it was. */
export function RecapRow({ item }: { item: Item<"recap"> }) {
  const age = relativeTime(item.when);
  return (
    <section
      aria-label="Recap"
      className="flex items-start gap-2.5 rounded-lg border bg-layer-1 px-3 py-2.5 text-ui"
    >
      <NotebookTextIcon className="mt-px size-4 shrink-0 text-faint" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="font-medium">
          Recap
          {age && <span className="ml-2 font-normal text-faint">{age}</span>}
        </div>
        <div className="mt-0.5 break-words whitespace-pre-wrap text-muted-foreground select-text">
          {item.text}
        </div>
      </div>
    </section>
  );
}
