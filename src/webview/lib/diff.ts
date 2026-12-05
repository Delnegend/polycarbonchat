import { structuredPatch } from "diff";

export type DiffRow =
  | { type: "hunk"; text: string }
  | { type: "ctx" | "add" | "del"; oldNo?: number; newNo?: number; text: string };

export type DiffResult = { rows: DiffRow[]; added: number; removed: number };

/** A compact unified diff with three lines of context, like the one in a pull request. */
export function buildDiff(oldText: string | null | undefined, newText: string): DiffResult {
  const patch = structuredPatch("a", "b", oldText ?? "", newText, "", "", { context: 3 });
  const rows: DiffRow[] = [];
  let added = 0;
  let removed = 0;
  for (const hunk of patch.hunks) {
    rows.push({
      type: "hunk",
      text: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
    });
    let oldNo = hunk.oldStart;
    let newNo = hunk.newStart;
    for (const line of hunk.lines) {
      const text = line.slice(1);
      if (line.startsWith("+")) {
        rows.push({ type: "add", newNo: newNo++, text });
        added++;
      } else if (line.startsWith("-")) {
        rows.push({ type: "del", oldNo: oldNo++, text });
        removed++;
      } else if (line.startsWith(" ")) {
        rows.push({ type: "ctx", oldNo: oldNo++, newNo: newNo++, text });
      }
    }
  }
  return { rows, added, removed };
}
