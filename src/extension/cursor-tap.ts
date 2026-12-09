/**
 * The protocol library reads each position an agent announces (`cursor_update`) with a fixed list of what it can do
 * with it, and drops any it does not know. Claude's adapter adds `rewind` to that list, so the library would throw
 * the one thing the chat needs away. This moves it, on its way in, to a place the library keeps (`_meta`).
 *
 * Only a line that is such an update is touched; everything else passes through as it came.
 */

/** One incoming message (a line of JSON) with a `rewind` on the position's capabilities moved to `_meta.rewind`. */
export function keepRewind(line: string): string {
  if (!line.includes('"cursor_update"')) return line;
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return line;
  }
  const update = (message as { params?: { update?: Record<string, unknown> } } | null)?.params
    ?.update;
  const caps = update?.capabilities as Record<string, unknown> | null | undefined;
  if (update?.sessionUpdate !== "cursor_update" || !caps || typeof caps !== "object") return line;
  if (!("rewind" in caps) || caps.rewind == null) return line;
  const { rewind: _rewind, ...rest } = caps;
  update.capabilities = {
    ...rest,
    _meta: { ...(rest._meta as Record<string, unknown> | undefined), rewind: true },
  };
  return JSON.stringify(message);
}

/** The bytes an agent sends, with `keepRewind` applied to every message. Chunks may end anywhere, even inside a character. */
export function tapCursors(input: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let held = "";
  const out = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      held += decoder.decode(chunk, { stream: true });
      const end = held.lastIndexOf("\n");
      if (end < 0) return;
      const complete = held.slice(0, end);
      held = held.slice(end + 1);
      controller.enqueue(encoder.encode(`${complete.split("\n").map(keepRewind).join("\n")}\n`));
    },
    flush(controller) {
      held += decoder.decode();
      if (held) controller.enqueue(encoder.encode(keepRewind(held)));
    },
  });
  return input.pipeThrough(out);
}
