import {
  ArrowLeftRightIcon,
  BrainIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleSlashIcon,
  FilePenIcon,
  FileTextIcon,
  FolderInputIcon,
  GlobeIcon,
  SearchIcon,
  TerminalIcon,
  Trash2Icon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import { buildDiff } from "@/lib/diff";
import { toolView, type ToolItem } from "@/lib/tools";
import { cn } from "@/lib/utils";
import type { SessionState } from "@shared/session";

import { useSearchFocus, useSearchOpen } from "./chat-search";
import { CopyButton } from "./code-block";
import { DiffStats, DiffView } from "./diff-view";
import { TerminalView } from "./terminal-view";

const ICONS: Record<ToolItem["toolKind"], LucideIcon> = {
  read: FileTextIcon,
  edit: FilePenIcon,
  delete: Trash2Icon,
  move: FolderInputIcon,
  search: SearchIcon,
  execute: TerminalIcon,
  think: BrainIcon,
  fetch: GlobeIcon,
  switch_mode: ArrowLeftRightIcon,
  other: WrenchIcon,
};

function Indicator({ item }: { item: ToolItem }) {
  if (item.status === "pending" || item.status === "in_progress") {
    return <Spinner className="size-3.5 text-faint" />;
  }
  if (item.status === "failed") return <CircleAlertIcon className="size-4 text-bad" />;
  if (item.status === "cancelled") return <CircleSlashIcon className="size-4 text-faint" />;
  const Icon = ICONS[item.toolKind];
  return <Icon className="size-4 text-faint" />;
}

const TEXT_LIMIT = 6000;

function PlainOutput({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? text : text.slice(0, TEXT_LIMIT);
  return (
    <div className="group/out relative overflow-hidden rounded-lg border bg-layer-1">
      <pre className="max-h-60 overflow-auto px-3 py-2 font-mono text-xs leading-5 whitespace-pre-wrap break-all select-text">
        {shown}
      </pre>
      {/* It copies all of the text, also what "Show all" has not shown yet. */}
      <CopyButton
        text={text}
        label="Copy output"
        className="absolute top-1 right-1 bg-layer-1 text-faint opacity-0 transition-opacity group-hover/out:opacity-100 focus-visible:opacity-100"
      />
      {text.length > TEXT_LIMIT && !all && (
        <button
          type="button"
          className="w-full border-t py-1.5 text-ui text-muted-foreground hover:bg-accent"
          onClick={() => setAll(true)}
        >
          Show all
        </button>
      )}
    </div>
  );
}

export function ToolRow({
  item,
  session,
  cwd,
  awaitingPermission,
  nested = false,
  defaultOpen = false,
}: {
  item: ToolItem;
  session: SessionState;
  cwd: string | undefined;
  awaitingPermission: boolean;
  nested?: boolean;
  /** Show its output open from the start (the "Everything" detail level). */
  defaultOpen?: boolean;
}) {
  const view = toolView(item, cwd);
  const running = item.status === "pending" || item.status === "in_progress";
  const terminal = view.terminalId ? session.terminals[view.terminalId] : undefined;

  const stats = view.diffs.reduce(
    (sum, d) => {
      const { added, removed } = buildDiff(d.oldText, d.newText);
      return { added: sum.added + added, removed: sum.removed + removed };
    },
    { added: 0, removed: 0 },
  );

  const hasBody =
    view.diffs.length > 0 ||
    item.toolKind === "execute" ||
    !!terminal ||
    view.text.trim().length > 0;

  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const searched = useSearchFocus();
  const { open: searchedOpen, onOpenChange } = useSearchOpen(searched === item.id && hasBody);
  const open = hasBody && (userOpen ?? (searchedOpen || awaitingPermission || defaultOpen));

  const outputText = terminal ? terminal.output : view.text;
  const exit = terminal?.exitStatus;

  return (
    <Collapsible
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        setUserOpen(o);
      }}
      className="min-w-0"
    >
      <CollapsibleTrigger
        disabled={!hasBody}
        className={cn(
          "group/tool flex w-full min-w-0 items-center gap-2 rounded-md py-1 text-left text-ui",
          hasBody && "cursor-pointer",
        )}
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          <Indicator item={item} />
        </span>
        <span
          className={cn(
            "shrink-0 font-medium",
            running && "shimmer",
            item.status === "failed" && "text-bad",
            item.status === "cancelled" && "text-faint",
          )}
        >
          {view.verb}
        </span>
        {view.subject && (
          <span
            className={cn(
              "min-w-0 truncate text-muted-foreground tabular-nums",
              item.toolKind === "execute" && "font-mono text-xs",
            )}
            title={view.subject}
          >
            {view.subject}
          </span>
        )}
        {(stats.added > 0 || stats.removed > 0) && <DiffStats {...stats} />}
        {hasBody && (
          <ChevronRightIcon
            className={cn(
              "ml-auto size-3.5 shrink-0 text-faint transition-all",
              !nested && "opacity-0 group-hover/tool:opacity-100 focus-visible:opacity-100",
              nested && "opacity-0 group-hover/tool:opacity-100",
              open && "rotate-90 opacity-100",
            )}
          />
        )}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-2 pt-1 pb-2">
          {view.diffs.map((d, index) => (
            <DiffView key={index} path={d.path} oldText={d.oldText} newText={d.newText} />
          ))}
          {(item.toolKind === "execute" || terminal) && (
            <TerminalView
              command={terminal?.command ?? view.command}
              output={outputText}
              truncated={terminal?.truncated}
              running={running && !exit}
              exitCode={exit?.exitCode}
              signal={exit?.signal}
            />
          )}
          {view.diffs.length === 0 &&
            !terminal &&
            item.toolKind !== "execute" &&
            outputText.trim() && <PlainOutput text={outputText} />}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
