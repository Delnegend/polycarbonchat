import {
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  ListChecksIcon,
  ShieldQuestionIcon,
  SquareIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { optionForKey, shortcutKeys } from "@/lib/permission-keys";
import { actions } from "@/lib/store";
import { toolView, type ToolItem } from "@/lib/tools";
import { cn } from "@/lib/utils";
import type { PermissionRequest, PlanState, SessionState } from "@shared/session";

import { Markdown } from "./markdown";
import { Reveal, useHeld } from "./reveal";

function asToolItem(request: PermissionRequest, session: SessionState): ToolItem {
  const existing = session.items.find(
    (i) => i.kind === "tool" && i.id === request.toolCall.toolCallId,
  );
  if (existing?.kind === "tool") return existing;
  const call = request.toolCall;
  return {
    kind: "tool",
    id: call.toolCallId,
    title: call.title ?? "Tool call",
    name: call.name ?? undefined,
    toolKind: call.kind ?? "other",
    status: "pending",
    content: call.content ?? [],
    locations: call.locations ?? [],
    rawInput: call.rawInput,
    rawOutput: call.rawOutput,
    startedAt: 0,
  };
}

const VARIANT = {
  allow_once: "default",
  allow_always: "outline",
  reject_once: "ghost",
  reject_always: "ghost",
} as const;

/** Sits above the composer while the agent waits for a yes or no. */
export function PermissionDock({
  session,
  cwd,
}: {
  session: SessionState;
  cwd: string | undefined;
}) {
  const current = session.permissions[0];
  const request = useHeld(current);
  return (
    <Reveal show={!!current}>
      {request && (
        <PermissionCard key={request.requestId} session={session} request={request} cwd={cwd} />
      )}
    </Reveal>
  );
}

function PermissionCard({
  session,
  request,
  cwd,
}: {
  session: SessionState;
  request: PermissionRequest;
  cwd: string | undefined;
}) {
  const view = toolView(asToolItem(request, session), cwd);
  const subject = view.command ?? view.subject;
  const subjectClass = view.group === "run" ? "font-mono text-xs" : undefined;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const more = session.permissions.length - 1;
  const ordered = [...request.options].sort(
    (a, b) => Object.keys(VARIANT).indexOf(a.kind) - Object.keys(VARIANT).indexOf(b.kind),
  );
  const keys = shortcutKeys(ordered);

  // Shortcuts only answer the current request, and not while its details dialog is open or in a text field.
  const asking = session.permissions[0]?.requestId === request.requestId;
  useEffect(() => {
    if (!asking || detailsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const option = optionForKey(e, request.options);
      if (!option) return;
      e.preventDefault();
      actions.respondPermission(session.id, request.requestId, option.optionId);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [asking, detailsOpen, request, session.id]);

  return (
    <div
      className="@container overflow-hidden rounded-xl bg-background shadow-raised"
      role="alertdialog"
      aria-label="Permission required"
    >
      <div className="flex items-start gap-2.5 px-3.5 pt-3 pb-2.5">
        <ShieldQuestionIcon className="mt-0.5 size-4 shrink-0 text-warn" />
        <div className="min-w-0 flex-1">
          <div className="text-ui font-medium">
            Permission required
            {more > 0 && <span className="ml-2 font-normal text-faint">+{more} more</span>}
          </div>
          <Dialog open={asking && detailsOpen} onOpenChange={setDetailsOpen}>
            <DialogTrigger
              type="button"
              aria-label="View full permission details"
              className="mt-0.5 block w-full cursor-pointer rounded-sm text-left text-ui text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="line-clamp-3 whitespace-pre-wrap break-all">
                <span className="font-medium text-foreground">{view.verb}</span>{" "}
                <span className={subjectClass}>{subject}</span>
              </span>
            </DialogTrigger>
            <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)]">
              <DialogHeader className="pr-6 text-left">
                <DialogTitle>Permission details</DialogTitle>
                <DialogDescription>
                  Review the full request before choosing whether to allow it.
                </DialogDescription>
              </DialogHeader>
              <div
                role="region"
                aria-label="Full permission request"
                tabIndex={0}
                className="min-w-0 overflow-y-auto overscroll-contain rounded-md bg-muted p-3 text-sm whitespace-pre-wrap wrap-anywhere select-text focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="font-medium">{view.verb}</span>{" "}
                <span className={subjectClass}>{subject}</span>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 px-3 pb-3 @max-[32rem]:grid @max-[32rem]:grid-cols-2 @max-[18rem]:grid-cols-1">
        {ordered.map((option, index) => (
          <Button
            key={option.optionId}
            size="sm"
            variant={VARIANT[option.kind]}
            autoFocus={index === 0}
            className={cn(
              "h-auto min-h-8 min-w-0 max-w-full py-1 text-left whitespace-normal @max-[32rem]:justify-between",
              option.kind === "reject_always" && "text-bad hover:text-bad",
            )}
            onClick={() =>
              actions.respondPermission(session.id, request.requestId, option.optionId)
            }
          >
            <span className="min-w-0 wrap-anywhere">{option.name}</span>
            {keys.has(option.optionId) && (
              <Kbd
                className={cn(
                  "shrink-0 uppercase",
                  option.kind === "allow_once" && "bg-current/15 text-inherit",
                )}
              >
                {keys.get(option.optionId)}
              </Kbd>
            )}
          </Button>
        ))}
      </div>
    </div>
  );
}

function StatusIcon({ status }: { status: string }) {
  if (status === "completed") return <CircleCheckIcon className="size-4 text-ok" />;
  if (status === "in_progress") return <Spinner className="size-3.5 text-foreground" />;
  return <CircleDashedIcon className="size-4 text-faint" />;
}

export function PlanDock({ plan }: { plan: PlanState | null }) {
  const usable = plan && (plan.entries.length > 0 || plan.markdown) ? plan : null;
  const held = useHeld(usable);
  return <Reveal show={!!usable}>{held && <PlanCard plan={held} />}</Reveal>;
}

function PlanCard({ plan }: { plan: PlanState }) {
  const [open, setOpen] = useState(false);
  const { entries, markdown } = plan;
  const done = entries.filter((e) => e.status === "completed").length;
  const current =
    entries.find((e) => e.status === "in_progress") ?? entries.find((e) => e.status === "pending");

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="overflow-hidden rounded-xl bg-background shadow-raised"
    >
      <CollapsibleTrigger className="group/plan flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-ui">
        <ListChecksIcon className="size-4 shrink-0 text-faint" />
        <span className="font-medium">Plan</span>
        {entries.length > 0 && (
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {done} of {entries.length}
          </span>
        )}
        {!open && current && (
          <span className="min-w-0 truncate text-muted-foreground">· {current.content}</span>
        )}
        <ChevronRightIcon
          className={cn(
            "ml-auto size-3.5 shrink-0 text-faint transition-transform",
            open && "rotate-90",
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="max-h-56 overflow-auto border-t px-3 py-2">
          {markdown ? (
            <Markdown text={markdown} className="text-[13px]" />
          ) : (
            <ul className="flex flex-col gap-1.5">
              {entries.map((entry, index) => (
                <li key={index} className="flex items-start gap-2 text-ui">
                  <span className="mt-px flex size-4 shrink-0 items-center justify-center">
                    <StatusIcon status={entry.status} />
                  </span>
                  <span
                    className={cn(
                      entry.status === "completed" && "text-muted-foreground line-through",
                    )}
                  >
                    {entry.content}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** What the agent has left running: it stays while the chat looks idle, so that it does not look finished. */
export function TaskDock({ session }: { session: SessionState }) {
  const held = useHeld(session.tasks.length > 0 ? session.tasks : null);
  return (
    <Reveal show={session.tasks.length > 0}>
      {held && (
        <ul
          aria-label="Running in the background"
          className="max-h-32 overflow-y-auto rounded-xl bg-background py-1 shadow-raised"
        >
          {held.map((task) => (
            <li key={task.id} className="flex min-h-7 items-center gap-2 px-3 text-ui">
              <Spinner className="size-3.5 shrink-0 text-faint" />
              <span className="shrink-0 font-medium">In background</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground" title={task.name}>
                {task.name}
              </span>
              {task.canStop && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Stop ${task.name}`}
                  onClick={() => actions.stopTask(session.id, task.id)}
                >
                  <SquareIcon className="fill-current" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Reveal>
  );
}
