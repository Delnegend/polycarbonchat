export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

export function formatTokens(value: number): string {
  if (value < 1000) return String(value);
  if (value < 1_000_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}k`;
  return `${(value / 1_000_000).toFixed(1)}M`;
}

export function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** Shows a path relative to the working folder when it lives inside it. */
export function relativePath(path: string, cwd: string | undefined): string {
  if (!cwd) return path;
  const root = cwd.replace(/[\\/]+$/, "");
  if (path === root) return ".";
  if (path.startsWith(`${root}/`) || path.startsWith(`${root}\\`))
    return path.slice(root.length + 1);
  return path;
}

export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const seconds = Math.max(0, (now - then) / 1000);
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 86_400 * 7) return `${Math.floor(seconds / 86_400)}d`;
  return new Date(then).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** How long a task took, for people: "Took 12s", "Took 2m 14s", or "Took <1s" for something quicker than a second. */
export function formatTook(ms: number): string {
  return ms < 1000 ? "Took <1s" : `Took ${formatDuration(ms)}`;
}

/** "820 KB": a count of bytes in the units a person reads. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** How many bytes a base64 text stands for. */
export function bytesOfBase64(data: string): number {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}

/**
 * What a chat has cost so far, such as "$0.42": in the currency the agent reported, or with its code after the
 * number when this computer does not know that code. Under a cent it says so instead of showing "$0.00".
 */
export function formatCost(cost: { amount: number; currency: string }, locale?: string): string {
  if (!Number.isFinite(cost.amount) || cost.amount <= 0) return "";
  const format = (amount: number) => {
    try {
      return new Intl.NumberFormat(locale, { style: "currency", currency: cost.currency }).format(
        amount,
      );
    } catch {
      return `${amount.toFixed(2)} ${cost.currency}`;
    }
  };
  return cost.amount < 0.01 ? `<${format(0.01)}` : format(cost.amount);
}
