import { ArrowDownIcon } from "lucide-react";
import { useEffect, useState } from "react";

import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
  useMessageScrollerVisibility,
} from "@/components/ui/message-scroller";
import { jumpTarget, type Row } from "@/lib/jump";
import { finalReplyIds, projectTimeline } from "@/lib/timeline";
import { detailOf, type DetailPreset } from "@shared/detail";
import type { SessionState } from "@shared/session";

import { ChangesCard } from "./changes-card";
import { ChatSearch, SearchFocusProvider, STEP_ATTR, stepIds } from "./chat-search";
import { ItemView } from "./item-view";
import { ActivityGroup } from "./tool-group";

/** Alt+Up and Alt+Down jump to the user's previous and next messages. */
function JumpToMessageShortcuts({ rows }: { rows: Row[] }) {
  const { scrollToMessage } = useMessageScroller();
  const { visibleMessageIds } = useMessageScrollerVisibility();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      const target = jumpTarget(rows, visibleMessageIds, e.key === "ArrowUp" ? "previous" : "next");
      if (!target) return;
      e.preventDefault();
      scrollToMessage(target, { align: "start", behavior: "smooth" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, visibleMessageIds, scrollToMessage]);

  return null;
}

export function Timeline({
  session,
  cwd,
  detail: preset,
  onRestartAgent,
}: {
  session: SessionState;
  cwd: string | undefined;
  detail: DetailPreset;
  onRestartAgent: (() => void) | undefined;
}) {
  const detail = detailOf(preset);

  // Following new lines glides while the agent is writing. It is switched on only shortly after the chat opens,
  // so opening a long chat still lands at the bottom at once instead of gliding down from the top.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    setSettled(false);
    const timer = setTimeout(() => setSettled(true), 600);
    return () => clearTimeout(timer);
  }, [session.id]);
  const glide = settled && session.running;

  const blocks = projectTimeline(session.items, detail, session.running);
  const finalReplies = finalReplyIds(session.items, session.running);
  const pendingToolIds = new Set(session.permissions.map((p) => p.toolCall.toolCallId));
  // The step the search is showing, so a step that is folded away can open itself.
  const [searched, setSearched] = useState<string | null>(null);
  const rows: Row[] = blocks.map((block) => ({
    id: block.type === "group" ? block.id : block.item.id,
    user: block.type === "item" && block.item.kind === "user",
  }));

  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <SearchFocusProvider value={searched}>
        <MessageScroller>
          {/* Keep the scrollbar during auto-scroll to avoid rewrapping. Reserve equal space on both
            sides so the timeline and composer are centered on the same line. */}
          <MessageScrollerViewport
            data-glide={glide}
            className="overflow-y-scroll! scrollbar-thin! scrollbar-gutter-both data-autoscrolling:scrollbar-thin!"
          >
            <MessageScrollerContent className="chat-column gap-4 py-4">
              {blocks.map((block) => (
                <MessageScrollerItem
                  key={block.type === "group" ? block.id : block.item.id}
                  messageId={block.type === "group" ? block.id : block.item.id}
                  {...{
                    [STEP_ATTR]: stepIds(
                      block.type === "group" ? block.items.map((i) => i.id) : [block.item.id],
                    ),
                  }}
                  className="[contain-intrinsic-size:auto_2rem]"
                >
                  {block.type === "group" ? (
                    <ActivityGroup
                      items={block.items}
                      session={session}
                      cwd={cwd}
                      pendingToolIds={pendingToolIds}
                    />
                  ) : (
                    <ItemView
                      item={block.item}
                      open={block.open}
                      session={session}
                      cwd={cwd}
                      detail={detail}
                      pendingToolIds={pendingToolIds}
                      finalReplies={finalReplies}
                      onRestartAgent={onRestartAgent}
                    />
                  )}
                </MessageScrollerItem>
              ))}
              {/* A card for what the latest task changed, once it has finished. Its edits are not in the chat's rows. */}
              {preset !== "messages" && (
                <MessageScrollerItem messageId="changes" className="empty:hidden">
                  <ChangesCard key={session.id} session={session} cwd={cwd} />
                </MessageScrollerItem>
              )}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <ChatSearch session={session} cwd={cwd} onFocusChange={setSearched} />
          <JumpToMessageShortcuts rows={rows} />
          <MessageScrollerButton className="bottom-3" aria-label="Scroll to latest">
            <ArrowDownIcon />
          </MessageScrollerButton>
        </MessageScroller>
      </SearchFocusProvider>
    </MessageScrollerProvider>
  );
}
