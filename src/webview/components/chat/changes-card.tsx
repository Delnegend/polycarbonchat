import { ChevronRightIcon, FileDiffIcon, FileTextIcon } from "lucide-react";
import { useMemo } from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { collectChanges, totalChanges, unlistedFiles } from "@/lib/changes";
import { actions } from "@/lib/store";
import type { SessionState } from "@shared/session";

import { DiffStats } from "./diff-view";

/**
 * After a task that edited files, the list of them in one place: each opens its diff. It stays out of the way while
 * the agent is still working (its edits are still coming), and shows only what the latest task changed.
 */
export function ChangesCard({
  session,
  cwd,
}: {
  session: Pick<SessionState, "items" | "running" | "changedFiles">;
  cwd: string | undefined;
}) {
  const changes = useMemo(() => collectChanges(session.items, cwd), [session.items, cwd]);
  const others = useMemo(
    () => unlistedFiles(session.changedFiles, changes, session.items, cwd),
    [session.changedFiles, changes, session.items, cwd],
  );
  if (session.running || (changes.length === 0 && others.length === 0)) return null;
  const total = totalChanges(changes);

  return (
    <Collapsible asChild defaultOpen={false}>
      <section
        aria-label="Files changed"
        className="overflow-hidden rounded-xl border bg-layer-1 text-ui"
      >
        <CollapsibleTrigger className="group/changes flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2">
          <FileDiffIcon className="size-4 shrink-0 text-faint" aria-hidden />
          <span className="font-medium">
            {changes.length + others.length}{" "}
            {changes.length + others.length === 1 ? "file" : "files"} changed
          </span>
          <DiffStats {...total} />
          <ChevronRightIcon
            className="ml-auto size-3.5 shrink-0 text-faint transition-transform group-data-[state=open]/changes:rotate-90"
            aria-hidden
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="border-t">
            {changes.map((change) => (
              <li key={change.path}>
                <button
                  type="button"
                  title="Open the changes"
                  className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left hover:bg-accent"
                  onClick={() => actions.openDiff(change.path, change.oldText, change.newText)}
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{change.label}</span>
                  {change.oldText === null && (
                    <span className="shrink-0 text-xs text-faint">new</span>
                  )}
                  <DiffStats added={change.added} removed={change.removed} />
                </button>
              </li>
            ))}
            {/* What the agent reports it changed that the chat saw no edit of, such as a helper's work: no diff to open. */}
            {others.map((file) => (
              <li key={file.path}>
                <button
                  type="button"
                  title="Open the file"
                  className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left hover:bg-accent"
                  onClick={() => actions.openFile(file.path)}
                >
                  <FileTextIcon className="size-3.5 shrink-0 text-faint" aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{file.label}</span>
                  <span className="shrink-0 text-xs text-faint">changed by the agent</span>
                </button>
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
