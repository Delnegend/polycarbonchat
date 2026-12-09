/** A row of the chat, in order: its id, and whether it is a message the user wrote. */
export type Row = { id: string; user: boolean };

/**
 * The message from the user to jump to: the nearest one above everything on screen (`previous`) or below it
 * (`next`), or null when there is none that way. With nothing known to be on screen, `previous` is the user's last
 * message and `next` has nowhere to go.
 */
export function jumpTarget(
  rows: readonly Row[],
  visible: readonly string[],
  direction: "previous" | "next",
): string | null {
  const shown = rows.flatMap((row, index) => (visible.includes(row.id) ? [index] : []));
  if (shown.length === 0) {
    return direction === "previous" ? (rows.findLast((r) => r.user)?.id ?? null) : null;
  }
  if (direction === "previous") {
    const first = Math.min(...shown);
    return rows.slice(0, first).findLast((r) => r.user)?.id ?? null;
  }
  const last = Math.max(...shown);
  return rows.slice(last + 1).find((r) => r.user)?.id ?? null;
}
