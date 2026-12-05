import { ArrowDownIcon } from "lucide-react";
import { useEffect, useState } from "react";

import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { projectTimeline } from "@/lib/timeline";
import { detailOf, type DetailPreset } from "@shared/detail";
import type { SessionState } from "@shared/session";

import { ItemView } from "./item-view";
import { ActivityGroup } from "./tool-group";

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

  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <MessageScroller>
        {/* The scrollbar is always there. The default hides it while the chat scrolls itself, which narrowed the
            content by the scrollbar's width and re-wrapped the text every time it came back. */}
        <MessageScrollerViewport
          data-glide={glide}
          className="px-4 overflow-y-scroll! scrollbar-thin! data-autoscrolling:scrollbar-thin!"
        >
          <MessageScrollerContent className="mx-auto w-full max-w-3xl gap-4 py-4">
            {blocks.map((block) => (
              <MessageScrollerItem
                key={block.type === "group" ? block.id : block.item.id}
                messageId={block.type === "group" ? block.id : block.item.id}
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
                    live={session.running && block.item.id === session.items.at(-1)?.id}
                    session={session}
                    cwd={cwd}
                    detail={detail}
                    pendingToolIds={pendingToolIds}
                    onRestartAgent={onRestartAgent}
                  />
                )}
              </MessageScrollerItem>
            ))}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton className="bottom-3" aria-label="Scroll to latest">
          <ArrowDownIcon />
        </MessageScrollerButton>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}
