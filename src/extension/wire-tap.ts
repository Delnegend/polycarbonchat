import { TASK_META_KEY } from "../shared/tasks";

/**
 * The protocol library drops what it does not know, and Claude's adapter says two such things: it adds `rewind` to
 * what can be done with a position (`cursor_update`), and it reports background tasks with update types of its own.
 * Both are moved, on their way in, to a place the library keeps (`_meta`).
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

/** One incoming message with a background task update carried in the `_meta` of a `session_info_update`. */
export function keepTask(line: string): string {
  if (!line.includes('"async_task_')) return line;
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return line;
  }
  const params = (message as { params?: { update?: Record<string, unknown> } } | null)?.params;
  const kind = params?.update?.sessionUpdate;
  if (typeof kind !== "string" || !kind.startsWith("async_task_")) return line;
  params!.update = {
    sessionUpdate: "session_info_update",
    _meta: { [TASK_META_KEY]: params!.update },
  };
  return JSON.stringify(message);
}

const keep = (line: string) => keepTask(keepRewind(line));

/** The bytes an agent sends, with `keepRewind` and `keepTask` applied to every message. Chunks may end anywhere, even inside a character. */
export function tapWire(input: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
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
      controller.enqueue(encoder.encode(`${complete.split("\n").map(keep).join("\n")}\n`));
    },
    flush(controller) {
      held += decoder.decode();
      if (held) controller.enqueue(encoder.encode(keep(held)));
    },
  });
  return input.pipeThrough(out);
}
