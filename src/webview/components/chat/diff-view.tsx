import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { basename } from "@/lib/format";
import { buildDiff } from "@/lib/diff";
import { actions } from "@/lib/store";
import { cn } from "@/lib/utils";

const COLLAPSED_ROWS = 40;

export function DiffStats({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 font-mono text-xs tabular-nums">
      {added > 0 && <span className="text-ok">+{added}</span>}
      {removed > 0 && <span className="text-bad">−{removed}</span>}
    </span>
  );
}

export function DiffView({
  path,
  oldText,
  newText,
}: {
  path: string;
  oldText: string | null;
  newText: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const { rows, added, removed } = buildDiff(oldText, newText);
  const visible = expanded ? rows : rows.slice(0, COLLAPSED_ROWS);

  return (
    <div className="overflow-hidden rounded-lg border bg-layer-1">
      <div className="flex h-8 items-center gap-2 border-b pr-1 pl-3">
        <button
          type="button"
          className="min-w-0 cursor-pointer truncate text-ui font-medium hover:text-link"
          onClick={() => actions.openFile(path)}
        >
          {basename(path)}
        </button>
        <DiffStats added={added} removed={removed} />
        <Button
          variant="ghost"
          size="xs"
          className="ml-auto text-muted-foreground"
          onClick={() => actions.openDiff(path, oldText, newText)}
        >
          <ExternalLinkIcon />
          Open diff
        </Button>
      </div>
      {rows.length === 0 ? (
        <div className="px-3 py-2 text-ui text-muted-foreground">No changes</div>
      ) : (
        <div className="max-h-[420px] overflow-auto py-1 font-mono text-xs leading-5">
          <div className="w-max min-w-full">
            {visible.map((row, index) =>
              row.type === "hunk" ? (
                <div key={index} className="bg-layer-2 px-3 text-faint select-none">
                  {row.text}
                </div>
              ) : (
                <div
                  key={index}
                  className={cn(
                    "flex",
                    row.type === "add" && "bg-[var(--diff-add)]",
                    row.type === "del" && "bg-[var(--diff-del)]",
                  )}
                >
                  <span className="w-10 shrink-0 pr-2 text-right text-faint tabular-nums select-none">
                    {row.oldNo ?? ""}
                  </span>
                  <span className="w-10 shrink-0 pr-2 text-right text-faint tabular-nums select-none">
                    {row.newNo ?? ""}
                  </span>
                  <span
                    className={cn(
                      "w-4 shrink-0 text-center select-none",
                      row.type === "add" && "text-ok",
                      row.type === "del" && "text-bad",
                    )}
                  >
                    {row.type === "add" ? "+" : row.type === "del" ? "−" : ""}
                  </span>
                  <span className="pr-3 whitespace-pre">{row.text}</span>
                </div>
              ),
            )}
          </div>
        </div>
      )}
      {rows.length > COLLAPSED_ROWS && (
        <button
          type="button"
          className="w-full border-t py-1.5 text-ui text-muted-foreground hover:bg-accent"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Show less" : `Show ${rows.length - COLLAPSED_ROWS} more lines`}
        </button>
      )}
    </div>
  );
}
