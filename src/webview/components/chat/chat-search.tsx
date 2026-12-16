import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useMessageScroller } from "@/components/ui/message-scroller";
import { findInChat, stepHit } from "@/lib/chat-search";
import { clearPaint, paint, rangesFor } from "@/lib/highlight-dom";
import type { SessionState } from "@shared/session";

/** The step the search is on, so a folded step can open itself to show the match. Null when nothing is searched. */
const SearchFocus = createContext<string | null>(null);
export const useSearchFocus = () => useContext(SearchFocus);
export const SearchFocusProvider = SearchFocus.Provider;

/**
 * A match of the chat search on this step opens it, and it stays open afterwards (the user may close it again).
 * The opening happens during render, not in an effect, so the row is already open when the scroll to the match
 * starts. `match` is whether the current search is on this step: usually `searched === item.id`. What the user
 * picks with the trigger wins over both.
 */
export function useSearchOpen(match: boolean): {
  open: boolean;
  onOpenChange: (open: boolean) => void;
} {
  const [opened, setOpened] = useState(false);
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  if (match && !opened) setOpened(true);
  return { open: userOpen ?? opened, onOpenChange: setUserOpen };
}

/** The attribute the timeline puts on each row, naming the steps inside, so the search can find where a step is. */
export const STEP_ATTR = "data-step-ids";
const SEP = "\u0001";
export const stepIds = (ids: readonly string[]) => ids.join(SEP);

/** The row of the timeline that holds a step. */
function rowOf(root: ParentNode, id: string): HTMLElement | null {
  for (const row of root.querySelectorAll<HTMLElement>(`[${STEP_ATTR}]`)) {
    if ((row.getAttribute(STEP_ATTR) ?? "").split(SEP).includes(id)) return row;
  }
  return null;
}

/**
 * The search over a chat: Ctrl+F (or Cmd+F) opens it, Enter and Shift+Enter go to the next and the previous
 * match, Escape closes it. It looks through the chat's data rather than the page, so text in a folded step is
 * found too: the step opens itself when it is the one being shown.
 */
export function ChatSearch({
  session,
  cwd,
  onFocusChange,
}: {
  session: Pick<SessionState, "id" | "items" | "terminals">;
  cwd: string | undefined;
  /** Told which step to open for the match on show, or null when none. */
  onFocusChange?: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState<number | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const scroller = useMessageScroller();

  const hits = useMemo(() => findInChat(session, query, cwd), [session, query, cwd]);
  const current = index === null ? undefined : hits[Math.min(index, Math.max(hits.length - 1, 0))];
  const shown = index === null || hits.length === 0 ? 0 : Math.min(index, hits.length - 1) + 1;

  useEffect(() => {
    // A different chat is a different search.
    setOpen(false);
    setQuery("");
    setIndex(null);
  }, [session.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setOpen(true);
        requestAnimationFrame(() => {
          field.current?.focus();
          field.current?.select();
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Tell the timeline which step to open, and go there.
  useEffect(() => {
    const id = open && current ? current.itemId : null;
    onFocusChange?.(id);
    if (!id) return;
    // The step opens in the next render; the row is there already, so the scroll can start now and settle after.
    const root = document.querySelector("[data-slot=message-scroller]") ?? document;
    const row = rowOf(root, id)?.getAttribute("data-message-id");
    // Jump before revealing the exact match, even when live replies are gliding.
    if (row) scroller.scrollToMessage(row, { align: "center", behavior: "instant" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new match moves the view
  }, [open, current?.itemId, current?.occurrence, query]);

  // Colour the matches, and the one being shown. This is after the open step has drawn its text.
  useEffect(() => {
    if (!open || !query.trim()) {
      clearPaint();
      return;
    }
    const timer = setTimeout(() => {
      const root = document.querySelector("[data-slot=message-scroller-content]");
      if (!root) return;
      const all = rangesFor(root, query);
      let currentRange: Range | null = null;
      if (current) {
        const row = rowOf(root, current.itemId);
        if (row) {
          const inRow = rangesFor(row, query);
          currentRange = inRow[Math.min(current.occurrence, inRow.length - 1)] ?? null;
          currentRange?.startContainer.parentElement?.scrollIntoView({
            block: "center",
            behavior: "instant",
          });
        }
      }
      paint(all, currentRange);
    }, 60);
    return () => clearTimeout(timer);
  }, [open, query, current?.itemId, current?.occurrence, session.items.length]);
  useEffect(() => clearPaint, []);

  const go = (direction: 1 | -1) => setIndex(stepHit(hits.length, index, direction));
  const close = () => {
    setOpen(false);
    clearPaint();
    onFocusChange?.(null);
  };

  return (
    <div
      role="search"
      inert={!open}
      data-state={open ? "open" : "closed"}
      className="absolute top-2 right-4 z-20 flex items-center gap-1 rounded-lg bg-background p-1 shadow-floating transition-[opacity,translate] duration-150 ease-out data-[state=closed]:-translate-y-1 data-[state=closed]:opacity-0 motion-reduce:transition-none"
    >
      <input
        ref={field}
        value={query}
        placeholder="Find in chat"
        aria-label="Find in chat"
        className="h-7 w-44 rounded-md bg-transparent px-2 text-ui outline-none placeholder:text-faint"
        onChange={(e) => {
          setQuery(e.target.value);
          setIndex(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            close();
          } else if (e.key === "Enter") {
            e.preventDefault();
            go(e.shiftKey ? -1 : 1);
          }
        }}
      />
      <span
        className="min-w-12 text-right text-xs text-faint tabular-nums"
        aria-live="polite"
        data-testid="search-count"
      >
        {query.trim() ? (hits.length === 0 ? "No results" : `${shown} of ${hits.length}`) : ""}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Previous match"
        disabled={hits.length === 0}
        onClick={() => go(-1)}
      >
        <ChevronUpIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Next match"
        disabled={hits.length === 0}
        onClick={() => go(1)}
      >
        <ChevronDownIcon />
      </Button>
      <Button variant="ghost" size="icon-xs" aria-label="Close search" onClick={close}>
        <XIcon />
      </Button>
    </div>
  );
}
