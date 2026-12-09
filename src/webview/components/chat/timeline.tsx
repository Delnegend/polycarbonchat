import { ArrowDownIcon, ChevronsUpIcon } from "lucide-react";
import { useEffect, useState } from "react";

import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
  useMessageScrollerScrollable,
  useMessageScrollerVisibility,
} from "@/components/ui/message-scroller";
import { jumpTarget, type Row } from "@/lib/jump";
import { projectTimeline, type Block } from "@/lib/timeline";
import { detailOf, type DetailPreset } from "@shared/detail";
import type { SessionState } from "@shared/session";

import { Button } from "@/components/ui/button";
import { ChangesCard } from "./changes-card";
import { ChatSearch, SearchFocusProvider, STEP_ATTR, stepIds } from "./chat-search";
import { ItemView } from "./item-view";
import { ActivityGroup } from "./tool-group";

type Turn = { prompt?: Extract<Block, { type: "item" }>; replies: Block[] };

/**
 * Goes to the message the user wrote before (or after) what is on screen: with Alt and the up or down arrow, or with
 * the button that shows while the chat is scrolled away from the end.
 */
function JumpToMessage({ rows }: { rows: Row[] }) {
  const { scrollToMessage } = useMessageScroller();
  const { visibleMessageIds } = useMessageScrollerVisibility();
  const scrollable = useMessageScrollerScrollable();
  const previous = jumpTarget(rows, visibleMessageIds, "previous");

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

  if (!previous || !(scrollable.start || scrollable.end)) return null;
  return (
    <Button
      variant="secondary"
      size="icon-sm"
      aria-label="Previous message from you"
      title="Previous message from you (Alt+Up)"
      className="absolute right-4 bottom-3 z-20 border bg-background"
      onClick={() => scrollToMessage(previous, { align: "start", behavior: "smooth" })}
    >
      <ChevronsUpIcon />
    </Button>
  );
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
  const pendingToolIds = new Set(session.permissions.map((p) => p.toolCall.toolCallId));
  // The step the search is showing, so a step that is folded away can open itself.
  const [searched, setSearched] = useState<string | null>(null);
  // The registered row for a prompt is its whole turn. The prompt can then stick inside that row, while
  // the scroller still jumps to its natural position and observes which turn is on screen.
  const turns: Turn[] = [];
  let turn: Turn = { replies: [] };
  for (const block of blocks) {
    if (block.type === "item" && block.item.kind === "user") {
      if (turn.prompt || turn.replies.length) turns.push(turn);
      turn = { prompt: block, replies: [] };
    } else {
      turn.replies.push(block);
    }
  }
  if (turn.prompt || turn.replies.length) turns.push(turn);
  const rows: Row[] = blocks.map((block) => ({
    id: block.type === "group" ? block.id : block.item.id,
    user: block.type === "item" && block.item.kind === "user",
  }));

  const renderBlock = (block: Block) =>
    block.type === "group" ? (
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
        onRestartAgent={onRestartAgent}
      />
    );
  const changes = preset !== "messages" && (
    <MessageScrollerItem messageId="changes" className="empty:hidden">
      <ChangesCard session={session} cwd={cwd} />
    </MessageScrollerItem>
  );

  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <SearchFocusProvider value={searched}>
        <MessageScroller>
          {/* The scrollbar is always there. The default hides it while the chat scrolls itself, which narrowed the
            content by the scrollbar's width and re-wrapped the text every time it came back. */}
          <MessageScrollerViewport
            data-glide={glide}
            className="px-4 overflow-y-scroll! scrollbar-thin! [container-type:size] data-autoscrolling:scrollbar-thin!"
          >
            <MessageScrollerContent className="chat-column gap-4 py-4">
              {turns.map(({ prompt, replies }, index) => (
                <MessageScrollerItem
                  key={prompt?.item.id ?? "preamble"}
                  messageId={prompt?.item.id}
                  className="flex flex-col gap-4 [content-visibility:visible]"
                >
                  {prompt && (
                    <div
                      {...{ [STEP_ATTR]: stepIds([prompt.item.id]) }}
                      data-chat-prompt=""
                      className="sticky top-0 z-10 max-h-[min(12rem,33cqh)] overflow-y-auto bg-background"
                    >
                      {renderBlock(prompt)}
                    </div>
                  )}
                  {replies.map((block) => (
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
                      {renderBlock(block)}
                    </MessageScrollerItem>
                  ))}
                  {index === turns.length - 1 && changes}
                </MessageScrollerItem>
              ))}
              {turns.length === 0 && changes}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <ChatSearch session={session} cwd={cwd} onFocusChange={setSearched} />
          <JumpToMessage rows={rows} />
          <MessageScrollerButton className="bottom-3 z-20" aria-label="Scroll to latest">
            <ArrowDownIcon />
          </MessageScrollerButton>
        </MessageScroller>
      </SearchFocusProvider>
    </MessageScrollerProvider>
  );
}
