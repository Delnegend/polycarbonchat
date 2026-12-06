export type Toast = {
  id: number;
  level: "info" | "error";
  message: string;
  /** Set when the toast has been dismissed and is sliding away, just before it is removed. */
  closing?: boolean;
};

/** How long a dismissed toast keeps its place while it slides away. A little over the slide itself (200 ms). */
export const TOAST_EXIT_MS = 220;

/** The toasts with one marked as closing. A toast that is already closing, or not there, changes nothing. */
export function closeToast(toasts: Toast[], id: number): Toast[] {
  return toasts.map((t) => (t.id === id && !t.closing ? { ...t, closing: true } : t));
}

export function removeToast(toasts: Toast[], id: number): Toast[] {
  return toasts.filter((t) => t.id !== id);
}
