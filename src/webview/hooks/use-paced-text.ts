import { useEffect, useRef, useState } from "react";

import { paceStep, snapToWord } from "@/lib/pacing";

/** A message younger than this when it first appears counts as "being written now". */
const FRESH_MS = 1500;

/** The most often the shown text is updated while catching up: each update re-renders the Markdown. */
const FRAME_MS = 33;

/**
 * The part of `text` to show. While `live` text is streaming in, the reveal is paced (see lib/pacing.ts) so it
 * flows instead of landing in lumps. Text that is already there when this first renders (an old message, a
 * reopened chat) shows in full at once, and once the stream ends whatever is still waiting is flushed quickly.
 */
export function usePacedText(text: string, live: boolean, startedAt?: number): string {
  // A message that began a moment ago is being written right now, so it is revealed from the start even if a
  // big first lump is already in, and even if the turn has already ended (an agent that sends its answer whole
  // sends the end with it). Anything older (a reopened chat, history) shows in full.
  const [fresh] = useState(() => startedAt !== undefined && Date.now() - startedAt < FRESH_MS);
  const [shown, setShown] = useState(fresh ? 0 : text.length);
  const target = useRef(text);
  const liveNow = useRef(live);
  const position = useRef(shown);

  useEffect(() => {
    target.current = text;
    liveNow.current = live || fresh;
  }, [text, live, fresh]);

  // If the text was replaced by something shorter, the old position no longer means anything.
  const visible = Math.min(shown, text.length);
  const behind = visible < text.length;

  useEffect(() => {
    if (!behind) {
      position.current = target.current.length;
      return;
    }
    let frame = 0;
    let last = performance.now();
    let committed = last;
    const step = (now: number) => {
      const full = target.current;
      const seconds = Math.min(now - last, 100) / 1000;
      last = now;
      position.current = Math.min(
        full.length,
        position.current + paceStep(full.length - position.current, seconds, liveNow.current),
      );
      const done = position.current >= full.length;
      // Commit at most every FRAME_MS, and always the final state.
      if (done || now - committed >= FRAME_MS) {
        committed = now;
        setShown(done ? full.length : snapToWord(full, position.current));
      }
      if (!done) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [behind]);

  return text.slice(0, visible);
}
