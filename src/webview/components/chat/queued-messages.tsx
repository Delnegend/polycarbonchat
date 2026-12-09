import { ClockIcon, PaperclipIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { actions, useStore } from "@/lib/store";

/**
 * The messages written while the agent was working, waiting to be sent when it has finished. When the chat is not
 * working (its turn was stopped or failed, so nothing will send them by itself) each can be sent by hand.
 */
export function QueuedMessages({ sessionId }: { sessionId: string }) {
  const queue = useStore((s) => s.queued[sessionId]);
  const running = useStore((s) => s.states[sessionId]?.running ?? false);
  if (!queue || queue.length === 0) return null;

  return (
    <ul
      aria-label="Messages waiting to be sent"
      className="flex flex-col gap-0.5 border-b px-2.5 py-2 text-ui text-muted-foreground"
    >
      {queue.map((message) => (
        <li key={message.id} className="flex min-h-6 items-center gap-2">
          <ClockIcon className="size-3.5 shrink-0 text-faint" aria-hidden />
          <span className="min-w-0 flex-1 truncate" title={message.text}>
            {message.text || "Attachments only"}
          </span>
          {message.attachments.length > 0 && (
            <span className="flex shrink-0 items-center gap-1 text-xs text-faint">
              <PaperclipIcon className="size-3" aria-hidden />
              {message.attachments.length}
            </span>
          )}
          {!running && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => actions.sendQueued(sessionId, message.id)}
            >
              Send now
            </Button>
          )}
          <button
            type="button"
            aria-label="Remove this waiting message"
            title="Remove"
            className="flex size-5 shrink-0 items-center justify-center rounded text-faint hover:bg-accent hover:text-foreground"
            onClick={() => actions.unqueue(sessionId, message.id)}
          >
            <XIcon className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}
