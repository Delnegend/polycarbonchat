import type { TimelineItem } from "@shared/session";

import { buildDiff } from "./diff";
import { relativePath } from "./format";
import { toolView } from "./tools";

/** What the agent changed in one file during its latest task. */
export type FileChange = {
  path: string;
  /** The path as it is shown, relative to the working folder when it is inside it. */
  label: string;
  added: number;
  removed: number;
  /** What the diff opens with: the file before and after. `oldText` is null for a file the agent created. */
  oldText: string | null;
  newText: string;
};

type Edit = { oldText: string | null; newText: string };

/** Whether each edit begins where the one before it ended, which is how edits of the whole file chain together. */
function chains(edits: readonly Edit[]): boolean {
  return edits.every((edit, i) => i === 0 || edit.oldText === edits[i - 1]!.newText);
}

/**
 * The files the agent edited in its latest task (everything after the user's last message), one entry for each,
 * in the order they were first edited. Only edits that went through count. A file edited more than once is shown
 * as one change from how it was to how it ended up, when the edits follow on from each other; if they do not (an
 * agent that reports only the part it changed), the sizes are added up and the diff is the last edit's.
 * A file that ended as it began is left out. Work done by helpers (subagents) is not included.
 */
export function collectChanges(
  items: readonly TimelineItem[],
  cwd: string | undefined,
): FileChange[] {
  const start = items.findLastIndex((i) => i.kind === "user") + 1;
  const edits = new Map<string, Edit[]>();
  for (const item of items.slice(start)) {
    if (item.kind !== "tool" || item.status !== "completed") continue;
    for (const diff of toolView(item, cwd).diffs) {
      const list = edits.get(diff.path) ?? [];
      list.push({ oldText: diff.oldText, newText: diff.newText });
      edits.set(diff.path, list);
    }
  }

  const changes: FileChange[] = [];
  for (const [path, list] of edits) {
    const first = list[0]!;
    const last = list.at(-1)!;
    let added: number;
    let removed: number;
    let shown: Edit;
    if (chains(list)) {
      ({ added, removed } = buildDiff(first.oldText, last.newText));
      shown = { oldText: first.oldText, newText: last.newText };
    } else {
      added = 0;
      removed = 0;
      for (const edit of list) {
        const stats = buildDiff(edit.oldText, edit.newText);
        added += stats.added;
        removed += stats.removed;
      }
      shown = last;
    }
    if (added === 0 && removed === 0) continue;
    changes.push({ path, label: relativePath(path, cwd), added, removed, ...shown });
  }
  return changes;
}

export function totalChanges(changes: readonly FileChange[]): { added: number; removed: number } {
  return changes.reduce(
    (sum, c) => ({ added: sum.added + c.added, removed: sum.removed + c.removed }),
    { added: 0, removed: 0 },
  );
}

/** A file the agent says it changed, that the chat holds no diff for. */
export type ReportedFile = { path: string; label: string };

/**
 * The files from an agent's own report of what it changed (see `SessionState.changedFiles`) that are not among the
 * edits the chat saw: changes made by its helpers, say. A file that ended as it began is not one of them, since the
 * agent's report still lists it. Each is listed once, in the order the agent gave them.
 */
export function unlistedFiles(
  reported: readonly string[] | null,
  seen: readonly FileChange[],
  items: readonly TimelineItem[],
  cwd: string | undefined,
): ReportedFile[] {
  if (!reported) return [];
  // Everything the chat saw edited in the latest task, including what ended up unchanged.
  const start = items.findLastIndex((i) => i.kind === "user") + 1;
  const edited = new Set(seen.map((c) => c.path));
  for (const item of items.slice(start)) {
    if (item.kind !== "tool") continue;
    for (const diff of toolView(item, cwd).diffs) edited.add(diff.path);
  }
  const out: ReportedFile[] = [];
  const done = new Set<string>();
  for (const path of reported) {
    if (edited.has(path) || done.has(path)) continue;
    done.add(path);
    out.push({ path, label: relativePath(path, cwd) });
  }
  return out;
}
