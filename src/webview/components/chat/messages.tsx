import {
  BrainIcon,
  ChevronRightIcon,
  FileTextIcon,
  InfoIcon,
  RotateCcwIcon,
  TextSelectIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Attachment,
  AttachmentContent,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker";
import { Message, MessageContent } from "@/components/ui/message";
import { Spinner } from "@/components/ui/spinner";
import { formatDuration } from "@/lib/format";
import { actions } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { Attachment as AttachmentData } from "@shared/protocol";
import type { SessionState, TimelineItem } from "@shared/session";

import { useSearchFocus } from "./chat-search";
import { Markdown } from "./markdown";
import { AssistantStatus, UserStatus } from "./message-status";

type Item<K extends TimelineItem["kind"]> = Extract<TimelineItem, { kind: K }>;

function AttachmentChip({ attachment }: { attachment: AttachmentData }) {
  if (attachment.type === "image") {
    return (
      <img
        alt={attachment.name}
        src={`data:${attachment.mimeType};base64,${attachment.data}`}
        className="h-20 max-w-48 rounded-lg border object-cover"
      />
    );
  }
  const open = () =>
    actions.openFile(
      attachment.path,
      attachment.type === "selection" ? attachment.startLine : undefined,
    );
  return (
    <button type="button" onClick={open} className="max-w-full text-left">
      <Attachment size="xs" className="min-w-0 bg-background hover:bg-accent">
        <AttachmentMedia>
          {attachment.type === "selection" ? <TextSelectIcon /> : <FileTextIcon />}
        </AttachmentMedia>
        <AttachmentContent className="self-center">
          <AttachmentTitle className="font-normal">
            {attachment.name}
            {attachment.type === "selection" && (
              <span className="text-faint">
                :{attachment.startLine}
                {attachment.endLine !== attachment.startLine && `-${attachment.endLine}`}
              </span>
            )}
          </AttachmentTitle>
        </AttachmentContent>
      </Attachment>
    </button>
  );
}

export function UserMessage({ item, session }: { item: Item<"user">; session: SessionState }) {
  return (
    <Message align="end">
      <MessageContent className="group/status items-end">
        {item.attachments.length > 0 && (
          <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
            {item.attachments.map((a, index) => (
              <AttachmentChip key={index} attachment={a} />
            ))}
          </div>
        )}
        {item.text.trim() && (
          <Bubble variant="muted" align="end" className="max-w-[88%]">
            <BubbleContent className="rounded-[10px] px-3 py-2 text-sm leading-[1.5] whitespace-pre-wrap select-text">
              {item.text}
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
  const open = userOpen ?? (defaultOpen || !finished);
  const hasText = item.text.trim().length > 0;
  const searched = useSearchFocus();
  useEffect(() => {
    if (searched === item.id && hasText) setUserOpen(true);
  }, [searched, item.id, hasText]);

  return (
    <Collapsible open={open && hasText} onOpenChange={setUserOpen}>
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
