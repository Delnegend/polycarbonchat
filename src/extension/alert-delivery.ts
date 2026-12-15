export type AlertMode = "always" | "unfocused" | "off";

/** Return true if this output delivered the alert and no fallback is needed. */
export type AlertOutput<T> = (alert: T) => Promise<boolean> | boolean;

export type AlertOptions<T> = {
  mode: () => AlertMode;
  focused: () => boolean;
  outputs: AlertOutput<T>[];
  now?: () => number;
};

const REPEAT_AFTER_MS = 1500;

/** Gate alerts by the current settings and suppress recent repeats before trying outputs in order. */
export function createAlertSender<T>(
  { mode, focused, outputs, now }: AlertOptions<T>,
  keyOf: (alert: T) => string,
): (alert: T) => void {
  const last = new Map<string, number>();

  async function deliver(alert: T): Promise<void> {
    for (const output of outputs) {
      try {
        if (await output(alert)) return;
      } catch {
        // Try the next output.
      }
    }
  }

  return (alert) => {
    const setting = mode();
    if (setting === "off" || (setting === "unfocused" && focused())) return;
    const at = now?.() ?? Date.now();
    const key = keyOf(alert);
    const before = last.get(key);
    if (before !== undefined && at - before < REPEAT_AFTER_MS) return;
    // Keep only recent entries, so the map does not grow with every chat that ever finished.
    for (const [other, when] of last) {
      if (at - when >= REPEAT_AFTER_MS) last.delete(other);
    }
    last.set(key, at);
    void deliver(alert);
  };
}
